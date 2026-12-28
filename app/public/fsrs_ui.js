(() => {
  "use strict";

  const ROOT_CAUSE_LABELS = {
    conceptual: "Conceptual Gap",
    careless: "Careless / Arithmetic",
    misread_trap: "Misread / Trap",
    pacing_panic: "Pacing / Panic",
    desmos_missed: "Desmos Shortcut Missed",
  };

  const ERROR_CATEGORY_LABELS = {
    knowledge_gap: "Knowledge Gap",
    misread: "Misread",
    threshold_confusion: "Threshold Confusion",
    timing: "Timing",
    bias: "Bias / Second-Guess",
  };

  const PARETO_CAUSES = [
    { key: "conceptual", label: "Conceptual Gap", color: "var(--ochre, #B4691E)" },
    { key: "misread_trap", label: "Misread / Trap", color: "var(--sand, #A89F91)" },
    { key: "pacing_panic", label: "Pacing / Panic", color: "var(--err, #8B1E24)" },
    { key: "desmos_missed", label: "Desmos Shortcut Missed", color: "var(--ok, #1F6F54)" },
    { key: "careless", label: "Careless Slip", color: "var(--ochre, #B4691E)" },
  ];

  const FSRS6_DEFAULT_WEIGHTS = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
    0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
  ];
  const DEFAULT_W20 = 0.1542;
  const DEFAULT_MAX_DUE_DATE = "2026-12-04";
  const DEFAULT_REQUEST_RETENTION = 0.9;
  const MIN_REQUEST_RETENTION = 0.85;
  const MAX_REQUEST_RETENTION = 0.95;
  const KL_OFFSET_MS = 8 * 3600_000;

  const deckKeyListeners = new WeakMap();
  const deckStateMap = new WeakMap();
  const triageCollapseState = new WeakMap();

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function normalizeSkillName(raw) {
    return String(raw ?? "")
      .replace(/\s*\(PT4-[^)]+\)\s*$/i, "")
      .trim();
  }

  function todayIsoDate() {
    const klMs = Date.now() + KL_OFFSET_MS;
    return new Date(klMs).toISOString().slice(0, 10);
  }

  // ---------------- 0. BROWSER FSRS-6 INTERVAL PREVIEW ----------------
  function toYmd(dateOrIso) {
    if (dateOrIso) {
      const trimmed = String(dateOrIso).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return trimmed;
      }
      const ms = Date.parse(trimmed);
      if (Number.isFinite(ms)) {
        return new Date(ms + KL_OFFSET_MS).toISOString().slice(0, 10);
      }
    }
    return todayIsoDate();
  }

  function addDaysYmd(ymd, deltaDays) {
    const baseMs = Date.parse(`${toYmd(ymd)}T00:00:00Z`);
    const nextMs = baseMs + Math.round(deltaDays) * 86_400_000;
    return new Date(nextMs).toISOString().slice(0, 10);
  }

  function diffDaysYmd(fromYmd, toDateYmd) {
    const a = Date.parse(`${toYmd(fromYmd)}T00:00:00Z`);
    const b = Date.parse(`${toYmd(toDateYmd)}T00:00:00Z`);
    return Math.round((b - a) / 86_400_000);
  }

  function capDueDate(dueDate, maxDueDate) {
    if (!maxDueDate) return dueDate;
    const maxYmd = toYmd(maxDueDate);
    return dueDate > maxYmd ? maxYmd : dueDate;
  }

  function clampRetention(r) {
    const n = r === null || r === "" || r === undefined ? NaN : Number(r);
    if (!Number.isFinite(n)) return DEFAULT_REQUEST_RETENTION;
    return Number(clamp(n, MIN_REQUEST_RETENTION, MAX_REQUEST_RETENTION).toFixed(4));
  }

  function initialStability(rating, w) {
    return Math.max(0.1, w[rating - 1]);
  }

  function initialDifficulty(rating, w) {
    const d0 = w[4] - Math.exp(w[5] * (rating - 1)) + 1;
    return clamp(d0, 1, 10);
  }

  function nextDifficulty(d, rating, w) {
    const deltaD = -w[6] * (rating - 3);
    const damped = d + deltaD * ((10 - d) / 9);
    const targetD0 = initialDifficulty(4, w);
    const meanReverted = w[7] * targetD0 + (1 - w[7]) * damped;
    return clamp(meanReverted, 1, 10);
  }

  function getW20AndFactor(w, w20Override) {
    const raw = w20Override !== undefined && w20Override !== null ? Number(w20Override) : Number(w[20] ?? DEFAULT_W20);
    const w20 = Number.isFinite(raw) ? clamp(raw, 0.05, 0.85) : DEFAULT_W20;
    const factor = Math.pow(0.9, -1 / w20) - 1;
    return { w20, factor };
  }

  function nextIntervalDays(stability, requestRetention, w20 = DEFAULT_W20) {
    const req = clamp(requestRetention, 0.7, 0.99);
    const factor = Math.pow(0.9, -1 / w20) - 1;
    const raw = (stability / factor) * (Math.pow(req, -1 / w20) - 1);
    return Math.max(1, Math.round(raw));
  }

  function sameDayStability(stability, rating, w) {
    const w19 = Number.isFinite(Number(w[19])) ? Number(w[19]) : 0.0658;
    const sNext = stability * Math.exp(w[17] * (rating - 3 + w[18])) * Math.pow(Math.max(0.1, stability), -w19);
    return Math.max(0.1, sNext);
  }

  function recallStability(d, s, r, rating, w) {
    const hardPenalty = rating === 2 ? w[15] : 1;
    const easyBonus = rating === 4 ? w[16] : 1;
    const gain =
      Math.exp(w[8]) *
      (11 - d) *
      Math.pow(s, -w[9]) *
      (Math.exp(w[10] * (1 - r)) - 1) *
      hardPenalty *
      easyBonus;
    return Math.max(0.1, s * (gain + 1));
  }

  function forgetStability(d, s, r, w) {
    const postLapse =
      w[11] *
      Math.pow(d, -w[12]) *
      (Math.pow(s + 1, w[13]) - 1) *
      Math.exp(w[14] * (1 - r));
    return Math.max(0.1, Math.min(s, postLapse));
  }

  function computeRetrievabilityClient(card, todayYmd, w20Override) {
    if (!card || card.state === "new" || !card.lastReview || !(Number(card.stability) > 0)) {
      return card && card.state === "new" ? 1 : 0;
    }
    const elapsed = Math.max(0, diffDaysYmd(card.lastReview, todayYmd));
    const { w20, factor } = getW20AndFactor(FSRS6_DEFAULT_WEIGHTS, w20Override ?? card.w20);
    const r = Math.pow(1 + factor * (elapsed / Number(card.stability)), -w20);
    return Number(clamp(r, 0, 1).toFixed(4));
  }

  function formatIntervalLabel(days) {
    return days <= 0 ? "Today" : `${days}d`;
  }

  /**
   * Computes non-mutating FSRS-6 1..4 interval previews capped at 2026-12-04.
   * Mirrors scripts/fsrs.ts math verbatim.
   */
  function previewFsrsIntervals(card, todayStr, retention = 0.90, w20Override) {
    const todayYmd = toYmd(todayStr);
    const reqRetention = clampRetention(retention);
    const w = FSRS6_DEFAULT_WEIGHTS;
    const { w20 } = getW20AndFactor(w, w20Override ?? card?.w20);
    const base =
      card && typeof card === "object" && card.state
        ? { ...card }
        : {
            state: "new",
            difficulty: 0,
            stability: 0,
            lastReview: null,
          };

    const isNew = base.state === "new" || !(Number(base.stability) > 0) || !base.lastReview;
    const previews = {};

    for (const rating of [1, 2, 3, 4]) {
      let nextS;
      let rawInterval;

      if (isNew) {
        nextS = initialStability(rating, w);
        if (rating === 1) {
          rawInterval = 1;
        } else if (rating === 2) {
          rawInterval = Math.max(1, nextIntervalDays(nextS, reqRetention, w20));
        } else {
          rawInterval = nextIntervalDays(nextS, reqRetention, w20);
        }
      } else {
        const elapsedDays = Math.max(0, diffDaysYmd(base.lastReview, todayYmd));
        const r = computeRetrievabilityClient(base, todayYmd, w20);
        const curD = Number(base.difficulty) || initialDifficulty(3, w);
        const curS = Number(base.stability);

        if (elapsedDays === 0) {
          nextS = sameDayStability(curS, rating, w);
        } else if (rating === 1) {
          nextS = forgetStability(curD, curS, r, w);
        } else {
          nextS = recallStability(curD, curS, r, rating, w);
        }

        if (rating === 1) {
          rawInterval = 1;
        } else {
          rawInterval = nextIntervalDays(nextS, reqRetention, w20);
        }
      }

      const uncappedDue = addDaysYmd(todayYmd, rawInterval);
      const dueDate = capDueDate(uncappedDue, DEFAULT_MAX_DUE_DATE);
      const intervalDays = Math.max(0, diffDaysYmd(todayYmd, dueDate));
      previews[rating] = {
        dueDate,
        intervalDays,
        label: formatIntervalLabel(intervalDays),
      };
    }

    return previews;
  }

  // ---------------- 1. ROOT CAUSE INFERENCE ----------------
  function inferRootCauseClient(entry) {
    if (!entry || typeof entry !== "object") return "conceptual";
    if (entry.rootCause && ROOT_CAUSE_LABELS[entry.rootCause]) {
      return entry.rootCause;
    }
    if (entry.inferredRootCause && ROOT_CAUSE_LABELS[entry.inferredRootCause]) {
      return entry.inferredRootCause;
    }
    if (entry.inferred_root_cause && ROOT_CAUSE_LABELS[entry.inferred_root_cause]) {
      return entry.inferred_root_cause;
    }

    const hay = `${entry.whyMissed || entry.why_missed || ""} ${entry.trapTemptation || entry.trap_temptation || ""} ${entry.fixingRule || entry.fixing_rule || ""}`.toLowerCase();

    if (/\b(desmos|regression|y\s*=\s*lhs|y_1\s*~|ctrl\+alt\+t|graphing calculator)\b/i.test(hay)) {
      return "desmos_missed";
    }
    if (/\b(rush(ed|ing)?|panic(ked)?|froze|freeze|ran out of time|bailout|time trap|clock|gave up|\b\d{3}s\b)\b/i.test(hay)) {
      return "pacing_panic";
    }
    if (/\b(careless|arithmetic|mental math|mental decimal|sign error|typo|dropped negative|miscalculat|computational)\b/i.test(hay)) {
      return "careless";
    }
    if (/\b(misread|trap|distractor|temptation|didn't read|stopped early|without reading|keyword|target expression|apostrophe|bare title|over-?applied|over-?corrected|implausib|exaggerat|half-true|wrong group)\b/i.test(hay)) {
      return "misread_trap";
    }
    return "conceptual";
  }

  // ---------------- 2. ROOT CAUSE FILTER BAR ----------------
  function renderRootCauseBar(containerEl, misses, activeCause, onSelectCause) {
    if (!containerEl) return;
    const list = Array.isArray(misses) ? misses : [];
    const counts = {
      conceptual: 0,
      careless: 0,
      misread_trap: 0,
      pacing_panic: 0,
      desmos_missed: 0,
    };

    for (const m of list) {
      const cause = inferRootCauseClient(m);
      counts[cause] = (counts[cause] || 0) + 1;
    }

    const active = activeCause || "all";
    const pills = [
      { key: "all", label: "All Causes", count: list.length },
      ...Object.keys(ROOT_CAUSE_LABELS).map((k) => ({
        key: k,
        label: ROOT_CAUSE_LABELS[k],
        count: counts[k] || 0,
      })),
    ];

    containerEl.innerHTML = `
      <div class="pill-filter-group fsrs-root-cause-bar" role="group" aria-label="Filter by root cause">
        ${pills
          .map(
            (p) => `
              <button type="button"
                      class="filter-pill ${active === p.key ? "active" : ""}"
                      data-root-cause="${esc(p.key)}">
                ${esc(p.label)} <span class="tabular">(${p.count})</span>
              </button>
            `
          )
          .join("")}
      </div>
    `;

    containerEl.querySelectorAll("[data-root-cause]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof onSelectCause === "function") {
          onSelectCause(btn.getAttribute("data-root-cause") || "all");
        }
      });
    });
  }

  // ---------------- 2B. ROOT-CAUSE PARETO BREAKDOWN ----------------
  function renderRootCausePareto(containerEl, misses) {
    if (!containerEl) return;
    const list = Array.isArray(misses) ? misses : [];
    const counts = {
      conceptual: 0,
      misread_trap: 0,
      pacing_panic: 0,
      desmos_missed: 0,
      careless: 0,
    };

    for (const m of list) {
      const cause = inferRootCauseClient(m);
      counts[cause] = (counts[cause] || 0) + 1;
    }

    const total = list.length;
    const rows = PARETO_CAUSES.map((c, idx) => {
      const count = counts[c.key] || 0;
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      return { ...c, count, pct, order: idx };
    }).sort((a, b) => b.count - a.count || a.order - b.order);

    containerEl.innerHTML = `
      <div class="card fsrs-pareto-card" style="padding:14px 16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap;">
          <div>
            <strong style="font-size:0.9rem;">Root-Cause Pareto Breakdown</strong>
            <span class="muted" style="font-size:0.78rem;margin-left:8px;">Across ${total} logged miss${total === 1 ? "" : "es"}</span>
          </div>
          ${total === 0 ? `<span class="muted" style="font-size:0.78rem;">Log misses to populate distribution</span>` : ""}
        </div>
        <div class="fsrs-pareto-bars" style="display:flex;flex-direction:column;gap:8px;">
          ${rows
            .map(
              (r) => `
                <div class="fsrs-pareto-row" style="display:grid;grid-template-columns:minmax(150px,180px) 1fr auto;align-items:center;gap:10px;">
                  <span style="font-size:0.81rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.label)}</span>
                  <div style="height:10px;border-radius:2px;background:var(--surface-alt, #EDE6D9);border:1px solid var(--border, rgba(24, 24, 27, 0.22));overflow:hidden;">
                    <div style="height:100%;width:${r.pct}%;background:${r.color};border-radius:2px;transition:width 0.25s ease;"></div>
                  </div>
                  <span class="tabular muted" style="font-size:0.78rem;min-width:66px;text-align:right;font-weight:700;">${r.count} (${r.pct}%)</span>
                </div>
              `
            )
            .join("")}
        </div>
      </div>
    `;
  }

  // ---------------- 2C. UNLOGGED MISSES & TIME-TRAP TRIAGE INBOX ----------------
  function formatArchetypeLabel(raw) {
    if (!raw) return "unlogged";
    return String(raw).replace(/_/g, " ");
  }

  function renderUnloggedTriageInbox(containerEl, unloggedList, onQuickLog, onCopyTutor) {
    if (!containerEl) return;
    const list = Array.isArray(unloggedList) ? unloggedList.filter(Boolean) : [];

    if (list.length === 0) {
      containerEl.innerHTML = `
        <div class="card fsrs-triage-empty" style="padding:10px 14px;display:flex;align-items:center;gap:8px;background:var(--surface-alt, #EDE6D9);border-style:dashed;">
          <span class="badge badge-ok">Complete</span>
          <span class="muted" style="font-size:0.84rem;font-weight:600;">All caught up — 0 unlogged misses or time traps</span>
        </div>
      `;
      return;
    }

    const isOpen = triageCollapseState.has(containerEl) ? triageCollapseState.get(containerEl) : true;

    containerEl.innerHTML = `
      <div class="card fsrs-triage-inbox" style="padding:12px 14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="badge badge-warn tabular">${list.length} Unlogged Misses / Time Traps</span>
            <span class="muted" style="font-size:0.8rem;">Recent misses or slow items missing from Miss Journal</span>
          </div>
          <button type="button"
                  class="btn btn-outline btn-xs"
                  data-triage-toggle="1"
                  aria-expanded="${isOpen ? "true" : "false"}">
            ${isOpen ? "Collapse" : "Expand"}
          </button>
        </div>

        <div class="fsrs-triage-list ${isOpen ? "" : "hidden"}" style="margin-top:10px;display:flex;flex-direction:column;gap:8px;">
          ${list
            .map((item, idx) => {
              const qid = item.question_id || item.questionId || item.id || "Unknown";
              const section = item.section || "SAT";
              const domain = item.domain || "";
              const skill = normalizeSkillName(item.skill || "");
              const timeSec = Number.isFinite(Number(item.time_sec)) ? Math.round(Number(item.time_sec)) : "—";
              const targetSec = Number.isFinite(Number(item.target_sec)) ? Math.round(Number(item.target_sec)) : "—";
              const archetype = item.pacing_archetype || "";
              const causeKey = inferRootCauseClient(item);
              const causeLabel = ROOT_CAUSE_LABELS[causeKey] || causeKey;
              return `
                <div class="fsrs-triage-row" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 11px;border:1px solid var(--border, rgba(24, 24, 27, 0.22));border-radius:2px;background:var(--surface-alt, #EDE6D9);">
                  <div style="display:flex;flex-direction:column;gap:3px;min-width:220px;flex:1 1 auto;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <strong style="font-size:0.85rem;">${esc(qid)}</strong>
                      <span class="muted" style="font-size:0.79rem;">${esc(section)}${domain ? ` · ${esc(domain)}` : ""}</span>
                      ${skill ? `<span class="badge">${esc(skill)}</span>` : ""}
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:0.76rem;">
                      <span class="pill tabular">${esc(String(timeSec))}s / ${esc(String(targetSec))}s</span>
                      ${archetype ? `<span class="badge">${esc(formatArchetypeLabel(archetype))}</span>` : ""}
                      <span class="badge badge-cause badge-cause-${esc(causeKey)}">${esc(causeLabel)}</span>
                    </div>
                  </div>
                  <div class="btn-row" style="flex-wrap:nowrap;">
                    <button type="button" class="btn btn-primary btn-xs" data-triage-quicklog="${idx}">Quick Log +</button>
                    <button type="button" class="btn btn-outline btn-xs" data-triage-copy="${idx}">AI Copy</button>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `;

    const toggleBtn = containerEl.querySelector("[data-triage-toggle]");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        const nextOpen = !(triageCollapseState.has(containerEl) ? triageCollapseState.get(containerEl) : true);
        triageCollapseState.set(containerEl, nextOpen);
        const listEl = containerEl.querySelector(".fsrs-triage-list");
        if (listEl) listEl.classList.toggle("hidden", !nextOpen);
        toggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        toggleBtn.textContent = nextOpen ? "Collapse" : "Expand";
      });
    }

    containerEl.querySelectorAll("[data-triage-quicklog]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-triage-quicklog"));
        const item = list[idx];
        if (item && typeof onQuickLog === "function") {
          onQuickLog(item);
        }
      });
    });

    containerEl.querySelectorAll("[data-triage-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-triage-copy"));
        const item = list[idx];
        if (item && typeof onCopyTutor === "function") {
          onCopyTutor(item);
        }
      });
    });
  }

  // ---------------- 3. FSRS-6 ACTIVE-RECALL RULE FLASHCARD STAGE ----------------
  function isRuleDue(miss, todayStr) {
    if (!miss) return false;
    const fsrs = miss.ruleFsrs || miss.fsrs;
    if (!fsrs || !fsrs.dueDate) return true;
    return String(fsrs.dueDate).slice(0, 10) <= todayStr;
  }

  function renderRuleFlashcardStage(containerEl, misses, onRateRule) {
    if (!containerEl) return;
    const allMisses = (Array.isArray(misses) ? misses : []).filter(
      (m) => m && (m.fixingRule || m.fixing_rule || m.trapTemptation || m.trap_temptation || m.whyMissed || m.why_missed)
    );

    const todayStr = todayIsoDate();
    const dueMisses = allMisses.filter((m) => isRuleDue(m, todayStr));

    if (!deckStateMap.has(containerEl)) {
      deckStateMap.set(containerEl, {
        mode: dueMisses.length > 0 ? "due" : "all",
        index: 0,
        revealed: false,
        ratedIds: new Set(),
      });
    }
    const st = deckStateMap.get(containerEl);

    if (st.mode === "due" && dueMisses.length === 0 && allMisses.length > 0 && st.ratedIds.size === 0) {
      st.mode = "all";
    }

    const activePool = (st.mode === "due" ? dueMisses : allMisses).filter((m) => !st.ratedIds.has(m.id));
    if (st.index >= activePool.length) {
      st.index = 0;
    }

    if (deckKeyListeners.has(containerEl)) {
      document.removeEventListener("keydown", deckKeyListeners.get(containerEl));
      deckKeyListeners.delete(containerEl);
    }

    if (allMisses.length === 0) {
      containerEl.innerHTML = `
        <div class="card fsrs-flashcard-stage">
          <p class="muted" style="margin:0;">No Miss Journal rules logged yet. Log a miss to start active-recall review.</p>
        </div>
      `;
      return;
    }

    if (activePool.length === 0) {
      containerEl.innerHTML = `
        <div class="card fsrs-flashcard-stage">
          <div class="card-header">
            <div>
              <h2>FSRS-6 Rule Recall Deck</h2>
              <p class="muted">Active-recall drill over Miss Journal fixing rules</p>
            </div>
            <span class="badge badge-ok">Deck Complete</span>
          </div>
          <p style="margin:0 0 12px;">All ${st.mode === "due" ? "due" : "selected"} rule cards reviewed for now.</p>
          <div class="btn-row">
            <button type="button" class="btn btn-primary btn-sm" data-fsrs-action="review-all">Review All (${allMisses.length})</button>
            ${dueMisses.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-fsrs-action="review-due">Review Due (${dueMisses.length})</button>` : ""}
          </div>
        </div>
      `;
      const allBtn = containerEl.querySelector("[data-fsrs-action='review-all']");
      if (allBtn) {
        allBtn.addEventListener("click", () => {
          st.mode = "all";
          st.index = 0;
          st.revealed = false;
          st.ratedIds.clear();
          renderRuleFlashcardStage(containerEl, misses, onRateRule);
        });
      }
      const dueBtn = containerEl.querySelector("[data-fsrs-action='review-due']");
      if (dueBtn) {
        dueBtn.addEventListener("click", () => {
          st.mode = "due";
          st.index = 0;
          st.revealed = false;
          st.ratedIds.clear();
          renderRuleFlashcardStage(containerEl, misses, onRateRule);
        });
      }
      return;
    }

    const card = activePool[st.index];
    const causeKey = inferRootCauseClient(card);
    const causeLabel = ROOT_CAUSE_LABELS[causeKey] || causeKey;
    const qid = card.questionId || card.question_id || card.id;
    const domain = card.domain || "";
    const skill = normalizeSkillName(card.skill || "");
    const symptom = card.trapTemptation || card.trap_temptation || card.whyMissed || card.why_missed || "No trap symptom recorded.";
    const fixingRule = card.fixingRule || card.fixing_rule || card.whyMissed || card.why_missed || "No fixing rule recorded.";
    const whyMissed = card.whyMissed || card.why_missed || "";
    const fsrsInfo = card.ruleFsrs || card.fsrs || null;
    const schedVersion = fsrsInfo?.schedulerVersion || card.schedulerVersion || "";
    const cardW20 = fsrsInfo?.w20 ?? card.w20 ?? null;
    const previews = previewFsrsIntervals(fsrsInfo, todayStr, 0.90, cardW20);
    const metaSuffix = [
      schedVersion ? String(schedVersion).toUpperCase() : "",
      Number.isFinite(Number(cardW20)) && cardW20 !== null ? `w₂₀=${Number(cardW20).toFixed(4)}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    containerEl.innerHTML = `
      <div class="card fsrs-flashcard-stage">
        <div class="card-header">
          <div>
            <h2>FSRS-6 Rule Recall Deck</h2>
            <p class="muted">Click card or press <kbd>Space</kbd> to flip · Rate <kbd>1</kbd>–<kbd>4</kbd></p>
          </div>
          <div class="btn-row">
            <button type="button" class="filter-pill ${st.mode === "due" ? "active" : ""}" data-fsrs-mode="due">Due (${dueMisses.length})</button>
            <button type="button" class="filter-pill ${st.mode === "all" ? "active" : ""}" data-fsrs-mode="all">All (${allMisses.length})</button>
            <span class="badge tabular">Card ${st.index + 1} / ${activePool.length}</span>
          </div>
        </div>

        <div class="fsrs-card-surface ${st.revealed ? "is-flipped" : ""}"
             role="button"
             tabindex="0"
             aria-label="Rule flashcard — click or press Space to flip"
             style="border:1px solid var(--border-strong, #18181B);border-radius:2px;padding:18px;background:var(--surface-alt, #EDE6D9);cursor:pointer;display:flex;flex-direction:column;gap:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <strong>${esc(qid)}</strong>
              ${domain ? `<span class="badge ${card.section === "Math" ? "badge-navy" : "badge-blue"}">${esc(domain)}</span>` : ""}
              ${skill ? `<span class="badge">${esc(skill)}</span>` : ""}
              <span class="badge badge-warn">${esc(causeLabel)}</span>
            </div>
            ${
              fsrsInfo && fsrsInfo.dueDate
                ? `<span class="muted tabular" style="font-size:0.76rem;">Due: ${esc(fsrsInfo.dueDate)} · S=${Number(fsrsInfo.stability || 0).toFixed(1)}d${metaSuffix ? ` · ${esc(metaSuffix)}` : ""}</span>`
                : `<span class="muted tabular" style="font-size:0.76rem;">New FSRS-6 card${metaSuffix ? ` · ${esc(metaSuffix)}` : ""}</span>`
            }
          </div>

          <div class="fsrs-card-front" style="padding:12px;border-radius:2px;background:var(--card-bg, var(--surface, #FFFDF9));border:1px solid var(--border, rgba(24, 24, 27, 0.22));">
            <div class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:700;letter-spacing:0.04em;margin-bottom:4px;">Trap Symptom</div>
            <div style="font-size:0.95rem;line-height:1.55;">${esc(symptom)}</div>
          </div>

          ${
            st.revealed
              ? `
                <div class="fsrs-card-back" style="padding:13px;border-radius:2px;background:var(--ok-soft, #E6F2EC);border:1px solid rgba(16,185,129,0.4);">
                  <div style="font-size:0.74rem;text-transform:uppercase;font-weight:800;letter-spacing:0.04em;color:var(--ok-ink, #14533D);margin-bottom:4px;">Exact Fixing Rule</div>
                  <div style="font-size:0.96rem;font-weight:600;line-height:1.55;">${esc(fixingRule)}</div>
                  ${whyMissed ? `<div class="muted" style="margin-top:8px;font-size:0.82rem;"><strong>Original Miss:</strong> ${esc(whyMissed)}</div>` : ""}
                </div>
              `
              : `<div class="muted" style="text-align:center;padding:8px 0;font-size:0.84rem;">Click anywhere on card or press <kbd>Space</kbd> to reveal Fixing Rule</div>`
          }
        </div>

        <div class="btn-row" style="margin-top:14px;justify-content:space-between;">
          <button type="button" class="btn btn-outline btn-sm" data-fsrs-flip="1">${st.revealed ? "Hide Rule" : "Reveal Rule (Space)"}</button>
          <div class="btn-row fsrs-rating-row">
            <button type="button" class="btn btn-outline btn-sm" data-fsrs-rate="1">Again (1) <span class="muted tabular" style="font-size:0.72rem;">· ${esc(previews[1].label)}</span></button>
            <button type="button" class="btn btn-outline btn-sm" data-fsrs-rate="2">Hard (2) <span class="muted tabular" style="font-size:0.72rem;">· ${esc(previews[2].label)}</span></button>
            <button type="button" class="btn btn-primary btn-sm" data-fsrs-rate="3">Good (3) <span class="tabular" style="font-size:0.72rem;opacity:0.88;">· ${esc(previews[3].label)}</span></button>
            <button type="button" class="btn btn-secondary btn-sm" data-fsrs-rate="4">Easy (4) <span class="tabular" style="font-size:0.72rem;opacity:0.88;">· ${esc(previews[4].label)}</span></button>
          </div>
        </div>
      </div>
    `;

    const flipCard = () => {
      st.revealed = !st.revealed;
      renderRuleFlashcardStage(containerEl, misses, onRateRule);
    };

    const submitRating = async (rating) => {
      const rateBtns = containerEl.querySelectorAll("[data-fsrs-rate]");
      rateBtns.forEach((b) => {
        b.disabled = true;
      });
      try {
        if (typeof onRateRule === "function") {
          await Promise.resolve(onRateRule(card.id, rating));
        }
      } finally {
        st.ratedIds.add(card.id);
        st.revealed = false;
        if (st.index >= activePool.length - 1) st.index = 0;
        renderRuleFlashcardStage(containerEl, misses, onRateRule);
      }
    };

    const surface = containerEl.querySelector(".fsrs-card-surface");
    if (surface) {
      surface.addEventListener("click", flipCard);
      surface.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          flipCard();
        }
      });
    }

    const flipBtn = containerEl.querySelector("[data-fsrs-flip]");
    if (flipBtn) flipBtn.addEventListener("click", flipCard);

    containerEl.querySelectorAll("[data-fsrs-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.mode = btn.getAttribute("data-fsrs-mode") || "due";
        st.index = 0;
        st.revealed = false;
        st.ratedIds.clear();
        renderRuleFlashcardStage(containerEl, misses, onRateRule);
      });
    });

    containerEl.querySelectorAll("[data-fsrs-rate]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rating = Number(btn.getAttribute("data-fsrs-rate")) || 3;
        submitRating(rating);
      });
    });

    const onKeyDown = (e) => {
      if (!containerEl.isConnected || containerEl.offsetParent === null) return;
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select" || (e.target && e.target.isContentEditable)) {
        return;
      }
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        flipCard();
      } else if (e.key === "1" || e.key === "2" || e.key === "3" || e.key === "4") {
        e.preventDefault();
        submitRating(Number(e.key));
      }
    };
    document.addEventListener("keydown", onKeyDown);
    deckKeyListeners.set(containerEl, onKeyDown);
  }

  // ---------------- 4. ANALOGOUS MICRO-DRILL BUILDER ----------------
  function extractAnsweredSet(attemptedArg) {
    const set = new Set();
    if (!attemptedArg) return set;
    if (attemptedArg instanceof Set) {
      attemptedArg.forEach((id) => set.add(String(id)));
      return set;
    }
    if (Array.isArray(attemptedArg)) {
      for (const item of attemptedArg) {
        if (typeof item === "string") set.add(item);
        else if (item && item.questionId) set.add(String(item.questionId));
      }
      return set;
    }
    if (typeof attemptedArg === "object") {
      if (Array.isArray(attemptedArg.attempts)) {
        for (const a of attemptedArg.attempts) {
          if (a && a.questionId) set.add(String(a.questionId));
        }
      }
      if (attemptedArg.attemptedIds instanceof Set) {
        attemptedArg.attemptedIds.forEach((id) => set.add(String(id)));
      }
    }
    return set;
  }

  function buildAnalogousMicroDrill(miss, allQuestions, attemptedArg) {
    if (!miss || !Array.isArray(allQuestions)) return [];

    const answeredSet = extractAnsweredSet(attemptedArg);
    const missQid = String(miss.questionId || miss.question_id || "").trim();
    const missCbQid = miss.cb_qid ? String(miss.cb_qid).trim() : "";
    const missSkill = normalizeSkillName(miss.skill || "");
    const missDomain = String(miss.domain || "").trim();

    const eligible = allQuestions.filter((q) => {
      if (!q || q.spoiler_safe === false) return false;
      if (q.source !== "official_cb") return false;
      if (q.id === missQid) return false;
      if (missCbQid && (q.cb_qid === missCbQid || q.id === `CB-${missCbQid}`)) return false;
      if (answeredSet.has(q.id)) return false;
      if (q.attempted || q.answered || q.lastAttempt || q.user_answer) return false;
      return true;
    });

    const prioritizeMedium = (list) => {
      const med = [];
      const others = [];
      for (const q of list) {
        if (String(q.difficulty || "").toLowerCase() === "medium") med.push(q);
        else others.push(q);
      }
      return [...med, ...others];
    };

    const exactSkillMatches = missSkill
      ? prioritizeMedium(eligible.filter((q) => normalizeSkillName(q.skill) === missSkill))
      : [];

    const selected = exactSkillMatches.slice(0, 3);
    if (selected.length < 3 && missDomain) {
      const selectedIds = new Set(selected.map((q) => q.id));
      const domainFallbacks = prioritizeMedium(
        eligible.filter((q) => !selectedIds.has(q.id) && String(q.domain || "").trim() === missDomain)
      );
      for (const q of domainFallbacks) {
        if (selected.length >= 3) break;
        selected.push(q);
      }
    }

    return selected;
  }

  // ---------------- 5. CANONICAL ERROR CATEGORIES & QUICK CAPTURE (PILLARS 3 & 9) ----------------
  function normalizeErrorCategoryClient(errCat, rootCause) {
    const normalizeToken = (val) =>
      String(val ?? "")
        .trim()
        .toLowerCase()
        .replace(/[\s/-]+/g, "_");

    const mapAlias = (tok) => {
      if (!tok) return null;
      if (ERROR_CATEGORY_LABELS[tok]) return tok;
      if (tok === "conceptual" || tok === "concept" || tok === "concept_gap" || tok === "desmos_missed" || tok === "desmos") {
        return "knowledge_gap";
      }
      if (tok === "misread_trap" || tok === "trap" || tok === "reading_trap" || tok === "skipped_detail") {
        return "misread";
      }
      if (tok === "threshold" || tok === "boundary" || tok === "rule_confusion" || tok === "formula_confusion") {
        return "threshold_confusion";
      }
      if (tok === "pacing_panic" || tok === "pacing" || tok === "panic" || tok === "time_trap" || tok === "rushed" || tok === "rush" || tok === "time") {
        return "timing";
      }
      if (tok === "second_guess" || tok === "secondguess" || tok === "careless" || tok === "overthink" || tok === "right_to_wrong") {
        return "bias";
      }
      return null;
    };

    return mapAlias(normalizeToken(errCat)) || mapAlias(normalizeToken(rootCause)) || "knowledge_gap";
  }

  function inferDefaultErrorCategory(sub) {
    if (sub && (sub.errorCategory || sub.error_category || sub.rootCause)) {
      return normalizeErrorCategoryClient(sub.errorCategory || sub.error_category, sub.rootCause);
    }
    if (sub && Number(sub.changedAnswers || sub.changed_answers || 0) > 0) {
      return "bias";
    }
    if (sub && (sub.isOverPace || sub.overPace || (Number(sub.timeSec || 0) > 0 && Number(sub.targetSec || 0) > 0 && Number(sub.timeSec) > Number(sub.targetSec)))) {
      return "timing";
    }
    return "knowledge_gap";
  }

  /**
   * <= 3 interaction quick error capture on wrong answers:
   * 1-click error-category pill + optional 1-line correction note + "Log & Schedule FSRS".
   */
  function renderQuickErrorCapture(containerEl, q, sub, onSaveError) {
    if (!containerEl) return;
    const question = q || {};
    const submission = sub || {};
    const qid = String(question.id || submission.questionId || "");
    let selectedCategory = inferDefaultErrorCategory(submission);
    const categories = Object.keys(ERROR_CATEGORY_LABELS);

    containerEl.innerHTML = `
      <div class="fsrs-quick-capture card" style="margin-top:10px;padding:12px 14px;border:1px solid var(--border, rgba(24, 24, 27, 0.22));border-radius:var(--radius-sm, 2px);background:var(--surface-alt, #EDE6D9);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <strong style="font-size:0.86rem;">Quick Error Log &amp; FSRS Schedule</strong>
          <span class="muted" style="font-size:0.75rem;">1 click tag &rarr; optional rule &rarr; schedule</span>
        </div>
        <div class="pill-filter-group fsrs-qec-pills" role="group" aria-label="Error category" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          ${categories
            .map(
              (cat) => `
                <button type="button"
                        class="filter-pill ${selectedCategory === cat ? "active" : ""}"
                        data-qec-cat="${esc(cat)}"
                        style="font-size:0.77rem;padding:4px 10px;">
                  ${esc(ERROR_CATEGORY_LABELS[cat])}
                </button>
              `
            )
            .join("")}
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <input type="text"
                 class="fsrs-qec-note"
                 maxlength="240"
                 aria-label="Optional 1-line correction note"
                 placeholder="1-line fixing rule or correction note (optional)..."
                 style="flex:1 1 220px;min-width:160px;padding:7px 10px;border-radius:2px;border:1px solid var(--border-strong, #18181B);background:var(--surface, #FFFDF9);color:var(--ink, #18181B);font-size:0.83rem;" />
          <button type="button" class="btn btn-primary btn-sm fsrs-qec-submit">Log &amp; Schedule FSRS</button>
        </div>
        <div class="fsrs-qec-feedback muted" style="font-size:0.76rem;margin-top:6px;"></div>
      </div>
    `;

    const pillBtns = containerEl.querySelectorAll("[data-qec-cat]");
    const noteInput = containerEl.querySelector(".fsrs-qec-note");
    const submitBtn = containerEl.querySelector(".fsrs-qec-submit");
    const feedbackEl = containerEl.querySelector(".fsrs-qec-feedback");

    pillBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedCategory = btn.getAttribute("data-qec-cat") || "knowledge_gap";
        pillBtns.forEach((other) => {
          other.classList.toggle("active", other === btn);
        });
      });
    });

    const handleSubmit = async () => {
      if (!submitBtn || submitBtn.disabled) return;
      const noteText = noteInput ? noteInput.value.trim() : "";
      submitBtn.disabled = true;
      submitBtn.textContent = "Scheduling...";
      try {
        const payload = {
          questionId: qid,
          section: question.section || submission.section || "",
          domain: question.domain || submission.domain || "",
          skill: question.skill || submission.skill || "",
          errorCategory: selectedCategory,
          error_category: selectedCategory,
          fixingRule: noteText,
          note: noteText,
          chosen: submission.chosen ?? submission.userAnswer ?? "",
          answer: question.answer ?? submission.answer ?? "",
          timeSec: Number(submission.timeSec ?? submission.time_sec ?? 0),
          q: question,
          sub: submission,
        };
        if (typeof onSaveError === "function") {
          await Promise.resolve(onSaveError(payload));
        }
        submitBtn.textContent = "Logged & scheduled";
        submitBtn.classList.remove("btn-primary");
        submitBtn.classList.add("btn-outline");
        if (feedbackEl) {
          feedbackEl.innerHTML = `<span class="badge badge-ok">FSRS-6 Scheduled</span> <span>Tagged as <strong>${esc(ERROR_CATEGORY_LABELS[selectedCategory] || selectedCategory)}</strong></span>`;
        }
      } catch (err) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Log & Schedule FSRS";
        if (feedbackEl) {
          feedbackEl.textContent = err && err.message ? err.message : "Save failed — try again.";
        }
      }
    };

    if (submitBtn) {
      submitBtn.addEventListener("click", handleSubmit);
    }
    if (noteInput) {
      noteInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleSubmit();
        }
      });
    }
  }

  /**
   * Surfaces top recurring error categories (>= 2 occurrences) with "Practice Recommended Set →" CTA.
   */
  function renderRecurringErrorRecommendations(containerEl, recurringList, onPracticeCategory) {
    if (!containerEl) return;
    const list = (Array.isArray(recurringList) ? recurringList : []).filter(Boolean);

    if (list.length === 0) {
      containerEl.innerHTML = `
        <div class="card fsrs-recurring-empty" style="padding:12px 14px;background:var(--surface-alt, #EDE6D9);border-style:dashed;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:0.88rem;">Recurring Error Recommendations</strong>
            <span class="muted" style="font-size:0.8rem;">No recurring error patterns (&ge; 2 occurrences) flagged yet.</span>
          </div>
        </div>
      `;
      return;
    }

    containerEl.innerHTML = `
      <div class="card fsrs-recurring-card" style="padding:14px 16px;">
        <div class="card-header" style="margin-bottom:10px;">
          <div>
            <h3 style="margin:0;font-size:0.95rem;">Recurring Error Recommendations</h3>
            <p class="muted" style="margin:2px 0 0;font-size:0.79rem;">Repeated mistake patterns prioritized for targeted remediation</p>
          </div>
          <span class="badge badge-warn tabular">${list.length} pattern${list.length === 1 ? "" : "s"}</span>
        </div>
        <div class="fsrs-recurring-list" style="display:flex;flex-direction:column;gap:8px;">
          ${list
            .map((item, idx) => {
              const catKey = normalizeErrorCategoryClient(
                item.error_category || item.errorCategory || item.category,
                item.root_cause || item.rootCause
              );
              const catLabel = item.label || ERROR_CATEGORY_LABELS[catKey] || catKey;
              const count = Number(item.count || item.occurrences || 0);
              const domain = item.recommended_domain || item.recommendedDomain || item.domain || "";
              const skill = normalizeSkillName(item.recommended_skill || item.recommendedSkill || item.skill || "");
              return `
                <div class="fsrs-recurring-row" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--border, rgba(24, 24, 27, 0.22));border-radius:2px;background:var(--surface-alt, #EDE6D9);">
                  <div style="display:flex;flex-direction:column;gap:4px;min-width:200px;flex:1 1 auto;">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span class="badge badge-danger tabular">${count}x</span>
                      <strong style="font-size:0.86rem;">${esc(catLabel)}</strong>
                      ${domain ? `<span class="badge badge-blue">${esc(domain)}</span>` : ""}
                      ${skill ? `<span class="badge">${esc(skill)}</span>` : ""}
                    </div>
                  </div>
                  <button type="button"
                          class="btn btn-primary btn-xs fsrs-recurring-cta"
                          data-rec-idx="${idx}">
                    Practice Recommended Set &rarr;
                  </button>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `;

    containerEl.querySelectorAll(".fsrs-recurring-cta").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-rec-idx"));
        const item = list[idx];
        if (item && typeof onPracticeCategory === "function") {
          onPracticeCategory(item);
        }
      });
    });
  }

  const fsrsUiApi = {
    ROOT_CAUSE_LABELS,
    ERROR_CATEGORY_LABELS,
    inferRootCauseClient,
    normalizeErrorCategoryClient,
    renderRootCauseBar,
    renderRuleFlashcardStage,
    buildAnalogousMicroDrill,
    previewFsrsIntervals,
    renderUnloggedTriageInbox,
    renderRootCausePareto,
    renderQuickErrorCapture,
    renderRecurringErrorRecommendations,
  };

  if (typeof window !== "undefined") {
    window.RecallithmFsrsUi = fsrsUiApi;
  } else if (typeof globalThis !== "undefined") {
    globalThis.RecallithmFsrsUi = fsrsUiApi;
  }
})();
