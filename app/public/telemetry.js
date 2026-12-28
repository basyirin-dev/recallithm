/* Recallithm — Privacy-first local-only CWV & funnel diagnostics.
 * Zero network calls. Zero PII. Default consent is false; nothing is written
 * to localStorage until the learner explicitly opts in.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "recallithm_local_telemetry_v1";
  const MAX_EVENTS = 500;
  const FUNNEL_EVENTS = [
    "session_start",
    "tab_view",
    "drill_start",
    "attempt_submit",
    "miss_logged",
    "fsrs_review",
    "mock_complete",
    "profile_saved",
    "backup_exported",
  ];

  const ALLOWED_PROP_KEYS = new Set([
    "tab",
    "mode",
    "section",
    "domain",
    "rating",
    "correct",
    "count",
    "source",
    "schemaVersion",
  ]);

  const CWV_THRESHOLDS = {
    LCP: { label: "LCP", unit: "ms", good: 2500, poor: 4000 },
    INP: { label: "INP", unit: "ms", good: 200, poor: 500 },
    CLS: { label: "CLS", unit: "", good: 0.1, poor: 0.25 },
    TTFB: { label: "TTFB", unit: "ms", good: 800, poor: 1800 },
  };

  let initialized = false;
  let memoryConsent = false;
  let observers = [];
  let cachedPanelId = "dash-measurement-telemetry";

  function defaultStore() {
    return {
      version: 1,
      consent: false,
      updatedAt: null,
      cwv: {
        LCP: null,
        INP: null,
        CLS: null,
        TTFB: null,
      },
      counts: {},
      events: [],
    };
  }

  function safeReadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultStore();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return defaultStore();
      return {
        version: 1,
        consent: Boolean(parsed.consent),
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
        cwv: {
          LCP: typeof parsed.cwv?.LCP === "number" ? parsed.cwv.LCP : null,
          INP: typeof parsed.cwv?.INP === "number" ? parsed.cwv.INP : null,
          CLS: typeof parsed.cwv?.CLS === "number" ? parsed.cwv.CLS : null,
          TTFB: typeof parsed.cwv?.TTFB === "number" ? parsed.cwv.TTFB : null,
        },
        counts: parsed.counts && typeof parsed.counts === "object" ? { ...parsed.counts } : {},
        events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_EVENTS) : [],
      };
    } catch (err) {
      console.warn("[recallithm:telemetry] Failed to read local store:", err);
      return defaultStore();
    }
  }

  function safeWriteStore(store) {
    if (!store.consent) return false;
    try {
      store.updatedAt = new Date().toISOString();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      return true;
    } catch (err) {
      console.warn("[recallithm:telemetry] Failed to persist local store:", err);
      return false;
    }
  }

  function sanitizeProps(props) {
    if (!props || typeof props !== "object") return {};
    const clean = {};
    Object.keys(props).forEach((key) => {
      if (!ALLOWED_PROP_KEYS.has(key)) return;
      const val = props[key];
      if (typeof val === "number" && Number.isFinite(val)) {
        clean[key] = val;
      } else if (typeof val === "boolean") {
        clean[key] = val;
      } else if (typeof val === "string") {
        clean[key] = val.slice(0, 64);
      }
    });
    return clean;
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function rateMetric(key, val) {
    const def = CWV_THRESHOLDS[key];
    if (!def || typeof val !== "number" || !Number.isFinite(val)) {
      return { text: "Pending", cls: "badge" };
    }
    if (val <= def.good) return { text: "Good", cls: "badge badge-ok" };
    if (val <= def.poor) return { text: "Needs Work", cls: "badge badge-warn" };
    return { text: "Poor", cls: "badge badge-danger" };
  }

  function formatMetric(key, val) {
    if (typeof val !== "number" || !Number.isFinite(val)) return "—";
    if (key === "CLS") return val.toFixed(3);
    return `${Math.round(val)} ms`;
  }

  function recordCwv(key, value) {
    if (!memoryConsent) return;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return;
    const store = safeReadStore();
    if (!store.consent) return;
    store.cwv[key] = key === "CLS" ? Number(value.toFixed(4)) : Math.round(value);
    safeWriteStore(store);
    refreshPanelIfPresent();
  }

  function disconnectObservers() {
    observers.forEach((obs) => {
      try {
        obs.disconnect();
      } catch (err) {
        console.warn("[recallithm:telemetry] Observer disconnect failed:", err);
      }
    });
    observers = [];
  }

  function startCwvObservers() {
    disconnectObservers();
    if (!memoryConsent || typeof window === "undefined") return;

    try {
      const navEntries =
        typeof performance !== "undefined" && typeof performance.getEntriesByType === "function"
          ? performance.getEntriesByType("navigation")
          : [];
      if (navEntries && navEntries.length > 0 && Number.isFinite(navEntries[0].responseStart)) {
        const ttfb = Math.max(0, navEntries[0].responseStart - (navEntries[0].requestStart || 0));
        if (ttfb > 0) recordCwv("TTFB", ttfb);
      }
    } catch (err) {
      console.warn("[recallithm:telemetry] Navigation timing unavailable:", err);
    }

    if (typeof PerformanceObserver !== "function") return;
    const supported = Array.isArray(PerformanceObserver.supportedEntryTypes)
      ? PerformanceObserver.supportedEntryTypes
      : [];

    if (supported.includes("largest-contentful-paint")) {
      try {
        const lcpObs = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last && Number.isFinite(last.startTime)) {
            recordCwv("LCP", last.startTime);
          }
        });
        lcpObs.observe({ type: "largest-contentful-paint", buffered: true });
        observers.push(lcpObs);
      } catch (err) {
        console.warn("[recallithm:telemetry] LCP observer unsupported:", err);
      }
    }

    if (supported.includes("event")) {
      try {
        let maxDuration = 0;
        const inpObs = new PerformanceObserver((list) => {
          list.getEntries().forEach((entry) => {
            if (Number.isFinite(entry.duration) && entry.duration > maxDuration) {
              maxDuration = entry.duration;
              recordCwv("INP", maxDuration);
            }
          });
        });
        inpObs.observe({ type: "event", buffered: true, durationThreshold: 40 });
        observers.push(inpObs);
      } catch (err) {
        console.warn("[recallithm:telemetry] INP observer unsupported:", err);
      }
    }

    if (supported.includes("layout-shift")) {
      try {
        let clsTotal = 0;
        const clsObs = new PerformanceObserver((list) => {
          let changed = false;
          list.getEntries().forEach((entry) => {
            if (!entry.hadRecentInput && Number.isFinite(entry.value)) {
              clsTotal += entry.value;
              changed = true;
            }
          });
          if (changed) recordCwv("CLS", clsTotal);
        });
        clsObs.observe({ type: "layout-shift", buffered: true });
        observers.push(clsObs);
      } catch (err) {
        console.warn("[recallithm:telemetry] CLS observer unsupported:", err);
      }
    }
  }

  function isConsented() {
    return memoryConsent;
  }

  function setConsent(enabled) {
    const next = Boolean(enabled);
    memoryConsent = next;
    if (!next) {
      disconnectObservers();
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (err) {
        console.warn("[recallithm:telemetry] Failed to purge store on opt-out:", err);
      }
      refreshPanelIfPresent();
      return false;
    }

    const store = safeReadStore();
    store.consent = true;
    safeWriteStore(store);
    startCwvObservers();
    refreshPanelIfPresent();
    return true;
  }

  function track(eventName, props) {
    if (!memoryConsent) return false;
    if (typeof eventName !== "string" || !eventName.trim()) return false;
    const safeName = eventName.trim().slice(0, 48);
    const store = safeReadStore();
    if (!store.consent) return false;

    const cleanProps = sanitizeProps(props);
    store.counts[safeName] = Number(store.counts[safeName] || 0) + 1;
    store.events.push({
      t: new Date().toISOString(),
      e: safeName,
      p: cleanProps,
    });
    if (store.events.length > MAX_EVENTS) {
      store.events = store.events.slice(-MAX_EVENTS);
    }
    safeWriteStore(store);
    refreshPanelIfPresent();
    return true;
  }

  function exportJson() {
    const store = memoryConsent ? safeReadStore() : defaultStore();
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        localOnly: true,
        networkCalls: 0,
        piiCollected: false,
        ...store,
      },
      null,
      2
    );
  }

  function downloadExport() {
    try {
      const blob = new Blob([exportJson()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `recallithm-local-telemetry-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.warn("[recallithm:telemetry] Failed to download export:", err);
    }
  }

  function clear() {
    disconnectObservers();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
      console.warn("[recallithm:telemetry] Failed to clear store:", err);
    }
    if (memoryConsent) {
      const fresh = defaultStore();
      fresh.consent = true;
      safeWriteStore(fresh);
      startCwvObservers();
    }
    refreshPanelIfPresent();
  }

  function refreshPanelIfPresent() {
    if (cachedPanelId && document.getElementById(cachedPanelId)) {
      renderPanel(cachedPanelId);
    }
  }

  function renderPanel(containerId = "dash-measurement-telemetry") {
    cachedPanelId = containerId;
    const container = document.getElementById(containerId);
    if (!container) return;

    const store = memoryConsent ? safeReadStore() : defaultStore();
    const consentLabel = memoryConsent ? "Opted in (local only)" : "Disabled (default)";
    const consentBadgeCls = memoryConsent ? "badge badge-ok" : "badge";

    const cwvCards = Object.keys(CWV_THRESHOLDS)
      .map((key) => {
        const def = CWV_THRESHOLDS[key];
        const val = store.cwv[key];
        const rating = rateMetric(key, val);
        return `
          <div class="cwv-metric-card" style="border:1.25px solid var(--border);border-radius:2px;padding:10px 12px;background:var(--surface-alt);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
              <span class="muted" style="font-size:0.75rem;font-weight:700;">${esc(def.label)}</span>
              <span class="${rating.cls}" style="font-size:0.7rem;">${esc(rating.text)}</span>
            </div>
            <div class="tabular" style="font-family:var(--font-mono);font-size:1.15rem;font-weight:700;color:var(--ink);">
              ${esc(formatMetric(key, val))}
            </div>
            <div class="muted tabular" style="font-size:0.7rem;margin-top:2px;">
              Target &le; ${esc(def.good)}${def.unit ? ` ${esc(def.unit)}` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    const funnelRows = FUNNEL_EVENTS.map((ev) => {
      const count = Number(store.counts[ev] || 0);
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border:1px solid var(--border);border-radius:2px;background:var(--surface);">
          <code style="font-family:var(--font-mono);font-size:0.75rem;color:var(--ink-muted);">${esc(ev)}</code>
          <strong class="tabular" style="font-family:var(--font-mono);font-size:0.82rem;color:var(--ink);">${count}</strong>
        </div>
      `;
    }).join("");

    container.innerHTML = `
      <div class="card" style="border-radius:2px;">
        <div class="card-header" style="align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div>
            <h2>Local Diagnostics &amp; Core Web Vitals</h2>
            <p class="muted">Consent-first browser metrics stored solely in localStorage. Zero network requests, zero PII.</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <span class="${consentBadgeCls}">${esc(consentLabel)}</span>
            <label style="display:inline-flex;align-items:center;gap:6px;font-size:0.8rem;cursor:pointer;color:var(--ink);">
              <input type="checkbox" id="telemetry-consent-toggle" ${memoryConsent ? "checked" : ""} />
              <span>Collect local diagnostics</span>
            </label>
          </div>
        </div>

        <div class="measurement-grid" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:14px;">
          ${cwvCards}
        </div>

        <div style="margin-bottom:12px;">
          <div class="muted" style="font-size:0.76rem;font-weight:700;margin-bottom:6px;">Local funnel counts (${store.events.length} stored events, max ${MAX_EVENTS})</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:6px;">
            ${funnelRows}
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;padding-top:8px;border-top:1px solid var(--border);">
          <span class="muted tabular" style="font-size:0.74rem;">
            Storage key: <code>${esc(STORAGE_KEY)}</code> · Last updated: ${store.updatedAt ? esc(store.updatedAt.slice(0, 19).replace("T", " ")) : "—"}
          </span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-xs" id="telemetry-export-btn">Export JSON</button>
            <button type="button" class="btn btn-outline btn-xs" id="telemetry-purge-btn">Purge telemetry</button>
          </div>
        </div>
      </div>
    `;

    const toggle = container.querySelector("#telemetry-consent-toggle");
    if (toggle) {
      toggle.addEventListener("change", (e) => {
        const enabled = Boolean(e.target.checked);
        setConsent(enabled);
        const profChk = document.getElementById("prof-analytics-consent");
        if (profChk) profChk.checked = enabled;
        if (enabled) track("session_start", { source: "panel_toggle" });
      });
    }

    const exportBtn = container.querySelector("#telemetry-export-btn");
    if (exportBtn) {
      exportBtn.addEventListener("click", () => {
        downloadExport();
      });
    }

    const purgeBtn = container.querySelector("#telemetry-purge-btn");
    if (purgeBtn) {
      purgeBtn.addEventListener("click", () => {
        clear();
      });
    }
  }

  function init() {
    if (initialized) {
      refreshPanelIfPresent();
      return;
    }
    initialized = true;
    const store = safeReadStore();
    memoryConsent = Boolean(store.consent);
    if (memoryConsent) {
      startCwvObservers();
      track("session_start", { source: "init" });
    }
    refreshPanelIfPresent();
  }

  window.RecallithmTelemetry = {
    init,
    setConsent,
    isConsented,
    track,
    exportJson,
    clear,
    renderPanel,
  };
})();
