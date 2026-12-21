(() => {
  "use strict";

  const HIDE_CLOCK_KEY = "recallithm_hide_clock";
  const DRAWER_POS_KEY = "recallithm_drawer_pos";
  const FONT_SCALE_KEY = "recallithm_font_scale";
  const PAPER_DIM_KEY = "recallithm_paper_dim";
  const CLAUSE_XRAY_KEY = "recallithm_clause_xray";
  const ANTI_RUSH_KEY = "recallithm_anti_rush_guard";

  const MIN_ZOOM = 0.75;
  const MAX_ZOOM = 2.5;
  const ZOOM_STEP = 0.25;
  const WHEEL_ZOOM_STEP = 0.15;

  const MIN_FONT_SCALE = 0.9;
  const MAX_FONT_SCALE = 1.25;
  const DEFAULT_FONT_SCALE = 1.0;

  const DRAWER_MARGIN = 8;
  const MOBILE_BREAKPOINT = 760;

  let lightboxInitialized = false;
  let desmosCopyInitialized = false;
  let lightboxEl = null;
  let lightboxZoom = 1;
  let lightboxPanX = 0;
  let lightboxPanY = 0;
  let lightboxKeyHandler = null;
  let lightboxMoveHandler = null;
  let lightboxUpHandler = null;

  let lineReaderState = null;
  let zenEnteredNativeFullscreen = false;
  let zenListenerAttached = false;
  let shortcutsListenerAttached = false;

  const drawerRegistry = new WeakMap();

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

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = target.tagName ? target.tagName.toLowerCase() : "";
    return tag === "input" || tag === "textarea" || tag === "select" || Boolean(target.isContentEditable);
  }

  function copyTextFallback(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return copyTextFallback(text);
      }
    }
    return copyTextFallback(text);
  }

  // ---------------- 1. IMAGE LIGHTBOX (ZOOM + WHEEL + DRAG-PAN) ----------------
  function applyLightboxTransform() {
    if (!lightboxEl) return;
    const img = lightboxEl.querySelector(".op-lightbox-img");
    if (img) {
      img.style.transform = `translate(${Math.round(lightboxPanX)}px, ${Math.round(lightboxPanY)}px)`;
    }
  }

  function resetLightboxView() {
    lightboxPanX = 0;
    lightboxPanY = 0;
    applyLightboxZoom(1);
    applyLightboxTransform();
    if (lightboxEl) {
      const stage = lightboxEl.querySelector(".op-lightbox-stage");
      if (stage) {
        stage.scrollTop = 0;
        stage.scrollLeft = 0;
      }
    }
  }

  function closeLightbox() {
    if (lightboxMoveHandler) {
      window.removeEventListener("pointermove", lightboxMoveHandler);
      lightboxMoveHandler = null;
    }
    if (lightboxUpHandler) {
      window.removeEventListener("pointerup", lightboxUpHandler);
      window.removeEventListener("pointercancel", lightboxUpHandler);
      lightboxUpHandler = null;
    }
    if (lightboxKeyHandler) {
      document.removeEventListener("keydown", lightboxKeyHandler);
      lightboxKeyHandler = null;
    }
    if (lightboxEl) {
      lightboxEl.remove();
      lightboxEl = null;
    }
    lightboxZoom = 1;
    lightboxPanX = 0;
    lightboxPanY = 0;
  }

  function applyLightboxZoom(nextZoom) {
    if (!lightboxEl) return;
    lightboxZoom = Number(clamp(nextZoom, MIN_ZOOM, MAX_ZOOM).toFixed(2));
    const img = lightboxEl.querySelector(".op-lightbox-img");
    const zoomReadout = lightboxEl.querySelector(".op-lightbox-zoom");
    const zoomInBtn = lightboxEl.querySelector("[data-lb-action='zoom-in']");
    const zoomOutBtn = lightboxEl.querySelector("[data-lb-action='zoom-out']");
    if (img) {
      img.style.width = `${Math.round(lightboxZoom * 100)}%`;
    }
    if (zoomReadout) {
      zoomReadout.textContent = `${Math.round(lightboxZoom * 100)}%`;
    }
    if (zoomInBtn) zoomInBtn.disabled = lightboxZoom >= MAX_ZOOM;
    if (zoomOutBtn) zoomOutBtn.disabled = lightboxZoom <= MIN_ZOOM;
  }

  function openLightbox(src, alt) {
    if (!src) return;
    closeLightbox();

    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop op-lightbox-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", alt || "Expanded Question Image");
    backdrop.style.zIndex = "140";

    backdrop.innerHTML = `
      <div class="op-lightbox-shell" style="width:min(1040px,96vw);max-height:94vh;display:flex;flex-direction:column;background:var(--card-bg,var(--surface,#ffffff));border:1px solid var(--border,#e2e8f0);border-radius:14px;box-shadow:var(--shadow-float,0 18px 40px rgba(15,23,42,0.22));overflow:hidden;">
        <div class="op-lightbox-toolbar" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--border,#e2e8f0);background:var(--surface-alt,#f5f3ee);">
          <span class="op-lightbox-title muted" style="font-size:0.83rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(alt || "Figure Preview")}</span>
          <div class="btn-row" style="flex-wrap:nowrap;">
            <button type="button" class="btn btn-outline btn-xs" data-lb-action="zoom-out" aria-label="Zoom out">−</button>
            <span class="pill tabular op-lightbox-zoom">100%</span>
            <button type="button" class="btn btn-outline btn-xs" data-lb-action="zoom-in" aria-label="Zoom in">+</button>
            <button type="button" class="btn btn-outline btn-xs" data-lb-action="reset">Reset</button>
            <button type="button" class="btn btn-secondary btn-xs" data-lb-action="close" aria-label="Close lightbox">✕</button>
          </div>
        </div>
        <div class="op-lightbox-stage" style="overflow:auto;padding:16px;background:#ffffff;flex:1 1 auto;display:flex;align-items:flex-start;justify-content:center;cursor:grab;touch-action:none;">
          <img class="op-lightbox-img no-lightbox" draggable="false" src="${esc(src)}" alt="${esc(alt || "Figure Preview")}" style="display:block;width:100%;max-width:none;height:auto;background:#ffffff;border-radius:4px;user-select:none;cursor:grab;transform-origin:center center;" />
        </div>
      </div>
    `;

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        closeLightbox();
        return;
      }
      const btn = e.target.closest("[data-lb-action]");
      if (!btn) return;
      const action = btn.getAttribute("data-lb-action");
      if (action === "zoom-in") applyLightboxZoom(lightboxZoom + ZOOM_STEP);
      else if (action === "zoom-out") applyLightboxZoom(lightboxZoom - ZOOM_STEP);
      else if (action === "reset") {
        resetLightboxView();
      } else if (action === "close") {
        closeLightbox();
      }
    });

    const stage = backdrop.querySelector(".op-lightbox-stage");
    const img = backdrop.querySelector(".op-lightbox-img");
    let isPanning = false;
    let panStartX = 0;
    let panStartY = 0;

    if (img) {
      img.addEventListener("dragstart", (e) => e.preventDefault());
    }

    if (stage) {
      stage.addEventListener(
        "wheel",
        (e) => {
          if (!lightboxEl) return;
          e.preventDefault();
          const delta = e.deltaY < 0 ? WHEEL_ZOOM_STEP : -WHEEL_ZOOM_STEP;
          applyLightboxZoom(lightboxZoom + delta);
        },
        { passive: false }
      );

      stage.addEventListener("pointerdown", (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        isPanning = true;
        panStartX = e.clientX - lightboxPanX;
        panStartY = e.clientY - lightboxPanY;
        stage.style.cursor = "grabbing";
        if (img) img.style.cursor = "grabbing";
        e.preventDefault();
      });
    }

    lightboxMoveHandler = (e) => {
      if (!isPanning || !lightboxEl) return;
      lightboxPanX = e.clientX - panStartX;
      lightboxPanY = e.clientY - panStartY;
      applyLightboxTransform();
    };

    lightboxUpHandler = () => {
      if (!isPanning) return;
      isPanning = false;
      if (stage) stage.style.cursor = "grab";
      if (img) img.style.cursor = "grab";
    };

    window.addEventListener("pointermove", lightboxMoveHandler);
    window.addEventListener("pointerup", lightboxUpHandler);
    window.addEventListener("pointercancel", lightboxUpHandler);

    lightboxKeyHandler = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeLightbox();
      } else if (e.key === "+" || e.key === "=") {
        applyLightboxZoom(lightboxZoom + ZOOM_STEP);
      } else if (e.key === "-" || e.key === "_") {
        applyLightboxZoom(lightboxZoom - ZOOM_STEP);
      } else if (e.key === "0") {
        resetLightboxView();
      }
    };
    document.addEventListener("keydown", lightboxKeyHandler);

    document.body.appendChild(backdrop);
    lightboxEl = backdrop;
    resetLightboxView();
  }

  function initLightbox() {
    if (lightboxInitialized) return;
    lightboxInitialized = true;
    document.addEventListener("click", (e) => {
      const img = e.target && e.target.closest ? e.target.closest(".cb-pdf-img, .rm-figure img") : null;
      if (!img) return;
      if (img.classList.contains("no-lightbox") || img.closest(".no-lightbox")) return;
      const src = img.currentSrc || img.getAttribute("src");
      if (!src) return;
      openLightbox(src, img.getAttribute("alt") || "Question Figure");
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && lightboxEl) {
        e.preventDefault();
        closeLightbox();
      }
    });
  }

  // ---------------- 2. OFFICIAL DIGITAL SAT MATH REFERENCE SHEET ----------------
  function renderMathReferenceHtml() {
    const stroke = "currentColor";
    const fillSoft = "rgba(37, 99, 235, 0.08)";
    const accent = "var(--accent, var(--indigo, #3730a3))";

    const items = [
      {
        title: "Circle",
        formula: "A = πr² &nbsp;|&nbsp; C = 2πr",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Circle diagram">
            <circle cx="70" cy="50" r="36" fill="${fillSoft}" stroke="${stroke}" stroke-width="2" />
            <circle cx="70" cy="50" r="2.5" fill="${stroke}" />
            <line x1="70" y1="50" x2="106" y2="50" stroke="${accent}" stroke-width="2" />
            <text x="88" y="44" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">r</text>
          </svg>
        `,
      },
      {
        title: "Rectangle",
        formula: "A = ℓw",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Rectangle diagram">
            <rect x="22" y="24" width="90" height="52" fill="${fillSoft}" stroke="${stroke}" stroke-width="2" />
            <text x="67" y="90" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">ℓ</text>
            <text x="122" y="54" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">w</text>
          </svg>
        `,
      },
      {
        title: "Triangle",
        formula: "A = ½bh",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Triangle diagram">
            <polygon points="20,78 122,78 86,20" fill="${fillSoft}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" />
            <line x1="86" y1="20" x2="86" y2="78" stroke="${accent}" stroke-width="1.6" stroke-dasharray="4 3" />
            <polyline points="86,70 94,70 94,78" fill="none" stroke="${stroke}" stroke-width="1.3" />
            <text x="77" y="54" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="end">h</text>
            <text x="71" y="93" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">b</text>
          </svg>
        `,
      },
      {
        title: "Right Triangle",
        formula: "c² = a² + b²",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Pythagorean right triangle diagram">
            <polygon points="28,78 114,78 28,22" fill="${fillSoft}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" />
            <polyline points="28,68 38,68 38,78" fill="none" stroke="${stroke}" stroke-width="1.5" />
            <text x="18" y="54" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">a</text>
            <text x="71" y="93" font-size="13" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">b</text>
            <text x="77" y="45" font-size="13" font-style="italic" font-weight="700" fill="${accent}" text-anchor="start">c</text>
          </svg>
        `,
      },
      {
        title: "30°–60°–90° Special Right",
        formula: "x : x√3 : 2x",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="30-60-90 special right triangle diagram">
            <polygon points="24,78 122,78 24,22" fill="${fillSoft}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" />
            <polyline points="24,68 34,68 34,78" fill="none" stroke="${stroke}" stroke-width="1.4" />
            <text x="29" y="41" font-size="10.5" font-weight="700" fill="${stroke}">60°</text>
            <text x="90" y="73" font-size="10.5" font-weight="700" fill="${stroke}">30°</text>
            <text x="14" y="54" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">x</text>
            <text x="73" y="93" font-size="12" font-weight="700" fill="${stroke}" text-anchor="middle">x√3</text>
            <text x="79" y="44" font-size="12" font-weight="700" fill="${accent}" text-anchor="start">2x</text>
          </svg>
        `,
      },
      {
        title: "45°–45°–90° Special Right",
        formula: "s : s : s√2",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="45-45-90 special right triangle diagram">
            <polygon points="34,78 96,78 34,16" fill="${fillSoft}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" />
            <polyline points="34,68 44,68 44,78" fill="none" stroke="${stroke}" stroke-width="1.4" />
            <text x="38" y="34" font-size="10.5" font-weight="700" fill="${stroke}">45°</text>
            <text x="72" y="73" font-size="10.5" font-weight="700" fill="${stroke}">45°</text>
            <text x="23" y="50" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">s</text>
            <text x="65" y="93" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">s</text>
            <text x="72" y="43" font-size="12" font-weight="700" fill="${accent}" text-anchor="start">s√2</text>
          </svg>
        `,
      },
      {
        title: "Rectangular Solid",
        formula: "V = ℓwh",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Rectangular solid diagram">
            <polygon points="24,38 88,38 112,20 48,20" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />
            <rect x="24" y="38" width="64" height="44" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" />
            <polygon points="88,38 112,20 112,64 88,82" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />
            <line x1="48" y1="20" x2="48" y2="64" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6" />
            <line x1="48" y1="64" x2="24" y2="82" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6" />
            <line x1="48" y1="64" x2="112" y2="64" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6" />
            <text x="56" y="95" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">ℓ</text>
            <text x="108" y="79" font-size="12" font-style="italic" font-weight="700" fill="${stroke}">w</text>
            <text x="122" y="45" font-size="12" font-style="italic" font-weight="700" fill="${stroke}">h</text>
          </svg>
        `,
      },
      {
        title: "Cylinder",
        formula: "V = πr²h",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Cylinder diagram">
            <ellipse cx="70" cy="24" rx="32" ry="10" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" />
            <path d="M38,24 L38,76 A32,10 0 0,0 102,76 L102,24" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" />
            <path d="M38,76 A32,10 0 0,1 102,76" fill="none" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.65" />
            <circle cx="70" cy="24" r="2" fill="${stroke}" />
            <line x1="70" y1="24" x2="102" y2="24" stroke="${accent}" stroke-width="1.8" />
            <text x="86" y="19" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">r</text>
            <text x="114" y="54" font-size="12" font-style="italic" font-weight="700" fill="${stroke}">h</text>
          </svg>
        `,
      },
      {
        title: "Sphere",
        formula: "V = (4/3)πr³",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Sphere diagram">
            <circle cx="70" cy="50" r="35" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" />
            <ellipse cx="70" cy="50" rx="35" ry="11" fill="none" stroke="${stroke}" stroke-width="1.3" stroke-dasharray="4 3" />
            <circle cx="70" cy="50" r="2.5" fill="${stroke}" />
            <line x1="70" y1="50" x2="101" y2="34" stroke="${accent}" stroke-width="1.8" />
            <text x="83" y="37" font-size="12" font-style="italic" font-weight="700" fill="${stroke}">r</text>
          </svg>
        `,
      },
      {
        title: "Cone",
        formula: "V = (1/3)πr²h",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Cone diagram">
            <path d="M38,76 L70,16 L102,76" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />
            <path d="M38,76 A32,10 0 0,0 102,76" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.8" />
            <path d="M38,76 A32,10 0 0,1 102,76" fill="none" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.65" />
            <line x1="70" y1="16" x2="70" y2="76" stroke="${accent}" stroke-width="1.5" stroke-dasharray="4 3" />
            <line x1="70" y1="76" x2="102" y2="76" stroke="${accent}" stroke-width="1.6" />
            <text x="64" y="52" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="end">h</text>
            <text x="86" y="72" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">r</text>
          </svg>
        `,
      },
      {
        title: "Pyramid",
        formula: "V = (1/3)ℓwh",
        svg: `
          <svg viewBox="0 0 140 100" width="140" height="100" aria-label="Rectangular pyramid diagram">
            <polygon points="24,80 86,80 112,62 50,62" fill="${fillSoft}" stroke="${stroke}" stroke-width="1.3" stroke-dasharray="3 3" />
            <polyline points="24,80 86,80 112,62" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />
            <line x1="68" y1="16" x2="24" y2="80" stroke="${stroke}" stroke-width="1.8" />
            <line x1="68" y1="16" x2="86" y2="80" stroke="${stroke}" stroke-width="1.8" />
            <line x1="68" y1="16" x2="112" y2="62" stroke="${stroke}" stroke-width="1.8" />
            <line x1="68" y1="16" x2="50" y2="62" stroke="${stroke}" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.6" />
            <line x1="68" y1="16" x2="68" y2="71" stroke="${accent}" stroke-width="1.5" stroke-dasharray="4 3" />
            <text x="63" y="50" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="end">h</text>
            <text x="55" y="94" font-size="12" font-style="italic" font-weight="700" fill="${stroke}" text-anchor="middle">ℓ</text>
            <text x="104" y="80" font-size="12" font-style="italic" font-weight="700" fill="${stroke}">w</text>
          </svg>
        `,
      },
    ];

    const cardsHtml = items
      .map(
        (item) => `
          <div class="math-ref-item card" style="margin:0;padding:12px;display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;">
            <div style="font-size:0.78rem;font-weight:700;color:var(--ink-muted);text-transform:uppercase;letter-spacing:0.04em;">${esc(item.title)}</div>
            <div class="math-ref-svg" style="color:var(--ink,#0f172a);">${item.svg}</div>
            <div class="tabular" style="font-size:0.9rem;font-weight:700;">${item.formula}</div>
          </div>
        `
      )
      .join("");

    return `
      <div class="math-ref-sheet">
        <div class="math-ref-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(165px,1fr));gap:10px;">
          ${cardsHtml}
        </div>
        <div class="math-ref-facts card" style="margin:12px 0 0;padding:12px 14px;background:var(--surface-alt,#f5f3ee);">
          <ul style="margin:0;padding-left:18px;font-size:0.86rem;line-height:1.6;">
            <li>The number of degrees of arc in a circle is <strong>360°</strong>.</li>
            <li>The number of radians of arc in a circle is <strong>2π radians</strong>.</li>
            <li>The sum of the measures in degrees of the angles of a triangle is <strong>180°</strong>.</li>
          </ul>
        </div>
      </div>
    `;
  }

  // ---------------- 3. COPYABLE DESMOS RECIPES ----------------
  function initDesmosCopyDelegation() {
    if (desmosCopyInitialized) return;
    desmosCopyInitialized = true;
    document.addEventListener("click", async (e) => {
      const btn = e.target && e.target.closest ? e.target.closest("[data-desmos-copy]") : null;
      if (!btn) return;
      const expr = btn.getAttribute("data-desmos-copy") || "";
      if (!expr) return;
      const ok = await copyToClipboard(expr);
      const prev = btn.dataset.origLabel || btn.textContent;
      btn.dataset.origLabel = prev;
      btn.textContent = ok ? "Copied ✓" : "Copy failed";
      btn.classList.add("copied");
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => {
        btn.textContent = btn.dataset.origLabel || "Copy";
        btn.classList.remove("copied");
      }, 1400);
    });
  }

  function renderDesmosRecipesHtml() {
    initDesmosCopyDelegation();
    const recipes = [
      {
        label: "1-Var Regression Solve",
        expr: "LHS(x_1) ~ RHS(x_1)",
        note: "Direct solve without graphing intersections; use x_1 (never x).",
      },
      {
        label: "Linear Rate Word Problem",
        expr: "b + rate(t) ~ final",
        note: "Zero mental decimals: solve for initial b, rate, or time t.",
      },
      {
        label: "Line from 2 Table Points",
        expr: "y_1 ~ m x_1 + b",
        note: "Press Ctrl+Alt+T for a table, enter 2 points, read m and b.",
      },
      {
        label: "Quadratic / Parabola Fit",
        expr: "y_1 ~ a x_1^2 + b x_1 + c",
        note: "Enter 3 points (or vertex + 2) in Table to recover a, b, c.",
      },
      {
        label: "Integer List / Pattern Probe",
        expr: "x_1 = [1...10]",
        note: "Generate 1..10 list to test divisibility, sequences, or mean/median.",
      },
      {
        label: "2x2 System Regression",
        expr: "[eq1, eq2] ~ [rhs1, rhs2]",
        note: "Simultaneously solves two equations with parameters a, b, c.",
      },
    ];

    return `
      <div class="desmos-recipes-list" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px;">
        ${recipes
          .map(
            (r) => `
              <div class="desmos-recipe-card" style="border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:10px 12px;background:var(--surface-alt,#f5f3ee);display:flex;flex-direction:column;gap:6px;justify-content:space-between;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong style="font-size:0.8rem;">${esc(r.label)}</strong>
                  <button type="button" class="btn btn-outline btn-xs desmos-copy-btn" data-desmos-copy="${esc(r.expr)}">Copy</button>
                </div>
                <code style="display:block;font-size:0.83rem;padding:5px 8px;background:var(--card-bg,var(--surface,#ffffff));overflow-x:auto;">${esc(r.expr)}</code>
                <span class="muted" style="font-size:0.76rem;line-height:1.35;">${esc(r.note)}</span>
              </div>
            `
          )
          .join("")}
      </div>
    `;
  }

  // ---------------- 4. LINE READER APERTURE ----------------
  function getDefaultLineReaderContainer() {
    return (
      document.querySelector(".bb-passage-pane:not(.hidden)") ||
      document.querySelector(".bb-passage-pane") ||
      document.querySelector(".passage-body")
    );
  }

  function updateLineReaderGeometry() {
    if (!lineReaderState) return;
    const { container, layer, viewport, topMask, band, bottomMask, handle, bandHeight } = lineReaderState;
    if (!container.isConnected || !layer.isConnected) {
      disableLineReader();
      return;
    }
    const hostHeight = Math.max(160, container.clientHeight || 420);
    viewport.style.height = `${hostHeight}px`;
    const maxTop = Math.max(0, hostHeight - bandHeight);
    lineReaderState.top = clamp(lineReaderState.top, 0, maxTop);
    const y = Math.round(lineReaderState.top);

    topMask.style.height = `${y}px`;
    band.style.top = `${y}px`;
    band.style.height = `${bandHeight}px`;
    bottomMask.style.top = `${y + bandHeight}px`;
    handle.style.top = `${y + Math.round(bandHeight / 2)}px`;
  }

  function moveLineReader(deltaPx) {
    if (!lineReaderState) return false;
    const delta = Number(deltaPx) || 0;
    lineReaderState.top += delta;
    updateLineReaderGeometry();
    return true;
  }

  function disableLineReader() {
    if (!lineReaderState) return false;
    const st = lineReaderState;
    lineReaderState = null;

    if (st.layer && st.layer.parentNode) {
      st.layer.remove();
    }
    if (st.setRelative && st.container) {
      st.container.style.position = st.prevPosition || "";
    }
    if (st.container) {
      st.container.classList.remove("line-reader-active");
    }
    if (st.onKeyDown) document.removeEventListener("keydown", st.onKeyDown);
    if (st.onPointerMove) window.removeEventListener("pointermove", st.onPointerMove);
    if (st.onPointerUp) window.removeEventListener("pointerup", st.onPointerUp);
    if (st.onResize) window.removeEventListener("resize", st.onResize);
    return false;
  }

  function toggleLineReader(containerEl) {
    const target = containerEl || getDefaultLineReaderContainer();
    if (!target) return false;

    if (lineReaderState && lineReaderState.container === target && lineReaderState.layer.isConnected) {
      return disableLineReader();
    }
    if (lineReaderState) {
      disableLineReader();
    }

    const computedPos = window.getComputedStyle ? window.getComputedStyle(target).position : target.style.position;
    const prevPosition = target.style.position;
    let setRelative = false;
    if (!computedPos || computedPos === "static") {
      target.style.position = "relative";
      setRelative = true;
    }
    target.classList.add("line-reader-active");

    const layer = document.createElement("div");
    layer.className = "line-reader-layer";
    layer.style.cssText =
      "position:sticky;top:0;left:0;width:100%;height:0;margin:0;padding:0;overflow:visible;z-index:18;pointer-events:none;order:-1;";

    const viewport = document.createElement("div");
    viewport.className = "line-reader-viewport";
    viewport.style.cssText = "position:relative;width:100%;height:360px;overflow:hidden;pointer-events:none;border-radius:10px;";

    const topMask = document.createElement("div");
    topMask.className = "line-reader-mask line-reader-mask-top";
    topMask.style.cssText =
      "position:absolute;top:0;left:0;right:0;height:80px;background:rgba(15,23,42,0.34);pointer-events:none;transition:background 0.15s ease;";

    const band = document.createElement("div");
    band.className = "line-reader-band";
    band.style.cssText =
      "position:absolute;left:0;right:0;height:78px;border-top:2px solid var(--accent,var(--indigo,#3730a3));border-bottom:2px solid var(--accent,var(--indigo,#3730a3));background:transparent;pointer-events:none;";

    const bottomMask = document.createElement("div");
    bottomMask.className = "line-reader-mask line-reader-mask-bottom";
    bottomMask.style.cssText =
      "position:absolute;left:0;right:0;bottom:0;background:rgba(15,23,42,0.34);pointer-events:none;";

    const handle = document.createElement("div");
    handle.className = "line-reader-handle";
    handle.setAttribute("role", "slider");
    handle.setAttribute("aria-label", "Line Reader focus band (drag or use Up/Down arrows)");
    handle.style.cssText =
      "position:absolute;right:8px;transform:translateY(-50%);pointer-events:auto;cursor:ns-resize;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;background:var(--card-bg,var(--surface,#ffffff));border:1px solid var(--border-strong,#cbd5e1);box-shadow:0 2px 8px rgba(15,23,42,0.18);font-size:0.72rem;font-weight:700;color:var(--ink,#0f172a);user-select:none;touch-action:none;";
    handle.innerHTML = `
      <button type="button" class="btn btn-ghost btn-xs" data-lr-step="-28" style="padding:1px 4px;line-height:1;" title="Move up">▲</button>
      <span style="letter-spacing:0.04em;">☰</span>
      <button type="button" class="btn btn-ghost btn-xs" data-lr-step="28" style="padding:1px 4px;line-height:1;" title="Move down">▼</button>
      <button type="button" class="btn btn-ghost btn-xs" data-lr-close="1" style="padding:1px 4px;line-height:1;" title="Close line reader">✕</button>
    `;

    viewport.appendChild(topMask);
    viewport.appendChild(band);
    viewport.appendChild(bottomMask);
    viewport.appendChild(handle);
    layer.appendChild(viewport);
    target.insertBefore(layer, target.firstChild);

    let dragging = false;
    let dragStartY = 0;
    let dragStartTop = 0;

    handle.addEventListener("click", (e) => {
      const stepBtn = e.target.closest("[data-lr-step]");
      if (stepBtn) {
        e.stopPropagation();
        moveLineReader(Number(stepBtn.getAttribute("data-lr-step")) || 0);
        return;
      }
      if (e.target.closest("[data-lr-close]")) {
        e.stopPropagation();
        disableLineReader();
      }
    });

    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      dragging = true;
      dragStartY = e.clientY;
      dragStartTop = lineReaderState ? lineReaderState.top : 0;
      handle.style.cursor = "grabbing";
      e.preventDefault();
    });

    const onPointerMove = (e) => {
      if (!dragging || !lineReaderState) return;
      lineReaderState.top = dragStartTop + (e.clientY - dragStartY);
      updateLineReaderGeometry();
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      handle.style.cursor = "ns-resize";
    };

    const onKeyDown = (e) => {
      if (!lineReaderState) return;
      if (isEditableTarget(e.target)) return;
      if (e.key === "ArrowUp") {
        e.preventDefault();
        moveLineReader(-26);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveLineReader(26);
      } else if (e.key === "Escape") {
        disableLineReader();
      }
    };

    const onResize = () => updateLineReaderGeometry();

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);

    lineReaderState = {
      container: target,
      layer,
      viewport,
      topMask,
      band,
      bottomMask,
      handle,
      top: Math.max(40, Math.round((target.clientHeight || 360) * 0.25)),
      bandHeight: 78,
      setRelative,
      prevPosition,
      onPointerMove,
      onPointerUp,
      onKeyDown,
      onResize,
    };

    updateLineReaderGeometry();
    return true;
  }

  // ---------------- 5. ZEN MODE & HIDE CLOCK PERSISTENCE ----------------
  function ensureZenListener() {
    if (zenListenerAttached) return;
    zenListenerAttached = true;
    document.addEventListener("fullscreenchange", () => {
      if (!document.fullscreenElement && zenEnteredNativeFullscreen) {
        zenEnteredNativeFullscreen = false;
        document.body.classList.remove("zen-mode");
      }
    });
  }

  function isZenMode() {
    return document.body.classList.contains("zen-mode") || Boolean(document.fullscreenElement);
  }

  function toggleZenMode() {
    ensureZenListener();
    const active = isZenMode();
    if (!active) {
      document.body.classList.add("zen-mode");
      const el = document.documentElement;
      if (el && typeof el.requestFullscreen === "function") {
        try {
          const p = el.requestFullscreen();
          if (p && typeof p.then === "function") {
            p.then(() => {
              zenEnteredNativeFullscreen = true;
            }).catch(() => {
              zenEnteredNativeFullscreen = false;
            });
          } else {
            zenEnteredNativeFullscreen = true;
          }
        } catch {
          zenEnteredNativeFullscreen = false;
        }
      }
      return true;
    }

    document.body.classList.remove("zen-mode");
    zenEnteredNativeFullscreen = false;
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      try {
        const p = document.exitFullscreen();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch {
        // Safe fallback when fullscreen exit throws
      }
    }
    return false;
  }

  function getSavedHideClock() {
    try {
      const val = localStorage.getItem(HIDE_CLOCK_KEY);
      return val === "1" || val === "true";
    } catch {
      return false;
    }
  }

  function setSavedHideClock(bool) {
    const next = Boolean(bool);
    try {
      localStorage.setItem(HIDE_CLOCK_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage quota / private mode failures
    }
    return next;
  }

  // ---------------- 6. DRAGGABLE CALCULATOR / TOOLS DRAWER ----------------
  function isMobileViewport() {
    return typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT;
  }

  function clearDrawerInlinePos(drawerEl) {
    if (!drawerEl) return;
    drawerEl.style.left = "";
    drawerEl.style.top = "";
    drawerEl.style.right = "";
    drawerEl.style.bottom = "";
    drawerEl.style.transform = "";
  }

  function readSavedDrawerPos(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const left = Number(parsed.left);
      const top = Number(parsed.top);
      if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
      return { left, top };
    } catch {
      return null;
    }
  }

  function saveDrawerPos(key, left, top) {
    try {
      localStorage.setItem(key, JSON.stringify({ left: Math.round(left), top: Math.round(top) }));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }

  function resetDrawerPosition(drawerEl, storageKey = DRAWER_POS_KEY) {
    const key = storageKey || DRAWER_POS_KEY;
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage failures
    }
    clearDrawerInlinePos(drawerEl);
    return true;
  }

  function initDraggableDrawer(drawerEl, handleEl, storageKey = DRAWER_POS_KEY) {
    if (!drawerEl) return false;
    const handle = handleEl || drawerEl.querySelector(".desmos-header") || drawerEl;
    const key = storageKey || DRAWER_POS_KEY;

    const prev = drawerRegistry.get(drawerEl);
    if (prev && typeof prev.cleanup === "function") {
      prev.cleanup();
    }

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let lastLeft = 0;
    let lastTop = 0;
    let prevUserSelect = "";
    let wasHidden = drawerEl.classList.contains("hidden");

    const applyClampedPos = (rawLeft, rawTop) => {
      if (isMobileViewport()) {
        clearDrawerInlinePos(drawerEl);
        return null;
      }
      const rect = drawerEl.getBoundingClientRect();
      const width = drawerEl.offsetWidth || rect.width;
      const height = drawerEl.offsetHeight || rect.height;
      if (width <= 0 || height <= 0) return null;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const maxLeft = Math.max(DRAWER_MARGIN, vw - width - DRAWER_MARGIN);
      const maxTop = Math.max(DRAWER_MARGIN, vh - height - DRAWER_MARGIN);
      const left = Math.round(clamp(rawLeft, DRAWER_MARGIN, maxLeft));
      const top = Math.round(clamp(rawTop, DRAWER_MARGIN, maxTop));

      drawerEl.style.left = `${left}px`;
      drawerEl.style.top = `${top}px`;
      drawerEl.style.right = "auto";
      drawerEl.style.bottom = "auto";
      drawerEl.style.transform = "none";
      lastLeft = left;
      lastTop = top;
      return { left, top };
    };

    const restoreSavedPos = () => {
      if (isMobileViewport()) {
        clearDrawerInlinePos(drawerEl);
        return false;
      }
      if (drawerEl.classList.contains("hidden")) return false;
      const saved = readSavedDrawerPos(key);
      if (!saved) return false;

      const rect = drawerEl.getBoundingClientRect();
      const width = drawerEl.offsetWidth || rect.width;
      const height = drawerEl.offsetHeight || rect.height;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      // Only restore if the drawer can fit cleanly within viewport bounds
      if (width + DRAWER_MARGIN * 2 > vw || height + DRAWER_MARGIN * 2 > vh) {
        return false;
      }
      return Boolean(applyClampedPos(saved.left, saved.top));
    };

    const updateHandleStyle = () => {
      if (isMobileViewport()) {
        handle.style.cursor = "";
        handle.style.touchAction = "";
      } else {
        handle.style.cursor = dragging ? "grabbing" : "grab";
        handle.style.touchAction = "none";
      }
    };

    const onPointerDown = (e) => {
      if (isMobileViewport()) return;
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest("button, input, select, textarea, a, label")) {
        return;
      }
      const rect = drawerEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      const applied = applyClampedPos(startLeft, startTop);
      if (applied) {
        startLeft = applied.left;
        startTop = applied.top;
      }
      dragging = true;
      prevUserSelect = document.body ? document.body.style.userSelect : "";
      if (document.body) document.body.style.userSelect = "none";
      updateHandleStyle();
      e.preventDefault();
    };

    const onPointerMove = (e) => {
      if (!dragging) return;
      applyClampedPos(startLeft + (e.clientX - startX), startTop + (e.clientY - startY));
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      if (document.body) document.body.style.userSelect = prevUserSelect;
      updateHandleStyle();
      saveDrawerPos(key, lastLeft, lastTop);
    };

    const onResize = () => {
      updateHandleStyle();
      if (isMobileViewport()) {
        clearDrawerInlinePos(drawerEl);
        return;
      }
      if (drawerEl.classList.contains("hidden")) return;
      if (drawerEl.style.left || drawerEl.style.top) {
        const rect = drawerEl.getBoundingClientRect();
        const applied = applyClampedPos(rect.left, rect.top);
        if (applied) saveDrawerPos(key, applied.left, applied.top);
      } else {
        restoreSavedPos();
      }
    };

    let observer = null;
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver(() => {
        const isHidden = drawerEl.classList.contains("hidden");
        if (wasHidden && !isHidden) {
          requestAnimationFrame(() => {
            restoreSavedPos();
            updateHandleStyle();
          });
        }
        wasHidden = isHidden;
      });
      observer.observe(drawerEl, { attributes: true, attributeFilter: ["class", "style"] });
    }

    handle.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("resize", onResize);

    updateHandleStyle();
    if (!wasHidden) {
      restoreSavedPos();
    }

    drawerRegistry.set(drawerEl, {
      cleanup: () => {
        handle.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        window.removeEventListener("resize", onResize);
        if (observer) observer.disconnect();
      },
    });
    return true;
  }

  // ---------------- 7. FOCUS FONT SCALE & PAPER DIMMING ----------------
  function normalizeFontScale(raw) {
    if (raw === null || raw === undefined || raw === "") return DEFAULT_FONT_SCALE;
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_FONT_SCALE;
    return Number(clamp(n, MIN_FONT_SCALE, MAX_FONT_SCALE).toFixed(2));
  }

  function applyFontScaleToDom(scale) {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.style.setProperty("--focus-font-scale", String(scale));
    }
  }

  function getSavedFontScale() {
    try {
      return normalizeFontScale(localStorage.getItem(FONT_SCALE_KEY));
    } catch {
      return DEFAULT_FONT_SCALE;
    }
  }

  function setSavedFontScale(scale) {
    const next = normalizeFontScale(scale);
    try {
      localStorage.setItem(FONT_SCALE_KEY, String(next));
    } catch {
      // Ignore storage quota / private mode failures
    }
    applyFontScaleToDom(next);
    return next;
  }

  function getSavedPaperDim() {
    try {
      const val = localStorage.getItem(PAPER_DIM_KEY);
      return val === "1" || val === "true";
    } catch {
      return false;
    }
  }

  function applyPaperDimToDom(bool) {
    if (typeof document !== "undefined" && document.body) {
      document.body.classList.toggle("paper-dim", Boolean(bool));
    }
  }

  function setSavedPaperDim(bool) {
    const next = Boolean(bool);
    try {
      localStorage.setItem(PAPER_DIM_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage quota / private mode failures
    }
    applyPaperDimToDom(next);
    return next;
  }

  // ---------------- 8. KEYBOARD SHORTCUTS HELP MODAL (?) ----------------
  function ensureShortcutsModal() {
    let modal = document.getElementById("recallithm-shortcuts-modal");
    if (modal) return modal;

    const shortcuts = [
      { keys: "← / →", desc: "Prev / Next question" },
      { keys: "A–D", desc: "Select answer choice" },
      { keys: "M", desc: "Mark for Review" },
      { keys: "N", desc: "Toggle Question Note" },
      { keys: "E", desc: "Choice Eliminator mode" },
      { keys: "G", desc: "Bottom Question Palette" },
      { keys: "H", desc: "Hide / Show Clock" },
      { keys: "F", desc: "Zen Fullscreen mode" },
      { keys: "X", desc: "Clause X-Ray" },
      { keys: "Ctrl+K / ⌘K", desc: "Command Palette" },
      { keys: "1–4", desc: "Rate FSRS Cold Re-Solve" },
      { keys: "Space", desc: "Flip Rule flashcard" },
      { keys: "Esc", desc: "Close popovers / lightbox" },
      { keys: "?", desc: "Toggle shortcuts help" },
    ];

    modal = document.createElement("div");
    modal.id = "recallithm-shortcuts-modal";
    modal.className = "shortcuts-modal-backdrop hidden";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "recallithm-shortcuts-title");
    modal.style.cssText =
      "position:fixed;inset:0;background:rgba(15,23,42,0.56);backdrop-filter:blur(4px);z-index:135;display:grid;place-items:center;padding:16px;";

    modal.innerHTML = `
      <div class="shortcuts-modal-card modal-card" style="width:min(560px,95vw);max-height:88vh;overflow-y:auto;background:var(--surface,#ffffff);border:1px solid var(--border,#e2e8f0);border-radius:var(--radius,14px);padding:20px;box-shadow:var(--shadow-float,0 18px 40px rgba(15,23,42,0.22));">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;">
          <div>
            <h3 id="recallithm-shortcuts-title" style="margin:0;font-size:1.05rem;">Keyboard Shortcuts</h3>
            <p class="muted" style="margin:2px 0 0;font-size:0.82rem;">Focus Mode, FSRS review, and navigation controls</p>
          </div>
          <button type="button" class="btn btn-outline btn-xs" data-shortcuts-close="1" aria-label="Close shortcuts help">✕</button>
        </div>
        <div class="shortcuts-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;">
          ${shortcuts
            .map(
              (s) => `
                <div class="shortcut-row" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--border,#e2e8f0);border-radius:9px;background:var(--surface-alt,#f5f3ee);font-size:0.84rem;">
                  <span>${esc(s.desc)}</span>
                  <kbd class="tabular" style="padding:2px 7px;border-radius:6px;border:1px solid var(--border-strong,#cbd5e1);background:var(--surface,#ffffff);font-size:0.78rem;font-weight:700;white-space:nowrap;">${esc(s.keys)}</kbd>
                </div>
              `
            )
            .join("")}
        </div>
      </div>
    `;

    modal.addEventListener("click", (e) => {
      if (e.target === modal || (e.target.closest && e.target.closest("[data-shortcuts-close]"))) {
        toggleShortcutsModal(false);
      }
    });

    document.body.appendChild(modal);
    return modal;
  }

  function toggleShortcutsModal(forceOpen) {
    if (typeof document === "undefined" || !document.body) return false;
    const modal = ensureShortcutsModal();
    const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : modal.classList.contains("hidden");
    modal.classList.toggle("hidden", !shouldOpen);
    return shouldOpen;
  }

  function initPreferencesAndShortcuts() {
    applyFontScaleToDom(getSavedFontScale());
    if (typeof document !== "undefined") {
      if (document.body) {
        applyPaperDimToDom(getSavedPaperDim());
      } else {
        document.addEventListener("DOMContentLoaded", () => {
          applyPaperDimToDom(getSavedPaperDim());
        });
      }

      if (!shortcutsListenerAttached) {
        shortcutsListenerAttached = true;
        document.addEventListener("keydown", (e) => {
          const modal = document.getElementById("recallithm-shortcuts-modal");
          if (e.key === "Escape" && modal && !modal.classList.contains("hidden")) {
            e.preventDefault();
            toggleShortcutsModal(false);
            return;
          }
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (isEditableTarget(e.target)) return;
          if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
            e.preventDefault();
            toggleShortcutsModal();
          }
        });
      }
    }
  }

  initPreferencesAndShortcuts();

  // ---------------- 9. PER-QUESTION NOTE / SCRATCH WIDGET (PILLAR 5) ----------------
  const noteWidgetTimers = new WeakMap();

  /**
   * Renders a compact per-question scratch/note drawer with live local-save indicator
   * and `N` keyboard shortcut hint.
   * Calls `onSaveNote(questionId, noteText)` on input debounce / blur / clear.
   */
  function renderPerQuestionNoteWidget(containerEl, questionId, initialNote = "", onSaveNote) {
    if (!containerEl) return null;
    const qid = String(questionId || "").trim();
    const startNote = String(initialNote ?? "");
    const existingTimer = noteWidgetTimers.get(containerEl);
    if (existingTimer) {
      clearTimeout(existingTimer);
      noteWidgetTimers.delete(containerEl);
    }

    containerEl.innerHTML = `
      <div class="op-note-drawer card" data-note-qid="${esc(qid)}" style="margin:8px 0 0;padding:10px 12px;border:1px solid var(--border,#e2e8f0);border-radius:var(--radius-sm,10px);background:var(--surface-alt,#f5f3ee);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:0.82rem;">Scratch Note</strong>
            ${qid ? `<span class="badge tabular" style="font-size:0.7rem;">${esc(qid)}</span>` : ""}
            <span class="muted" style="font-size:0.74rem;" title="Press N to toggle note drawer">Shortcut <kbd style="padding:1px 5px;border-radius:4px;border:1px solid var(--border-strong,#cbd5e1);background:var(--surface,#ffffff);font-size:0.7rem;font-weight:700;">N</kbd></span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="op-note-status pill tabular" style="font-size:0.72rem;padding:2px 8px;background:var(--emerald-soft,#ecfdf5);color:var(--emerald-ink,#065f46);border-color:rgba(16,185,129,0.35);">Saved locally</span>
            <button type="button" class="btn btn-ghost btn-xs" data-note-clear="1" title="Clear note">Clear</button>
            <button type="button" class="btn btn-outline btn-xs" data-note-collapse="1" aria-expanded="true">Hide</button>
          </div>
        </div>
        <div class="op-note-body">
          <textarea class="op-note-textarea"
                    rows="3"
                    aria-label="Per-question scratch note"
                    placeholder="Jot down key constraint, elimination clue, or rule to remember..."
                    style="width:100%;resize:vertical;min-height:64px;padding:8px 10px;border-radius:8px;border:1px solid var(--border-strong,#cbd5e1);background:var(--surface,#ffffff);color:var(--ink,#0f172a);font-family:inherit;font-size:0.84rem;line-height:1.45;">${esc(startNote)}</textarea>
        </div>
      </div>
    `;

    const textarea = containerEl.querySelector(".op-note-textarea");
    const statusEl = containerEl.querySelector(".op-note-status");
    const clearBtn = containerEl.querySelector("[data-note-clear]");
    const collapseBtn = containerEl.querySelector("[data-note-collapse]");
    const bodyEl = containerEl.querySelector(".op-note-body");

    let lastSaved = startNote;

    const setStatus = (text, tone) => {
      if (!statusEl) return;
      statusEl.textContent = text;
      if (tone === "saving") {
        statusEl.style.background = "var(--amber-soft,#fffbeb)";
        statusEl.style.color = "var(--amber-ink,#92400e)";
        statusEl.style.borderColor = "rgba(245,158,11,0.35)";
      } else {
        statusEl.style.background = "var(--emerald-soft,#ecfdf5)";
        statusEl.style.color = "var(--emerald-ink,#065f46)";
        statusEl.style.borderColor = "rgba(16,185,129,0.35)";
      }
    };

    const persistNote = async (val) => {
      if (val === lastSaved) {
        setStatus("Saved locally", "saved");
        return;
      }
      setStatus("Saving...", "saving");
      try {
        if (typeof onSaveNote === "function") {
          await Promise.resolve(onSaveNote(qid, val));
        } else if (
          typeof window !== "undefined" &&
          window.RecallithmOfflineDb &&
          typeof window.RecallithmOfflineDb.saveToolState === "function" &&
          qid
        ) {
          await window.RecallithmOfflineDb.saveToolState(qid, { note: val });
        }
        lastSaved = val;
        setStatus("Saved locally", "saved");
      } catch {
        setStatus("Saved locally", "saved");
      }
    };

    if (textarea) {
      textarea.addEventListener("input", () => {
        const val = textarea.value;
        setStatus("Saving...", "saving");
        const prevT = noteWidgetTimers.get(containerEl);
        if (prevT) clearTimeout(prevT);
        const t = setTimeout(() => {
          noteWidgetTimers.delete(containerEl);
          persistNote(textarea.value);
        }, 250);
        noteWidgetTimers.set(containerEl, t);
      });

      textarea.addEventListener("blur", () => {
        const prevT = noteWidgetTimers.get(containerEl);
        if (prevT) {
          clearTimeout(prevT);
          noteWidgetTimers.delete(containerEl);
        }
        persistNote(textarea.value);
      });
    }

    if (clearBtn && textarea) {
      clearBtn.addEventListener("click", () => {
        textarea.value = "";
        const prevT = noteWidgetTimers.get(containerEl);
        if (prevT) {
          clearTimeout(prevT);
          noteWidgetTimers.delete(containerEl);
        }
        persistNote("");
        textarea.focus();
      });
    }

    if (collapseBtn && bodyEl) {
      collapseBtn.addEventListener("click", () => {
        const hidden = bodyEl.classList.toggle("hidden");
        collapseBtn.setAttribute("aria-expanded", hidden ? "false" : "true");
        collapseBtn.textContent = hidden ? "Show" : "Hide";
        if (!hidden && textarea) {
          textarea.focus();
        }
      });
    }

    return {
      focus: () => textarea && textarea.focus(),
      getValue: () => (textarea ? textarea.value : startNote),
    };
  }

  // ---------------- 10. CLAUSE & VERB X-RAY + ANTI-RUSH GUARD ----------------
  const XRAY_SUBORDINATOR_WORDS = "Because|Although|Since|While|Whereas|Unless|Though";
  const XRAY_TRANSITION_WORDS = "however|therefore|consequently|moreover|furthermore|nevertheless|instead|then";
  const XRAY_TOKEN_RE = new RegExp(
    `\\b(${XRAY_SUBORDINATOR_WORDS})\\b|\\b(${XRAY_TRANSITION_WORDS})\\b|([,;:\\u2014]|\\.(?!\\d))`,
    "gi"
  );

  function getSavedClauseXray() {
    try {
      const val = localStorage.getItem(CLAUSE_XRAY_KEY);
      return val === "1" || val === "true";
    } catch {
      return false;
    }
  }

  function setSavedClauseXray(bool) {
    const next = Boolean(bool);
    try {
      localStorage.setItem(CLAUSE_XRAY_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage quota / private mode failures
    }
    return next;
  }

  function shouldSkipXrayElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toUpperCase() : "";
    if (
      tag === "CODE" ||
      tag === "PRE" ||
      tag === "SCRIPT" ||
      tag === "STYLE" ||
      tag === "TEXTAREA" ||
      tag === "INPUT" ||
      tag === "SELECT"
    ) {
      return true;
    }
    const cls = el.classList;
    if (!cls) return false;
    if (cls.contains("katex")) return true;
    if (tag === "MARK" && cls.contains("bb-highlight")) return true;
    for (let i = 0; i < cls.length; i += 1) {
      if (String(cls[i]).startsWith("xray-")) return true;
    }
    return false;
  }

  function unwrapClauseXray(containerEl) {
    if (!containerEl || typeof containerEl.querySelectorAll !== "function") return;
    const doc = containerEl.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    const spans = containerEl.querySelectorAll("span.xray-punct, span.xray-sub, span.xray-trans");
    const parents = new Set();
    spans.forEach((span) => {
      const parent = span.parentNode;
      if (!parent) return;
      parents.add(parent);
      parent.replaceChild(doc.createTextNode(span.textContent || ""), span);
    });
    parents.forEach((parent) => {
      if (typeof parent.normalize === "function") {
        parent.normalize();
      }
    });
  }

  function collectXrayTextNodes(rootEl, out) {
    if (!rootEl || !rootEl.childNodes) return;
    for (let i = 0; i < rootEl.childNodes.length; i += 1) {
      const child = rootEl.childNodes[i];
      if (child.nodeType === 3) {
        if (child.nodeValue) out.push(child);
      } else if (child.nodeType === 1) {
        if (!shouldSkipXrayElement(child)) {
          collectXrayTextNodes(child, out);
        }
      }
    }
  }

  function applyClauseXray(containerEl, enabled) {
    if (!containerEl || typeof containerEl.querySelectorAll !== "function") return false;
    unwrapClauseXray(containerEl);
    if (!enabled) return false;

    const doc = containerEl.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc) return false;

    const textNodes = [];
    collectXrayTextNodes(containerEl, textNodes);

    for (let i = 0; i < textNodes.length; i += 1) {
      const textNode = textNodes[i];
      const text = textNode.nodeValue || "";
      if (!text) continue;
      XRAY_TOKEN_RE.lastIndex = 0;
      let match = XRAY_TOKEN_RE.exec(text);
      if (!match) continue;

      const frag = doc.createDocumentFragment();
      let lastIdx = 0;
      while (match !== null) {
        if (match.index > lastIdx) {
          frag.appendChild(doc.createTextNode(text.slice(lastIdx, match.index)));
        }
        const span = doc.createElement("span");
        if (match[1] !== undefined) {
          span.className = "xray-sub";
        } else if (match[2] !== undefined) {
          span.className = "xray-trans";
        } else {
          span.className = "xray-punct";
        }
        span.textContent = match[0];
        frag.appendChild(span);
        lastIdx = XRAY_TOKEN_RE.lastIndex;
        match = XRAY_TOKEN_RE.exec(text);
      }
      if (lastIdx < text.length) {
        frag.appendChild(doc.createTextNode(text.slice(lastIdx)));
      }
      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }
    return true;
  }

  function getSavedAntiRushGuard() {
    try {
      const val = localStorage.getItem(ANTI_RUSH_KEY);
      if (val === null || val === undefined || val === "") return true;
      return val === "1" || val === "true";
    } catch {
      return true;
    }
  }

  function setSavedAntiRushGuard(bool) {
    const next = Boolean(bool);
    try {
      localStorage.setItem(ANTI_RUSH_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage quota / private mode failures
    }
    return next;
  }

  function isFastRushSubmit(elapsedSec, mode, guardEnabled = getSavedAntiRushGuard()) {
    if (!guardEnabled) return false;
    if (mode !== "drill" && mode !== "cold_resolve") return false;
    if (elapsedSec === null || elapsedSec === undefined || elapsedSec === "") return false;
    const sec = Number(elapsedSec);
    return Number.isFinite(sec) && sec < 12;
  }

  const toolsApi = {
    initLightbox,
    openLightbox,
    closeLightbox,
    renderMathReferenceHtml,
    renderDesmosRecipesHtml,
    toggleLineReader,
    disableLineReader,
    moveLineReader,
    isLineReaderActive: () => Boolean(lineReaderState && lineReaderState.layer && lineReaderState.layer.isConnected),
    isZenMode,
    toggleZenMode,
    getSavedHideClock,
    setSavedHideClock,
    initDraggableDrawer,
    resetDrawerPosition,
    getSavedFontScale,
    setSavedFontScale,
    getSavedPaperDim,
    setSavedPaperDim,
    toggleShortcutsModal,
    renderPerQuestionNoteWidget,
    applyClauseXray,
    getSavedClauseXray,
    setSavedClauseXray,
    getSavedAntiRushGuard,
    setSavedAntiRushGuard,
    isFastRushSubmit,
  };

  if (typeof window !== "undefined") {
    window.RecallithmTools = toolsApi;
  } else if (typeof globalThis !== "undefined") {
    globalThis.RecallithmTools = toolsApi;
  }
})();
