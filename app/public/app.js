(() => {
  "use strict";

  const bootStartMs =
    typeof performance !== "undefined" && typeof performance.now === "function"
      ? performance.now()
      : Date.now();

  const ALL_DOMAINS = [
    "Information and Ideas",
    "Expression of Ideas",
    "Craft and Structure",
    "Standard English Conventions",
    "Algebra",
    "Advanced Math",
    "Problem-Solving and Data Analysis",
    "Geometry and Trigonometry",
  ];
  const RW_DOMAINS = ALL_DOMAINS.slice(0, 4);
  const MATH_DOMAINS = ALL_DOMAINS.slice(4);

  const DESMOS_URL = "https://www.desmos.com/testing/cb-digital-sat/graphing";
  const BANK_PAGE_SIZE = 50;
  const THEME_KEY = "recallithm_theme";
  const SIM_OFFLINE_KEY = "recallithm_sim_offline";
  const PACKLIST_KEY = "recallithm_packlist_checked";
  const SCRATCHPAD_KEY = "recallithm_scratchpad";

  const FALLBACK_PACKLIST = [
    "Charged laptop with Bluebook installed & updated",
    "External wired/wireless mouse for rapid Desmos zooming & clicking",
    "Approved graphing/scientific calculator (fresh batteries)",
    "Valid photo ID & printed Bluebook admission ticket",
    "Two #2 pencils/pens for scratch paper + eraser",
    "Light protein/carb break snack + water bottle",
  ];

  const state = {
    questions: [],
    practice4Bank: [],
    practice5Bank: [],
    practice6Bank: [],
    richMediaFixture: [],
    facetsMeta: null,
    facetExplorerFilters: null,
    facetExplorerResult: null,
    facetExplorerInitialized: false,
    toolStates: {},
    isOffline: false,
    simOffline: false,
    _flushingOutbox: false,
    clientPerf: {
      clientBootMs: null,
      idbHydrationMs: null,
      katexStats: null,
    },
    perfData: null,
    serverTime: null,
    vocab: [],
    baseline: null,
    userProgress: null,
    analytics: null,
    coachSnapshot: null,
    dbStats: null,
    dynamicSchedule: [],
    examDayTips: {
      updated_at: "",
      exam_date: "2026-12-05",
      bluebook_buffer_points: 50,
      categories: [],
      youtube_resources: [],
      exam_day_packlist: FALLBACK_PACKLIST,
    },
    missJournal: [],
    coldResolveQueue: [],
    officialCbCount: 0,
    quarantinedSpoilerCount: 0,
    calibratedCloneCount: 0,
    skillsByDomain: {},
    bankPage: 1,
    selectedBankIds: new Set(),
    bankCriteria: null,
    bankShuffleSeed: 1,
    bankMultiTrayOpen: false,
    _bankFiltersHydrated: false,
    _lastBankPageIds: [],
    activeTab: "today",
    practiceSubMode: "drill", // "drill" | "mock" | "rush"
    reviewSubMode: "due", // "due" | "journal" | "vocab"
    demoMode: false,
    _realSnapshot: null,

    // User settings (persisted in data/user_progress.json via /api/settings)
    settings: {
      fsrsRetention: 0.9,
      autoFsrsOnNext: true,
    },

    // Miss Journal UI filters (independent multi-axis)
    mjSectionFilter: "all",
    mjStatusFilter: "all",
    mjTagFilter: "",
    mjRootCauseFilter: "all",
    mjRuleDeckOpen: false,
    mjSearch: "",

    // Exam-Day Tips UI filters
    tipsCat: "all",
    tipsSearch: "",

    // Bluebook Drill / Cold Re-Solve state
    drill: {
      active: false,
      mode: "drill", // "drill" | "cold_resolve"
      customModeLabel: "",
      coldEntryByQid: {},
      fsrsRated: {},
      fsrsRatingInFlight: {},
      items: [],
      index: 0,
      answers: {},
      firstAnswers: {},
      changedCounts: {},
      sprLastCommitted: {},
      submitted: {},
      eliminated: {},
      eliminatorMode: false,
      uncertain: new Set(),
      noteOpen: false,
      hintOpen: false,
      navFilter: "all",
      highlights: {},
      pdfViewOverride: {},
      activePen: "yellow", // "yellow" | "mint" | "pink" | "eraser"
      clockHidden: false,
      qStartMs: 0,
      qElapsedByQ: {},
      sessionStartMs: 0,
      timerHandle: null,
      desmosLoaded: false,
      clauseXray: false,
      antiRushGuard: true,
      antiRushConfirmedId: null,
    },

    // Adaptive Mock state
    mock: {
      active: false,
      sizeMode: "sprint",
      sourceFilter: "official_cb",
      stage: "RW_M1",
      inReview: false,
      fiveMinAlertFired: false,
      items: [],
      index: 0,
      answers: {},
      firstAnswers: {},
      changedCounts: {},
      sprLastCommitted: {},
      marked: new Set(),
      uncertain: new Set(),
      noteOpen: false,
      eliminated: {},
      eliminatorMode: false,
      navFilter: "all",
      highlights: {},
      pdfViewOverride: {},
      activePen: "yellow",
      clockHidden: false,
      itemTimes: {},
      qStartMs: 0,
      modRemainSec: 0,
      timerHandle: null,
      startedAtMs: 0,
      rwM1Correct: 0,
      rwM1Total: 0,
      rwM2Correct: 0,
      rwM2Total: 0,
      rwTrack: "hard",
      mathM1Correct: 0,
      mathM1Total: 0,
      mathM2Correct: 0,
      mathM2Total: 0,
      mathTrack: "hard",
      collectedAttempts: [],
      desmosLoaded: false,
    },

    // Question Rush state
    rush: {
      active: false,
      adaptive: false,
      clockHidden: false,
      totalSec: 60,
      remainSec: 60,
      score: 0,
      streak: 0,
      bestStreak: 0,
      tier: "medium",
      solved: 0,
      correctCount: 0,
      pool: [],
      currentQ: null,
      firstAnswer: "",
      pdfViewOverride: {},
      qStartMs: 0,
      timerHandle: null,
      desmosLoaded: false,
      usedIds: new Set(),
      usedCbQids: new Set(),
      recentIds: [],
    },

    // Vocab Builder state
    vocabSession: {
      queue: [],
      index: 0,
      revealed: false,
    },
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeSkillName(raw) {
    return String(raw ?? "")
      .replace(/\s*\(PT4-[^)]+\)\s*$/i, "")
      .trim();
  }

  function todayLocalYmd() {
    const klMs = Date.now() + 8 * 3600_000;
    return new Date(klMs).toISOString().slice(0, 10);
  }

  function getMissJournalQidSet() {
    const set = new Set();
    for (const m of state.missJournal || []) {
      if (!m) continue;
      if (m.questionId) set.add(String(m.questionId).trim());
      if (m.cb_qid) {
        const c = String(m.cb_qid).trim();
        set.add(c);
        set.add(`CB-${c}`);
      }
    }
    return set;
  }

  function getFsrsDueQidSet() {
    const set = new Set();
    const todayStr = todayLocalYmd();
    for (const m of state.missJournal || []) {
      if (!m || !isMissQuestionDue(m, todayStr)) continue;
      if (m.questionId) set.add(String(m.questionId).trim());
      if (m.cb_qid) {
        const c = String(m.cb_qid).trim();
        set.add(c);
        set.add(`CB-${c}`);
      }
    }
    return set;
  }

  function getSkillStatusMap() {
    const map = new Map();
    const snap = state.coachSnapshot;
    if (!snap) return map;
    if (Array.isArray(snap.all_skills) && snap.all_skills.length > 0) {
      for (const s of snap.all_skills) {
        const norm = normalizeSkillName(s.skill);
        map.set(`${s.domain}::${norm}`, s.status);
        if (!map.has(norm)) map.set(norm, s.status);
      }
      return map;
    }
    for (const u of snap.untested_skills || []) {
      const norm = normalizeSkillName(u.skill);
      map.set(`${u.domain}::${norm}`, "untested");
      if (!map.has(norm)) map.set(norm, "untested");
    }
    for (const w of snap.weak_skills || []) {
      const norm = normalizeSkillName(w.skill);
      map.set(`${w.domain}::${norm}`, "weak");
      if (!map.has(norm)) map.set(norm, "weak");
    }
    return map;
  }

  function renderMathSafe(el) {
    if (!el || typeof window.renderMathInElement !== "function") return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
          { left: "\\[", right: "\\]", display: true },
        ],
        output: "html",
        throwOnError: false,
      });
    } catch (err) {
      console.warn("[recallithm] KaTeX render fallback:", err);
    }
  }

  function showToast(msg, ms = 2600) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), ms);
  }

  async function updateOfflineOutboxBadge() {
    const banner = $("offline-banner");
    const statusPill = $("offline-status-pill");
    const outboxBadge = $("offline-outbox-badge");
    const msgEl = $("offline-banner-msg");
    if (!banner) return;

    let pending = 0;
    let dead = 0;
    if (window.RecallithmOfflineDb) {
      try {
        pending = await window.RecallithmOfflineDb.getOutboxCount();
        dead = await window.RecallithmOfflineDb.getDeadLetterCount();
      } catch {
        pending = 0;
        dead = 0;
      }
    }

    if (outboxBadge) {
      if (pending > 0 || dead > 0) {
        outboxBadge.textContent = `${pending} pending${dead > 0 ? ` · ${dead} failed` : ""}`;
        outboxBadge.classList.remove("hidden");
      } else {
        outboxBadge.textContent = "0 pending";
        outboxBadge.classList.add("hidden");
      }
    }

    const shouldShow = Boolean(state.isOffline || pending > 0 || dead > 0);
    banner.classList.toggle("hidden", !shouldShow);

    if (statusPill) {
      if (state.isOffline) {
        statusPill.className = "badge badge-danger";
        statusPill.textContent = "Offline / Disconnected";
      } else if (pending > 0) {
        statusPill.className = "badge badge-warn";
        statusPill.textContent = "Sync Pending";
      } else if (dead > 0) {
        statusPill.className = "badge badge-danger";
        statusPill.textContent = "Sync Needs Attention";
      }
    }

    if (!state.isOffline && pending > 0 && msgEl) {
      msgEl.textContent = `${pending} offline change${pending === 1 ? "" : "s"} queued — click Sync / Retry to replay.`;
    }
  }

  function isAppOffline() {
    return Boolean(state.simOffline || (typeof navigator !== "undefined" && navigator.onLine === false));
  }

  function syncOfflineSimButton() {
    const btn = $("hdr-offline-sim-btn");
    if (!btn) return;
    const sim = Boolean(state.simOffline);
    btn.textContent = sim ? "Offline (Sim)" : "Online";
    btn.classList.toggle("is-offline-sim", sim);
    btn.setAttribute("aria-pressed", String(sim));
  }

  function setSimOffline(enabled) {
    const next = Boolean(enabled);
    state.simOffline = next;
    try {
      if (next) localStorage.setItem(SIM_OFFLINE_KEY, "1");
      else localStorage.removeItem(SIM_OFFLINE_KEY);
    } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
    syncOfflineSimButton();
    if (next) {
      setConnectionStatus(
        true,
        "Simulated offline mode active — saves are queued locally in IndexedDB."
      );
    } else {
      setConnectionStatus(isAppOffline());
    }
  }

  async function reconnectAndFlushOutbox(toastMsg = "Reconnected to RECALLITHM server") {
    setSimOffline(false);
    try {
      await api("/api/health");
      setConnectionStatus(false);
      await flushOfflineOutbox(false);
      if (state.questions.length === 0) {
        await loadBootstrap();
        await updateCalculator();
      }
      await updateOfflineOutboxBadge();
      if (toastMsg) showToast(toastMsg);
    } catch (err) {
      showToast(err.message);
    }
  }

  function setConnectionStatus(isOffline, msg = "") {
    state.isOffline = Boolean(isOffline);
    const msgEl = $("offline-banner-msg");
    if (msg && msgEl) {
      msgEl.textContent = msg;
    } else if (!isOffline && msgEl) {
      msgEl.textContent = "Connection lost — local study continues; server saves will resume once reconnected.";
    }
    updateOfflineOutboxBadge();
  }

  async function api(url, opts = {}) {
    const methodUpper = String(opts?.method || "GET").toUpperCase();
    if (state.demoMode && methodUpper !== "GET" && url !== "/api/score-calc") {
      return { ok: true, demo: true };
    }
    if (isAppOffline() && url !== "/api/health") {
      const err = new Error(
        state.simOffline
          ? "Simulated offline mode active — saves are queued locally."
          : "Server unreachable — check connection and retry."
      );
      err.isNetworkError = true;
      setConnectionStatus(
        true,
        state.simOffline
          ? "Simulated offline mode active — saves are queued locally in IndexedDB."
          : "Browser offline — local study continues; server saves will resume once reconnected."
      );
      throw err;
    }

    let res;
    try {
      res = await fetch(url, opts);
    } catch {
      const err = new Error("Server unreachable — check connection and retry.");
      err.isNetworkError = true;
      setConnectionStatus(
        true,
        "Cannot reach RECALLITHM server — local study continues; changes queued offline."
      );
      throw err;
    }

    let data;
    try {
      data = await res.json();
    } catch {
      const err = new Error(`Invalid server response (${res.status})`);
      if (res.status >= 502) {
        err.isNetworkError = true;
        setConnectionStatus(true, `Server unavailable (HTTP ${res.status}) — retry when ready.`);
      }
      throw err;
    }

    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      if (res.status >= 502) {
        err.isNetworkError = true;
        setConnectionStatus(true, `Server unavailable (HTTP ${res.status}) — retry when ready.`);
      }
      throw err;
    }

    if (!isAppOffline()) {
      setConnectionStatus(false);
    }
    return data;
  }

  function mapOutboxType(endpoint) {
    const ep = String(endpoint || "");
    if (ep === "/api/attempt") return "attempt";
    if (ep === "/api/miss-journal") return "miss_journal";
    if (/^\/api\/miss-journal\/[^/]+\/fsrs-review$/.test(ep)) return "miss_journal_fsrs";
    if (ep === "/api/tools-state") return "tools_state";
    if (ep === "/api/vocab-review" || ep === "/api/vocab/review") return "vocab_review";
    if (ep === "/api/toggle-mark") return "toggle_mark";
    if (ep === "/api/daily-log") return "daily_log";
    return ep;
  }

  async function cacheCurrentSnapshots() {
    if (state.demoMode) return;
    if (!window.RecallithmOfflineDb || typeof window.RecallithmOfflineDb.cacheSnapshot !== "function") return;
    try {
      if (state.userProgress || state.questions.length > 0) {
        await window.RecallithmOfflineDb.cacheSnapshot("bootstrap", {
          questions: state.questions,
          practice4Bank: state.practice4Bank,
          practice5Bank: state.practice5Bank,
          practice6Bank: state.practice6Bank,
          richMediaFixture: state.richMediaFixture,
          vocab: state.vocab,
          baseline: state.baseline,
          userProgress: state.userProgress,
          questionToolsState: state.toolStates,
          analytics: state.analytics,
          coachSnapshot: state.coachSnapshot,
          dynamicSchedule: state.dynamicSchedule,
          examDayTips: state.examDayTips,
          missJournal: state.missJournal,
          coldResolveQueue: state.coldResolveQueue,
          officialCbCount: state.officialCbCount,
          quarantinedSpoilerCount: state.quarantinedSpoilerCount,
          calibratedCloneCount: state.calibratedCloneCount,
          skillsByDomain: state.skillsByDomain,
        });
      }
      if (state.coachSnapshot) {
        await window.RecallithmOfflineDb.cacheSnapshot("coach_snapshot", state.coachSnapshot);
      }
    } catch (err) {
      console.warn("[recallithm] Snapshot cache skipped:", err);
    }
  }

  async function mutateWithOutbox({ endpoint, outboxType, payload, optimisticApply }) {
    const typeKey = outboxType || mapOutboxType(endpoint);

    if (state.demoMode) {
      if (typeof optimisticApply === "function") {
        await Promise.resolve(optimisticApply());
      }
      recomputeDemoStateInMemory();
      return { ok: true, demo: true, offlineQueued: false };
    }

    if (!isAppOffline()) {
      try {
        const res = await api(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        return { ...res, offlineQueued: false };
      } catch (err) {
        if (!err.isNetworkError) {
          throw err;
        }
      }
    }

    if (typeof optimisticApply === "function") {
      await Promise.resolve(optimisticApply());
    }
    if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.enqueueMutation === "function") {
      await window.RecallithmOfflineDb.enqueueMutation(typeKey, payload, "POST");
    }
    await cacheCurrentSnapshots();
    await updateOfflineOutboxBadge();
    return { ok: true, offlineQueued: true };
  }

  async function flushOfflineOutbox(silent = false) {
    if (state.demoMode) return { flushed: 0, remaining: 0, deadLettered: 0 };
    if (state._flushingOutbox) return null;
    if (isAppOffline()) {
      await updateOfflineOutboxBadge();
      return null;
    }
    if (!window.RecallithmOfflineDb || typeof window.RecallithmOfflineDb.flushOutbox !== "function") return null;
    state._flushingOutbox = true;
    let lastServerSyncPayload = null;
    try {
      const pendingBefore = await window.RecallithmOfflineDb.getOutboxCount();
      if (pendingBefore === 0) {
        await updateOfflineOutboxBadge();
        return { flushed: 0, remaining: 0, deadLettered: 0 };
      }

      const result = await window.RecallithmOfflineDb.flushOutbox(async (dispatchItem) => {
        const res = await fetch("/api/sync-outbox", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Idempotency-Key": dispatchItem.id,
          },
          body: JSON.stringify({
            events: [
              {
                id: dispatchItem.id,
                clientEventId: dispatchItem.id,
                type: dispatchItem.endpoint,
                payload: dispatchItem.payload,
              },
            ],
          }),
        });
        if (!res.ok) {
          return { ok: false, status: res.status, error: res.statusText || `HTTP ${res.status}` };
        }
        const data = await res.json();
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          return {
            ok: false,
            status: 422,
            error: data.errors[0]?.error || "Outbox item rejected by server",
          };
        }
        lastServerSyncPayload = data;
        return { ok: true, status: 200 };
      });

      if (lastServerSyncPayload) {
        if (lastServerSyncPayload.userProgress) {
          state.userProgress = lastServerSyncPayload.userProgress;
        }
        if (lastServerSyncPayload.coachSnapshot) {
          state.coachSnapshot = lastServerSyncPayload.coachSnapshot;
        }
      }

      if (result.flushed > 0) {
        setConnectionStatus(false);
        await loadBootstrap();
        if (!silent) {
          showToast(`Synced ${result.flushed} offline change${result.flushed === 1 ? "" : "s"} to server`);
        }
      }
      await updateOfflineOutboxBadge();
      return result;
    } catch {
      await updateOfflineOutboxBadge();
      return null;
    } finally {
      state._flushingOutbox = false;
    }
  }

  function getQuestionToolState(questionId) {
    const qid = String(questionId || "").trim();
    if (!qid) return { highlightsHtml: "", strikeouts: [], flagged: false, uncertain: false, note: "" };
    const fromState = state.toolStates[qid] || state.userProgress?.questionToolsState?.[qid] || {};
    return {
      questionId: qid,
      highlightsHtml: String(fromState.highlightsHtml || ""),
      strikeouts: Array.isArray(fromState.strikeouts) ? [...fromState.strikeouts] : [],
      flagged: Boolean(fromState.flagged),
      uncertain: Boolean(fromState.uncertain),
      note: String(fromState.note || ""),
      updatedAt: Number(fromState.updatedAt || 0),
    };
  }

  async function persistQuestionToolState(questionId, patch) {
    const qid = String(questionId || "").trim();
    if (!qid || !patch || typeof patch !== "object") return null;
    const prev = getQuestionToolState(qid);
    const next = {
      questionId: qid,
      highlightsHtml: patch.highlightsHtml !== undefined ? String(patch.highlightsHtml || "") : prev.highlightsHtml,
      strikeouts: Array.isArray(patch.strikeouts) ? [...patch.strikeouts] : prev.strikeouts,
      flagged: patch.flagged !== undefined ? Boolean(patch.flagged) : prev.flagged,
      uncertain: patch.uncertain !== undefined ? Boolean(patch.uncertain) : prev.uncertain,
      note: patch.note !== undefined ? String(patch.note ?? "") : prev.note,
      updatedAt: Date.now(),
    };
    state.toolStates[qid] = next;
    if (state.userProgress) {
      if (!state.userProgress.questionToolsState) state.userProgress.questionToolsState = {};
      state.userProgress.questionToolsState[qid] = next;
      if (patch.flagged !== undefined) {
        if (!Array.isArray(state.userProgress.markedIds)) state.userProgress.markedIds = [];
        const idx = state.userProgress.markedIds.indexOf(qid);
        if (next.flagged && idx < 0) state.userProgress.markedIds.push(qid);
        if (!next.flagged && idx >= 0) state.userProgress.markedIds.splice(idx, 1);
      }
    }

    if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.saveToolState === "function") {
      try {
        await window.RecallithmOfflineDb.saveToolState(qid, next);
      } catch (err) {
        console.warn("[recallithm] Tool state cache skipped:", err);
      }
    }

    try {
      await mutateWithOutbox({
        endpoint: "/api/tools-state",
        outboxType: "tools_state",
        payload: { questionId: qid, state: patch },
        optimisticApply: () => {},
      });
    } catch (err) {
      console.warn("[recallithm] Background tool sync skipped:", err);
    }
    return next;
  }

  function shouldUseRichMarkdown(q, rawText) {
    if (q && q.render_mode === "markdown") return true;
    const s = String(rawText ?? "");
    return /(\*\*|```|\|-{3,}|!\[[^\]]*\]\(|\$\$|\$[^$\s])/.test(s);
  }

  function renderRichText(el, rawText, q = null) {
    if (!el) return;
    const text = String(rawText ?? "");
    if (
      window.RecallithmRichMedia &&
      typeof window.RecallithmRichMedia.renderRichMarkdown === "function" &&
      shouldUseRichMarkdown(q, text)
    ) {
      window.RecallithmRichMedia.renderRichMarkdown(text, el);
      return;
    }
    el.textContent = text;
    renderMathSafe(el);
  }

  function formatChoiceRichHtml(choiceText, q = null) {
    const text = String(choiceText ?? "");
    if (
      window.RecallithmRichMedia &&
      typeof window.RecallithmRichMedia.renderRichMarkdownToHtml === "function" &&
      shouldUseRichMarkdown(q, text)
    ) {
      const html = window.RecallithmRichMedia.renderRichMarkdownToHtml(text);
      return html.replace(/^\s*<p>([\s\S]*)<\/p>\s*$/i, "$1");
    }
    return esc(text);
  }

  function updatePaceBar(barId, fillId, elapsedSec, targetSec, clockHidden) {
    const bar = $(barId);
    const fill = $(fillId);
    if (!bar || !fill) return;
    if (clockHidden) {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    const tgt = Math.max(1, Number(targetSec || 71));
    const ratio = Math.max(0, Number(elapsedSec || 0)) / tgt;
    const pct = Math.min(100, Math.round(ratio * 100));
    fill.style.width = `${pct}%`;
    fill.classList.remove("pace-calm", "pace-amber", "pace-coral");
    if (ratio > 1) fill.classList.add("pace-coral");
    else if (ratio >= 0.7) fill.classList.add("pace-amber");
    else fill.classList.add("pace-calm");
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function currentStudyDayIndex() {
    const startMs = Date.parse("2026-11-27T00:00:00+08:00");
    const nowKlMs = Date.now() + 8 * 3600_000;
    const todayIso = new Date(nowKlMs).toISOString().slice(0, 10);
    const todayMs = Date.parse(`${todayIso}T00:00:00+08:00`);
    const diff = Math.floor((todayMs - startMs) / 86_400_000) + 1;
    return Math.max(1, Math.min(8, Number.isFinite(diff) ? diff : 1));
  }

  async function refreshCoachSnapshot(providedSnapshot = null) {
    if (state.demoMode) {
      recomputeDemoStateInMemory();
      renderCoachAnalytics();
      return;
    }
    try {
      if (providedSnapshot && providedSnapshot.readiness && Array.isArray(providedSnapshot.all_skills)) {
        state.coachSnapshot = providedSnapshot;
      } else {
        state.coachSnapshot = await api("/api/coach-snapshot");
      }
      if (window.RecallithmOfflineDb && state.coachSnapshot) {
        window.RecallithmOfflineDb.cacheSnapshot("coach_snapshot", state.coachSnapshot).catch(() => {});
      }
      renderCoachAnalytics();
      if (state.activeTab === "practice" && state.practiceSubMode === "drill" && !state.drill.active) {
        renderBankList();
      }
      if ($("import-modal") && !$("import-modal").classList.contains("hidden")) {
        loadAndRenderDbHealth();
      }
    } catch {
      if (!state.coachSnapshot && window.RecallithmOfflineDb) {
        try {
          const cached = await window.RecallithmOfflineDb.getCached("coach_snapshot");
          if (cached) {
            state.coachSnapshot = cached;
            renderCoachAnalytics();
          }
        } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
      }
    }
  }

  function syncHideClockState(nextBool) {
    const hidden = Boolean(nextBool);
    if (window.RecallithmTools && typeof window.RecallithmTools.setSavedHideClock === "function") {
      window.RecallithmTools.setSavedHideClock(hidden);
    }
    state.drill.clockHidden = hidden;
    state.mock.clockHidden = hidden;
    state.rush.clockHidden = hidden;
    ["bb-toggle-clock-btn", "mock-toggle-clock-btn", "rush-toggle-clock-btn"].forEach((id) => {
      const btn = $(id);
      if (!btn) return;
      btn.textContent = hidden ? "Show Clock" : "Hide Clock";
      btn.classList.toggle("active", hidden);
    });
    if (state.drill.active) updateDrillTimers();
    if (state.mock.active) updateMockClockDisplay();
    if (state.rush.active) updateRushHud();
  }

  function syncZenButtons() {
    const active = Boolean(window.RecallithmTools && window.RecallithmTools.isZenMode());
    ["bb-zen-btn", "mock-zen-btn", "rush-zen-btn"].forEach((id) => {
      const btn = $(id);
      if (!btn) return;
      btn.classList.toggle("active", active);
      btn.textContent = active ? "Exit Zen (F)" : "Zen (F)";
    });
  }

  function syncLineReaderButtons() {
    const active = Boolean(window.RecallithmTools && window.RecallithmTools.isLineReaderActive());
    ["bb-line-reader-btn", "mock-line-reader-btn", "rush-line-reader-btn"].forEach((id) => {
      const btn = $(id);
      if (!btn) return;
      btn.classList.toggle("active", active);
      const pill = btn.querySelector(".tools-state-pill");
      if (pill) pill.textContent = active ? "On" : "Off";
    });
  }

  function syncFontScaleUI() {
    const scale =
      window.RecallithmTools && typeof window.RecallithmTools.getSavedFontScale === "function"
        ? window.RecallithmTools.getSavedFontScale()
        : 1;
    const pctText = `${Math.round(scale * 100)}%`;
    ["bb", "mock", "rush"].forEach((prefix) => {
      const valEl = $(`${prefix}-font-scale-val`);
      const decBtn = $(`${prefix}-font-dec-btn`);
      const incBtn = $(`${prefix}-font-inc-btn`);
      if (valEl) valEl.textContent = pctText;
      if (decBtn) decBtn.disabled = scale <= 0.901;
      if (incBtn) incBtn.disabled = scale >= 1.249;
    });
  }

  function stepFocusFontScale(delta) {
    if (!window.RecallithmTools || typeof window.RecallithmTools.setSavedFontScale !== "function") return;
    const cur = window.RecallithmTools.getSavedFontScale();
    const next = Math.round((cur + delta) * 100) / 100;
    window.RecallithmTools.setSavedFontScale(next);
    syncFontScaleUI();
  }

  function syncPaperDimUI() {
    const dimmed =
      window.RecallithmTools && typeof window.RecallithmTools.getSavedPaperDim === "function"
        ? window.RecallithmTools.getSavedPaperDim()
        : false;
    ["bb", "mock", "rush"].forEach((prefix) => {
      const btn = $(`${prefix}-paper-dim-btn`);
      const pill = $(`${prefix}-paper-dim-pill`);
      if (btn) btn.classList.toggle("active", dimmed);
      if (pill) pill.textContent = dimmed ? "On" : "Off";
    });
  }

  function toggleRunnerPaperDim() {
    if (!window.RecallithmTools || typeof window.RecallithmTools.setSavedPaperDim !== "function") return;
    const cur = window.RecallithmTools.getSavedPaperDim();
    window.RecallithmTools.setSavedPaperDim(!cur);
    syncPaperDimUI();
  }

  function closeAllToolsPopovers() {
    ["bb", "mock", "rush"].forEach((prefix) => {
      $(`${prefix}-tools-popover`)?.classList.add("hidden");
      $(`${prefix}-tools-btn`)?.setAttribute("aria-expanded", "false");
    });
  }

  function toggleToolsPopover(prefix) {
    const pop = $(`${prefix}-tools-popover`);
    const btn = $(`${prefix}-tools-btn`);
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    closeAllToolsPopovers();
    closeDrillNavPopover();
    closeMockNavPopover();
    if (willOpen) {
      pop.classList.remove("hidden");
      if (btn) btn.setAttribute("aria-expanded", "true");
      syncFontScaleUI();
      syncPaperDimUI();
      syncLineReaderButtons();
      syncZenButtons();
      if (prefix === "bb") {
        syncDrillStudyGuardsUI();
      }
    }
  }

  function toggleRunnerLineReader(containerEl) {
    if (!window.RecallithmTools || typeof window.RecallithmTools.toggleLineReader !== "function") return;
    window.RecallithmTools.toggleLineReader(containerEl);
    syncLineReaderButtons();
  }

  function toggleRunnerZenMode() {
    if (!window.RecallithmTools || typeof window.RecallithmTools.toggleZenMode !== "function") return;
    window.RecallithmTools.toggleZenMode();
    syncZenButtons();
  }

  function cleanupFocusTools() {
    if (window.RecallithmTools) {
      if (typeof window.RecallithmTools.disableLineReader === "function") {
        window.RecallithmTools.disableLineReader();
      }
      if (typeof window.RecallithmTools.isZenMode === "function" && window.RecallithmTools.isZenMode()) {
        window.RecallithmTools.toggleZenMode();
      }
    }
    syncLineReaderButtons();
    syncZenButtons();
  }

  function getDrawerConfig(prefix) {
    if (prefix === "mock") {
      return {
        drawerId: "mock-calc-drawer",
        storageKey: "recallithm_drawer_pos_mock",
        iframeId: "mock-desmos-iframe",
        tabs: { desmos: "mock-tab-desmos", ref: "mock-tab-ref", scratch: "mock-tab-scratch" },
        panels: { desmos: "mock-desmos-panel", ref: "mock-ref-panel", scratch: "mock-scratchpad-panel" },
        runner: state.mock,
      };
    }
    if (prefix === "rush") {
      return {
        drawerId: "rush-calc-drawer",
        storageKey: "recallithm_drawer_pos_rush",
        iframeId: "rush-desmos-iframe",
        tabs: { desmos: "rush-tab-desmos", ref: "rush-tab-ref", scratch: "rush-tab-scratch" },
        panels: { desmos: "rush-desmos-panel", ref: "rush-ref-panel", scratch: "rush-scratchpad-panel" },
        runner: state.rush,
      };
    }
    return {
      drawerId: "desmos-drawer",
      storageKey: "recallithm_drawer_pos_bb",
      iframeId: "desmos-iframe",
      tabs: { desmos: "bb-tab-desmos", ref: "bb-tab-ref", scratch: "bb-tab-scratch" },
      panels: { desmos: "bb-desmos-panel", ref: "bb-ref-panel", scratch: "bb-scratchpad-panel" },
      runner: state.drill,
    };
  }

  function initDraggableRunnerDrawers() {
    if (!window.RecallithmTools || typeof window.RecallithmTools.initDraggableDrawer !== "function") return;
    ["bb", "mock", "rush"].forEach((prefix) => {
      const cfg = getDrawerConfig(prefix);
      const drawerEl = $(cfg.drawerId);
      const handleEl = drawerEl?.querySelector(".desmos-header");
      if (drawerEl && handleEl) {
        window.RecallithmTools.initDraggableDrawer(drawerEl, handleEl, cfg.storageKey);
      }
    });
  }

  function resetRunnerDrawerPosition(prefix) {
    const cfg = getDrawerConfig(prefix);
    const drawerEl = $(cfg.drawerId);
    if (!drawerEl || !window.RecallithmTools || typeof window.RecallithmTools.resetDrawerPosition !== "function") return;
    window.RecallithmTools.resetDrawerPosition(drawerEl, cfg.storageKey);
    showToast("Calculator drawer position reset");
  }

  function setDrawerTab(prefix, tab) {
    const cfg = getDrawerConfig(prefix);
    const drawer = $(cfg.drawerId);
    if (!drawer) return;
    drawer.dataset.activeTab = tab;
    drawer.classList.toggle("drawer-wide", tab === "ref");

    ["desmos", "ref", "scratch"].forEach((t) => {
      const tabBtn = $(cfg.tabs[t]);
      const panelEl = $(cfg.panels[t]);
      if (tabBtn) tabBtn.classList.toggle("active", t === tab);
      if (panelEl) panelEl.classList.toggle("hidden", t !== tab);
    });
  }

  function launchDesmosCompanionWindow() {
    window.open(
      DESMOS_URL,
      "recallithm_sat_desmos",
      "width=560,height=740,left=48,top=48,noopener,noreferrer"
    );
  }

  function toggleDrawerTab(prefix, tab) {
    const cfg = getDrawerConfig(prefix);
    const drawer = $(cfg.drawerId);
    if (!drawer) return;
    const isHidden = drawer.classList.contains("hidden");
    const curTab = drawer.dataset.activeTab || "desmos";
    if (isHidden) {
      drawer.classList.remove("hidden");
      setDrawerTab(prefix, tab);
    } else if (curTab !== tab) {
      setDrawerTab(prefix, tab);
    } else {
      drawer.classList.add("hidden");
    }
  }

  function initDrawerToolContents() {
    if (!window.RecallithmTools) return;
    const refHtml =
      typeof window.RecallithmTools.renderMathReferenceHtml === "function"
        ? window.RecallithmTools.renderMathReferenceHtml()
        : "";
    const recipesHtml =
      typeof window.RecallithmTools.renderDesmosRecipesHtml === "function"
        ? window.RecallithmTools.renderDesmosRecipesHtml()
        : "";

    ["bb-ref-content", "mock-ref-content", "rush-ref-content"].forEach((id) => {
      const el = $(id);
      if (el && refHtml) el.innerHTML = refHtml;
    });
    ["bb-desmos-recipes", "mock-desmos-recipes", "rush-desmos-recipes"].forEach((id) => {
      const el = $(id);
      if (el && recipesHtml) el.innerHTML = recipesHtml;
    });
  }

  // ---------------- THEME & FOCUS MODE ----------------
  function applyTheme(theme, { persist = true } = {}) {
    const normalized = theme === "dark" ? "dark" : "light";
    document.documentElement.classList.add("theme-switching");
    document.documentElement.dataset.theme = normalized;
    document.body.classList.toggle("dark-mode", normalized === "dark");
    const btn = $("theme-toggle-btn");
    if (btn) {
      const label = normalized === "dark" ? "Switch to light theme" : "Switch to dark theme";
      btn.title = label;
      btn.setAttribute("aria-label", label);
      btn.innerHTML =
        normalized === "dark"
          ? `<svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>`
          : `<svg class="svg-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>`;
    }
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, normalized);
      } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
    }
    void document.documentElement.offsetHeight;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => document.documentElement.classList.remove("theme-switching"))
    );
  }

  function initTheme() {
    let savedExplicit = null;
    try {
      const raw = localStorage.getItem(THEME_KEY);
      if (raw === "dark" || raw === "light") savedExplicit = raw;
    } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }

    const osPrefersDark = Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    const initial = savedExplicit || (osPrefersDark ? "dark" : "light");
    applyTheme(initial, { persist: false });

    if (window.matchMedia) {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      const handleOsChange = (ev) => {
        let userPinned = null;
        try {
          userPinned = localStorage.getItem(THEME_KEY);
        } catch {
          userPinned = null;
        }
        if (userPinned !== "dark" && userPinned !== "light") {
          applyTheme(ev.matches ? "dark" : "light", { persist: false });
        }
      };
      if (typeof mql.addEventListener === "function") {
        mql.addEventListener("change", handleOsChange);
      }
    }

    const btn = $("theme-toggle-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        applyTheme(next, { persist: true });
      });
    }
  }

  function setFocusMode(active) {
    document.body.classList.toggle("focus-mode", Boolean(active));
  }

  // ---------------- SPR & ANSWER EVALUATION ----------------
  function splitCanonicalSprCandidates(raw) {
    const norm = String(raw ?? "").trim();
    if (!norm) return [];
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(norm)) return [norm];
    if (/,\s+/.test(norm)) return norm.split(/,\s+/).map((s) => s.trim()).filter(Boolean);
    if (norm.includes(",")) return norm.split(",").map((s) => s.trim()).filter(Boolean);
    return [norm];
  }

  function parseSprNumberLocal(raw) {
    const cleaned = String(raw ?? "").trim().replace(/,/g, "").replace(/^\+/, "");
    if (!cleaned) return null;
    if (cleaned.includes("/")) {
      const parts = cleaned.split("/");
      if (parts.length !== 2) return null;
      const numStr = parts[0].trim();
      const denStr = parts[1].trim();
      if (!/^-?(\d+\.?\d*|\.\d+)$/.test(numStr) || !/^-?(\d+\.?\d*|\.\d+)$/.test(denStr)) return null;
      const num = Number(numStr);
      const den = Number(denStr);
      if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
      return num / den;
    }
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  function isLongDecimalOrNonTerminatingFraction(raw, val) {
    const cleaned = raw.trim().replace(/,/g, "");
    if (/\.\d{4,}$/.test(cleaned)) return true;
    if (cleaned.includes("/") && Math.abs(val * 10000 - Math.round(val * 10000)) > 1e-9) return true;
    return false;
  }

  function isSprCorrectLocal(input, answer, acceptedAnswers) {
    const normUser = String(input ?? "").trim();
    if (!normUser) return false;
    const candidates = [...splitCanonicalSprCandidates(answer)];
    if (Array.isArray(acceptedAnswers)) {
      for (const entry of acceptedAnswers) {
        candidates.push(...splitCanonicalSprCandidates(entry));
      }
    }
    if (candidates.length === 0) return false;
    const userNum = parseSprNumberLocal(normUser);
    for (const cand of candidates) {
      if (normUser === cand) return true;
      if (userNum === null) continue;
      const candNum = parseSprNumberLocal(cand);
      if (candNum === null) continue;
      if (Math.abs(userNum - candNum) <= 1e-9) return true;
      const allowTruncTol =
        isLongDecimalOrNonTerminatingFraction(cand, candNum) ||
        (normUser.includes("/") && isLongDecimalOrNonTerminatingFraction(normUser, userNum));
      if (allowTruncTol && Math.abs(userNum - candNum) <= 1e-3) return true;
    }
    return false;
  }

  function checkAnswerLocal(q, userAnswer) {
    if (!q) return false;
    if (q.type === "spr") return isSprCorrectLocal(userAnswer, q.answer, q.accepted_answers);
    return String(userAnswer ?? "").trim().toUpperCase() === String(q.answer ?? "").trim().toUpperCase();
  }

  function isPdfViewActive(q, overrideMap) {
    if (!q || q.source !== "official_cb" || !q.cb_qid) return false;
    if (overrideMap && overrideMap[q.id] !== undefined) return Boolean(overrideMap[q.id]);
    return q.render_mode === "pdf_image";
  }

  function buildPdfPaperHtml(cbQid, part, label, fallbackHtml) {
    return `
      <div class="cb-pdf-paper ${part === "rationale" ? "cb-rationale-paper" : ""}">
        <div class="cb-paper-label">${esc(label)}</div>
        <img class="cb-pdf-img" src="/api/cb-render/${encodeURIComponent(cbQid)}/${part}" alt="${esc(label)}"
             onerror="this.style.display='none';var fb=this.nextElementSibling;if(fb)fb.classList.remove('hidden');" />
        <div class="cb-pdf-fallback hidden">${fallbackHtml}</div>
      </div>
    `;
  }

  function matchesSourceFilter(q, sourceVal) {
    if (!q || q.spoiler_safe === false) return false;
    if (!sourceVal || sourceVal === "all") return true;
    if (sourceVal === "official_cb") return q.source === "official_cb";
    if (sourceVal === "arif_calibrated_clone") return q.source === "arif_calibrated_clone";
    if (sourceVal === "rich_media_fixture") return q.source === "rich_media_fixture";
    if (sourceVal === "practice5_missed") return q.source === "practice5_missed";
    if (sourceVal === "practice6_missed") return q.source === "practice6_missed";
    if (sourceVal === "official_and_clones") {
      return q.source === "official_cb" || q.source === "arif_calibrated_clone";
    }
    if (sourceVal === "imported") {
      return q.source === "imported" || q.source === "user_imported" || String(q.id || "").startsWith("IMP-");
    }
    return q.source === sourceVal;
  }

  // ---------------- SHARED ERGONOMICS: TACTILE CARDS, RESIZER, HIGHLIGHTER ----------------
  function renderTactileChoices(containerEl, choices, opts) {
    const letters = ["A", "B", "C", "D"];
    const displayChoices = choices && choices.length > 0 ? choices : letters;
    const {
      selected = "",
      eliminatedSet = new Set(),
      eliminatorMode = false,
      correctAnswer = "",
      submitted = false,
      isCorrect = false,
      question = null,
      onSelect,
      onEliminate,
    } = opts;

    containerEl.classList.toggle("eliminator-mode", Boolean(eliminatorMode && !submitted));

    containerEl.innerHTML = displayChoices
      .map((choiceText, idx) => {
        const letter = letters[idx] || String(idx + 1);
        const isSel = selected === letter;
        const isElim = eliminatedSet.has(letter);
        const rowClasses = ["choice-row"];
        if (isSel) rowClasses.push("is-selected");
        if (isElim) rowClasses.push("is-eliminated");
        if (submitted) {
          if (letter === String(correctAnswer).toUpperCase()) rowClasses.push("is-correct");
          else if (isSel && !isCorrect) rowClasses.push("is-wrong");
        }
        return `
          <div class="${rowClasses.join(" ")}">
            <button type="button" class="choice-btn" data-letter="${letter}" ${submitted ? "disabled" : ""}>
              <span class="keycap-badge">${letter}</span>
              <span class="choice-text">${formatChoiceRichHtml(choiceText, question)}</span>
            </button>
            <button
              type="button"
              class="elim-btn ${isElim ? "active" : ""}"
              data-elim="${letter}"
              title="Eliminate / strikethrough option ${letter}"
              aria-label="Strikethrough option ${letter}"
            >
              <s>S</s>
            </button>
          </div>
        `;
      })
      .join("");

    containerEl.querySelectorAll(".choice-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (eliminatorMode && !submitted) {
          if (onEliminate) onEliminate(btn.dataset.letter);
          return;
        }
        if (onSelect) onSelect(btn.dataset.letter);
      });
    });

    containerEl.querySelectorAll(".elim-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (onEliminate) onEliminate(btn.dataset.elim);
      });
    });

    renderMathSafe(containerEl);
  }

  function initSplitResizer(containerId, resizerId) {
    const container = $(containerId);
    const resizer = $(resizerId);
    if (!container || !resizer) return;

    let dragging = false;
    let rafId = 0;
    let pendingX = 0;
    const applyWidth = (clientX) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = Math.max(28, Math.min(72, ((clientX - rect.left) / rect.width) * 100));
      container.style.gridTemplateColumns = `minmax(240px, ${pct.toFixed(2)}%) 8px minmax(260px, ${(100 - pct).toFixed(2)}%)`;
    };
    const scheduleMove = (clientX) => {
      pendingX = clientX;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        applyWidth(pendingX);
      });
    };

    resizer.addEventListener("pointerdown", (e) => {
      dragging = true;
      resizer.classList.add("dragging");
      resizer.setPointerCapture(e.pointerId);
    });

    resizer.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      scheduleMove(e.clientX);
    });

    const stopDrag = () => {
      dragging = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      resizer.classList.remove("dragging");
    };
    resizer.addEventListener("pointerup", stopDrag);
    resizer.addEventListener("pointercancel", stopDrag);
  }

  function applyHighlightSelection(passageEl, color, onPersist) {
    if (!passageEl || !color || color === "eraser") return false;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    if (!passageEl.contains(range.commonAncestorContainer)) return false;
    try {
      const mark = document.createElement("mark");
      mark.className = "bb-highlight";
      mark.dataset.color = color;
      mark.title = "Click to remove highlight";
      range.surroundContents(mark);
      sel.removeAllRanges();
      if (onPersist) onPersist(passageEl.innerHTML);
      return true;
    } catch {
      showToast("Select a clean span within a single paragraph to highlight.");
      return false;
    }
  }

  function wirePassageHighlightEvents(passageEl, getActivePen, isPdfFn, onPersist) {
    if (!passageEl) return;
    passageEl.addEventListener("mouseup", () => {
      if (isPdfFn()) return;
      const pen = getActivePen();
      if (!pen || pen === "eraser") return;
      applyHighlightSelection(passageEl, pen, onPersist);
    });

    passageEl.addEventListener("click", (e) => {
      const mark =
        e.target && typeof e.target.closest === "function"
          ? e.target.closest("mark.bb-highlight")
          : null;
      if (mark && passageEl.contains(mark) && mark.parentNode) {
        const parent = mark.parentNode;
        while (mark.firstChild) {
          parent.insertBefore(mark.firstChild, mark);
        }
        parent.removeChild(mark);
        if (typeof parent.normalize === "function") parent.normalize();
        if (onPersist) {
          const hasMarks = Boolean(passageEl.querySelector("mark.bb-highlight"));
          onPersist(hasMarks ? passageEl.innerHTML : "");
        }
      }
    });
  }

  function initScratchpadTextarea(textareaId, clearBtnId) {
    const ta = $(textareaId);
    if (!ta) return;
    try {
      const saved = localStorage.getItem(SCRATCHPAD_KEY);
      if (saved !== null) ta.value = saved;
    } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
    ta.addEventListener("input", () => {
      try {
        localStorage.setItem(SCRATCHPAD_KEY, ta.value);
      } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
      // Keep other scratchpads synced
      ["bb-scratchpad-textarea", "mock-scratchpad-textarea", "rush-scratchpad-textarea"].forEach((otherId) => {
        const other = $(otherId);
        if (other && other !== ta) other.value = ta.value;
      });
    });
    if (clearBtnId && $(clearBtnId)) {
      $(clearBtnId).addEventListener("click", () => {
        ta.value = "";
        try {
          localStorage.setItem(SCRATCHPAD_KEY, "");
        } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
        ["bb-scratchpad-textarea", "mock-scratchpad-textarea", "rush-scratchpad-textarea"].forEach((otherId) => {
          const other = $(otherId);
          if (other) other.value = "";
        });
      });
    }
  }

  // ---------------- DEMO MODE (IN-MEMORY ZERO-WRITE) ----------------
  function recomputeDemoStateInMemory() {
    if (!state.demoMode || !window.RecallithmDemo || typeof window.RecallithmDemo.computeDerivedDemoState !== "function") {
      return;
    }
    const derived = window.RecallithmDemo.computeDerivedDemoState(
      state.questions,
      state.userProgress,
      state.missJournal,
      state.userProgress?.mockHistory || [],
      state.settings
    );
    state.analytics = derived.analytics;
    state.coachSnapshot = derived.coachSnapshot;
    state.coldResolveQueue = derived.coldResolveQueue;
  }

  async function enterDemoMode() {
    if (state.demoMode) return;
    if ((!window.RecallithmDemo || typeof window.RecallithmDemo.buildDemoPayload !== "function") && window.RecallithmChunks?.loadDemo) {
      try {
        await window.RecallithmChunks.loadDemo();
      } catch (err) {
        console.warn("[recallithm] Failed to lazy-load demo chunk:", err);
      }
    }
    if (!window.RecallithmDemo || typeof window.RecallithmDemo.buildDemoPayload !== "function") {
      showToast("Demo dataset module unavailable");
      return;
    }
    state._realSnapshot = {
      userProgress: state.userProgress ? JSON.parse(JSON.stringify(state.userProgress)) : null,
      missJournal: state.missJournal ? JSON.parse(JSON.stringify(state.missJournal)) : [],
      analytics: state.analytics ? JSON.parse(JSON.stringify(state.analytics)) : null,
      coachSnapshot: state.coachSnapshot ? JSON.parse(JSON.stringify(state.coachSnapshot)) : null,
      coldResolveQueue: state.coldResolveQueue ? JSON.parse(JSON.stringify(state.coldResolveQueue)) : [],
      settings: state.settings ? JSON.parse(JSON.stringify(state.settings)) : null,
    };
    const demo = window.RecallithmDemo.buildDemoPayload(state.questions, state.vocab);
    state.demoMode = true;
    state.userProgress = demo.userProgress;
    state.missJournal = demo.missJournal;
    state.analytics = demo.analytics;
    state.coachSnapshot = demo.coachSnapshot;
    state.coldResolveQueue = demo.coldResolveQueue;
    state.settings = demo.settings;
    $("demo-mode-banner")?.classList.remove("hidden");
    const demoBtn = $("btn-settings-demo-toggle");
    if (demoBtn) demoBtn.textContent = "Exit demo mode";
    syncSettingsUI();
    renderAll();
    showToast("Demo mode active — synthetic 3-week data loaded in memory");
  }

  function exitDemoMode() {
    if (!state.demoMode) return;
    const snap = state._realSnapshot;
    state.demoMode = false;
    state._realSnapshot = null;
    if (snap) {
      state.userProgress = snap.userProgress;
      state.missJournal = snap.missJournal;
      state.analytics = snap.analytics;
      state.coachSnapshot = snap.coachSnapshot;
      state.coldResolveQueue = snap.coldResolveQueue;
      if (snap.settings) state.settings = snap.settings;
    }
    $("demo-mode-banner")?.classList.add("hidden");
    const demoBtn = $("btn-settings-demo-toggle");
    if (demoBtn) demoBtn.textContent = "Load sample data";
    syncSettingsUI();
    renderAll();
    showToast("Returned to your local workspace");
  }

  function openImportModal() {
    const modal = $("import-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    loadAndRenderDbHealth();
    $("import-modal-close")?.focus();
  }

  function closeImportModal() {
    $("import-modal")?.classList.add("hidden");
  }

  function openSettingsModal() {
    const modal = $("settings-modal");
    if (!modal) return;
    syncProfileFormUI();
    modal.classList.remove("hidden");
    if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.renderPanel === "function") {
      window.RecallithmTelemetry.renderPanel("dash-measurement-telemetry");
    }
    $("settings-modal-close")?.focus();
  }

  function closeSettingsModal() {
    $("settings-modal")?.classList.add("hidden");
  }

  // ---------------- TABS (4 PRIMARY VIEWS + SUB-MODES) ----------------
  function setPracticeSubMode(mode) {
    const normalized = mode === "mock" || mode === "rush" ? mode : "drill";
    state.practiceSubMode = normalized;
    document.querySelectorAll("[data-practice-mode]").forEach((btn) => {
      const active = btn.dataset.practiceMode === normalized;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("practice-pane-drill")?.classList.toggle("hidden", normalized !== "drill");
    $("practice-pane-mock")?.classList.toggle("hidden", normalized !== "mock");
    $("practice-pane-rush")?.classList.toggle("hidden", normalized !== "rush");
    $("practice-quick-filters")?.classList.toggle("hidden", normalized !== "drill");
    if (normalized !== "drill") {
      $("practice-more-filters-drawer")?.classList.add("hidden");
      $("btn-more-filters")?.setAttribute("aria-expanded", "false");
    } else {
      syncPracticeLiveStream();
    }
  }

  function setReviewSubMode(mode) {
    const normalized = mode === "journal" || mode === "vocab" ? mode : "due";
    state.reviewSubMode = normalized;
    document.querySelectorAll("[data-review-mode]").forEach((btn) => {
      const active = btn.dataset.reviewMode === normalized;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("review-pane-due")?.classList.toggle("hidden", normalized !== "due");
    $("review-pane-journal")?.classList.toggle("hidden", normalized !== "journal");
    $("review-pane-vocab")?.classList.toggle("hidden", normalized !== "vocab");
    if (normalized === "due") renderReviewDueQueue();
    else if (normalized === "journal") renderMissJournalTab();
    else if (normalized === "vocab") renderVocabTab();
  }

  function switchTab(rawTabId) {
    if (rawTabId === "import") {
      openImportModal();
      return;
    }
    let tabId = rawTabId;
    if (rawTabId === "dashboard" || rawTabId === "planner" || rawTabId === "tips") {
      tabId = "today";
    } else if (rawTabId === "bank") {
      tabId = "practice";
      state.practiceSubMode = "drill";
    } else if (rawTabId === "mock") {
      tabId = "practice";
      state.practiceSubMode = "mock";
    } else if (rawTabId === "rush") {
      tabId = "practice";
      state.practiceSubMode = "rush";
    } else if (rawTabId === "miss-journal") {
      tabId = "review";
      state.reviewSubMode = "journal";
    } else if (rawTabId === "vocab") {
      tabId = "review";
      state.reviewSubMode = "vocab";
    }

    if (!["today", "practice", "review", "analytics"].includes(tabId)) {
      tabId = "today";
    }

    state.activeTab = tabId;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const isSelected = btn.dataset.tab === tabId;
      btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
      btn.setAttribute("tabindex", isSelected ? "0" : "-1");
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      const isActive = panel.id === `tab-${tabId}`;
      panel.classList.toggle("active", isActive);
    });
    if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.track === "function") {
      window.RecallithmTelemetry.track("tab_view", { tab: tabId });
    }
    if (tabId === "today") {
      renderToday();
    } else if (tabId === "practice") {
      setPracticeSubMode(state.practiceSubMode);
    } else if (tabId === "review") {
      setReviewSubMode(state.reviewSubMode);
    } else if (tabId === "analytics") {
      renderAnalyticsView();
    }
  }

  function bindTabs() {
    const tabBtns = Array.from(document.querySelectorAll(".tab-btn"));
    tabBtns.forEach((btn, idx) => {
      const isActive = btn.classList.contains("active");
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
      btn.setAttribute("tabindex", isActive ? "0" : "-1");
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
      btn.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
        e.preventDefault();
        let nextIdx = idx;
        if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabBtns.length;
        else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
        else if (e.key === "Home") nextIdx = 0;
        else if (e.key === "End") nextIdx = tabBtns.length - 1;
        const nextBtn = tabBtns[nextIdx];
        if (nextBtn) {
          switchTab(nextBtn.dataset.tab);
          nextBtn.focus();
        }
      });
    });
  }

  function syncSettingsUI() {
    const retention = Number(state.settings?.fsrsRetention ?? 0.9);
    const autoFsrs = state.settings?.autoFsrsOnNext !== false;
    const retSel = $("mj-fsrs-retention");
    if (retSel) {
      const targetStr = retention.toFixed(2);
      const hasOption = Array.from(retSel.options).some((o) => o.value === targetStr);
      if (hasOption) retSel.value = targetStr;
    }
    const autoChk = $("mj-auto-fsrs-toggle");
    if (autoChk) autoChk.checked = autoFsrs;
    syncProfileFormUI();
  }

  function syncProfileFormUI() {
    const prof = state.settings?.studentProfile || {};
    const nameEl = $("prof-name");
    const dateEl = $("prof-exam-date");
    const targetEl = $("prof-target-score");
    const baseEl = $("prof-baseline-score");
    const caseEl = $("prof-show-case-study");
    const consentEl = $("prof-analytics-consent");

    if (nameEl && typeof prof.displayName === "string") nameEl.value = prof.displayName;
    if (dateEl && typeof prof.examDate === "string") dateEl.value = prof.examDate;
    if (targetEl && Number.isFinite(Number(prof.targetScore)) && Number(prof.targetScore) > 0) {
      targetEl.value = String(prof.targetScore);
    }
    if (baseEl && Number.isFinite(Number(prof.baselineScore)) && Number(prof.baselineScore) > 0) {
      baseEl.value = String(prof.baselineScore);
    }
    if (caseEl && typeof prof.showCaseStudy === "boolean") caseEl.checked = prof.showCaseStudy;
    if (consentEl) consentEl.checked = Boolean(state.settings?.analyticsConsent);
  }

  async function saveUserSettings(patch) {
    const next = {
      fsrsRetention: patch.fsrsRetention !== undefined ? Number(patch.fsrsRetention) : Number(state.settings?.fsrsRetention ?? 0.9),
      autoFsrsOnNext: typeof patch.autoFsrsOnNext === "boolean" ? patch.autoFsrsOnNext : state.settings?.autoFsrsOnNext !== false,
      studentProfile: patch.studentProfile !== undefined ? patch.studentProfile : state.settings?.studentProfile,
      analyticsConsent: typeof patch.analyticsConsent === "boolean" ? patch.analyticsConsent : Boolean(state.settings?.analyticsConsent),
    };
    state.settings = next;
    syncSettingsUI();
    try {
      const res = await api("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      if (res.settings) {
        state.settings = {
          fsrsRetention: Number(res.settings.fsrsRetention ?? 0.9),
          autoFsrsOnNext: res.settings.autoFsrsOnNext !== false,
          studentProfile: res.settings.studentProfile || state.settings.studentProfile,
          analyticsConsent: Boolean(res.settings.analyticsConsent),
        };
        syncSettingsUI();
      }
      if (state.drill.active && state.drill.mode === "cold_resolve") {
        const curQ = state.drill.items[state.drill.index];
        if (curQ && state.drill.submitted[curQ.id]) {
          renderDrillFeedback(curQ, state.drill.submitted[curQ.id]);
        }
      }
      showToast(`FSRS settings saved (Retention ${Math.round(state.settings.fsrsRetention * 100)}%)`);
    } catch (err) {
      showToast(err.message);
    }
  }

  function getQuestionFacets(q) {
    if (!q) return { difficulty_1_5: 3, cognitive_level: "apply", prerequisites: [] };
    const idxEntry = state.facetsMeta?.facetsIndex?.[q.id];
    const diffFallback = q.difficulty === "hard" ? (q.challenge ? 5 : 4) : q.difficulty === "easy" ? 2 : 3;
    const diffNum = Number(idxEntry?.difficulty_1_5 ?? q.difficulty_1_5 ?? q.facets?.difficulty_1_5 ?? diffFallback);
    const cog = String(idxEntry?.cognitive_level ?? q.cognitive_level ?? q.facets?.cognitive_level ?? "apply");
    const prereqs = Array.isArray(idxEntry?.prerequisite_concepts)
      ? idxEntry.prerequisite_concepts
      : Array.isArray(idxEntry?.prerequisites)
      ? idxEntry.prerequisites
      : Array.isArray(q.prerequisite_concepts)
      ? q.prerequisite_concepts
      : Array.isArray(q.prerequisites)
      ? q.prerequisites
      : Array.isArray(q.facets?.prerequisite_concepts)
      ? q.facets.prerequisite_concepts
      : Array.isArray(q.facets?.prerequisites)
      ? q.facets.prerequisites
      : [];
    return {
      difficulty_1_5: diffNum,
      cognitive_level: cog,
      prerequisites: prereqs,
      subject: idxEntry?.subject || q.section || "Math",
      topic: idxEntry?.topic || q.skill || q.domain || "",
      question_type: idxEntry?.question_type || q.type || "mcq",
    };
  }

  function updateFacetCoverageBadge() {
    const badge = $("bank-facet-coverage-badge");
    if (!badge) return;
    const f = state.facetsMeta;
    if (!f) {
      badge.textContent = "Facets: local";
      return;
    }
    const total = Number(f.totalQuestions ?? f.total ?? 0);
    const complete = Number(f.completeCount ?? f.complete ?? f.coveredCount ?? total);
    const unresolved = Number(f.unresolvedCount ?? f.unresolved ?? Math.max(0, total - complete));
    badge.textContent =
      unresolved > 0
        ? `Facets: ${complete}/${total} complete · ${unresolved} unresolved`
        : `Facets: ${complete}/${total} complete`;
    badge.className = `badge tabular ${unresolved > 0 ? "badge-warn" : "badge-ok"}`;
  }

  function populatePrereqSelect() {
    const el = $("flt-prereq");
    if (!el) return;
    const cur = el.value || "all";
    const set = new Set();
    for (const p of state.facetsMeta?.options?.prerequisites || []) {
      if (p) set.add(String(p));
    }
    const index = state.facetsMeta?.facetsIndex || {};
    for (const f of Object.values(index)) {
      for (const p of f?.prerequisite_concepts || f?.prerequisites || []) {
        if (p) set.add(String(p));
      }
    }
    for (const q of [...state.questions, ...state.practice6Bank, ...state.practice5Bank, ...state.practice4Bank]) {
      for (const p of q.prerequisite_concepts || q.prerequisites || q.facets?.prerequisite_concepts || q.facets?.prerequisites || []) {
        if (p) set.add(String(p));
      }
    }
    const sorted = Array.from(set).sort((a, b) => a.localeCompare(b));
    el.innerHTML =
      `<option value="all">All Prerequisites (${sorted.length})</option>` +
      sorted.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
    el.value = sorted.includes(cur) ? cur : "all";
  }

  async function loadFacetsMeta() {
    let facetsData = null;
    try {
      facetsData = await api("/api/facets?includePt5=1&includePt6=1");
      if (window.RecallithmOfflineDb) {
        await window.RecallithmOfflineDb.cacheSnapshot("facets", facetsData);
      }
    } catch {
      if (window.RecallithmOfflineDb) {
        try {
          facetsData = await window.RecallithmOfflineDb.getCached("facets");
        } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
      }
    }
    if (facetsData) {
      state.facetsMeta = facetsData;
      updateFacetCoverageBadge();
      populatePrereqSelect();
    }
  }

  // ---------------- BOOTSTRAP & HEADER ----------------
  async function loadPerfTelemetry() {
    if (isAppOffline()) return null;
    try {
      const res = await fetch("/api/perf");
      if (!res.ok) return null;
      const perf = await res.json();
      state.perfData = perf;
      if (window.RecallithmRichMedia && typeof window.RecallithmRichMedia.getPerfStats === "function") {
        state.clientPerf.katexStats = window.RecallithmRichMedia.getPerfStats();
      }
      if (
        $("dash-perf-telemetry") &&
        window.RecallithmAnalytics &&
        typeof window.RecallithmAnalytics.renderPerfTelemetryCard === "function"
      ) {
        window.RecallithmAnalytics.renderPerfTelemetryCard($("dash-perf-telemetry"), state.perfData, state.clientPerf);
      }
      return perf;
    } catch {
      return null;
    }
  }

  async function applyBootstrapPayload(data) {
    if (!data || typeof data !== "object") return;
    if (data.serverTime || data.coachSnapshot?.serverTime) {
      state.serverTime = data.serverTime || data.coachSnapshot?.serverTime;
    }

    const baseQuestions = (data.questions || []).filter((q) => q && q.spoiler_safe !== false);
    const richList = (data.richMediaFixture || []).filter((q) => q && q.spoiler_safe !== false);
    const byId = new Map(baseQuestions.map((q) => [q.id, q]));
    for (const rq of richList) {
      if (rq && rq.id && !byId.has(rq.id)) byId.set(rq.id, rq);
    }

    state.questions = Array.from(byId.values());
    state.practice4Bank = data.practice4Bank || [];
    state.practice5Bank = (data.practice5Bank || []).filter((q) => q && q.spoiler_safe !== false);
    state.practice6Bank = (data.practice6Bank || []).filter((q) => q && q.spoiler_safe !== false);
    state.richMediaFixture = richList;
    state.vocab = data.vocab || [];
    state.baseline = data.baseline;
    state.userProgress = data.userProgress || data.progress;
    state.analytics = data.analytics;
    state.coachSnapshot = data.coachSnapshot || null;
    state.dynamicSchedule = data.dynamicSchedule || data.plan || [];
    state.examDayTips = data.examDayTips || state.examDayTips;
    state.missJournal = data.missJournal || state.userProgress?.missJournal || [];
    state.coldResolveQueue = data.coldResolveQueue || [];
    state.officialCbCount = Number(data.officialCbCount ?? state.questions.filter((q) => q.source === "official_cb").length);
    state.quarantinedSpoilerCount = Number(data.quarantinedSpoilerCount ?? 0);
    state.calibratedCloneCount = Number(
      data.calibratedCloneCount ?? state.questions.filter((q) => q.source === "arif_calibrated_clone").length
    );
    state.skillsByDomain = data.skillsByDomain || {};

    // Ensure clean-room users without imported CB PDFs default to All Sources (including starter bank)
    if (
      state.officialCbCount === 0 &&
      Array.isArray(state.bankCriteria?.sources) &&
      state.bankCriteria.sources.length === 1 &&
      state.bankCriteria.sources[0] === "official_cb"
    ) {
      state.bankCriteria = normalizeBankCriteria({ ...state.bankCriteria, sources: [] });
    }

    // Hydrate per-question tool states from server + IndexedDB (newer timestamp wins)
    const serverTools = data.questionToolsState || state.userProgress?.questionToolsState || {};
    const mergedTools = { ...serverTools };
    if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.getAllToolStates === "function") {
      try {
        const localTools = await window.RecallithmOfflineDb.getAllToolStates();
        for (const [qid, localVal] of Object.entries(localTools || {})) {
          const srvVal = mergedTools[qid];
          if (!srvVal || Number(localVal?.updatedAt || 0) >= Number(srvVal?.updatedAt || 0)) {
            mergedTools[qid] = localVal;
          } else {
            await window.RecallithmOfflineDb.saveToolState(qid, srvVal);
          }
        }
      } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
    }
    state.toolStates = mergedTools;
    if (state.userProgress) {
      state.userProgress.questionToolsState = mergedTools;
      if (!Array.isArray(state.userProgress.markedIds)) state.userProgress.markedIds = [];
      for (const [qid, ts] of Object.entries(mergedTools)) {
        if (ts && ts.flagged && !state.userProgress.markedIds.includes(qid)) {
          state.userProgress.markedIds.push(qid);
        }
      }
    }

    if (state.userProgress?.settings) {
      state.settings = {
        fsrsRetention: Number(state.userProgress.settings.fsrsRetention ?? 0.9),
        autoFsrsOnNext: state.userProgress.settings.autoFsrsOnNext !== false,
        studentProfile: state.userProgress.settings.studentProfile || undefined,
        analyticsConsent: Boolean(state.userProgress.settings.analyticsConsent),
      };
    } else if (!isAppOffline() && !state.isOffline) {
      try {
        const setRes = await api("/api/settings");
        if (setRes.settings) {
          state.settings = {
            fsrsRetention: Number(setRes.settings.fsrsRetention ?? 0.9),
            autoFsrsOnNext: setRes.settings.autoFsrsOnNext !== false,
            studentProfile: setRes.settings.studentProfile || undefined,
            analyticsConsent: Boolean(setRes.settings.analyticsConsent),
          };
        }
      } catch (err) {
        console.warn("[recallithm] Failed to load settings:", err);
      }
    }
    if (
      window.RecallithmTelemetry &&
      typeof window.RecallithmTelemetry.setConsent === "function" &&
      typeof state.settings?.analyticsConsent === "boolean" &&
      state.settings.analyticsConsent !== window.RecallithmTelemetry.isConsented()
    ) {
      window.RecallithmTelemetry.setConsent(Boolean(state.settings.analyticsConsent));
    }

    if (state.officialCbCount === 0) {
      if ($("flt-source") && $("flt-source").value === "official_cb") $("flt-source").value = "all";
      if ($("mock-source") && $("mock-source").value === "official_cb") $("mock-source").value = "all";
      if ($("rush-source") && $("rush-source").value === "official_cb") $("rush-source").value = "all";
      if (
        state.bankCriteria &&
        Array.isArray(state.bankCriteria.sources) &&
        state.bankCriteria.sources.length === 1 &&
        state.bankCriteria.sources[0] === "official_cb"
      ) {
        state.bankCriteria.sources = [];
      }
    }
  }

  async function finalizeBootstrapRender({ includeFacets = true } = {}) {
    if (includeFacets) {
      await loadFacetsMeta();
    }
    if (!state._bankFiltersHydrated) {
      const bfApi = getBankFiltersApi();
      const saved = bfApi && typeof bfApi.loadLastBankFilters === "function" ? bfApi.loadLastBankFilters() : null;
      if (saved) {
        state.bankCriteria = normalizeBankCriteria(saved);
        if (
          state.officialCbCount === 0 &&
          state.bankCriteria.sources.length === 1 &&
          state.bankCriteria.sources[0] === "official_cb"
        ) {
          state.bankCriteria.sources = [];
        }
      } else {
        state.bankCriteria = getDefaultBankCriteria();
      }
      state._bankFiltersHydrated = true;
    }
    const activeCriteria = getBankCriteria();
    if ($("flt-section")) $("flt-section").value = activeCriteria.section;
    populateDomainSelects();
    populateSkillSelect();
    syncBankControlsFromCriteria();
    renderCustomPresets();
    populateRushDomains();
    populateMissJournalDomains();
    syncSettingsUI();
    if (window.RecallithmRichMedia && typeof window.RecallithmRichMedia.getPerfStats === "function") {
      state.clientPerf.katexStats = window.RecallithmRichMedia.getPerfStats();
    }
    if (state.clientPerf.clientBootMs === null) {
      const nowMs =
        typeof performance !== "undefined" && typeof performance.now === "function"
          ? performance.now()
          : Date.now();
      state.clientPerf.clientBootMs = Math.max(0, Math.round((nowMs - bootStartMs) * 100) / 100);
    }
    renderAll();
    hydrateCalculatorFromLatestMock();
    updateOfflineOutboxBadge();
    loadAndRenderDbHealth();
  }

  async function loadBootstrap() {
    let fast = { snapshot: null, etag: null, hit: false, hydrationMs: null };
    if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.getFastBootstrapSnapshot === "function") {
      try {
        fast = await window.RecallithmOfflineDb.getFastBootstrapSnapshot();
      } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
    }
    if (fast && fast.hydrationMs !== undefined && fast.hydrationMs !== null) {
      state.clientPerf.idbHydrationMs = fast.hydrationMs;
    }

    let appliedFast = false;
    if (fast && fast.hit && fast.snapshot) {
      await applyBootstrapPayload(fast.snapshot);
      if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.getCached === "function") {
        try {
          const cachedFacets = await window.RecallithmOfflineDb.getCached("facets");
          if (cachedFacets) {
            state.facetsMeta = cachedFacets;
            updateFacetCoverageBadge();
            populatePrereqSelect();
          }
        } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
      }
      await finalizeBootstrapRender({ includeFacets: false });
      appliedFast = true;
    }

    if (isAppOffline()) {
      let data = fast?.snapshot || null;
      if (!data && window.RecallithmOfflineDb) {
        data = await window.RecallithmOfflineDb.getCached("bootstrap");
      }
      if (!data) {
        throw new Error("Offline with no cached bootstrap snapshot yet.");
      }
      if (!appliedFast) {
        await applyBootstrapPayload(data);
        await finalizeBootstrapRender({ includeFacets: true });
      }
      setConnectionStatus(
        true,
        state.simOffline
          ? "Simulated offline mode — loaded cached workspace from IndexedDB."
          : "Browser offline — loaded cached workspace from IndexedDB."
      );
      return;
    }

    try {
      const reqHeaders = fast?.etag ? { "If-None-Match": fast.etag } : {};
      const res = await fetch("/api/bootstrap", { headers: reqHeaders });
      if (res.status === 304) {
        setConnectionStatus(false);
        if (!appliedFast && fast?.snapshot) {
          await applyBootstrapPayload(fast.snapshot);
          await finalizeBootstrapRender({ includeFacets: true });
        } else {
          loadFacetsMeta();
          renderCoachAnalytics();
        }
        return;
      }

      if (!res.ok) {
        const err = new Error(`Request failed (${res.status})`);
        err.status = res.status;
        if (res.status >= 502) err.isNetworkError = true;
        throw err;
      }

      const data = await res.json();
      const etag = res.headers.get("ETag");
      setConnectionStatus(false);
      if (window.RecallithmOfflineDb) {
        await window.RecallithmOfflineDb.cacheSnapshot("bootstrap", data);
        if (data.coachSnapshot) {
          await window.RecallithmOfflineDb.cacheSnapshot("coach_snapshot", data.coachSnapshot);
        }
        if (etag && typeof window.RecallithmOfflineDb.saveBootstrapEtag === "function") {
          await window.RecallithmOfflineDb.saveBootstrapEtag(etag);
        }
      }
      await applyBootstrapPayload(data);
      await finalizeBootstrapRender({ includeFacets: true });
    } catch (err) {
      if (!appliedFast) {
        let fallback = null;
        if (window.RecallithmOfflineDb) {
          fallback = await window.RecallithmOfflineDb.getCached("bootstrap");
        }
        if (!fallback) throw err;
        await applyBootstrapPayload(fallback);
        await finalizeBootstrapRender({ includeFacets: true });
      }
      setConnectionStatus(true, "Offline mode — loaded cached workspace from IndexedDB.");
    }
  }

  function populateDomainSelects() {
    const flt = $("flt-domain");
    const pdfDom = $("pdf-domain-select");
    const c = getBankCriteria();
    const secVal = c.section || ($("flt-section") ? $("flt-section").value : "all");
    const allowedDomains =
      secVal === "RW"
        ? ALL_DOMAINS.slice(0, 4)
        : secVal === "Math"
        ? ALL_DOMAINS.slice(4)
        : ALL_DOMAINS;

    if (flt) {
      flt.innerHTML =
        `<option value="all">All ${secVal === "all" ? "8 " : ""}Domains</option>` +
        allowedDomains.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
      syncSelectWithList(flt, c.domains, { allValue: "all", multiLabel: "domains" });
    }

    if (pdfDom) {
      pdfDom.innerHTML =
        `<option value="auto">Auto-detect</option>` +
        ALL_DOMAINS.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
    }
  }

  function populateSkillSelect() {
    const skillEl = $("flt-skill");
    if (!skillEl) return;
    const c = getBankCriteria();
    const skills = getAvailableSkillsForCriteria(c);
    skillEl.innerHTML =
      `<option value="all">All Skills (${skills.length})</option>` +
      skills.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
    syncSelectWithList(skillEl, c.skills, { allValue: "all", multiLabel: "skills" });
  }

  function renderHeader() {
    const dueCount =
      state.coachSnapshot?.fsrs_miss_due_count ??
      (state.missJournal || []).filter((e) => !e.coldResolved).length;
    const reviewCountEl = $("tab-review-count");
    if (reviewCountEl) {
      reviewCountEl.textContent = String(dueCount);
      reviewCountEl.classList.toggle("hidden", !dueCount || dueCount <= 0);
    }
  }

  function computeLocalFacetedAccuracy(filters = {}) {
    const attempts = state.userProgress?.attempts || [];
    const qMap = new Map([...state.questions, ...state.practice5Bank, ...state.practice6Bank].map((q) => [q.id, q]));
    const seen = new Set();
    const filtered = [];
    for (const att of attempts) {
      const q = qMap.get(att.questionId);
      const facets = getQuestionFacets(q || { section: att.section, domain: att.domain, skill: att.skill });
      const isFirst = !seen.has(att.questionId);
      seen.add(att.questionId);
      const tSec = Number(att.timeSec || 0);
      const tb = tSec < 30 ? "fast_<30s" : tSec <= 60 ? "normal_30_60s" : tSec <= 95 ? "slow_60_95s" : "sink_>95s";

      if (filters.subject && filters.subject !== "all" && facets.subject !== filters.subject) continue;
      if (filters.topic && facets.topic !== filters.topic) continue;
      if (filters.minDifficulty && facets.difficulty_1_5 < Number(filters.minDifficulty)) continue;
      if (filters.cognitiveLevel && filters.cognitiveLevel !== "all" && facets.cognitive_level !== filters.cognitiveLevel) continue;
      if (filters.questionType && filters.questionType !== "all" && facets.question_type !== filters.questionType) continue;
      if (filters.timeBucket && filters.timeBucket !== "all" && tb !== filters.timeBucket) continue;
      if (filters.exposure === "first" && !isFirst) continue;
      if (filters.exposure === "review" && isFirst) continue;
      filtered.push({ att, facets, tSec });
    }
    const total = filtered.length;
    const correct = filtered.filter((x) => x.att.correct).length;
    const avgSec = total > 0 ? Math.round(filtered.reduce((s, x) => s + x.tSec, 0) / total) : 0;
    const byTopicMap = new Map();
    for (const item of filtered) {
      const k = item.facets.topic || item.att.domain || "General";
      const cur = byTopicMap.get(k) || { topic: k, subject: item.facets.subject, attempts: 0, correct: 0, sumSec: 0 };
      cur.attempts += 1;
      if (item.att.correct) cur.correct += 1;
      cur.sumSec += item.tSec;
      byTopicMap.set(k, cur);
    }
    const breakdown = Array.from(byTopicMap.values()).map((r) => ({
      topic: r.topic,
      subject: r.subject,
      attempts: r.attempts,
      correct: r.correct,
      accuracy: r.attempts ? r.correct / r.attempts : 0,
      avg_sec: r.attempts ? Math.round(r.sumSec / r.attempts) : 0,
    }));
    return {
      ok: true,
      offlineFallback: true,
      attempts: total,
      correct,
      accuracy: total ? correct / total : 0,
      avg_sec: avgSec,
      breakdown,
    };
  }

  async function queryFacetedAccuracy(filters = {}) {
    state.facetExplorerFilters = { ...filters };
    const params = new URLSearchParams();
    if (filters.subject) params.set("subject", filters.subject);
    if (filters.topic) params.set("topic", filters.topic);
    if (filters.minDifficulty) params.set("minDifficulty", String(filters.minDifficulty));
    if (filters.cognitiveLevel) params.set("cognitiveLevel", filters.cognitiveLevel);
    if (filters.questionType) params.set("questionType", filters.questionType);
    if (filters.timeBucket) params.set("timeBucket", filters.timeBucket);
    if (filters.exposure) params.set("exposure", filters.exposure);

    let result;
    if (isAppOffline()) {
      result = computeLocalFacetedAccuracy(filters);
    } else {
      try {
        result = await api(`/api/analytics/faceted?${params.toString()}`);
      } catch {
        result = computeLocalFacetedAccuracy(filters);
      }
    }
    state.facetExplorerResult = result;
    return result;
  }

  function getAllSearchableQuestions() {
    const seen = new Set();
    const out = [];
    for (const list of [
      state.practice6Bank || [],
      state.practice5Bank || [],
      state.practice4Bank || [],
      state.questions || [],
    ]) {
      for (const q of list) {
        if (!q || !q.id || q.spoiler_safe === false || seen.has(q.id)) continue;
        seen.add(q.id);
        out.push(q);
      }
    }
    return out;
  }

  function handleQuadrantDrill(quadrantKey, metric) {
    const allQs = getAllSearchableQuestions();
    const byId = new Map();
    const byCb = new Map();
    for (const q of allQs) {
      byId.set(q.id, q);
      if (q.cb_qid) {
        byCb.set(String(q.cb_qid), q);
        byCb.set(`CB-${q.cb_qid}`, q);
      }
    }

    const picked = [];
    const seenIds = new Set();
    const pushQ = (q) => {
      if (!q || !q.id || seenIds.has(q.id)) return;
      seenIds.add(q.id);
      picked.push(q);
    };

    const metricIds = Array.isArray(metric?.questionIds) ? metric.questionIds : [];
    for (const rawId of metricIds) {
      const id = String(rawId || "").trim();
      if (!id) continue;
      pushQ(byId.get(id) || byCb.get(id));
    }

    if (picked.length === 0) {
      const wrongAttempts = (state.userProgress?.attempts || [])
        .filter((att) => att && !att.correct)
        .slice()
        .reverse();
      const matchingBucket = wrongAttempts.filter((att) => {
        const t = Number(att.timeSec || 0);
        return quadrantKey === "rush_error" ? t < 25 : t >= 25;
      });
      const fallbackPool = matchingBucket.length > 0 ? matchingBucket : wrongAttempts;
      for (const att of fallbackPool) {
        pushQ(byId.get(att.questionId) || byCb.get(att.questionId));
      }
    }

    if (picked.length === 0) {
      showToast("No matching questions available in local banks for this quadrant yet.");
      return;
    }

    const label =
      quadrantKey === "rush_error"
        ? `Rush Error Drill (${picked.length} Qs)`
        : `Time-Sink Miss Drill (${picked.length} Qs)`;
    launchBluebookDrill(picked.slice(0, 25), 0, { mode: "drill", label });
  }

  function renderCoachAnalytics() {
    if (!window.RecallithmAnalytics) return;
    const snap = state.coachSnapshot;
    const attempts = state.userProgress?.attempts || [];

    if ($("an-activity-heatmap") && typeof window.RecallithmAnalytics.renderCompactActivityHeatmap === "function") {
      window.RecallithmAnalytics.renderCompactActivityHeatmap($("an-activity-heatmap"), attempts);
    }
    if ($("an-domain-skill-mastery") && typeof window.RecallithmAnalytics.renderUnifiedDomainSkillMastery === "function") {
      window.RecallithmAnalytics.renderUnifiedDomainSkillMastery(
        $("an-domain-skill-mastery"),
        snap,
        state.analytics?.domain_stats || snap?.domain_stats,
        (target) => {
          clearBankFiltersToDefaults(null, { save: false });
          updateBankCriteria(
            {
              section: target.section || "all",
              domains: target.domain ? [target.domain] : [],
              skills: target.skill ? [target.skill] : [],
            },
            { resetPage: true, save: true, render: false }
          );
          switchTab("practice");
          syncPracticeLiveStream(true);
        }
      );
    }
    if ($("dash-time-quadrants") && typeof window.RecallithmAnalytics.renderTimeAccuracyQuadrants === "function") {
      window.RecallithmAnalytics.renderTimeAccuracyQuadrants($("dash-time-quadrants"), snap, handleQuadrantDrill);
    }
    if ($("dash-fsrs6-curve") && typeof window.RecallithmAnalytics.renderFsrs6ForgettingCurve === "function") {
      window.RecallithmAnalytics.renderFsrs6ForgettingCurve($("dash-fsrs6-curve"), snap);
    }
  }

  function handleHeatmapCellDrill(spec) {
    if (!spec) return;
    const section = spec.section || "RW";
    const domain = spec.domain || "";
    const targetDiff = spec.difficulty || "medium";
    const targetCount = 10;

    const preferOfficial = state.officialCbCount > 0;
    clearBankFiltersToDefaults(preferOfficial ? "official_cb" : "all", { save: false });
    updateBankCriteria(
      {
        section,
        domains: domain ? [domain] : [],
        difficulty: targetDiff,
      },
      { resetPage: true, save: true, render: true }
    );

    let pool = state.questions.filter(
      (q) =>
        q &&
        q.spoiler_safe !== false &&
        (!preferOfficial || q.source === "official_cb") &&
        q.section === section &&
        q.domain === domain &&
        q.difficulty === targetDiff
    );
    if (pool.length === 0 && preferOfficial) {
      pool = state.questions.filter(
        (q) =>
          q &&
          q.spoiler_safe !== false &&
          q.section === section &&
          q.domain === domain &&
          q.difficulty === targetDiff
      );
    }
    if (pool.length === 0) {
      switchTab("bank");
      showToast(`No ${targetDiff} questions found for ${section} · ${domain}.`);
      return;
    }

    const attemptedSet = new Set((state.userProgress?.attempts || []).map((a) => a.questionId));
    const fresh = pool.filter((q) => !attemptedSet.has(q.id));
    const seen = pool.filter((q) => attemptedSet.has(q.id));
    const picked = [...fresh, ...seen].slice(0, targetCount);

    launchBluebookDrill(picked, 0, {
      mode: "drill",
      label: `${picked.length}-Q ${targetDiff} · ${domain}`,
    });
  }

  function handleSkillMatrixDrill(spec) {
    if (!spec) return;
    const section = spec.section || "RW";
    const domain = spec.domain || "";
    const skill = spec.skill || "";
    const targetDiff = spec.difficulty || "medium";
    const targetCount = Number(spec.count) > 0 ? Number(spec.count) : 10;
    const normTargetSkill = normalizeSkillName(skill);

    clearBankFiltersToDefaults("official_cb", { save: false });
    updateBankCriteria(
      {
        section,
        domains: domain ? [domain] : [],
        skills: skill ? [skill] : [],
        difficulty: targetDiff,
      },
      { resetPage: true, save: true, render: true }
    );

    const strictPool = state.questions.filter(
      (q) =>
        q &&
        q.spoiler_safe !== false &&
        q.source === "official_cb" &&
        q.section === section &&
        q.domain === domain &&
        normalizeSkillName(q.skill) === normTargetSkill &&
        q.difficulty === targetDiff
    );

    if (strictPool.length === 0) {
      switchTab("bank");
      showToast(`No Official CB ${targetDiff} questions found for ${skill}.`);
      return;
    }

    const attemptedSet = new Set((state.userProgress?.attempts || []).map((a) => a.questionId));
    const fresh = strictPool.filter((q) => !attemptedSet.has(q.id));
    const seen = strictPool.filter((q) => attemptedSet.has(q.id));
    const picked = [...fresh, ...seen].slice(0, targetCount);

    launchBluebookDrill(picked, 0, {
      mode: "drill",
      label: `${picked.length}-Q Med · ${skill}`,
    });
  }

  function renderAll() {
    renderHeader();
    renderToday();
    renderReviewDueQueue();
    renderAnalyticsView();
    renderBankList();
    renderMockHistory();
    renderMissJournalTab();
    renderVocabTab();
  }

  function renderToday() {
    const heroSlot = $("today-hero-slot");
    const kpiSlot = $("today-kpis-slot");
    if (!heroSlot || !kpiSlot) return;

    const up = state.userProgress || {};
    const attempts = up.attempts || [];
    const mjList = state.missJournal || [];
    const openMisses = mjList.filter((e) => !e.coldResolved);
    const dueCount = Number(state.coachSnapshot?.fsrs_miss_due_count ?? state.coldResolveQueue?.length ?? 0);
    const coldSub = $("ql-cold-sub");
    if (coldSub) {
      coldSub.textContent = dueCount > 0 ? `${dueCount} due for review today` : `${openMisses.length} open in queue`;
    }

    if (attempts.length === 0 && !state.demoMode) {
      kpiSlot.classList.add("hidden");
      kpiSlot.innerHTML = "";
      heroSlot.innerHTML = `
        <article class="card today-welcome-card">
          <div class="today-welcome-copy">
            <span class="today-eyebrow">Free Digital SAT workbench · Local-first · Human-verified items</span>
            <h2 class="today-headline">Practice Digital SAT questions with spaced repetition.</h2>
            <p class="muted today-subcopy">Drill targeted Reading &amp; Writing and Math sets, catch traps in an automatic mistake journal, and review unresolved misses on an FSRS-6 forgetting curve. Zero ads, zero paywalls, zero AI-paraphrased questions.</p>
          </div>
          <div class="today-welcome-actions">
            <button type="button" class="btn btn-primary" id="btn-today-start-5">Start 5-Question Drill</button>
            <button type="button" class="btn btn-outline" id="btn-today-import-pdf">Import Official CB PDF</button>
            <button type="button" class="btn btn-ghost btn-sm today-demo-link" id="btn-today-load-demo">Load sample data</button>
          </div>
        </article>
      `;
      $("btn-today-start-5")?.addEventListener("click", () => {
        const items = state.questions.slice(0, 5);
        launchBluebookDrill(items, 0, { mode: "drill", label: "5-Question Starter Drill", stayInChrome: true });
      });
      $("btn-today-import-pdf")?.addEventListener("click", openImportModal);
      $("btn-today-load-demo")?.addEventListener("click", enterDemoMode);
      return;
    }

    const correctCount = attempts.filter((a) => a.correct).length;
    const accPct = attempts.length > 0 ? Math.round((correctCount / attempts.length) * 100) : 0;
    const rwAvg = Number(state.analytics?.pacing_summary?.rwAvgSec || 0);
    const mathAvg = Number(state.analytics?.pacing_summary?.mathAvgSec || 0);
    const paceLabel = rwAvg || mathAvg ? `${rwAvg || "—"}s RW · ${mathAvg || "—"}s Math` : "—";
    const prof = state.settings?.studentProfile || {};
    const customExamDate = prof.examDate && /^\d{4}-\d{2}-\d{2}$/.test(prof.examDate) ? prof.examDate : "";
    const examDaysLeft = customExamDate
      ? Math.max(0, Math.ceil((Date.parse(`${customExamDate}T08:00:00`) - Date.now()) / 86_400_000))
      : null;

    const weakestDom = Object.entries(state.analytics?.domain_stats || state.coachSnapshot?.domain_stats || {})
      .filter(([, st]) => Number(st?.attempts || 0) > 0)
      .sort((a, b) => Number(a[1].accuracy_pct || 0) - Number(b[1].accuracy_pct || 0))[0];

    const hasDue = dueCount > 0;
    const nextTitle = hasDue
      ? `${dueCount} FSRS ${dueCount === 1 ? "review" : "reviews"} due today`
      : weakestDom
        ? `Strengthen ${weakestDom[0]} (${weakestDom[1].accuracy_pct}%)`
        : "Continue focused practice stream";
    const nextDesc = hasDue
      ? "Solve due misses cold before memory decays below 90% retrievability."
      : weakestDom
        ? "Targeted Medium and Hard sets raise score fastest where accuracy lags."
        : "Pick a section or jump straight into unanswered Hard questions.";
    const nextCta = hasDue ? `Start Review (${dueCount})` : "Start Practice";

    heroSlot.innerHTML = `
      <article class="card today-next-card">
        <div class="today-next-main">
          <span class="today-eyebrow">Next best action</span>
          <h2 class="today-headline">${esc(nextTitle)}</h2>
          <p class="muted today-subcopy">${esc(nextDesc)}</p>
        </div>
        <div class="today-next-actions">
          <button type="button" class="btn btn-primary" id="btn-today-next-action">${esc(nextCta)}</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-today-open-analytics">View Analytics</button>
        </div>
      </article>
    `;

    $("btn-today-next-action")?.addEventListener("click", () => {
      if (hasDue) {
        launchFsrsColdResolveFlow();
      } else if (weakestDom) {
        clearBankFiltersToDefaults(null, { save: false });
        updateBankCriteria({ domains: [weakestDom[0]] }, { resetPage: true, save: true, render: false });
        switchTab("practice");
        syncPracticeLiveStream(true);
      } else {
        switchTab("practice");
      }
    });
    $("btn-today-open-analytics")?.addEventListener("click", () => switchTab("analytics"));

    const kpiItems = [
      { label: "FSRS Due Today", val: String(dueCount), sub: `${openMisses.length} open misses` },
      { label: "Accuracy & Pace", val: `${accPct}%`, sub: `${attempts.length} Qs · ${paceLabel}` },
      { label: "Cold Re-Solves", val: `${mjList.filter((m) => m.coldResolved).length} / ${mjList.length}`, sub: "Verified cold mastery" },
    ];
    if (examDaysLeft !== null) {
      kpiItems.push({ label: "Exam Countdown", val: `${examDaysLeft}d`, sub: customExamDate });
    }

    kpiSlot.classList.remove("hidden");
    kpiSlot.innerHTML = kpiItems
      .map(
        (k) => `
          <div class="today-kpi-item">
            <span class="today-kpi-label">${esc(k.label)}</span>
            <strong class="today-kpi-val tabular">${esc(k.val)}</strong>
            <span class="muted today-kpi-sub tabular">${esc(k.sub)}</span>
          </div>
        `
      )
      .join("");
  }

  function renderReviewDueQueue() {
    const listEl = $("review-due-list");
    const subEl = $("review-due-subtitle");
    const startBtn = $("btn-start-review-session");
    if (!listEl) return;

    const queue = (state.coldResolveQueue && state.coldResolveQueue.length > 0
      ? state.coldResolveQueue
      : (state.missJournal || []).filter((e) => !e.coldResolved));

    if (subEl) {
      subEl.textContent =
        queue.length > 0
          ? `${queue.length} unresolved ${queue.length === 1 ? "item" : "items"} ready for cold re-solve review`
          : "All due FSRS-6 reviews cleared. Wrong drill answers queue here automatically.";
    }
    if (startBtn) {
      startBtn.disabled = queue.length === 0;
      startBtn.textContent = queue.length > 0 ? `Start Review Session (${queue.length})` : "No Reviews Due";
    }

    if (queue.length === 0) {
      listEl.innerHTML = `<p class="muted" style="margin:6px 0;">Nothing due right now. Practice new questions to surface traps and build your spaced-repetition queue.</p>`;
      return;
    }

    listEl.innerHTML = queue
      .slice(0, 12)
      .map(
        (entry) => `
          <div class="stack-item review-due-row">
            <div>
              <strong>${esc(entry.questionId)}</strong>
              <span class="badge">${esc(entry.section || "SAT")}</span>
              <span class="muted"> · ${esc(entry.skill || entry.domain || "General")}</span>
              <div class="muted" style="font-size:0.84rem;margin-top:2px;">${esc(entry.fixingRule || entry.whyMissed || "Solve cold without hints")}</div>
            </div>
            <div class="btn-row">
              <span class="muted tabular" style="font-size:0.8rem;">Due ${esc(entry.fsrs?.dueDate || "today")}</span>
              <button type="button" class="btn btn-outline btn-xs review-single-btn" data-review-id="${esc(entry.id || entry.questionId)}">Solve Cold</button>
            </div>
          </div>
        `
      )
      .join("");

    listEl.querySelectorAll(".review-single-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-review-id");
        const found = queue.find((e) => String(e.id || e.questionId) === String(key));
        if (found) launchColdResolveFlow(found);
      });
    });
  }

  function renderAnalyticsView() {
    if (state.activeTab === "analytics" && !window.RecallithmAnalytics && window.RecallithmChunks?.loadAnalytics) {
      window.RecallithmChunks.loadAnalytics()
        .then(() => {
          if (state.activeTab === "analytics") renderAnalyticsView();
        })
        .catch((err) => console.warn("[recallithm] Failed to lazy-load analytics chunk:", err));
    }
    const a = state.analytics;
    const up = state.userProgress || {};
    const attempts = up.attempts || [];
    const mocks = up.mockHistory || [];

    const bandEl = $("trend-band-badge");
    if (bandEl) {
      bandEl.textContent =
        attempts.length > 0 || mocks.length > 0
          ? `Band: ${a?.confidence_band?.low || 400}–${a?.confidence_band?.high || 1600}`
          : "No score data yet";
    }

    const summaryEl = $("an-readiness-summary");
    if (summaryEl) {
      if (attempts.length === 0 && mocks.length === 0 && !state.demoMode) {
        summaryEl.innerHTML = `<p class="muted" style="margin:0;">Complete a drill or adaptive mock (or click <strong>Load sample data</strong> on Today) to see live score projections.</p>`;
      } else {
        const total = a?.total ?? 0;
        const rw = a?.rw ?? 0;
        const math = a?.math ?? 0;
        const buffered = a?.bluebook_buffered_total ?? Math.max(400, total - 50);
        const target = state.settings?.studentProfile?.targetScore || 1450;
        summaryEl.innerHTML = `
          <div class="an-stat-cell">
            <span class="muted">Projected Total</span>
            <strong class="tabular">${total} / 1600</strong>
          </div>
          <div class="an-stat-cell">
            <span class="muted">Reading &amp; Writing</span>
            <strong class="tabular">${rw} / 800</strong>
          </div>
          <div class="an-stat-cell">
            <span class="muted">Math</span>
            <strong class="tabular">${math} / 800</strong>
          </div>
          <div class="an-stat-cell">
            <span class="muted">Buffered (−50) / Goal</span>
            <strong class="tabular">${buffered} / ${target}</strong>
          </div>
        `;
      }
    }

    const calcTargetBadge = $("calc-target-badge");
    if (calcTargetBadge) {
      const target = state.settings?.studentProfile?.targetScore || 1450;
      calcTargetBadge.textContent = `Target: ${target}+`;
    }

    renderScoreTrendSvg();
    renderCoachAnalytics();
  }

  function renderDashboard() {
    renderToday();
    renderAnalyticsView();
  }

  function renderScoreTrendSvg() {
    const chartEl = $("score-trend-chart");
    if (!chartEl) return;
    const a = state.analytics;
    const mocks = state.userProgress?.mockHistory || [];
    const attempts = state.userProgress?.attempts || [];
    const targetScore = Number(state.settings?.studentProfile?.targetScore || 1450);
    const baselineScore = Number(state.settings?.studentProfile?.baselineScore || 0);

    if (attempts.length === 0 && mocks.length === 0 && !state.demoMode) {
      chartEl.innerHTML = `<div class="empty-chart-placeholder muted">Complete an Adaptive Mock or practice set to chart your 400–1600 score progression.</div>`;
      return;
    }

    const points = [];
    if (baselineScore >= 400 && mocks.length === 0) {
      points.push({ label: "Baseline", score: baselineScore });
    }
    mocks.slice(-6).forEach((m, idx) => {
      points.push({ label: `Mock ${idx + 1} (${m.rw}/${m.math})`, score: Number(m.total || 1000) });
    });
    if (a?.total) {
      points.push({ label: "Live Proj", score: Number(a.total) });
    }
    if (points.length === 0) return;

    const W = 560;
    const H = 220;
    const padL = 48;
    const padR = 26;
    const padT = 24;
    const padB = 34;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const yFor = (score) => padT + innerH - ((score - 400) / 1200) * innerH;
    const xFor = (i) =>
      points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;

    const coords = points.map((p, i) => ({ x: xFor(i), y: yFor(p.score), ...p }));
    const targetY = yFor(targetScore);

    let lineD = "";
    if (coords.length === 1) {
      lineD = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    } else {
      lineD = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
      for (let i = 0; i < coords.length - 1; i++) {
        const p0 = coords[i];
        const p1 = coords[i + 1];
        const cx = ((p0.x + p1.x) / 2).toFixed(1);
        lineD += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      }
    }
    const baseBottom = padT + innerH;
    const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${baseBottom} L ${coords[0].x.toFixed(1)} ${baseBottom} Z`;

    const gridLines = [600, 800, 1000, 1200, 1400, 1600]
      .map((v) => {
        const y = yFor(v).toFixed(1);
        return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--border)" stroke-width="1"/>
                <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" font-size="10" font-family="var(--font-mono, 'JetBrains Mono', monospace)" style="font-variant-numeric:tabular-nums;" fill="var(--ink-muted)">${v}</text>`;
      })
      .join("");

    const dots = coords
      .map((c) => {
        const x = c.x.toFixed(1);
        const y = c.y.toFixed(1);
        return `<circle cx="${x}" cy="${y}" r="4.5" fill="var(--accent-text, var(--accent, #C2410C))" stroke="var(--surface, #FFFDF9)" stroke-width="2"/>
                <text x="${x}" y="${Number(y) - 10}" text-anchor="middle" font-size="10.5" font-weight="700" font-family="var(--font-mono, 'JetBrains Mono', monospace)" style="font-variant-numeric:tabular-nums;" fill="var(--ink)">${c.score}</text>
                <text x="${x}" y="${H - 10}" text-anchor="middle" font-size="10" font-family="var(--font-mono, 'JetBrains Mono', monospace)" style="font-variant-numeric:tabular-nums;" fill="var(--ink-muted)">${esc(c.label)}</text>`;
      })
      .join("");

    chartEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="400 to 1600 Score Trend">
        <defs>
          <linearGradient id="scoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent, #C2410C)" stop-opacity="0.24" />
            <stop offset="100%" stop-color="var(--accent, #C2410C)" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${gridLines}
        <line x1="${padL}" y1="${targetY.toFixed(1)}" x2="${W - padR}" y2="${targetY.toFixed(1)}" stroke="var(--ok, #1F6F54)" stroke-dasharray="5 4" stroke-width="1.5"/>
        <text x="${padL + 6}" y="${(targetY - 6).toFixed(1)}" text-anchor="start" font-size="10" font-weight="700" font-family="var(--font-mono, 'JetBrains Mono', monospace)" style="font-variant-numeric:tabular-nums;" fill="var(--ok-ink, var(--ok, #1F6F54))">Target ${targetScore}</text>
        ${coords.length > 1 ? `<path d="${areaD}" fill="url(#scoreAreaGrad)" /><path d="${lineD}" fill="none" stroke="var(--accent-text, var(--accent, #C2410C))" stroke-width="2.4" stroke-linecap="square" />` : ""}
        ${dots}
      </svg>
    `;
  }

  function renderDomainWeaknessMap() {
    const mastery = state.analytics?.domain_mastery || {};
    const cards = ALL_DOMAINS.map((domain) => {
      const m = mastery[domain];
      if (!m) return "";
      const bars = Array.from({ length: 7 }, (_, i) => {
        const filled = i < m.projectedBars;
        const cls = !filled
          ? ""
          : m.projectedBars >= 6
          ? "filled-good"
          : m.projectedBars >= 5
          ? "filled-mid"
          : "filled-weak";
        return `<span class="bar-seg ${cls}"></span>`;
      }).join("");

      const accDisplay = m.attempts > 0 ? `${Math.round(m.accuracy * 100)}% (${m.correct}/${m.attempts})` : `Baseline ${m.baselineBars}/7`;
      const paceDisplay = m.avgSec > 0 ? `${m.avgSec}s / ${m.targetSec}s` : `Target ≤${m.targetSec}s`;

      return `
        <div class="domain-card ${m.needsRebalance ? "needs-rebalance" : ""}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span class="badge ${m.section === "RW" ? "badge-blue" : "badge-navy"}">${m.section}</span>
            ${m.needsRebalance ? `<span class="badge badge-danger">Priority</span>` : `<span class="badge badge-ok">On Track</span>`}
          </div>
          <strong style="font-size:0.9rem;">${esc(domain)}</strong>
          <div class="bars-row" title="Projected ${m.projectedBars}/7 bars (Baseline ${m.baselineBars}/7)">${bars}</div>
          <div class="domain-stats-row">
            <span>Acc: <strong>${accDisplay}</strong></span>
            <span>Pace: <strong>${paceDisplay}</strong></span>
          </div>
          <button class="btn btn-outline btn-xs drill-domain-btn" data-domain="${esc(domain)}">Drill This Domain →</button>
        </div>
      `;
    }).join("");

    $("domain-weakness-grid").innerHTML = cards;
    document.querySelectorAll(".drill-domain-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetDomain = btn.dataset.domain;
        clearBankFiltersToDefaults(null, { save: false });
        updateBankCriteria(
          { domains: targetDomain ? [targetDomain] : [] },
          { resetPage: true, save: true, render: false }
        );
        switchTab("bank");
        renderBankList();
      });
    });
  }

  function renderRecentLogs() {
    const logs = Object.values(state.userProgress?.dailyLog || {})
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 5);
    const mocks = (state.userProgress?.mockHistory || []).slice(-3).reverse();

    const htmlParts = [];
    for (const m of mocks) {
      const ptMatch = String(m.id || "").match(/^(PT\d+)/i);
      const mockKind =
        m.mode === "bluebook_official" || ptMatch
          ? `Bluebook ${ptMatch ? ptMatch[1].toUpperCase() : "Official"}`
          : "Adaptive Mock";
      htmlParts.push(`
        <div class="stack-item">
          <strong class="tabular">${esc(mockKind)}: ${m.total} / 1600</strong> (RW ${m.rw} [${m.rwTrack}] · Math ${m.math} [${m.mathTrack}])
          <div class="muted">${new Date(m.timestamp).toLocaleString()}</div>
        </div>
      `);
    }
    for (const l of logs) {
      htmlParts.push(`
        <div class="stack-item">
          <strong class="tabular">${esc(l.date)}</strong> · Sleep: ${l.sleepHours ?? "—"}h · Fatigue: ${l.fatigue ?? "—"}/5 · Focus: ${l.focusScore ?? "—"}/5
          ${l.notes ? `<div class="muted">${esc(l.notes)}</div>` : ""}
        </div>
      `);
    }
    $("recent-logs-list").innerHTML = htmlParts.length
      ? htmlParts.join("")
      : `<p class="muted">No fatigue check-ins or mock exams logged yet.</p>`;
  }

  function hydrateCalculatorFromLatestMock() {
    if (state._calcHydrated) return;
    const history = Array.isArray(state.userProgress?.mockHistory) ? state.userProgress.mockHistory : [];
    const latest = [...history]
      .sort((a, b) => (Date.parse(String(a?.timestamp || "")) || 0) - (Date.parse(String(b?.timestamp || "")) || 0))
      .pop();
    if (!latest) return;
    if (
      Number(latest.rwM1Correct) > 0 &&
      Number(latest.rwM2Correct) > 0 &&
      Number(latest.mathM1Correct) > 0 &&
      Number(latest.mathM2Correct) > 0
    ) {
      if ($("calc-rw-m1")) $("calc-rw-m1").value = String(latest.rwM1Correct);
      if ($("calc-rw-m2")) $("calc-rw-m2").value = String(latest.rwM2Correct);
      if ($("calc-math-m1")) $("calc-math-m1").value = String(latest.mathM1Correct);
      if ($("calc-math-m2")) $("calc-math-m2").value = String(latest.mathM2Correct);
      if (typeof syncCalculatorRanges === "function") syncCalculatorRanges();
      state._calcHydrated = true;
    }
  }

  async function updateCalculator() {
    const payload = {
      rwM1Correct: Number($("calc-rw-m1").value || 0),
      rwM1Total: 27,
      rwM2Correct: Number($("calc-rw-m2").value || 0),
      rwM2Total: 27,
      mathM1Correct: Number($("calc-math-m1").value || 0),
      mathM1Total: 22,
      mathM2Correct: Number($("calc-math-m2").value || 0),
      mathM2Total: 22,
    };
    try {
      const res = await api("/api/score-calc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      $("calc-rw-out").textContent = `${res.rw} · ${res.rwTrack === "hard" ? "Hard M2" : "Easy M2 (cap 620)"}`;
      $("calc-math-out").textContent = `${res.math} · ${res.mathTrack === "hard" ? "Hard M2" : "Easy M2 (cap 620)"}`;
      $("calc-total-out").textContent = `${res.total} / 1600`;
      if ($("calc-buffer-out")) {
        $("calc-buffer-out").textContent = `Test-Day Buffered (~−50 pts): ${Math.max(400, res.total - 50)}`;
      }
    } catch (err) {
      console.warn("[recallithm] Score calculator update skipped:", err);
    }
  }

  function syncCalculatorRanges() {
    [
      ["calc-rw-m1", "calc-rw-m1-range"],
      ["calc-rw-m2", "calc-rw-m2-range"],
      ["calc-math-m1", "calc-math-m1-range"],
      ["calc-math-m2", "calc-math-m2-range"],
    ].forEach(([numId, rangeId]) => {
      const numEl = $(numId);
      const rangeEl = $(rangeId);
      if (numEl && rangeEl) rangeEl.value = String(numEl.value || 0);
    });
  }

  function bindDashboardEvents() {
    [
      ["calc-rw-m1", "calc-rw-m1-range"],
      ["calc-rw-m2", "calc-rw-m2-range"],
      ["calc-math-m1", "calc-math-m1-range"],
      ["calc-math-m2", "calc-math-m2-range"],
    ].forEach(([numId, rangeId]) => {
      const numEl = $(numId);
      const rangeEl = $(rangeId);
      if (numEl) {
        numEl.addEventListener("input", () => {
          if (rangeEl) rangeEl.value = String(numEl.value || 0);
          updateCalculator();
        });
      }
      if (rangeEl) {
        rangeEl.addEventListener("input", () => {
          if (numEl) numEl.value = String(rangeEl.value || 0);
          updateCalculator();
        });
      }
    });

    document.querySelectorAll(".calc-preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const setVal = (id, val) => {
          const el = $(id);
          if (el && val !== undefined) el.value = String(val);
        };
        setVal("calc-rw-m1", btn.dataset.rwM1);
        setVal("calc-rw-m2", btn.dataset.rwM2);
        setVal("calc-math-m1", btn.dataset.mathM1);
        setVal("calc-math-m2", btn.dataset.mathM2);
        syncCalculatorRanges();
        updateCalculator();
      });
    });

    // Brand home link & topbar modal triggers
    $("brand-home-link")?.addEventListener("click", (e) => {
      e.preventDefault();
      switchTab("today");
    });
    $("btn-open-import-modal")?.addEventListener("click", openImportModal);
    $("import-modal-close")?.addEventListener("click", closeImportModal);
    $("import-modal")?.addEventListener("click", (e) => {
      if (e.target === $("import-modal")) closeImportModal();
    });

    $("btn-open-settings-modal")?.addEventListener("click", openSettingsModal);
    $("settings-modal-close")?.addEventListener("click", closeSettingsModal);
    $("settings-modal")?.addEventListener("click", (e) => {
      if (e.target === $("settings-modal")) closeSettingsModal();
    });

    $("btn-exit-demo")?.addEventListener("click", exitDemoMode);
    $("btn-settings-demo-toggle")?.addEventListener("click", () => {
      if (state.demoMode) exitDemoMode();
      else enterDemoMode();
    });

    // Today Quick Launch buttons
    $("ql-hard-rw")?.addEventListener("click", () => {
      clearBankFiltersToDefaults(null, { save: false });
      updateBankCriteria({ section: "RW", difficulty: "hard" }, { resetPage: true, save: true, render: false });
      switchTab("practice");
      syncPracticeLiveStream(true);
    });
    $("ql-hard-math")?.addEventListener("click", () => {
      clearBankFiltersToDefaults(null, { save: false });
      updateBankCriteria({ section: "Math", difficulty: "hard" }, { resetPage: true, save: true, render: false });
      switchTab("practice");
      syncPracticeLiveStream(true);
    });
    $("ql-cold-resolve")?.addEventListener("click", () => {
      const queue = state.coldResolveQueue || [];
      if (queue.length > 0) {
        launchFsrsColdResolveFlow();
      } else {
        switchTab("review");
      }
    });
    $("ql-timed-mock")?.addEventListener("click", () => {
      switchTab("mock");
    });

    // Sub-mode underline tabs for Practice & Review
    document.querySelectorAll("[data-practice-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setPracticeSubMode(btn.dataset.practiceMode));
    });
    document.querySelectorAll("[data-review-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setReviewSubMode(btn.dataset.reviewMode));
    });
    $("btn-start-review-session")?.addEventListener("click", () => {
      launchFsrsColdResolveFlow();
    });
    $("btn-toggle-manual-miss")?.addEventListener("click", () => {
      $("mj-manual-drawer")?.classList.toggle("hidden");
    });

    // Practice quick status filter & More filters drawer
    $("flt-status")?.addEventListener("change", (e) => {
      const val = e.target.value;
      updateBankCriteria({
        unanswered: val === "unanswered",
        incorrect: val === "incorrect",
        fsrsDue: val === "fsrs_due",
        marked: val === "marked",
      });
    });
    $("btn-more-filters")?.addEventListener("click", () => {
      const drawer = $("practice-more-filters-drawer");
      if (!drawer) return;
      const willOpen = drawer.classList.contains("hidden");
      drawer.classList.toggle("hidden", !willOpen);
      $("btn-more-filters")?.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
    $("btn-empty-reset-filters")?.addEventListener("click", () => {
      clearBankFiltersToDefaults(null, { save: true });
      if ($("flt-status")) $("flt-status").value = "all";
      renderBankList();
      syncPracticeLiveStream(true);
    });
    $("btn-empty-open-import")?.addEventListener("click", openImportModal);

    // Profile form inside Settings modal
    const profileForm = $("student-profile-form");
    if (profileForm) {
      profileForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const statusEl = $("prof-save-status");
        const displayName = ($("prof-name")?.value || "").trim().slice(0, 60);
        const examDate = ($("prof-exam-date")?.value || "").trim();
        const targetRaw = Number($("prof-target-score")?.value || 0);
        const baseRaw = Number($("prof-baseline-score")?.value || 0);
        const analyticsConsent = Boolean($("prof-analytics-consent")?.checked);
        const studentProfile = {
          displayName,
          examDate,
          targetScore: targetRaw > 0 ? Math.min(1600, Math.max(400, Math.round(targetRaw / 10) * 10)) : undefined,
          baselineScore: baseRaw > 0 ? Math.min(1600, Math.max(400, Math.round(baseRaw / 10) * 10)) : undefined,
        };
        if (statusEl) statusEl.textContent = "Saving...";
        await saveUserSettings({ studentProfile, analyticsConsent });
        if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.setConsent === "function") {
          window.RecallithmTelemetry.setConsent(analyticsConsent);
          if (analyticsConsent) window.RecallithmTelemetry.track("profile_saved", { source: "profile_form" });
        }
        renderAll();
        if (statusEl) statusEl.textContent = state.demoMode ? "Updated in demo memory" : "Saved locally";
      });
    }

    // Mission & Patronage / Trust modal
    const trustModal = $("trust-modal");
    const openTrust = () => {
      if (!trustModal) return;
      trustModal.classList.remove("hidden");
      const closeBtn = $("trust-modal-close");
      if (closeBtn) closeBtn.focus();
    };
    const closeTrust = () => {
      if (trustModal) trustModal.classList.add("hidden");
    };
    $("btn-open-trust-modal")?.addEventListener("click", openTrust);
    $("btn-footer-trust")?.addEventListener("click", openTrust);
    $("trust-modal-close")?.addEventListener("click", closeTrust);
    if (trustModal) {
      trustModal.addEventListener("click", (e) => {
        if (e.target === trustModal) closeTrust();
      });
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (trustModal && !trustModal.classList.contains("hidden")) closeTrust();
        if ($("import-modal") && !$("import-modal").classList.contains("hidden")) closeImportModal();
        if ($("settings-modal") && !$("settings-modal").classList.contains("hidden")) closeSettingsModal();
      }
    });

    // 1-click Local Data Erase (DSR)
    const resetLocalBtn = $("btn-reset-local-data");
    if (resetLocalBtn) {
      resetLocalBtn.addEventListener("click", async () => {
        if (state.demoMode) {
          exitDemoMode();
          return;
        }
        const confirmed = window.confirm(
          "Erase all local study progress on this device? A safety backup will be created first if available. Export your backup before continuing if you want a separate copy."
        );
        if (!confirmed) return;
        try {
          await api("/api/data/reset", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          });
          if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.clear === "function") {
            window.RecallithmTelemetry.clear();
          }
          try {
            localStorage.removeItem("recallithm_local_telemetry_v1");
          } catch (err) {
            console.warn("[recallithm] Failed to clear telemetry storage key:", err);
          }
          window.location.reload();
        } catch (err) {
          showToast(`Reset failed: ${err.message}`, 4000);
        }
      });
    }

    $("btn-drill-weakest")?.addEventListener("click", () => {
      const domStats = state.analytics?.domain_stats || state.coachSnapshot?.domain_stats || {};
      const weakest = Object.entries(domStats)
        .filter(([, st]) => Number(st?.attempts || 0) > 0)
        .sort((a, b) => Number(a[1].accuracy_pct || 0) - Number(b[1].accuracy_pct || 0))[0];
      clearBankFiltersToDefaults(null, { save: false });
      if (weakest) {
        updateBankCriteria({ domains: [weakest[0]] }, { resetPage: true, save: true, render: false });
      }
      switchTab("practice");
      syncPracticeLiveStream(true);
    });
  }

  // ---------------- TAB 2: QUESTION BANK & FOCUS MODE DRILL RUNNER ----------------
  const BANK_SOURCE_CHIPS = [
    ["official_cb", "Official CB"],
    ["arif_calibrated_clone", "Clones"],
    ["practice6_missed", "PT6 Missed"],
    ["practice5_missed", "PT5 Missed"],
    ["practice4_missed", "PT4 Missed"],
    ["imported", "User Imported"],
  ];

  const BANK_COGNITIVE_CHIPS = [
    ["remember", "Remember"],
    ["understand", "Understand"],
    ["apply", "Apply"],
    ["analyze", "Analyze"],
    ["evaluate", "Evaluate"],
  ];

  let bankSearchDebounceTimer = null;
  let activeFilterChipsCache = [];

  function clearBankSearchDebounce() {
    if (bankSearchDebounceTimer) {
      clearTimeout(bankSearchDebounceTimer);
      bankSearchDebounceTimer = null;
    }
  }

  function getBankFiltersApi() {
    return typeof window !== "undefined" && window.RecallithmBankFilters ? window.RecallithmBankFilters : null;
  }

  function normalizeBankCriteria(raw) {
    const bf = getBankFiltersApi();
    if (bf && typeof bf.normalizeCriteria === "function") {
      return bf.normalizeCriteria(raw);
    }
    return {
      diffMin: 1,
      diffMax: 5,
      diffLevels: [],
      sources: [],
      section: "all",
      domains: [],
      skills: [],
      cognitiveLevels: [],
      difficulty: "all",
      prereq: "all",
      type: "all",
      skillTier: "all",
      search: "",
      challenge: false,
      marked: false,
      incorrect: false,
      correctOnly: false,
      unanswered: false,
      timeTrap: false,
      inMj: false,
      fsrsDue: false,
      hasGraphics: false,
      sortMode: "default",
      drillCount: 15,
      ...(raw || {}),
    };
  }

  function getDefaultBankCriteria(sourceOverride = null) {
    const src =
      sourceOverride !== null
        ? sourceOverride
        : state.officialCbCount > 0
        ? "official_cb"
        : "all";
    return normalizeBankCriteria({
      sources: src && src !== "all" ? [src] : [],
      drillCount: 15,
    });
  }

  function getBankCriteria() {
    if (!state.bankCriteria) {
      state.bankCriteria = getDefaultBankCriteria();
    }
    return state.bankCriteria;
  }

  function getCombinedAllQuestionsPool() {
    const seen = new Set();
    const out = [];
    for (const list of [
      state.questions || [],
      state.practice6Bank || [],
      state.practice5Bank || [],
      state.practice4Bank || [],
    ]) {
      for (const q of list) {
        if (!q || !q.id || q.spoiler_safe === false || seen.has(q.id)) continue;
        seen.add(q.id);
        out.push(q);
      }
    }
    return out;
  }

  function getBankSourcePool(criteria) {
    const sources = Array.isArray(criteria?.sources) ? criteria.sources : [];
    const needsCombined =
      sources.length === 0 ||
      sources.includes("practice5_missed") ||
      sources.includes("practice6_missed") ||
      sources.includes("practice4_missed") ||
      sources.includes("rich_media_fixture") ||
      sources.includes("all");
    if (!needsCombined) {
      return (state.questions || []).filter((q) => q && q.spoiler_safe !== false);
    }
    return getCombinedAllQuestionsPool();
  }

  function getBankFilterContext() {
    const markedSet = new Set(state.userProgress?.markedIds || []);
    const latestByQ = new Map();
    for (const att of state.userProgress?.attempts || []) {
      latestByQ.set(att.questionId, att);
    }
    return {
      getFacets: getQuestionFacets,
      markedSet,
      latestByQ,
      skillStatusMap: getSkillStatusMap(),
      mjQidSet: getMissJournalQidSet(),
      fsrsDueQidSet: getFsrsDueQidSet(),
      normalizeSkillName: (raw) =>
        String(raw ?? "")
          .replace(/\s*\(PT\d+-[^)]+\)\s*$/i, "")
          .trim(),
    };
  }

  function getAvailableSkillsForCriteria(c) {
    const secVal = c?.section || "all";
    const selectedDomains = Array.isArray(c?.domains) ? c.domains : [];
    const skillSet = new Set();
    const sbd = state.skillsByDomain || {};

    const targetDomains =
      selectedDomains.length > 0
        ? selectedDomains
        : secVal === "RW"
        ? RW_DOMAINS
        : secVal === "Math"
        ? MATH_DOMAINS
        : Object.keys(sbd).length > 0
        ? Object.keys(sbd)
        : ALL_DOMAINS;

    for (const d of targetDomains) {
      for (const s of sbd[d] || []) {
        if (s) skillSet.add(s);
      }
    }

    const activePool = getBankSourcePool(c);
    for (const q of activePool) {
      if (!q || !q.skill) continue;
      if (secVal !== "all" && q.section !== secVal) continue;
      if (selectedDomains.length > 0 && !selectedDomains.includes(q.domain)) continue;
      const clean = String(q.skill).replace(/\s*\(PT\d+-[^)]+\)\s*$/i, "").trim();
      if (clean) skillSet.add(clean);
    }

    return Array.from(skillSet).sort((a, b) => a.localeCompare(b));
  }

  function syncSelectWithList(selectEl, list, { allValue = "all", multiLabel = "selected", specialTwoMatch = null } = {}) {
    if (!selectEl) return;
    const prevMulti = selectEl.querySelector('option[value="__multi__"]');
    if (prevMulti) prevMulti.remove();

    const arr = Array.isArray(list) ? list : [];
    if (arr.length === 0) {
      selectEl.value = allValue;
      return;
    }
    if (specialTwoMatch && specialTwoMatch.matches(arr)) {
      selectEl.value = specialTwoMatch.value;
      return;
    }
    if (arr.length === 1) {
      const target = arr[0];
      const exists = Array.from(selectEl.options).some((opt) => opt.value === target);
      if (exists) {
        selectEl.value = target;
        return;
      }
    }
    const opt = document.createElement("option");
    opt.value = "__multi__";
    opt.textContent = arr.length === 1 ? arr[0] : `${arr.length} ${multiLabel} (Multi)`;
    selectEl.appendChild(opt);
    selectEl.value = "__multi__";
  }

  function syncDifficultyControlsFromCriteria(c) {
    if ($("flt-diff-min")) $("flt-diff-min").value = String(c.diffMin);
    if ($("flt-diff-max")) $("flt-diff-max").value = String(c.diffMax);

    const hasLevels = c.diffLevels.length > 0;
    document.querySelectorAll(".diff-level-chip[data-diff-level]").forEach((btn) => {
      const lvl = Number(btn.dataset.diffLevel);
      const isExactActive = hasLevels && c.diffLevels.includes(lvl);
      const isRangeActive = !hasLevels && (c.diffMin > 1 || c.diffMax < 5) && lvl >= c.diffMin && lvl <= c.diffMax;
      btn.classList.toggle("active", isExactActive);
      btn.classList.toggle("in-range", isRangeActive);
      btn.setAttribute("aria-pressed", isExactActive ? "true" : "false");
    });

    if ($("btn-diff-all")) {
      $("btn-diff-all").classList.toggle("active", !hasLevels && c.diffMin === 1 && c.diffMax === 5);
    }
    if ($("btn-diff-3-5")) {
      $("btn-diff-3-5").classList.toggle("active", !hasLevels && c.diffMin === 3 && c.diffMax === 5);
    }
    if ($("btn-diff-4-5")) {
      $("btn-diff-4-5").classList.toggle("active", !hasLevels && c.diffMin === 4 && c.diffMax === 5);
    }
  }

  function syncBankControlsFromCriteria({ syncSearchInput = true } = {}) {
    const c = getBankCriteria();
    syncSelectWithList($("flt-source"), c.sources, {
      allValue: "all",
      multiLabel: "sources",
      specialTwoMatch: {
        value: "official_and_clones",
        matches: (arr) =>
          (arr.length === 1 && arr[0] === "official_and_clones") ||
          (arr.length === 2 && arr.includes("official_cb") && arr.includes("arif_calibrated_clone")),
      },
    });
    if ($("flt-section")) $("flt-section").value = c.section;
    syncSelectWithList($("flt-domain"), c.domains, { allValue: "all", multiLabel: "domains" });
    syncSelectWithList($("flt-skill"), c.skills, { allValue: "all", multiLabel: "skills" });
    syncSelectWithList($("flt-cognitive"), c.cognitiveLevels, { allValue: "all", multiLabel: "levels" });

    if ($("flt-difficulty")) $("flt-difficulty").value = c.difficulty;
    if ($("flt-prereq")) {
      const preEl = $("flt-prereq");
      const hasOpt = Array.from(preEl.options).some((o) => o.value === c.prereq);
      preEl.value = hasOpt ? c.prereq : "all";
    }
    if ($("flt-type")) $("flt-type").value = c.type;
    if ($("flt-skill-tier")) $("flt-skill-tier").value = c.skillTier;
    if ($("flt-sort")) $("flt-sort").value = c.sortMode;
    if ($("flt-drill-count")) $("flt-drill-count").value = String(c.drillCount);

    if (syncSearchInput && $("flt-search")) {
      $("flt-search").value = c.search;
    }

    syncDifficultyControlsFromCriteria(c);

    const boolMap = [
      ["flt-challenge", "challenge"],
      ["flt-marked", "marked"],
      ["flt-incorrect", "incorrect"],
      ["flt-correct-only", "correctOnly"],
      ["flt-unanswered", "unanswered"],
      ["flt-time-trap", "timeTrap"],
      ["flt-in-mj", "inMj"],
      ["flt-fsrs-due", "fsrsDue"],
      ["flt-has-graphics", "hasGraphics"],
    ];
    for (const [elId, key] of boolMap) {
      if ($(elId)) $(elId).checked = Boolean(c[key]);
    }
    if ($("flt-status")) {
      $("flt-status").value = c.unanswered
        ? "unanswered"
        : c.incorrect
        ? "incorrect"
        : c.fsrsDue
        ? "fsrs_due"
        : c.marked
        ? "marked"
        : "all";
    }
  }

  function renderMultiFilterTray() {
    const c = getBankCriteria();
    const expandedSources = new Set();
    for (const s of c.sources) {
      if (s === "official_and_clones") {
        expandedSources.add("official_cb");
        expandedSources.add("arif_calibrated_clone");
      } else {
        expandedSources.add(s);
      }
    }

    const srcEl = $("bank-multi-sources");
    if (srcEl) {
      srcEl.innerHTML = BANK_SOURCE_CHIPS.map(([val, label]) => {
        const active = expandedSources.has(val);
        return `<button type="button" class="multi-filter-chip${active ? " active" : ""}" data-multi-axis="sources" data-multi-val="${esc(val)}" aria-pressed="${active}">${esc(label)}</button>`;
      }).join("");
    }

    const domEl = $("bank-multi-domains");
    if (domEl) {
      const allowedDomains = c.section === "RW" ? RW_DOMAINS : c.section === "Math" ? MATH_DOMAINS : ALL_DOMAINS;
      domEl.innerHTML = allowedDomains.map((d) => {
        const active = c.domains.includes(d);
        return `<button type="button" class="multi-filter-chip${active ? " active" : ""}" data-multi-axis="domains" data-multi-val="${esc(d)}" aria-pressed="${active}">${esc(d)}</button>`;
      }).join("");
    }

    const skillEl = $("bank-multi-skills");
    if (skillEl) {
      const skills = getAvailableSkillsForCriteria(c);
      skillEl.innerHTML = skills.length > 0
        ? skills.map((sk) => {
            const active = c.skills.includes(sk);
            return `<button type="button" class="multi-filter-chip${active ? " active" : ""}" data-multi-axis="skills" data-multi-val="${esc(sk)}" aria-pressed="${active}">${esc(sk)}</button>`;
          }).join("")
        : `<span class="muted" style="font-size:0.78rem;">No skills available for current filter</span>`;
    }

    const cogEl = $("bank-multi-cognitive");
    if (cogEl) {
      cogEl.innerHTML = BANK_COGNITIVE_CHIPS.map(([val, label]) => {
        const active = c.cognitiveLevels.includes(val);
        return `<button type="button" class="multi-filter-chip${active ? " active" : ""}" data-multi-axis="cognitiveLevels" data-multi-val="${esc(val)}" aria-pressed="${active}">${esc(label)}</button>`;
      }).join("");
    }

    const toggleBtn = $("bank-multi-tray-toggle");
    if (toggleBtn) {
      const multiCount =
        c.sources.length + c.domains.length + c.skills.length + c.cognitiveLevels.length;
      const arrow = state.bankMultiTrayOpen ? "Hide" : "Show";
      toggleBtn.textContent =
        multiCount > 0
          ? `Multi-Select Chips (${multiCount} active) ${arrow}`
          : `Multi-Select Chips (Sources / Domains / Skills / Cognitive) ${arrow}`;
      toggleBtn.classList.toggle("is-active", state.bankMultiTrayOpen || multiCount > 0);
      toggleBtn.setAttribute("aria-expanded", state.bankMultiTrayOpen ? "true" : "false");
    }

    document.querySelectorAll("#bank-multi-tray .multi-filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const axis = btn.dataset.multiAxis;
        const val = btn.dataset.multiVal;
        const cur = getBankCriteria();
        if (axis === "sources") {
          const nextSet = new Set();
          for (const s of cur.sources) {
            if (s === "official_and_clones") {
              nextSet.add("official_cb");
              nextSet.add("arif_calibrated_clone");
            } else {
              nextSet.add(s);
            }
          }
          if (nextSet.has(val)) nextSet.delete(val);
          else nextSet.add(val);
          updateBankCriteria({ sources: Array.from(nextSet) });
        } else if (axis === "domains" || axis === "skills" || axis === "cognitiveLevels") {
          const list = Array.isArray(cur[axis]) ? cur[axis] : [];
          const next = list.includes(val) ? list.filter((x) => x !== val) : [...list, val];
          updateBankCriteria({ [axis]: next });
        }
      });
    });
  }

  function renderActiveFilterChips() {
    const bar = $("bank-active-filters-bar");
    if (!bar) return;
    const bf = getBankFiltersApi();
    if (!bf || typeof bf.buildActiveFilterChips !== "function") {
      bar.innerHTML = "";
      return;
    }
    const chips = bf.buildActiveFilterChips(getBankCriteria());
    activeFilterChipsCache = chips;
    if (chips.length === 0) {
      bar.innerHTML = "";
      return;
    }
    bar.innerHTML = chips
      .map(
        (chip, idx) =>
          `<button type="button" class="active-filter-chip" data-chip-idx="${idx}" title="Remove filter">${esc(chip.label)} <span class="active-filter-x" aria-hidden="true">×</span></button>`
      )
      .join("");

    bar.querySelectorAll(".active-filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chip = activeFilterChipsCache[Number(btn.dataset.chipIdx)];
        if (!chip || !chip.removePatch) return;
        if (Object.prototype.hasOwnProperty.call(chip.removePatch, "search")) {
          clearBankSearchDebounce();
        }
        updateBankCriteria(chip.removePatch, { syncSearchInput: true });
      });
    });
  }

  function renderCustomPresets() {
    const container = $("bank-custom-presets-list");
    if (!container) return;
    const bf = getBankFiltersApi();
    const presets = bf && typeof bf.loadCustomPresets === "function" ? bf.loadCustomPresets() : [];
    if (presets.length === 0) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = presets
      .map(
        (p) => `
          <span class="custom-preset-chip-wrap">
            <button type="button" class="preset-chip custom-preset-apply" data-preset-id="${esc(p.id)}" title="Apply saved preset: ${esc(p.name)}">${esc(p.name)}</button>
            <button type="button" class="preset-chip-delete" data-delete-preset-id="${esc(p.id)}" title="Delete preset ${esc(p.name)}" aria-label="Delete preset ${esc(p.name)}">×</button>
          </span>
        `
      )
      .join("");

    container.querySelectorAll(".custom-preset-apply").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.presetId;
        const found = presets.find((p) => String(p.id) === String(targetId));
        if (!found) return;
        clearBankSearchDebounce();
        state.bankCriteria = normalizeBankCriteria(found.criteria);
        if (state.bankCriteria.sortMode === "shuffle") {
          state.bankShuffleSeed = (Date.now() >>> 0) || 1;
        }
        if ($("flt-section")) $("flt-section").value = state.bankCriteria.section;
        populateDomainSelects();
        populateSkillSelect();
        syncBankControlsFromCriteria({ syncSearchInput: true });
        bf?.saveLastBankFilters?.(state.bankCriteria);
        state.bankPage = 1;
        switchTab("bank");
        renderBankList();
        showToast(`Applied preset: ${found.name}`);
      });
    });

    container.querySelectorAll(".preset-chip-delete").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const targetId = btn.dataset.deletePresetId;
        bf?.deleteCustomPreset?.(targetId);
        renderCustomPresets();
        showToast("Deleted saved preset");
      });
    });
  }

  function updateBankSelectionBar(pageSlice = []) {
    const count = state.selectedBankIds.size;
    const countBadge = $("bank-selection-count");
    if (countBadge) countBadge.textContent = `${count} selected`;

    const clearBtn = $("bank-clear-selected-btn");
    if (clearBtn) clearBtn.disabled = count === 0;

    const launchBtn = $("btn-launch-selected-drill");
    if (launchBtn) {
      launchBtn.textContent = `Launch Selected (${count} Qs) →`;
      launchBtn.disabled = count === 0;
    }

    const pageBtn = $("bank-select-page-btn");
    if (pageBtn) {
      const pageIds = (pageSlice || []).map((q) => q.id).filter(Boolean);
      const allPageSelected = pageIds.length > 0 && pageIds.every((id) => state.selectedBankIds.has(id));
      pageBtn.textContent = allPageSelected ? `Deselect Page (${pageIds.length})` : `Select Page (${pageIds.length})`;
      pageBtn.disabled = pageIds.length === 0;
    }
  }

  function updateBankCriteria(patch, { resetPage = true, save = true, syncSearchInput = true, render = true } = {}) {
    const prev = getBankCriteria();
    const next = normalizeBankCriteria({ ...prev, ...(patch || {}) });

    if (patch && patch.sortMode === "shuffle" && prev.sortMode !== "shuffle") {
      state.bankShuffleSeed = (Date.now() >>> 0) || 1;
    }

    const sectionChanged = patch && Object.prototype.hasOwnProperty.call(patch, "section") && next.section !== prev.section;
    const domainsChanged = patch && Object.prototype.hasOwnProperty.call(patch, "domains");

    if (sectionChanged && !domainsChanged) {
      const allowedDomains = next.section === "RW" ? RW_DOMAINS : next.section === "Math" ? MATH_DOMAINS : ALL_DOMAINS;
      next.domains = next.domains.filter((d) => allowedDomains.includes(d));
    }

    if ((sectionChanged || domainsChanged) && !(patch && Object.prototype.hasOwnProperty.call(patch, "skills"))) {
      const validSkills = new Set(getAvailableSkillsForCriteria(next));
      next.skills = next.skills.filter((sk) => validSkills.has(sk));
    }

    state.bankCriteria = next;
    if ($("flt-section")) $("flt-section").value = next.section;
    populateDomainSelects();
    populateSkillSelect();
    syncBankControlsFromCriteria({ syncSearchInput });

    if (save) {
      getBankFiltersApi()?.saveLastBankFilters?.(state.bankCriteria);
    }
    if (resetPage) {
      state.bankPage = 1;
    }
    if (render) {
      renderBankList();
    }
  }

  function getFilteredQuestions() {
    const criteria = getBankCriteria();
    const pool = getBankSourcePool(criteria);
    const bf = getBankFiltersApi();
    if (bf && typeof bf.filterQuestions === "function") {
      return bf.filterQuestions(pool, criteria, getBankFilterContext());
    }
    return pool;
  }

  function getOrderedFilteredQuestions(drillCount = "all", seed = undefined) {
    const criteria = getBankCriteria();
    const filtered = getFilteredQuestions();
    const bf = getBankFiltersApi();
    if (bf && typeof bf.sortAndSampleQuestions === "function") {
      return bf.sortAndSampleQuestions(filtered, criteria.sortMode, drillCount, getBankFilterContext(), seed);
    }
    return filtered;
  }

  function formatSourceBadge(q) {
    if (q.source === "official_cb") return `<span class="badge badge-navy">Official CB</span>`;
    if (q.source === "arif_calibrated_clone") return `<span class="badge badge-clone">ARIF Clone</span>`;
    if (q.source === "rich_media_fixture") return `<span class="badge badge-indigo">Rich Media Fixture</span>`;
    if (q.source === "practice4_missed") return `<span class="badge badge-warn">PT4 Missed</span>`;
    if (q.source === "practice5_missed") return `<span class="badge badge-warn">PT5 Missed</span>`;
    if (q.source === "practice6_missed") return `<span class="badge badge-warn">PT6 Missed</span>`;
    if (q.source === "imported" || q.source === "user_imported" || String(q.id || "").startsWith("IMP-")) {
      return `<span class="badge badge-warn">User Imported</span>`;
    }
    return `<span class="badge">Starter</span>`;
  }

  function renderBankPagination(elId, page, totalPages, startIdx, endIdx, total) {
    const el = $(elId);
    if (!el) return;
    if (total === 0) {
      el.innerHTML = "";
      return;
    }
    el.innerHTML = `
      <span class="muted tabular">Showing <strong>${startIdx + 1}–${endIdx}</strong> of <strong>${total}</strong> matching · Page <strong>${page}</strong> of <strong>${totalPages}</strong></span>
      <div class="btn-row">
        <button class="btn btn-outline btn-xs bank-page-prev" ${page <= 1 ? "disabled" : ""}>← Prev 50</button>
        <button class="btn btn-outline btn-xs bank-page-next" ${page >= totalPages ? "disabled" : ""}>Next 50 →</button>
      </div>
    `;
  }

  function countActiveHiddenFilters(criteria) {
    let count = 0;
    if (Array.isArray(criteria.sources) && criteria.sources.length > 0) count += 1;
    if (Array.isArray(criteria.domains) && criteria.domains.length > 0) count += 1;
    if (Array.isArray(criteria.cognitiveLevels) && criteria.cognitiveLevels.length > 0) count += 1;
    if (criteria.prereq && criteria.prereq !== "all") count += 1;
    if (criteria.type && criteria.type !== "all") count += 1;
    if (criteria.skillTier && criteria.skillTier !== "all") count += 1;
    if (criteria.sortMode && criteria.sortMode !== "default") count += 1;
    if (criteria.search && String(criteria.search).trim()) count += 1;
    if (criteria.hasGraphics) count += 1;
    if (criteria.timeTrap) count += 1;
    if (criteria.inMj) count += 1;
    if (criteria.challenge) count += 1;
    const shieldEl = $("flt-spoiler-shield");
    if (shieldEl && !shieldEl.checked) count += 1;
    return count;
  }

  function syncPracticeLiveStream(forceReload = false) {
    const orderedFiltered = getOrderedFilteredQuestions("all", state.bankShuffleSeed);
    const emptyEl = $("practice-empty-state");
    const runnerEl = $("bluebook-runner-view");

    if ($("bank-count-summary")) {
      $("bank-count-summary").textContent = `${orderedFiltered.length} ${orderedFiltered.length === 1 ? "item" : "items"}`;
    }

    if (orderedFiltered.length === 0) {
      clearInterval(state.drill.timerHandle);
      state.drill.active = false;
      runnerEl?.classList.add("hidden");
      emptyEl?.classList.remove("hidden");
      return;
    }

    emptyEl?.classList.add("hidden");
    const d = state.drill;
    const curQ = d.active && d.items[d.index] ? d.items[d.index] : null;
    const curStillMatches = Boolean(curQ && orderedFiltered.some((q) => q.id === curQ.id));
    if (!d.active || forceReload || (d.mode === "drill" && !curStillMatches)) {
      launchBluebookDrill(orderedFiltered, 0, {
        mode: "drill",
        label: "Practice Stream",
        stayInChrome: true,
      });
    } else if (runnerEl && runnerEl.classList.contains("hidden")) {
      runnerEl.classList.remove("hidden");
    }
  }

  function renderBankList() {
    const criteria = getBankCriteria();
    const orderedFiltered = getOrderedFilteredQuestions("all", state.bankShuffleSeed);

    if ($("bank-count-summary")) {
      $("bank-count-summary").textContent = `${orderedFiltered.length} ${orderedFiltered.length === 1 ? "item" : "items"}`;
    }
    const hiddenCount = countActiveHiddenFilters(criteria);
    const badgeEl = $("more-filters-count");
    if (badgeEl) {
      badgeEl.textContent = hiddenCount > 0 ? `(${hiddenCount})` : "";
      badgeEl.classList.toggle("hidden", hiddenCount === 0);
    }

    renderActiveFilterChips();

    if (state.activeTab === "practice" && state.practiceSubMode === "drill") {
      syncPracticeLiveStream(true);
    }
  }

  function sanitizeHighlightHtmlForStorage(rawHtml) {
    const html = String(rawHtml || "");
    if (!html.trim() || !html.includes("bb-highlight")) return "";
    if (!html.includes("xray-")) return html;
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    if (window.RecallithmTools && typeof window.RecallithmTools.applyClauseXray === "function") {
      window.RecallithmTools.applyClauseXray(tmp, false);
    }
    return tmp.querySelector("mark.bb-highlight") ? tmp.innerHTML : "";
  }

  function syncDrillStudyGuardsUI() {
    const d = state.drill;
    const xrayBtn = $("bb-xray-btn");
    const xrayPill = $("bb-xray-pill");
    if (xrayBtn) xrayBtn.classList.toggle("active", Boolean(d.clauseXray));
    if (xrayPill) {
      xrayPill.textContent = d.clauseXray ? "On" : "Off";
      xrayPill.classList.toggle("badge-ok", Boolean(d.clauseXray));
    }
    const rushBtn = $("bb-antirush-btn");
    const rushPill = $("bb-antirush-pill");
    if (rushBtn) rushBtn.classList.toggle("active", Boolean(d.antiRushGuard));
    if (rushPill) {
      rushPill.textContent = d.antiRushGuard ? "On" : "Off";
      rushPill.classList.toggle("badge-ok", Boolean(d.antiRushGuard));
    }
  }

  function toggleDrillClauseXray() {
    const d = state.drill;
    const next = !d.clauseXray;
    d.clauseXray =
      window.RecallithmTools && typeof window.RecallithmTools.setSavedClauseXray === "function"
        ? window.RecallithmTools.setSavedClauseXray(next)
        : next;
    syncDrillStudyGuardsUI();
    if (d.active) {
      renderDrillQuestion();
    }
    showToast(d.clauseXray ? "Clause & Verb X-Ray enabled (X)" : "Clause & Verb X-Ray turned off");
  }

  function toggleDrillAntiRushGuard() {
    const d = state.drill;
    const next = !d.antiRushGuard;
    d.antiRushGuard =
      window.RecallithmTools && typeof window.RecallithmTools.setSavedAntiRushGuard === "function"
        ? window.RecallithmTools.setSavedAntiRushGuard(next)
        : next;
    d.antiRushConfirmedId = null;
    syncDrillStudyGuardsUI();
    showToast(d.antiRushGuard ? "Anti-Rush (<12s) guard enabled" : "Anti-Rush (<12s) guard disabled");
  }

  function clearBankFiltersToDefaults(sourceOverride = null, { save = true } = {}) {
    clearBankSearchDebounce();
    state.bankCriteria = getDefaultBankCriteria(sourceOverride);
    if ($("flt-section")) $("flt-section").value = state.bankCriteria.section;
    populateDomainSelects();
    populateSkillSelect();
    syncBankControlsFromCriteria({ syncSearchInput: true });
    if (save) {
      getBankFiltersApi()?.saveLastBankFilters?.(state.bankCriteria);
    }
    state.bankPage = 1;
  }

  function runStudyPreset(presetId) {
    if (presetId === "pt6_rw_sec_words") {
      const pt6Pool =
        state.practice6Bank.length > 0
          ? state.practice6Bank
          : state.questions.filter((q) => q.source === "practice6_missed");
      const items = pt6Pool.filter(
        (q) =>
          q.section === "RW" &&
          (q.domain === "Standard English Conventions" || normalizeSkillName(q.skill) === "Words in Context")
      );
      clearBankFiltersToDefaults("practice6_missed", { save: false });
      updateBankCriteria({ section: "RW" }, { resetPage: true, save: true, render: true });
      if (items.length === 0) {
        switchTab("bank");
        showToast("No PT6 RW SEC / Words items found.");
        return;
      }
      showToast(`Launching ${items.length}-item PT6 RW SEC + Words Focus Drill`);
      launchBluebookDrill(items, 0, { mode: "drill", label: "PT6 RW SEC + Words" });
      return;
    }

    if (presetId === "pt6_all") {
      const items =
        state.practice6Bank.length > 0
          ? state.practice6Bank
          : state.questions.filter((q) => q.source === "practice6_missed");
      clearBankFiltersToDefaults("practice6_missed", { save: true });
      renderBankList();
      if (items.length === 0) {
        switchTab("bank");
        showToast("No PT6 missed items available.");
        return;
      }
      showToast(`Launching all ${items.length} PT6 missed items in Focus Drill`);
      launchBluebookDrill(items, 0, { mode: "drill", label: `PT6 All ${items.length}` });
      return;
    }

    if (presetId === "hard_math_m2_d4_d5") {
      clearBankFiltersToDefaults(state.officialCbCount > 0 ? "official_cb" : "all", { save: false });
      updateBankCriteria(
        {
          section: "Math",
          diffMin: 4,
          diffMax: 5,
          diffLevels: [],
          unanswered: true,
        },
        { resetPage: true, save: true, render: false }
      );
      switchTab("bank");
      if (state.drill.active) {
        exitDrillRunner();
      }
      renderBankList();
      const matchedCount = getFilteredQuestions().length;
      $("bank-question-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
      showToast(`Filtered to ${matchedCount} Hard Math M2 (D4–D5 · Official CB · Unanswered) items`);
      return;
    }

    if (presetId === "hard_rw_boundaries") {
      clearBankFiltersToDefaults(state.officialCbCount > 0 ? "official_cb" : "all", { save: false });
      updateBankCriteria(
        {
          section: "RW",
          domains: ["Standard English Conventions"],
          skills: ["Boundaries"],
          difficulty: "hard",
          unanswered: true,
          sortMode: "shuffle",
          drillCount: 10,
        },
        { resetPage: true, save: true, render: false }
      );
      switchTab("bank");
      if (state.drill.active) {
        exitDrillRunner();
      }
      renderBankList();
      const matchedCount = getFilteredQuestions().length;
      $("bank-question-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
      showToast(`Filtered to ${matchedCount} Hard RW Boundaries items (10 Qs, Shuffled)`);
      return;
    }

    if (presetId === "unresolved_pt5_pt6") {
      const queue = (state.missJournal || []).filter((e) => {
        if (!e || e.coldResolved) return false;
        const tags = Array.isArray(e.tags) ? e.tags.map((t) => String(t).toLowerCase()) : [];
        const qidUpper = String(e.questionId || "").toUpperCase();
        return tags.includes("pt5") || tags.includes("pt6") || qidUpper.startsWith("PT5") || qidUpper.startsWith("PT6");
      });
      if (queue.length === 0) {
        showToast("All #pt5 and #pt6 Miss Journal entries are Cold Resolved.");
        switchTab("miss-journal");
        return;
      }
      launchColdResolveQueueEntries(queue, "Unresolved PT5 + PT6 Cold Re-Solve");
    }
  }

  function launchBluebookDrill(items, startIdx = 0, opts = {}) {
    if (!items || items.length === 0) {
      showToast("No matching questions to launch");
      return;
    }
    const d = state.drill;
    clearInterval(d.timerHandle);
    d.active = true;
    d.mode = opts.mode || "drill";
    d.customModeLabel = opts.label || "";
    d.coldEntryByQid = opts.coldEntryByQid || {};
    d.fsrsRated = {};
    d.fsrsRatingInFlight = {};
    if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.track === "function") {
      window.RecallithmTelemetry.track("drill_start", { mode: d.mode, count: items.length });
    }
    d.items = items;
    d.index = Math.max(0, Math.min(startIdx, items.length - 1));
    d.answers = {};
    d.firstAnswers = {};
    d.changedCounts = {};
    d.sprLastCommitted = {};
    d.submitted = {};
    d.eliminated = {};
    d.eliminatorMode = false;
    d.uncertain = new Set();
    d.noteOpen = false;
    d.hintOpen = false;
    d.navFilter = "all";
    d.highlights = {};
    d.pdfViewOverride = {};
    d.qElapsedByQ = {};
    for (const item of items) {
      const ts = getQuestionToolState(item.id);
      if (ts.highlightsHtml) d.highlights[item.id] = ts.highlightsHtml;
      if (Array.isArray(ts.strikeouts) && ts.strikeouts.length > 0) d.eliminated[item.id] = new Set(ts.strikeouts);
      if (ts.uncertain) d.uncertain.add(item.id);
    }
    d.sessionStartMs = Date.now();
    d.qStartMs = Date.now();
    d.antiRushConfirmedId = null;
    d.clockHidden = window.RecallithmTools ? window.RecallithmTools.getSavedHideClock() : d.clockHidden;
    d.clauseXray =
      window.RecallithmTools && typeof window.RecallithmTools.getSavedClauseXray === "function"
        ? window.RecallithmTools.getSavedClauseXray()
        : d.clauseXray;
    d.antiRushGuard =
      window.RecallithmTools && typeof window.RecallithmTools.getSavedAntiRushGuard === "function"
        ? window.RecallithmTools.getSavedAntiRushGuard()
        : d.antiRushGuard;

    state.practiceSubMode = "drill";
    if (state.activeTab !== "practice") {
      switchTab("practice");
    } else {
      $("practice-pane-drill")?.classList.remove("hidden");
      $("practice-pane-mock")?.classList.add("hidden");
      $("practice-pane-rush")?.classList.add("hidden");
      $("practice-quick-filters")?.classList.remove("hidden");
    }
    setFocusMode(!opts.stayInChrome);
    closeAllToolsPopovers();
    $("bank-browser-view")?.classList.add("hidden");
    $("practice-empty-state")?.classList.add("hidden");
    $("bb-milestone-card")?.classList.add("hidden");
    $("bb-split-container")?.classList.remove("hidden");
    $("bluebook-runner-view")?.classList.remove("hidden");
    $("bb-bottom-footer")?.classList.remove("hidden");
    $("bb-nav-popover")?.classList.add("hidden");
    syncHideClockState(d.clockHidden);
    syncLineReaderButtons();
    syncZenButtons();
    syncFontScaleUI();
    syncPaperDimUI();
    syncDrillStudyGuardsUI();

    $("bb-mode-badge").textContent =
      d.customModeLabel || (d.mode === "cold_resolve" ? "Cold Re-Solve" : "Timed Drill");

    d.timerHandle = setInterval(updateDrillTimers, 500);
    renderDrillQuestion();
  }

  function commitCurrentQTime() {
    const d = state.drill;
    const q = d.items[d.index];
    if (!q || !d.qStartMs) return;
    const delta = (Date.now() - d.qStartMs) / 1000;
    d.qElapsedByQ[q.id] = (d.qElapsedByQ[q.id] || 0) + delta;
    d.qStartMs = Date.now();
    if (q.type === "spr" && !d.submitted[q.id]) {
      const cur = String(d.answers[q.id] || "").trim();
      if (cur && !d.firstAnswers[q.id]) {
        d.firstAnswers[q.id] = cur;
      }
      const prev = d.sprLastCommitted[q.id];
      if (prev && cur && prev !== cur) {
        d.changedCounts[q.id] = (d.changedCounts[q.id] || 0) + 1;
      }
      if (cur) d.sprLastCommitted[q.id] = cur;
    }
  }

  function selectDrillAnswer(q, letter) {
    const d = state.drill;
    if (!q || d.submitted[q.id]) return;
    if (!d.firstAnswers[q.id]) {
      d.firstAnswers[q.id] = letter;
    }
    const prev = d.answers[q.id] || "";
    if (prev && prev !== letter) {
      d.changedCounts[q.id] = (d.changedCounts[q.id] || 0) + 1;
    }
    d.answers[q.id] = letter;
    renderDrillQuestion();
  }

  function toggleDrillEliminatorMode() {
    const d = state.drill;
    d.eliminatorMode = !d.eliminatorMode;
    renderDrillQuestion();
  }

  function toggleDrillChoiceElimination(q, letter) {
    const d = state.drill;
    if (!q || q.type === "spr" || d.submitted[q.id]) return;
    if (!d.eliminated[q.id]) d.eliminated[q.id] = new Set();
    const set = d.eliminated[q.id];
    if (set.has(letter)) {
      set.delete(letter);
    } else {
      set.add(letter);
      if (d.answers[q.id] === letter) {
        delete d.answers[q.id];
      }
    }
    persistQuestionToolState(q.id, { strikeouts: Array.from(set) });
    renderDrillQuestion();
  }

  function currentQSeconds(q) {
    const d = state.drill;
    const prev = d.qElapsedByQ[q.id] || 0;
    const live = d.submitted[q.id] ? 0 : (Date.now() - d.qStartMs) / 1000;
    return Math.round(prev + live);
  }

  function updateDrillTimers() {
    const d = state.drill;
    if (!d.active) return;
    const q = d.items[d.index];
    if (!q) return;
    const target = q.target_sec || (q.section === "RW" ? 71 : 95);
    const qSec = currentQSeconds(q);
    const qTimerEl = $("bb-q-timer");
    const sesTimerEl = $("bb-session-timer");

    if (d.clockHidden) {
      qTimerEl.textContent = "Clock Hidden";
      qTimerEl.classList.remove("over-pace");
      qTimerEl.classList.add("clock-hidden");
      sesTimerEl.classList.add("hidden");
    } else {
      qTimerEl.classList.remove("clock-hidden");
      qTimerEl.textContent = `Q: ${qSec}s / ${target}s`;
      qTimerEl.classList.toggle("over-pace", qSec > target);
      sesTimerEl.classList.remove("hidden");
      const sesSec = Math.floor((Date.now() - d.sessionStartMs) / 1000);
      sesTimerEl.textContent = fmtDuration(sesSec);
    }
    updatePaceBar("bb-pace-bar", "bb-pace-bar-fill", qSec, target, d.clockHidden);
  }

  function syncDrillPenUI() {
    const pen = state.drill.activePen;
    document.querySelectorAll("#bb-hl-tools .hl-pen-btn").forEach((b) => {
      const color = b.dataset.hlColor || (b.id === "bb-eraser-btn" ? "eraser" : "");
      b.classList.toggle("active", color === pen);
    });
  }

  function renderDrillNoteDrawer(q, focusInput = false) {
    const d = state.drill;
    const drawerEl = $("bb-note-drawer");
    const noteBtn = $("bb-note-btn");
    const ts = q ? getQuestionToolState(q.id) : { note: "" };
    const hasNote = Boolean(ts.note && ts.note.trim());
    if (noteBtn) {
      noteBtn.classList.toggle("active", Boolean(d.noteOpen));
      noteBtn.textContent = hasNote ? "Note (saved)" : "Note";
    }
    if (!drawerEl || !q) return;
    drawerEl.classList.toggle("hidden", !d.noteOpen);
    if (d.noteOpen && window.RecallithmTools && typeof window.RecallithmTools.renderPerQuestionNoteWidget === "function") {
      const handle = window.RecallithmTools.renderPerQuestionNoteWidget(drawerEl, q.id, ts.note, async (qid, noteText) => {
        await persistQuestionToolState(qid, { note: noteText });
        const latestHas = Boolean(String(noteText || "").trim());
        if (noteBtn) noteBtn.textContent = latestHas ? "Note (saved)" : "Note";
      });
      if (focusInput && handle && typeof handle.focus === "function") {
        handle.focus();
      }
    }
  }

  function renderDrillQuestion() {
    const d = state.drill;
    const q = d.items[d.index];
    if (!q) return;

    const changedQuestion = d._lastRenderedQid !== q.id;
    d._lastRenderedQid = q.id;
    if (changedQuestion) {
      [$("bb-passage-pane"), $("bb-question-pane")].forEach((pane) => {
        if (!pane) return;
        pane.classList.remove("bb-q-enter");
        void pane.offsetWidth;
        pane.classList.add("bb-q-enter");
        pane.scrollTop = 0;
      });
    }

    const toolState = getQuestionToolState(q.id);
    if (!d.highlights[q.id] && toolState.highlightsHtml) {
      d.highlights[q.id] = toolState.highlightsHtml;
    }
    if (!d.eliminated[q.id] && toolState.strikeouts.length > 0) {
      d.eliminated[q.id] = new Set(toolState.strikeouts);
    }
    if (toolState.uncertain) d.uncertain.add(q.id);

    $("bb-section-domain").textContent = `${q.section} · ${q.domain} · ${q.skill}`;
    $("bb-diff-badge").textContent = q.challenge ? `${q.difficulty} · Challenge` : q.difficulty;
    $("bb-q-counter").textContent = `Question ${d.index + 1} of ${d.items.length}`;
    $("bb-q-id").textContent = q.id;
    $("bb-nav-pill-label").textContent = `Q ${d.index + 1} / ${d.items.length}`;
    if ($("bb-bottom-nav-label")) {
      $("bb-bottom-nav-label").textContent = `Question ${d.index + 1} of ${d.items.length}`;
    }

    const submittedCount = Object.keys(d.submitted).length;
    const pct = d.items.length > 0 ? Math.round((submittedCount / d.items.length) * 100) : 0;
    $("bb-progress-fill").style.width = `${pct}%`;
    $("bb-finish-drill-btn").classList.toggle("hidden", submittedCount === 0);
    if ($("bb-bottom-finish-btn")) {
      $("bb-bottom-finish-btn").classList.toggle("hidden", submittedCount === 0);
    }
    if ($("bb-bottom-status")) {
      const modeName = d.customModeLabel || (d.mode === "cold_resolve" ? "FSRS Cold Re-Solve" : "Timed Drill");
      $("bb-bottom-status").textContent = `${modeName} · ${submittedCount}/${d.items.length} checked`;
    }

    const marked = (state.userProgress?.markedIds || []).includes(q.id) || toolState.flagged;
    const markBtn = $("bb-mark-btn");
    markBtn.classList.toggle("active", marked);
    markBtn.textContent = marked ? "Flagged" : "Flag";

    const isUncertain = d.uncertain.has(q.id);
    const uncBtn = $("bb-uncertain-btn");
    if (uncBtn) {
      uncBtn.classList.toggle("active", isUncertain);
      uncBtn.textContent = isUncertain ? "Uncertain" : "? (U)";
    }

    if ($("bb-elim-mode-btn")) {
      $("bb-elim-mode-btn").classList.toggle("active", Boolean(d.eliminatorMode));
    }
    if ($("bb-elim-mode-pill")) {
      $("bb-elim-mode-pill").classList.toggle("hidden", !d.eliminatorMode || q.type === "spr" || Boolean(d.submitted[q.id]));
    }

    const passageEl = $("bb-passage-content");
    const pdfBtn = $("bb-pdf-toggle-btn");
    const paneModeEl = $("bb-passage-pane-mode");
    const canPdf = q.source === "official_cb" && Boolean(q.cb_qid);
    const pdfActive = isPdfViewActive(q, d.pdfViewOverride);

    if (pdfBtn) {
      pdfBtn.classList.toggle("hidden", !canPdf);
      if (canPdf) {
        pdfBtn.classList.toggle("active", pdfActive);
        pdfBtn.textContent = pdfActive
          ? "Text View"
          : q.render_mode === "text_with_pdf_toggle"
          ? "Original CB PDF"
          : "Official PDF";
      }
    }

    $("bb-hl-tools").classList.toggle("hidden", pdfActive);
    syncDrillPenUI();

    if (pdfActive) {
      if (paneModeEl) paneModeEl.textContent = "Official College Board PDF Render (click image to zoom)";
      const fallbackText = [q.passage, q.prompt].filter(Boolean).map(esc).join("<br><br>") || "Official PDF image unavailable.";
      passageEl.innerHTML = buildPdfPaperHtml(
        q.cb_qid,
        "question",
        `Official SAT Question · ${q.id}`,
        fallbackText
      );
      if (q.render_mode === "pdf_image") {
        $("bb-prompt-content").textContent =
          "Refer to the Official College Board PDF on the left, then select or enter your answer below.";
      } else {
        renderRichText($("bb-prompt-content"), q.prompt, q);
      }
    } else if (q.render_mode === "pt4_image" && q.image_url) {
      if (paneModeEl) paneModeEl.textContent = `Practice 4 Question Render · ${q.id}`;
      passageEl.innerHTML = `
        <div class="cb-pdf-paper">
          <img class="cb-pdf-img" src="${esc(q.image_url)}" alt="${esc(q.id)}" />
        </div>
      `;
      $("bb-prompt-content").textContent =
        "Solve from the official Practice 4 question on the left, then select or enter your answer below.";
    } else {
      if (paneModeEl) paneModeEl.textContent = "Select text to highlight · Click mark to erase";
      const figHtml = q.image_url
        ? `<div class="cb-pdf-paper" style="margin-bottom:14px;"><img class="cb-pdf-img" src="${esc(q.image_url)}" alt="Question Figure" /></div>`
        : "";
      if (d.highlights[q.id] && String(d.highlights[q.id]).includes("bb-highlight")) {
        passageEl.innerHTML = figHtml + d.highlights[q.id];
        renderMathSafe(passageEl);
      } else if (q.passage && q.passage.trim()) {
        passageEl.innerHTML = `${figHtml}<div class="passage-text-body"></div>`;
        renderRichText(passageEl.querySelector(".passage-text-body"), q.passage, q);
      } else {
        passageEl.innerHTML = figHtml || `<span class="muted">No separate passage — solve directly from the question prompt on the right.</span>`;
      }
      renderRichText($("bb-prompt-content"), q.prompt, q);
    }

    if (window.RecallithmTools && typeof window.RecallithmTools.applyClauseXray === "function") {
      const xrayOn = Boolean(d.active && d.clauseXray);
      window.RecallithmTools.applyClauseXray(
        passageEl,
        Boolean(xrayOn && !pdfActive && q.render_mode !== "pt4_image")
      );
      window.RecallithmTools.applyClauseXray($("bb-prompt-content"), xrayOn);
    }
    syncDrillStudyGuardsUI();

    const hintRow = $("bb-hint-row");
    const hintBtn = $("bb-hint-toggle-btn");
    const hintBox = $("bb-hint-box");
    if (hintRow && hintBtn && hintBox) {
      if (q.hint && String(q.hint).trim()) {
        hintRow.classList.remove("hidden");
        hintBtn.setAttribute("aria-expanded", String(Boolean(d.hintOpen)));
        hintBtn.textContent = d.hintOpen ? "Hide Hint" : "Show Hint";
        hintBox.classList.toggle("hidden", !d.hintOpen);
        if (d.hintOpen) {
          renderRichText(hintBox, q.hint, q);
        } else {
          hintBox.innerHTML = "";
        }
      } else {
        hintRow.classList.add("hidden");
        hintBox.classList.add("hidden");
        hintBox.innerHTML = "";
      }
    }

    const sub = d.submitted[q.id];
    const elimSet = d.eliminated[q.id] || new Set();
    const selectedAns = d.answers[q.id] || "";

    if (q.type === "spr") {
      $("bb-choices-area").classList.add("hidden");
      $("bb-spr-area").classList.remove("hidden");
      $("bb-spr-input").value = selectedAns;
      $("bb-spr-input").disabled = Boolean(sub);
    } else {
      $("bb-spr-area").classList.add("hidden");
      $("bb-choices-area").classList.remove("hidden");
      renderTactileChoices($("bb-choices-area"), q.choices, {
        selected: selectedAns,
        eliminatedSet: elimSet,
        eliminatorMode: d.eliminatorMode,
        correctAnswer: q.answer,
        submitted: Boolean(sub),
        isCorrect: Boolean(sub?.correct),
        question: q,
        onSelect: (letter) => selectDrillAnswer(q, letter),
        onEliminate: (letter) => {
          const set = d.eliminated[q.id] || new Set();
          if (set.has(letter)) set.delete(letter);
          else set.add(letter);
          d.eliminated[q.id] = set;
          persistQuestionToolState(q.id, { strikeouts: Array.from(set) });
          renderDrillQuestion();
        },
      });
    }

    renderDrillNoteDrawer(q, false);

    $("bb-submit-btn").disabled = Boolean(sub);
    $("bb-prev-btn").disabled = d.index === 0;
    $("bb-next-btn").disabled = d.index >= d.items.length - 1;
    if ($("bb-bottom-submit-btn")) $("bb-bottom-submit-btn").disabled = Boolean(sub);
    if ($("bb-bottom-prev-btn")) $("bb-bottom-prev-btn").disabled = d.index === 0;
    if ($("bb-bottom-next-btn")) $("bb-bottom-next-btn").disabled = d.index >= d.items.length - 1;

    renderDrillFeedback(q, sub);
    renderDrillNavGrid();
    updateDrillTimers();
  }

  async function rateColdResolveQuestion(q, rating, opts = {}) {
    const d = state.drill;
    const mjEntry = d.coldEntryByQid[q.id];
    if (!mjEntry || !mjEntry.id) return;
    d.fsrsRatingInFlight = d.fsrsRatingInFlight || {};
    d.fsrsRatingInFlight[q.id] = true;
    const requestRetention = Number(state.settings?.fsrsRetention ?? 0.9);
    const payload = { id: mjEntry.id, target: "question", rating, requestRetention };
    try {
      const res = await mutateWithOutbox({
        endpoint: `/api/miss-journal/${encodeURIComponent(mjEntry.id)}/fsrs-review`,
        outboxType: "miss_journal_fsrs",
        payload,
        optimisticApply: async () => {
          const isPass = rating >= 3;
          const prev = mjEntry.fsrs || { stability: 1, difficulty: 5, reps: 0, lapses: 0 };
          const nextDays = rating === 1 ? 1 : rating === 2 ? 2 : rating === 3 ? Math.max(3, Math.round((prev.stability || 1) * 2.1)) : Math.max(5, Math.round((prev.stability || 1) * 3.2));
          const dueMs = Date.now() + nextDays * 86_400_000;
          const dueDate = new Date(dueMs + 8 * 3600_000).toISOString().slice(0, 10);
          mjEntry.fsrs = {
            ...prev,
            stability: nextDays,
            reps: (prev.reps || 0) + 1,
            lapses: rating === 1 ? (prev.lapses || 0) + 1 : prev.lapses || 0,
            dueDate,
            lastReview: todayLocalYmd(),
          };
          if (isPass) mjEntry.coldResolved = true;
          if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.appendLocalReviewLog === "function") {
            await window.RecallithmOfflineDb.appendLocalReviewLog({
              itemId: mjEntry.id,
              questionId: q.id,
              target: "question",
              rating,
              dueDate,
            });
          }
          if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.track === "function") {
            window.RecallithmTelemetry.track("fsrs_review", { rating });
          }
        },
      });
      if (!res.offlineQueued) {
        state.missJournal = res.missJournal || state.missJournal;
        state.coldResolveQueue = res.coldResolveQueue || state.coldResolveQueue;
        d.coldEntryByQid[q.id] = res.entry || mjEntry;
        d.fsrsRated[q.id] = { rating, entry: res.entry };
        await refreshCoachSnapshot(res.coachSnapshot);
      } else {
        d.fsrsRated[q.id] = { rating, entry: mjEntry };
      }
      renderHeader();
      if (d.active && d.items[d.index]?.id === q.id) {
        renderDrillFeedback(q, d.submitted[q.id]);
      } else if (state.activeTab === "review") {
        if (state.reviewSubMode === "journal") renderMissJournalTab();
        else if (state.reviewSubMode === "due") renderReviewDueQueue();
      }
      const labels = { 1: "Again", 2: "Hard", 3: "Good", 4: "Easy" };
      const prefix = res.offlineQueued ? "Offline FSRS" : opts.silentAuto ? "Auto-FSRS" : "FSRS-6 rated";
      const dueStr = (res.entry || mjEntry)?.fsrs?.dueDate || "scheduled";
      showToast(`${prefix} ${labels[rating] || rating} · Next due ${dueStr}`);
    } catch (err) {
      showToast(err.message);
    } finally {
      if (d.fsrsRatingInFlight) delete d.fsrsRatingInFlight[q.id];
    }
  }

  function maybeAutoRateColdResolve(q) {
    const d = state.drill;
    if (!d.active || d.mode !== "cold_resolve" || !q) return null;
    if (state.settings?.autoFsrsOnNext === false) return null;
    const sub = d.submitted[q.id];
    if (!sub) return null;
    if (d.fsrsRated[q.id] || d.fsrsRatingInFlight?.[q.id]) return null;
    if (!d.coldEntryByQid[q.id]) return null;
    const target = q.target_sec || (q.section === "RW" ? 71 : 95);
    const autoRating = sub.correct ? (sub.timeSec <= target ? 3 : 2) : 1;
    return rateColdResolveQuestion(q, autoRating, { silentAuto: true });
  }

  function autoRateRemainingColdResolve() {
    const d = state.drill;
    if (d.mode !== "cold_resolve") return Promise.resolve([]);
    const tasks = [];
    for (const item of d.items) {
      const p = maybeAutoRateColdResolve(item);
      if (p) tasks.push(p);
    }
    return Promise.allSettled(tasks);
  }

  function renderDrillFeedback(q, sub) {
    const box = $("bb-feedback-box");
    const strip = $("bb-auto-miss-strip");
    if (!sub) {
      box.classList.add("hidden");
      box.innerHTML = "";
      if (strip) {
        strip.classList.add("hidden");
        strip.innerHTML = "";
      }
      return;
    }
    if (strip && (sub.correct || state.drill.mode === "cold_resolve")) {
      strip.classList.add("hidden");
      strip.innerHTML = "";
    }

    const d = state.drill;
    const target = q.target_sec || (q.section === "RW" ? 71 : 95);
    const paceMsg = sub.timeSec <= target ? `On pace (${sub.timeSec}s ≤ ${target}s)` : `Over pace (${sub.timeSec}s > ${target}s)`;
    const acceptedDisplay =
      q.type === "spr" && Array.isArray(q.accepted_answers) && q.accepted_answers.length > 1
        ? `${q.answer} (accepted: ${q.accepted_answers.join(", ")})`
        : q.answer;
    const rationaleImgHtml =
      q.source === "official_cb" && q.cb_qid
        ? buildPdfPaperHtml(
            q.cb_qid,
            "rationale",
            "Official College Board Rationale",
            esc(q.explanation || "See explanation text above.")
          )
        : q.rationale_image_url
        ? `<div class="cb-pdf-paper" style="margin-top:10px;"><div class="cb-pdf-caption">Official Practice 4 Rationale</div><img class="cb-pdf-img" src="${esc(q.rationale_image_url)}" alt="Official Practice 4 Rationale" /></div>`
        : "";

    const checkAnimHtml = `
      <span class="spring-check-wrap">
        <svg class="spring-check-svg" viewBox="0 0 24 24" aria-hidden="true">
          <circle class="spring-check-circle" cx="12" cy="12" r="11" />
          <path class="spring-check-path" d="M7 12.5l3.2 3.2L17 9" />
        </svg>
        <strong>Correct!</strong>
      </span>
    `;

    const mjEntry = d.coldEntryByQid[q.id];
    const ratedInfo = d.fsrsRated[q.id];
    const retention = Number(state.settings?.fsrsRetention ?? 0.9);
    const fsrsPreviews =
      d.mode === "cold_resolve" &&
      mjEntry &&
      !ratedInfo &&
      window.RecallithmFsrsUi &&
      typeof window.RecallithmFsrsUi.previewFsrsIntervals === "function"
        ? window.RecallithmFsrsUi.previewFsrsIntervals(mjEntry.fsrs || null, todayLocalYmd(), retention)
        : null;
    const coldStatusHtml =
      d.mode === "cold_resolve"
        ? ratedInfo
          ? ratedInfo.entry?.coldResolved
            ? `<span class="badge badge-ok">Cold Resolved · Due ${esc(ratedInfo.entry.fsrs?.dueDate || "—")}</span>`
            : `<span class="badge badge-warn">Scheduled ${esc(ratedInfo.entry?.fsrs?.dueDate || "soon")}</span>`
          : sub.correct
          ? `<span class="badge badge-ok">Solved Cold · Rate FSRS-6 below</span>`
          : `<span class="badge badge-warn">Missed Cold · Rate FSRS-6 below</span>`
        : "";

    const coldFsrsHtml =
      d.mode === "cold_resolve" && mjEntry
        ? ratedInfo
          ? `
            <div class="cold-fsrs-panel">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>FSRS-6 Cold Re-Solve Saved</strong>
                <span class="muted tabular">Next Due: <strong>${esc(ratedInfo.entry?.fsrs?.dueDate || "—")}</strong> · S=${Number(ratedInfo.entry?.fsrs?.stability || 0).toFixed(1)}d · D=${Number(ratedInfo.entry?.fsrs?.difficulty || 0).toFixed(1)}</span>
              </div>
              ${mjEntry.fixingRule ? `<div class="muted" style="font-size:0.84rem;"><strong>Your Fixing Rule:</strong> ${esc(mjEntry.fixingRule)}</div>` : ""}
            </div>
          `
          : `
            <div class="cold-fsrs-panel">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>Rate Cold Re-Solve Retention (FSRS-6 · ${Math.round(retention * 100)}%):</strong>
                <span class="muted" style="font-size:0.8rem;">Good (3) / Easy (4) marks Cold Resolved · Shortcut <kbd>1</kbd>–<kbd>4</kbd>${state.settings?.autoFsrsOnNext !== false ? " · Auto-rates on Next →" : ""}</span>
              </div>
              <div class="cold-fsrs-buttons">
                <button type="button" class="btn sm2-again" data-cold-rate="1">Again (1)${fsrsPreviews?.[1] ? ` · ${esc(fsrsPreviews[1].label)}` : ""}</button>
                <button type="button" class="btn sm2-hard" data-cold-rate="2">Hard (2)${fsrsPreviews?.[2] ? ` · ${esc(fsrsPreviews[2].label)}` : ""}</button>
                <button type="button" class="btn sm2-good" data-cold-rate="3">Good (3)${fsrsPreviews?.[3] ? ` · ${esc(fsrsPreviews[3].label)}` : ""}</button>
                <button type="button" class="btn sm2-easy" data-cold-rate="4">Easy (4)${fsrsPreviews?.[4] ? ` · ${esc(fsrsPreviews[4].label)}` : ""}</button>
              </div>
            </div>
          `
        : "";

    box.className = `feedback-card ${sub.correct ? "ok" : "err"}`;
    box.classList.remove("hidden");
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>${sub.correct ? checkAnimHtml : `<strong>Incorrect — Correct Answer: ${esc(acceptedDisplay)}</strong>`}</div>
        <div class="btn-row">
          ${coldStatusHtml}
          <span class="badge">${paceMsg}</span>
        </div>
      </div>
      <div class="feedback-explain-prose"><strong>Explanation:</strong><div id="bb-feedback-explain-body"></div></div>
      ${rationaleImgHtml}
      ${q.desmos_recipe ? `<div class="desmos-recipe-box"><strong>Desmos Recipe:</strong> <code>${esc(q.desmos_recipe)}</code></div>` : ""}
      ${q.trap_note ? `<div class="trap-box"><strong>Trap Note:</strong> <span id="bb-feedback-trap-body"></span></div>` : ""}
      ${coldFsrsHtml}
      ${
        window.RecallithmSocratic
          ? window.RecallithmSocratic.renderBridgeHtml({
              idPrefix: "bb-socratic",
              copyButtonId: "bb-copy-tutor-btn",
            })
          : ""
      }
      <div class="btn-row" style="margin-top:10px;">
        <button type="button" class="btn btn-outline btn-sm" id="bb-log-mj-btn">Edit Miss Entry</button>
        ${
          window.RecallithmSocratic
            ? ""
            : `<button type="button" class="btn btn-outline btn-sm" id="bb-copy-tutor-btn">Copy Socratic Prompt</button>`
        }
      </div>
    `;

    renderRichText($("bb-feedback-explain-body"), q.explanation || "", q);
    if (q.trap_note && $("bb-feedback-trap-body")) {
      renderRichText($("bb-feedback-trap-body"), q.trap_note, q);
    }

    if (!sub.correct && d.mode !== "cold_resolve") {
      const existingEntry = (state.missJournal || []).find(
        (m) => m.questionId === q.id || (q.cb_qid && (m.cb_qid === q.cb_qid || m.questionId === `CB-${q.cb_qid}`))
      );
      if (existingEntry) {
        renderAutoMissStrip(q, existingEntry);
      }
    }

    renderMathSafe(box);

    box.querySelectorAll("[data-cold-rate]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rating = Number(btn.dataset.coldRate) || 3;
        box.querySelectorAll("[data-cold-rate]").forEach((b) => {
          b.disabled = true;
        });
        rateColdResolveQuestion(q, rating);
      });
    });

    $("bb-log-mj-btn").addEventListener("click", () => {
      openMissJournalModal({
        questionId: q.id,
        cb_qid: q.cb_qid || "",
        section: q.section,
        domain: q.domain,
        skill: q.skill || "",
        trapTemptation: q.trap_note || "",
        fixingRule: q.desmos_recipe ? `Desmos: ${q.desmos_recipe}` : "",
      });
    });

    const buildDrillSocraticContext = () => {
      const existingEntry = (state.missJournal || []).find(
        (m) => m.questionId === q.id || (q.cb_qid && (m.cb_qid === q.cb_qid || m.questionId === `CB-${q.cb_qid}`))
      );
      return {
        questionId: q.id,
        section: q.section,
        domain: q.domain,
        skill: q.skill || "",
        difficulty: q.difficulty || "",
        type: q.type || "mcq",
        passage: q.passage || "",
        prompt: q.prompt || "",
        choices: Array.isArray(q.choices) ? q.choices : [],
        userAnswer: sub.userAnswer || "",
        correctAnswer: q.answer || "",
        acceptedAnswers: Array.isArray(q.accepted_answers) ? q.accepted_answers : [],
        correct: Boolean(sub.correct),
        timeSec: sub.timeSec,
        targetSec: target,
        trapNote: q.trap_note || existingEntry?.trapTemptation || "",
        desmosRecipe: q.desmos_recipe || "",
        whyMissed: existingEntry?.whyMissed || "",
        existingFixingRule: existingEntry?.fixingRule || "",
      };
    };

    if (window.RecallithmSocratic && typeof window.RecallithmSocratic.wireBridge === "function") {
      window.RecallithmSocratic.wireBridge(box, buildDrillSocraticContext, showToast);
    } else if ($("bb-copy-tutor-btn")) {
      $("bb-copy-tutor-btn").addEventListener("click", async () => {
        const promptText = [
          `SAT Question Autopsy (${q.id} · ${q.section} · ${q.domain} · ${q.difficulty})`,
          q.passage ? `Passage:\n${q.passage}` : "",
          `Question:\n${q.prompt}`,
          q.choices?.length ? `Choices:\n${q.choices.join("\n")}` : "",
          `My Answer: ${sub.userAnswer || "(blank)"} (Time: ${sub.timeSec}s vs ${target}s target)`,
          `Official Answer: ${q.answer}`,
          `Trap Note: ${q.trap_note || "N/A"}`,
          `Give me one focused Socratic question first (never dump the full solution immediately). If I reply "explain", give a concise derivation and a 1-line "Fixing rule:" for my Mistake Journal.`,
        ]
          .filter(Boolean)
          .join("\n\n");

        try {
          await navigator.clipboard.writeText(promptText);
          showToast("Socratic prompt copied — paste into ChatGPT, Claude, or Gemini.");
        } catch {
          showToast("Clipboard unavailable — select text manually", 3000);
        }
      });
    }
  }

  function renderDrillNavGrid() {
    const d = state.drill;
    const markedSet = new Set(state.userProgress?.markedIds || []);
    const checkedCount = Object.keys(d.submitted).length;
    $("bb-nav-popover-meta").textContent = `${checkedCount}/${d.items.length} checked`;

    const counts = { all: d.items.length, answered: 0, unanswered: 0, flagged: 0, uncertain: 0, wrong: 0 };
    d.items.forEach((q) => {
      const sub = d.submitted[q.id];
      if (sub || d.answers[q.id]) counts.answered += 1;
      else counts.unanswered += 1;
      if (markedSet.has(q.id)) counts.flagged += 1;
      if (d.uncertain.has(q.id)) counts.uncertain += 1;
      if (sub && !sub.correct) counts.wrong += 1;
    });

    const summaryEl = $("bb-nav-summary-pills");
    if (summaryEl) {
      summaryEl.innerHTML = `
        <span class="badge badge-blue tabular">Answered: ${counts.answered}</span>
        <span class="badge ${counts.unanswered > 0 ? "badge-warn" : "badge-ok"} tabular">Unanswered: ${counts.unanswered}</span>
        <span class="badge ${counts.flagged > 0 ? "badge-warn" : ""} tabular">Flagged: ${counts.flagged}</span>
        <span class="badge ${counts.uncertain > 0 ? "badge-warn" : ""} tabular">? Uncertain: ${counts.uncertain}</span>
        <span class="badge ${counts.wrong > 0 ? "badge-danger" : ""} tabular">Wrong: ${counts.wrong}</span>
      `;
    }

    const curQ = d.items[d.index];
    const markBadge = $("bb-nav-mark-badge");
    if (markBadge) {
      const isCurMarked = curQ && markedSet.has(curQ.id);
      markBadge.classList.toggle("active", Boolean(isCurMarked));
      markBadge.innerHTML = isCurMarked ? `<kbd>M</kbd> Flagged` : `<kbd>M</kbd> Mark`;
    }

    if ($("bb-nav-next-unanswered")) $("bb-nav-next-unanswered").disabled = counts.unanswered === 0;
    if ($("bb-nav-first-flagged")) $("bb-nav-first-flagged").disabled = counts.flagged === 0;
    if ($("bb-nav-next-flagged")) $("bb-nav-next-flagged").disabled = counts.flagged === 0;

    document.querySelectorAll("#bb-nav-popover-filters [data-bb-nav-filter]").forEach((btn) => {
      const f = btn.dataset.bbNavFilter;
      btn.classList.toggle("active", f === d.navFilter);
      const label =
        f === "all"
          ? "All"
          : f === "unanswered"
          ? "Unanswered"
          : f === "flagged"
          ? "Flagged"
          : f === "uncertain"
          ? "Uncertain"
          : "Wrong";
      btn.textContent = `${label} (${counts[f] ?? 0})`;
    });

    const visibleItems = d.items
      .map((q, idx) => ({ q, idx }))
      .filter(({ q }) => {
        const sub = d.submitted[q.id];
        if (d.navFilter === "unanswered") return !sub && !d.answers[q.id];
        if (d.navFilter === "flagged") return markedSet.has(q.id);
        if (d.navFilter === "uncertain") return d.uncertain.has(q.id);
        if (d.navFilter === "wrong") return Boolean(sub && !sub.correct);
        return true;
      });

    $("bb-nav-popover-grid").innerHTML =
      visibleItems.length === 0
        ? `<p class="muted" style="grid-column:1/-1;margin:6px 0;font-size:0.82rem;">No questions in "${esc(d.navFilter)}" filter.</p>`
        : visibleItems
            .map(({ q, idx }) => {
              const sub = d.submitted[q.id];
              const cls = [
                "nav-dot",
                idx === d.index ? "current" : "",
                sub ? (sub.correct ? "correct" : "wrong") : d.answers[q.id] ? "answered" : "",
                markedSet.has(q.id) ? "marked" : "",
                d.uncertain.has(q.id) ? "uncertain" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return `<button type="button" class="${cls}" data-nav="${idx}">${idx + 1}</button>`;
            })
            .join("");

    document.querySelectorAll("#bb-nav-popover-grid .nav-dot").forEach((btn) => {
      btn.addEventListener("click", () => {
        commitCurrentQTime();
        d.index = Number(btn.dataset.nav);
        d.antiRushConfirmedId = null;
        d.qStartMs = Date.now();
        closeDrillNavPopover();
        renderDrillQuestion();
      });
    });
  }

  function closeDrillNavPopover() {
    $("bb-nav-popover")?.classList.add("hidden");
    $("bb-nav-pill")?.setAttribute("aria-expanded", "false");
    $("bb-bottom-nav-pill")?.setAttribute("aria-expanded", "false");
  }

  function toggleDrillNavPopover() {
    const pop = $("bb-nav-popover");
    if (!pop) return;
    closeAllToolsPopovers();
    const isNowHidden = pop.classList.toggle("hidden");
    $("bb-nav-pill")?.setAttribute("aria-expanded", String(!isNowHidden));
    $("bb-bottom-nav-pill")?.setAttribute("aria-expanded", String(!isNowHidden));
    if (!isNowHidden) renderDrillNavGrid();
  }

  function jumpDrillNavNext(predicate) {
    const d = state.drill;
    if (!d.active || d.items.length === 0) return;
    for (let offset = 1; offset <= d.items.length; offset++) {
      const idx = (d.index + offset) % d.items.length;
      if (predicate(d.items[idx])) {
        commitCurrentQTime();
        d.index = idx;
        d.antiRushConfirmedId = null;
        d.qStartMs = Date.now();
        closeDrillNavPopover();
        renderDrillQuestion();
        return;
      }
    }
  }

  function buildSessionTimeReport(itemsWithTiming) {
    const rows = Array.isArray(itemsWithTiming) ? itemsWithTiming : [];
    const normalized = rows.map((r) => {
      const targetSec = Math.max(1, Math.round(Number(r.targetSec || (r.section === "RW" ? 71 : 95))));
      const timeSec = Math.max(0, Math.round(Number(r.timeSec || 0)));
      return {
        questionId: r.questionId || "Unknown",
        topic: r.topic || r.skill || r.domain || "General",
        timeSec,
        targetSec,
        correct: Boolean(r.correct),
        ratio: timeSec / targetSec,
      };
    });
    const totalTimeSec = normalized.reduce((s, r) => s + r.timeSec, 0);
    const avgSec = normalized.length > 0 ? Math.round(totalTimeSec / normalized.length) : 0;
    const overPaceCount = normalized.filter((r) => r.timeSec > r.targetSec).length;
    const topTimeSinks = [...normalized].sort((a, b) => b.timeSec - a.timeSec || b.ratio - a.ratio).slice(0, 3);
    const rushCorrelatedErrors = normalized
      .filter((r) => !r.correct && r.timeSec < Math.round(r.targetSec * 0.5))
      .sort((a, b) => a.timeSec - b.timeSec);
    return {
      top_time_sinks: topTimeSinks,
      rush_correlated_errors: rushCorrelatedErrors,
      total_time_sec: totalTimeSec,
      avg_sec: avgSec,
      over_pace_count: overPaceCount,
    };
  }

  async function showDrillMilestoneSummary() {
    const d = state.drill;
    await autoRateRemainingColdResolve();
    clearInterval(d.timerHandle);
    cleanupFocusTools();
    closeAllToolsPopovers();
    $("bb-bottom-footer")?.classList.add("hidden");
    const entries = Object.values(d.submitted);
    const total = d.items.length;
    const attempted = entries.length;
    const correct = entries.filter((x) => x.correct).length;
    const acc = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
    const avgSec = attempted > 0 ? Math.round(entries.reduce((s, x) => s + x.timeSec, 0) / attempted) : 0;

    $("bb-split-container").classList.add("hidden");
    // Ensure no stale #post-attempt-time-report exists elsewhere
    const staleReport = $("post-attempt-time-report");
    if (staleReport) staleReport.remove();

    const card = $("bb-milestone-card");
    card.classList.remove("hidden");
    card.innerHTML = `
      <div class="card-header">
        <div>
          <h2>${d.mode === "cold_resolve" ? "Cold Re-Solve Session Complete" : "Drill Set Complete"}</h2>
          <p class="muted">Restrained pacing &amp; accuracy checkpoint</p>
        </div>
        <span class="badge badge-ok">${correct} / ${attempted} Correct (${acc}%)</span>
      </div>
      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:0;">
        <div class="kpi-card">
          <div class="kpi-label">Accuracy</div>
          <div class="kpi-val">${acc}%</div>
          <div class="kpi-sub">${correct} of ${attempted} checked (${total} total)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Average Pace</div>
          <div class="kpi-val">${avgSec}s / Q</div>
          <div class="kpi-sub">Target: 71s RW · 95s Math</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Elapsed</div>
          <div class="kpi-val">${fmtDuration((Date.now() - d.sessionStartMs) / 1000)}</div>
          <div class="kpi-sub">${d.mode === "cold_resolve" ? "Cold Re-Solve synced" : "Saved to Analytics"}</div>
        </div>
      </div>
      <div id="post-attempt-time-report" style="margin-top:14px;"></div>
      <div class="btn-row">
        <button type="button" class="btn btn-outline" id="bb-milestone-review-btn">Review Questions</button>
        <button type="button" class="btn btn-primary" id="bb-milestone-exit-btn">Save &amp; Return</button>
      </div>
    `;

    const reportItems = d.items
      .filter((item) => Boolean(d.submitted[item.id]))
      .map((item) => ({
        questionId: item.id,
        section: item.section,
        domain: item.domain,
        skill: item.skill,
        topic: item.skill || item.domain,
        timeSec: d.submitted[item.id].timeSec,
        targetSec: item.target_sec || (item.section === "RW" ? 71 : 95),
        correct: d.submitted[item.id].correct,
      }));
    if (
      $("post-attempt-time-report") &&
      window.RecallithmAnalytics &&
      typeof window.RecallithmAnalytics.renderPostAttemptTimeReport === "function"
    ) {
      window.RecallithmAnalytics.renderPostAttemptTimeReport($("post-attempt-time-report"), buildSessionTimeReport(reportItems));
    }

    $("bb-milestone-review-btn").addEventListener("click", () => {
      card.classList.add("hidden");
      $("bb-split-container").classList.remove("hidden");
      $("bb-bottom-footer")?.classList.remove("hidden");
    });
    $("bb-milestone-exit-btn").addEventListener("click", exitDrillRunner);
  }

  async function exitDrillRunner() {
    const d = state.drill;
    const wasCold = d.mode === "cold_resolve";
    await autoRateRemainingColdResolve();
    clearInterval(d.timerHandle);
    d.active = false;
    cleanupFocusTools();
    closeAllToolsPopovers();
    setFocusMode(false);
    $("desmos-drawer")?.classList.add("hidden");
    closeDrillNavPopover();
    if ($("bb-milestone-card")) $("bb-milestone-card").innerHTML = "";
    $("bluebook-runner-view")?.classList.add("hidden");
    $("bank-browser-view")?.classList.add("hidden");
    if (wasCold) {
      state.reviewSubMode = "due";
      switchTab("review");
    } else {
      switchTab("today");
    }
    renderAll();
  }

  const AUTO_MISS_CAUSES = [
    { key: "Concept", label: "Concept" },
    { key: "Misread / Trap", label: "Misread / Trap" },
    { key: "Rush", label: "Rush" },
    { key: "Careless", label: "Careless" },
    { key: "Desmos", label: "Desmos" },
  ];

  async function persistAutoMissUpdate(q, entry, patch) {
    const nextEntry = {
      ...entry,
      ...patch,
      questionId: q.id,
      cb_qid: q.cb_qid || entry.cb_qid || undefined,
      section: q.section || entry.section || "RW",
      domain: q.domain || entry.domain || "General",
      skill: q.skill || entry.skill || "",
      dayLogged: entry.dayLogged || currentStudyDayIndex(),
    };
    const res = await mutateWithOutbox({
      endpoint: "/api/miss-journal",
      outboxType: "miss_journal",
      payload: nextEntry,
      optimisticApply: () => {
        const list = Array.isArray(state.missJournal) ? [...state.missJournal] : [];
        const idx = list.findIndex((m) => m.id === nextEntry.id || m.questionId === q.id);
        if (idx >= 0) {
          list[idx] = { ...list[idx], ...nextEntry };
        } else {
          list.push({
            ...nextEntry,
            id: nextEntry.id || `auto-${Date.now().toString(36)}`,
            coldResolved: false,
            coldAttempts: 0,
            fsrs: nextEntry.fsrs || { dueDate: todayLocalYmd(), stability: 1, difficulty: 5 },
          });
        }
        state.missJournal = list;
        if (state.demoMode) recomputeDemoStateInMemory();
      },
    });
    if (!res.offlineQueued && !res.demoOnly) {
      state.missJournal = res.missJournal || state.missJournal;
      state.coldResolveQueue = res.coldResolveQueue || state.coldResolveQueue;
      await refreshCoachSnapshot();
    }
    const updated =
      (state.missJournal || []).find((m) => m.id === nextEntry.id || m.questionId === q.id) || nextEntry;
    renderHeader();
    return updated;
  }

  function renderAutoMissStrip(q, entry) {
    const strip = $("bb-auto-miss-strip");
    if (!strip || !q || !entry) return;
    const activeCause = entry.rootCause || entry.errorCategory || "Concept";
    const existingRule = entry.fixingRule && entry.fixingRule !== "Re-solve cold and verify steps" ? entry.fixingRule : "";
    strip.classList.remove("hidden");
    strip.innerHTML = `
      <div class="auto-miss-row">
        <span class="auto-miss-label">Auto-logged to Miss Journal &amp; FSRS · Root cause:</span>
        <div class="auto-miss-chips" role="group" aria-label="Root cause tag">
          ${AUTO_MISS_CAUSES.map(
            (c) => `<button type="button" class="auto-miss-chip${activeCause === c.key ? " active" : ""}" data-auto-cause="${esc(c.key)}">${esc(c.label)}</button>`
          ).join("")}
        </div>
        <button type="button" class="btn btn-ghost btn-xs" id="btn-auto-rule-toggle">${existingRule ? "Edit fixing rule" : "Add fixing rule"}</button>
      </div>
      <div class="inline-rule-editor${existingRule ? "" : " hidden"}" id="auto-rule-editor">
        <input type="text" id="auto-rule-input" value="${esc(existingRule)}" placeholder="1-line rule to prevent this miss next time..." maxlength="240" />
        <button type="button" class="btn btn-primary btn-xs" id="btn-auto-rule-save">Save rule</button>
      </div>
    `;

    strip.querySelectorAll("[data-auto-cause]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cause = btn.dataset.autoCause;
        const updated = await persistAutoMissUpdate(q, entry, {
          rootCause: cause,
          errorCategory: cause,
          error_category: cause,
          whyMissed: `Missed in Practice (${cause})`,
          tags: [q.section, cause].filter(Boolean),
        });
        renderAutoMissStrip(q, updated);
        showToast(`Tagged miss as ${cause}`);
      });
    });

    $("btn-auto-rule-toggle")?.addEventListener("click", () => {
      const ed = $("auto-rule-editor");
      if (!ed) return;
      ed.classList.toggle("hidden");
      if (!ed.classList.contains("hidden")) $("auto-rule-input")?.focus();
    });

    const saveRule = async () => {
      const ruleText = ($("auto-rule-input")?.value || "").trim();
      if (!ruleText) return;
      const updated = await persistAutoMissUpdate(q, entry, { fixingRule: ruleText });
      renderAutoMissStrip(q, updated);
      showToast("Fixing rule saved");
    };
    $("btn-auto-rule-save")?.addEventListener("click", saveRule);
    $("auto-rule-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveRule();
      }
    });
  }

  async function autoCaptureMissEntry(q, sub) {
    const existing = (state.missJournal || []).find(
      (m) => m.questionId === q.id || (q.cb_qid && (m.cb_qid === q.cb_qid || m.questionId === `CB-${q.cb_qid}`))
    );
    if (existing) {
      renderAutoMissStrip(q, existing);
      return existing;
    }
    const baseEntry = {
      id: `auto-${Date.now().toString(36)}`,
      questionId: q.id,
      cb_qid: q.cb_qid || undefined,
      section: q.section,
      domain: q.domain,
      skill: q.skill || "",
      dayLogged: currentStudyDayIndex(),
      rootCause: "Concept",
      errorCategory: "Concept",
      error_category: "Concept",
      whyMissed: `Auto-captured from Practice (answered ${sub?.userAnswer || "—"})`,
      trapTemptation: q.trap_note || "Distractor selected during practice",
      fixingRule: q.trap_note || q.desmos_recipe || "Re-solve cold and verify steps",
      tags: [q.section, "Concept"].filter(Boolean),
    };
    const saved = await persistAutoMissUpdate(q, baseEntry, {});
    renderAutoMissStrip(q, saved);
    return saved;
  }

  async function submitCurrentDrillQuestion() {
    const d = state.drill;
    const q = d.items[d.index];
    if (!q || d.submitted[q.id]) return;
    const ans = q.type === "spr" ? $("bb-spr-input").value.trim() : d.answers[q.id] || "";
    if (!ans) {
      showToast("Select or enter an answer first!");
      return;
    }

    const liveSec = currentQSeconds(q);
    const isRush =
      window.RecallithmTools && typeof window.RecallithmTools.isFastRushSubmit === "function"
        ? window.RecallithmTools.isFastRushSubmit(liveSec, d.mode, Boolean(d.antiRushGuard))
        : Boolean(d.antiRushGuard) && (d.mode === "drill" || d.mode === "cold_resolve") && liveSec < 12;
    if (isRush && d.antiRushConfirmedId !== q.id) {
      d.antiRushConfirmedId = q.id;
      showToast(`Quick click (${liveSec}s) — verify final ask and polarity, then click Check again to submit.`, 3800);
      return;
    }
    d.antiRushConfirmedId = null;

    if (!d.firstAnswers[q.id]) {
      d.firstAnswers[q.id] = ans;
    }
    const firstAnswer = d.firstAnswers[q.id] || ans;
    commitCurrentQTime();
    const timeSec = Math.max(1, Math.round(d.qElapsedByQ[q.id] || 1));
    const changedAnswerCount = d.changedCounts[q.id] || 0;
    const payload = {
      questionId: q.id,
      section: q.section,
      domain: q.domain,
      firstAnswer,
      userAnswer: ans,
      timeSec,
      changedAnswerCount,
      mode: d.mode === "cold_resolve" ? "cold_resolve" : "drill",
    };

    try {
      const localOk = checkAnswerLocal(q, ans);
      const res = await mutateWithOutbox({
        endpoint: "/api/attempt",
        outboxType: "attempt",
        payload,
        optimisticApply: () => {
          if (state.userProgress) {
            if (!Array.isArray(state.userProgress.attempts)) state.userProgress.attempts = [];
            state.userProgress.attempts.push({
              ...payload,
              correct: localOk,
              timestamp: new Date().toISOString(),
            });
          }
        },
      });
      const finalCorrect = res.offlineQueued || res.demoOnly ? localOk : Boolean(res.correct);
      d.submitted[q.id] = { correct: finalCorrect, userAnswer: ans, timeSec };
      if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.track === "function") {
        window.RecallithmTelemetry.track("attempt_submit", {
          mode: payload.mode,
          section: q.section || "",
          domain: q.domain || "",
          correct: finalCorrect,
        });
      }
      if (!res.offlineQueued && !res.demoOnly) {
        state.userProgress = res.userProgress || state.userProgress;
        state.analytics = res.analytics || state.analytics;
        state.dynamicSchedule = res.dynamicSchedule || state.dynamicSchedule;
      }

      renderHeader();
      renderDrillQuestion();
      if (!finalCorrect && d.mode !== "cold_resolve") {
        await autoCaptureMissEntry(q, d.submitted[q.id]);
      }
      if (!res.offlineQueued && !res.demoOnly) refreshCoachSnapshot();

      if (res.offlineQueued) {
        showToast("Checked offline — attempt queued for sync!");
      } else if (d.mode === "cold_resolve" && d.coldEntryByQid[q.id]) {
        showToast("Checked! Rate Again / Hard / Good / Easy below to update FSRS-6 schedule.");
      } else if (Object.keys(d.submitted).length === d.items.length) {
        showToast("All items in this set checked. Click Finish & Summary when ready.");
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function bindBankAndDrillEvents() {
    $("flt-source")?.addEventListener("change", (e) => {
      const val = e.target.value;
      if (val === "__multi__") return;
      if (val === "all") updateBankCriteria({ sources: [] });
      else if (val === "official_and_clones") {
        updateBankCriteria({ sources: ["official_cb", "arif_calibrated_clone"] });
      } else {
        updateBankCriteria({ sources: [val] });
      }
    });

    $("flt-section")?.addEventListener("change", (e) => {
      updateBankCriteria({ section: e.target.value });
    });

    $("flt-domain")?.addEventListener("change", (e) => {
      const val = e.target.value;
      if (val === "__multi__") return;
      updateBankCriteria({ domains: val === "all" ? [] : [val] });
    });

    $("flt-skill")?.addEventListener("change", (e) => {
      const val = e.target.value;
      if (val === "__multi__") return;
      updateBankCriteria({ skills: val === "all" ? [] : [val] });
    });

    $("flt-cognitive")?.addEventListener("change", (e) => {
      const val = e.target.value;
      if (val === "__multi__") return;
      updateBankCriteria({ cognitiveLevels: val === "all" ? [] : [val] });
    });

    $("flt-difficulty")?.addEventListener("change", (e) => {
      updateBankCriteria({ difficulty: e.target.value });
    });
    $("flt-prereq")?.addEventListener("change", (e) => {
      updateBankCriteria({ prereq: e.target.value });
    });
    $("flt-type")?.addEventListener("change", (e) => {
      updateBankCriteria({ type: e.target.value });
    });
    $("flt-skill-tier")?.addEventListener("change", (e) => {
      updateBankCriteria({ skillTier: e.target.value });
    });
    $("flt-sort")?.addEventListener("change", (e) => {
      updateBankCriteria({ sortMode: e.target.value });
    });
    $("flt-drill-count")?.addEventListener("change", (e) => {
      const raw = e.target.value;
      updateBankCriteria({ drillCount: raw === "all" ? "all" : Number(raw) }, { resetPage: false });
    });

    $("flt-diff-min")?.addEventListener("change", (e) => {
      const minVal = Math.min(5, Math.max(1, Number(e.target.value) || 1));
      const curMax = Math.min(5, Math.max(1, Number($("flt-diff-max")?.value || 5)));
      const nextMax = Math.max(minVal, curMax);
      updateBankCriteria({ diffMin: minVal, diffMax: nextMax, diffLevels: [] });
    });

    $("flt-diff-max")?.addEventListener("change", (e) => {
      const maxVal = Math.min(5, Math.max(1, Number(e.target.value) || 5));
      const curMin = Math.min(5, Math.max(1, Number($("flt-diff-min")?.value || 1)));
      const nextMin = Math.min(curMin, maxVal);
      updateBankCriteria({ diffMin: nextMin, diffMax: maxVal, diffLevels: [] });
    });

    document.querySelectorAll(".diff-level-chip[data-diff-level]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lvl = Number(btn.dataset.diffLevel);
        if (!Number.isFinite(lvl)) return;
        const cur = getBankCriteria();
        const curLevels = Array.isArray(cur.diffLevels) ? cur.diffLevels : [];
        let nextLevels = curLevels.includes(lvl)
          ? curLevels.filter((x) => x !== lvl)
          : [...curLevels, lvl].sort((a, b) => a - b);
        if (nextLevels.length === 5) nextLevels = [];
        updateBankCriteria({ diffLevels: nextLevels, diffMin: 1, diffMax: 5 });
      });
    });

    $("btn-diff-all")?.addEventListener("click", () => {
      updateBankCriteria({ diffMin: 1, diffMax: 5, diffLevels: [] });
    });
    $("btn-diff-3-5")?.addEventListener("click", () => {
      updateBankCriteria({ diffMin: 3, diffMax: 5, diffLevels: [] });
    });
    $("btn-diff-4-5")?.addEventListener("click", () => {
      updateBankCriteria({ diffMin: 4, diffMax: 5, diffLevels: [] });
    });

    $("flt-search")?.addEventListener("input", (e) => {
      const val = e.target.value;
      clearBankSearchDebounce();
      bankSearchDebounceTimer = setTimeout(() => {
        bankSearchDebounceTimer = null;
        updateBankCriteria({ search: val }, { syncSearchInput: false });
      }, 120);
    });

    [
      ["flt-challenge", "challenge"],
      ["flt-marked", "marked"],
      ["flt-incorrect", "incorrect"],
      ["flt-correct-only", "correctOnly"],
      ["flt-unanswered", "unanswered"],
      ["flt-time-trap", "timeTrap"],
      ["flt-in-mj", "inMj"],
      ["flt-fsrs-due", "fsrsDue"],
      ["flt-has-graphics", "hasGraphics"],
    ].forEach(([elId, key]) => {
      const el = $(elId);
      if (!el) return;
      el.addEventListener("change", () => {
        updateBankCriteria({ [key]: el.checked });
      });
    });

    $("bank-multi-tray-toggle")?.addEventListener("click", () => {
      state.bankMultiTrayOpen = !state.bankMultiTrayOpen;
      $("bank-multi-tray")?.classList.toggle("hidden", !state.bankMultiTrayOpen);
      renderMultiFilterTray();
    });

    $("btn-reset-filters")?.addEventListener("click", () => {
      clearBankFiltersToDefaults(null, { save: true });
      renderBankList();
    });

    $("btn-launch-custom-drill")?.addEventListener("click", () => {
      const c = getBankCriteria();
      const items = getOrderedFilteredQuestions(c.drillCount, undefined);
      launchBluebookDrill(items, 0, {
        mode: "drill",
        label: c.drillCount === "all" ? `Custom (${items.length} Qs)` : `Drill (${items.length} Qs)`,
      });
    });
    $("btn-launch-drill-15")?.addEventListener("click", () => {
      launchBluebookDrill(getOrderedFilteredQuestions(15, undefined), 0);
    });
    $("btn-launch-drill-25")?.addEventListener("click", () => {
      launchBluebookDrill(getOrderedFilteredQuestions(25, undefined), 0);
    });
    $("btn-launch-drill")?.addEventListener("click", () => {
      launchBluebookDrill(getOrderedFilteredQuestions("all", undefined), 0);
    });

    $("bank-select-page-btn")?.addEventListener("click", () => {
      const pageIds = state._lastBankPageIds || [];
      if (pageIds.length === 0) return;
      const allSelected = pageIds.every((id) => state.selectedBankIds.has(id));
      if (allSelected) {
        pageIds.forEach((id) => state.selectedBankIds.delete(id));
      } else {
        pageIds.forEach((id) => state.selectedBankIds.add(id));
      }
      renderBankList();
    });

    $("bank-clear-selected-btn")?.addEventListener("click", () => {
      if (state.selectedBankIds.size === 0) return;
      state.selectedBankIds.clear();
      renderBankList();
    });

    $("btn-launch-selected-drill")?.addEventListener("click", () => {
      if (state.selectedBankIds.size === 0) {
        showToast("Select at least one question first.");
        return;
      }
      const allPool = getCombinedAllQuestionsPool();
      const pickedRaw = allPool.filter((q) => state.selectedBankIds.has(q.id));
      const c = getBankCriteria();
      const bf = getBankFiltersApi();
      const orderedPicked =
        bf && typeof bf.sortAndSampleQuestions === "function"
          ? bf.sortAndSampleQuestions(pickedRaw, c.sortMode, "all", getBankFilterContext(), undefined)
          : pickedRaw;
      launchBluebookDrill(orderedPicked, 0, {
        mode: "drill",
        label: `Selected (${orderedPicked.length} Qs)`,
      });
    });

    const closePresetForm = () => {
      $("bank-save-preset-form")?.classList.add("hidden");
      if ($("bank-preset-name-input")) $("bank-preset-name-input").value = "";
    };

    const submitSavePreset = () => {
      const input = $("bank-preset-name-input");
      const name = input ? input.value.trim() : "";
      const bf = getBankFiltersApi();
      if (!bf || typeof bf.saveCustomPreset !== "function") return;
      const saved = bf.saveCustomPreset(name || "Custom Preset", getBankCriteria());
      closePresetForm();
      renderCustomPresets();
      showToast(`Saved preset: ${saved.name}`);
    };

    $("btn-save-bank-preset")?.addEventListener("click", () => {
      const form = $("bank-save-preset-form");
      const input = $("bank-preset-name-input");
      if (!form || !input) return;
      const opening = form.classList.contains("hidden");
      if (!opening) {
        closePresetForm();
        return;
      }
      const c = getBankCriteria();
      const parts = [];
      if (c.section !== "all") parts.push(c.section);
      if (c.domains.length === 1) parts.push(c.domains[0]);
      else if (c.domains.length > 1) parts.push(`${c.domains.length} Domains`);
      if (c.diffLevels.length > 0) parts.push(c.diffLevels.map((n) => `D${n}`).join("/"));
      else if (c.diffMin > 1 || c.diffMax < 5) parts.push(`D${c.diffMin}–D${c.diffMax}`);
      input.value = parts.length > 0 ? parts.join(" · ").slice(0, 44) : "My Study Preset";
      form.classList.remove("hidden");
      input.focus();
      input.select();
    });

    $("bank-preset-confirm-btn")?.addEventListener("click", submitSavePreset);
    $("bank-preset-cancel-btn")?.addEventListener("click", closePresetForm);
    $("bank-preset-name-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitSavePreset();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closePresetForm();
      }
    });

    $("preset-pt6-rw-sec-words")?.addEventListener("click", () => runStudyPreset("pt6_rw_sec_words"));
    $("preset-pt6-all")?.addEventListener("click", () => runStudyPreset("pt6_all"));
    $("preset-hard-math-m2")?.addEventListener("click", () => runStudyPreset("hard_math_m2_d4_d5"));
    $("preset-hard-rw-boundaries")?.addEventListener("click", () => runStudyPreset("hard_rw_boundaries"));
    $("preset-unresolved-pt5-pt6")?.addEventListener("click", () => runStudyPreset("unresolved_pt5_pt6"));

    $("bb-pdf-toggle-btn").addEventListener("click", () => {
      const d = state.drill;
      const q = d.items[d.index];
      if (!q || q.source !== "official_cb" || !q.cb_qid) return;
      d.pdfViewOverride[q.id] = !isPdfViewActive(q, d.pdfViewOverride);
      renderDrillQuestion();
    });

    $("bb-exit-btn").addEventListener("click", exitDrillRunner);
    $("bb-finish-drill-btn").addEventListener("click", showDrillMilestoneSummary);
    $("bb-bottom-finish-btn")?.addEventListener("click", showDrillMilestoneSummary);

    $("bb-nav-pill").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDrillNavPopover();
    });
    $("bb-bottom-nav-pill")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDrillNavPopover();
    });
    $("bb-nav-next-unanswered")?.addEventListener("click", (e) => {
      e.stopPropagation();
      jumpDrillNavNext((q) => !state.drill.submitted[q.id] && !state.drill.answers[q.id]);
    });
    $("bb-nav-first-flagged")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const d = state.drill;
      const markedSet = new Set(state.userProgress?.markedIds || []);
      const firstIdx = d.items.findIndex((q) => markedSet.has(q.id));
      if (firstIdx >= 0) {
        commitCurrentQTime();
        d.index = firstIdx;
        d.hintOpen = false;
        d.antiRushConfirmedId = null;
        d.qStartMs = Date.now();
        closeDrillNavPopover();
        renderDrillQuestion();
      }
    });
    $("bb-nav-next-flagged")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const markedSet = new Set(state.userProgress?.markedIds || []);
      jumpDrillNavNext((q) => markedSet.has(q.id));
    });
    document.querySelectorAll("#bb-nav-popover-filters [data-bb-nav-filter]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.drill.navFilter = btn.dataset.bbNavFilter || "all";
        renderDrillNavGrid();
      });
    });

    $("bb-toggle-clock-btn").addEventListener("click", () => {
      syncHideClockState(!state.drill.clockHidden);
    });

    const goDrillPrev = () => {
      commitCurrentQTime();
      if (state.drill.index > 0) {
        state.drill.index -= 1;
        state.drill.hintOpen = false;
        state.drill.antiRushConfirmedId = null;
        state.drill.qStartMs = Date.now();
        renderDrillQuestion();
      }
    };
    const goDrillNext = () => {
      const curQ = state.drill.items[state.drill.index];
      maybeAutoRateColdResolve(curQ);
      commitCurrentQTime();
      if (state.drill.index < state.drill.items.length - 1) {
        state.drill.index += 1;
        state.drill.hintOpen = false;
        state.drill.antiRushConfirmedId = null;
        state.drill.qStartMs = Date.now();
        renderDrillQuestion();
      }
    };

    $("bb-prev-btn").addEventListener("click", goDrillPrev);
    $("bb-next-btn").addEventListener("click", goDrillNext);
    $("bb-bottom-prev-btn")?.addEventListener("click", goDrillPrev);
    $("bb-bottom-next-btn")?.addEventListener("click", goDrillNext);

    const recordDrillSprFirst = () => {
      const q = state.drill.items[state.drill.index];
      const val = $("bb-spr-input").value.trim();
      if (q && val && !state.drill.submitted[q.id] && !state.drill.firstAnswers[q.id]) {
        state.drill.firstAnswers[q.id] = val;
      }
    };
    $("bb-spr-input").addEventListener("input", (e) => {
      const q = state.drill.items[state.drill.index];
      if (q) state.drill.answers[q.id] = e.target.value;
    });
    $("bb-spr-input").addEventListener("blur", recordDrillSprFirst);
    $("bb-spr-input").addEventListener("change", recordDrillSprFirst);

    $("bb-submit-btn").addEventListener("click", submitCurrentDrillQuestion);
    $("bb-bottom-submit-btn")?.addEventListener("click", submitCurrentDrillQuestion);

    $("bb-elim-mode-btn")?.addEventListener("click", toggleDrillEliminatorMode);
    $("bb-tools-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleToolsPopover("bb");
    });
    $("bb-line-reader-btn")?.addEventListener("click", () => {
      toggleRunnerLineReader($("bb-passage-pane"));
    });
    $("bb-font-dec-btn")?.addEventListener("click", () => stepFocusFontScale(-0.05));
    $("bb-font-inc-btn")?.addEventListener("click", () => stepFocusFontScale(0.05));
    $("bb-paper-dim-btn")?.addEventListener("click", toggleRunnerPaperDim);
    $("bb-xray-btn")?.addEventListener("click", toggleDrillClauseXray);
    $("bb-antirush-btn")?.addEventListener("click", toggleDrillAntiRushGuard);
    $("bb-zen-btn")?.addEventListener("click", toggleRunnerZenMode);
    $("bb-shortcuts-btn")?.addEventListener("click", () => {
      closeAllToolsPopovers();
      if (window.RecallithmTools && typeof window.RecallithmTools.toggleShortcutsModal === "function") {
        window.RecallithmTools.toggleShortcutsModal(true);
      }
    });

    $("bb-hint-toggle-btn")?.addEventListener("click", () => {
      state.drill.hintOpen = !state.drill.hintOpen;
      renderDrillQuestion();
    });

    $("bb-uncertain-btn")?.addEventListener("click", () => {
      const q = state.drill.items[state.drill.index];
      if (!q) return;
      const nextUncertain = !state.drill.uncertain.has(q.id);
      if (nextUncertain) state.drill.uncertain.add(q.id);
      else state.drill.uncertain.delete(q.id);
      persistQuestionToolState(q.id, { uncertain: nextUncertain });
      renderDrillQuestion();
    });

    $("bb-note-btn")?.addEventListener("click", () => {
      const q = state.drill.items[state.drill.index];
      state.drill.noteOpen = !state.drill.noteOpen;
      renderDrillNoteDrawer(q, state.drill.noteOpen);
    });

    $("bb-mark-btn").addEventListener("click", async () => {
      const q = state.drill.items[state.drill.index];
      if (!q) return;
      const currentlyMarked = (state.userProgress?.markedIds || []).includes(q.id);
      const nextFlagged = !currentlyMarked;
      try {
        await persistQuestionToolState(q.id, { flagged: nextFlagged });
        await mutateWithOutbox({
          endpoint: "/api/toggle-mark",
          outboxType: "toggle_mark",
          payload: { questionId: q.id },
          optimisticApply: () => {
            if (state.userProgress) {
              if (!Array.isArray(state.userProgress.markedIds)) state.userProgress.markedIds = [];
              const idx = state.userProgress.markedIds.indexOf(q.id);
              if (nextFlagged && idx < 0) state.userProgress.markedIds.push(q.id);
              if (!nextFlagged && idx >= 0) state.userProgress.markedIds.splice(idx, 1);
            }
          },
        }).then((res) => {
          if (!res.offlineQueued && Array.isArray(res.markedIds)) {
            state.userProgress.markedIds = res.markedIds;
          }
        });
        renderDrillQuestion();
      } catch (err) {
        showToast(err.message);
      }
    });

    document.querySelectorAll("#bb-hl-tools .hl-pen-btn[data-hl-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const color = btn.dataset.hlColor;
        state.drill.activePen = color;
        syncDrillPenUI();
        const q = state.drill.items[state.drill.index];
        if (q && !isPdfViewActive(q, state.drill.pdfViewOverride)) {
          applyHighlightSelection($("bb-passage-content"), color, (html) => {
            const cleanHtml = sanitizeHighlightHtmlForStorage(html);
            state.drill.highlights[q.id] = cleanHtml;
            persistQuestionToolState(q.id, { highlightsHtml: cleanHtml });
          });
        }
      });
    });

    $("bb-eraser-btn").addEventListener("click", () => {
      state.drill.activePen = "eraser";
      syncDrillPenUI();
      showToast("Eraser active — click any highlight to remove");
    });

    $("bb-clear-hl-btn").addEventListener("click", () => {
      const q = state.drill.items[state.drill.index];
      if (!q) return;
      delete state.drill.highlights[q.id];
      persistQuestionToolState(q.id, { highlightsHtml: "" });
      renderDrillQuestion();
    });

    wirePassageHighlightEvents(
      $("bb-passage-content"),
      () => state.drill.activePen,
      () => {
        const q = state.drill.items[state.drill.index];
        return q ? isPdfViewActive(q, state.drill.pdfViewOverride) : false;
      },
      (html) => {
        const q = state.drill.items[state.drill.index];
        if (q) {
          const cleanHtml = sanitizeHighlightHtmlForStorage(html);
          state.drill.highlights[q.id] = cleanHtml;
          persistQuestionToolState(q.id, { highlightsHtml: cleanHtml });
        }
      }
    );

    $("bb-desmos-btn").addEventListener("click", () => toggleDrawerTab("bb", "desmos"));
    $("bb-ref-btn")?.addEventListener("click", () => toggleDrawerTab("bb", "ref"));
    $("bb-scratch-btn")?.addEventListener("click", () => {
      closeAllToolsPopovers();
      toggleDrawerTab("bb", "scratch");
    });
    $("bb-drawer-reset-pos-btn")?.addEventListener("click", () => resetRunnerDrawerPosition("bb"));
    $("desmos-close-btn").addEventListener("click", () => $("desmos-drawer").classList.add("hidden"));
    $("desmos-cheat-toggle").addEventListener("click", () => {
      $("desmos-cheatsheet").classList.toggle("hidden");
    });

    $("bb-tab-desmos").addEventListener("click", () => setDrawerTab("bb", "desmos"));
    $("bb-tab-ref")?.addEventListener("click", () => setDrawerTab("bb", "ref"));
    $("bb-tab-scratch").addEventListener("click", () => setDrawerTab("bb", "scratch"));

    initSplitResizer("bb-split-container", "bb-split-resizer");
    initScratchpadTextarea("bb-scratchpad-textarea", "bb-clear-scratch-btn");
  }

  // ---------------- TAB 3: ADAPTIVE MOCK EXAM (FOCUS MODE) ----------------
  function shuffleInPlace(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function pickModuleQuestions(section, count, track, excludeIds, sourceFilter = "official_cb") {
    const pool = state.questions.filter(
      (q) =>
        q.section === section &&
        q.spoiler_safe !== false &&
        matchesSourceFilter(q, sourceFilter) &&
        !excludeIds.has(q.id)
    );
    const sorted = shuffleInPlace([...pool]);
    if (track === "hard") {
      sorted.sort((a, b) => {
        const score = (x) => (x.difficulty === "hard" ? 3 : x.difficulty === "medium" ? 2 : 1) + (x.challenge ? 1 : 0);
        return score(b) - score(a);
      });
    } else if (track === "easy") {
      sorted.sort((a, b) => {
        const score = (x) => (x.difficulty === "easy" ? 3 : x.difficulty === "medium" ? 2 : 1);
        return score(b) - score(a);
      });
    } else {
      sorted.sort((a, b) => {
        const m1a = (a.module_eligible || []).includes(1) ? 1 : 0;
        const m1b = (b.module_eligible || []).includes(1) ? 1 : 0;
        return m1b - m1a;
      });
    }
    const picked = sorted.slice(0, count);
    picked.forEach((q) => excludeIds.add(q.id));
    return picked;
  }

  function startAdaptiveMock() {
    const sizeMode = document.querySelector('input[name="mock-size"]:checked')?.value || "sprint";
    const sourceFilter = $("mock-source") ? $("mock-source").value : "all";
    const rwCount = sizeMode === "full" ? 27 : 10;
    const mathCount = sizeMode === "full" ? 22 : 12;

    const rwAvail = state.questions.filter(
      (q) => q.section === "RW" && q.spoiler_safe !== false && matchesSourceFilter(q, sourceFilter)
    ).length;
    const mathAvail = state.questions.filter(
      (q) => q.section === "Math" && q.spoiler_safe !== false && matchesSourceFilter(q, sourceFilter)
    ).length;

    const isFixtureTest = sourceFilter === "rich_media_fixture" && mathAvail + rwAvail > 0;
    if (!isFixtureTest && (rwAvail < 4 || mathAvail < 4)) {
      showToast("Need at least 4 RW and 4 Math questions in selected source pool to run an adaptive mock.");
      return;
    }

    const m = state.mock;
    clearInterval(m.timerHandle);
    m.active = true;
    m.sizeMode = sizeMode;
    m.sourceFilter = sourceFilter;
    m.usedIds = new Set();
    m.rwTargetCount = isFixtureTest ? rwAvail : Math.min(rwCount, Math.floor(rwAvail / 2));
    m.mathTargetCount = isFixtureTest ? mathAvail : Math.min(mathCount, Math.floor(mathAvail / 2));
    m.startedAtMs = Date.now();
    m.collectedAttempts = [];
    m.marked = new Set();
    m.uncertain = new Set();
    m.noteOpen = false;
    m.eliminated = {};
    m.eliminatorMode = false;
    m.highlights = {};
    m.pdfViewOverride = {};
    m.clockHidden = window.RecallithmTools ? window.RecallithmTools.getSavedHideClock() : m.clockHidden;

    setFocusMode(true);
    closeAllToolsPopovers();
    $("mock-setup-view").classList.add("hidden");
    $("mock-report-view").classList.add("hidden");
    $("mock-runner-view").classList.remove("hidden");
    syncHideClockState(m.clockHidden);
    syncLineReaderButtons();
    syncZenButtons();
    syncFontScaleUI();
    syncPaperDimUI();

    if (isFixtureTest) {
      startMockModule(rwAvail > 0 ? "RW_M1" : "MATH_M2", Math.max(1, rwAvail > 0 ? rwAvail : mathAvail), "hard");
    } else {
      startMockModule("RW_M1", m.rwTargetCount, "m1");
    }
  }

  function startMockModule(stage, count, trackLabel) {
    const m = state.mock;
    m.stage = stage;
    m.inReview = false;
    m.fiveMinAlertFired = false;
    const isRW = stage.startsWith("RW");
    const section = isRW ? "RW" : "Math";
    m.items = pickModuleQuestions(section, count, trackLabel, m.usedIds, m.sourceFilter || "all");
    m.index = 0;
    m.answers = {};
    m.firstAnswers = {};
    m.changedCounts = {};
    m.sprLastCommitted = {};
    m.eliminatorMode = false;
    m.navFilter = "all";
    m.itemTimes = {};
    for (const item of m.items) {
      const ts = getQuestionToolState(item.id);
      if (ts.highlightsHtml) m.highlights[item.id] = ts.highlightsHtml;
      if (Array.isArray(ts.strikeouts) && ts.strikeouts.length > 0) m.eliminated[item.id] = new Set(ts.strikeouts);
      if (ts.flagged) m.marked.add(item.id);
      if (ts.uncertain) m.uncertain.add(item.id);
    }
    m.qStartMs = Date.now();
    m.modRemainSec = m.sizeMode === "full" ? (isRW ? 32 * 60 : 35 * 60) : (isRW ? 12 * 60 : 19 * 60);

    $("mock-five-min-banner")?.classList.add("hidden");
    $("mock-break-banner").classList.add("hidden");
    $("mock-review-screen")?.classList.add("hidden");
    $("mock-split-body").classList.remove("hidden");
    $("mock-bottom-footer")?.classList.remove("hidden");
    $("mock-calc-drawer").classList.add("hidden");
    closeMockNavPopover();
    closeAllToolsPopovers();
    $("mock-hl-tools").classList.toggle("hidden", !isRW);
    if (window.RecallithmTools) window.RecallithmTools.disableLineReader();
    syncLineReaderButtons();

    const stageTitles = {
      RW_M1: "RW · Module 1",
      RW_M2: `RW · Module 2 (${m.rwTrack.toUpperCase()})`,
      MATH_M1: "Math · Module 1",
      MATH_M2: `Math · Module 2 (${m.mathTrack.toUpperCase()})`,
    };
    $("mock-module-label").textContent = stageTitles[stage];
    $("mock-track-badge").textContent =
      trackLabel === "m1" ? "Adaptive M1" : `${trackLabel.toUpperCase()} Track`;

    clearInterval(m.timerHandle);
    m.timerHandle = setInterval(() => {
      m.modRemainSec -= 1;
      if (m.modRemainSec <= 300 && m.modRemainSec > 0 && !m.fiveMinAlertFired) {
        m.fiveMinAlertFired = true;
        syncHideClockState(false);
        $("mock-five-min-banner")?.classList.remove("hidden");
      }
      updateMockClockDisplay();
      if (m.modRemainSec <= 0) {
        finishCurrentMockModule();
      }
    }, 1000);

    renderMockQuestion();
  }

  function updateMockClockDisplay() {
    const m = state.mock;
    const el = $("mock-timer");
    if (m.clockHidden) {
      el.textContent = "Clock Hidden";
      el.classList.add("clock-hidden");
      el.classList.remove("five-min-warn");
    } else {
      el.classList.remove("clock-hidden");
      el.textContent = fmtDuration(m.modRemainSec);
      el.classList.toggle("five-min-warn", m.modRemainSec > 0 && m.modRemainSec <= 300);
    }
    const q = m.items[m.index];
    if (q) {
      const target = q.target_sec || (q.section === "RW" ? 71 : 95);
      const liveSec = m.qStartMs ? (Date.now() - m.qStartMs) / 1000 : 0;
      const elapsedSec = (m.itemTimes[q.id] || 0) + liveSec;
      updatePaceBar("mock-pace-bar", "mock-pace-bar-fill", elapsedSec, target, m.clockHidden);
    }
  }

  function recordMockQTime() {
    const m = state.mock;
    const q = m.items[m.index];
    if (!q || !m.qStartMs) return;
    m.itemTimes[q.id] = (m.itemTimes[q.id] || 0) + (Date.now() - m.qStartMs) / 1000;
    m.qStartMs = Date.now();
    if (q.type === "spr") {
      const cur = String(m.answers[q.id] || "").trim();
      if (cur && !m.firstAnswers[q.id]) {
        m.firstAnswers[q.id] = cur;
      }
      const prev = m.sprLastCommitted[q.id];
      if (prev && cur && prev !== cur) {
        m.changedCounts[q.id] = (m.changedCounts[q.id] || 0) + 1;
      }
      if (cur) m.sprLastCommitted[q.id] = cur;
    }
  }

  function selectMockAnswer(q, letter) {
    const m = state.mock;
    if (!q || m.inReview) return;
    if (!m.firstAnswers[q.id]) {
      m.firstAnswers[q.id] = letter;
    }
    const prev = m.answers[q.id] || "";
    if (prev && prev !== letter) {
      m.changedCounts[q.id] = (m.changedCounts[q.id] || 0) + 1;
    }
    m.answers[q.id] = letter;
    renderMockQuestion();
  }

  function toggleMockEliminatorMode() {
    state.mock.eliminatorMode = !state.mock.eliminatorMode;
    renderMockQuestion();
  }

  function closeMockNavPopover() {
    $("mock-nav-popover")?.classList.add("hidden");
    $("mock-nav-pill")?.setAttribute("aria-expanded", "false");
    $("mock-bottom-nav-pill")?.setAttribute("aria-expanded", "false");
  }

  function toggleMockNavPopover() {
    if (state.mock.inReview) return;
    const pop = $("mock-nav-popover");
    if (!pop) return;
    closeAllToolsPopovers();
    const isNowHidden = pop.classList.toggle("hidden");
    $("mock-nav-pill")?.setAttribute("aria-expanded", String(!isNowHidden));
    $("mock-bottom-nav-pill")?.setAttribute("aria-expanded", String(!isNowHidden));
    if (!isNowHidden) renderMockNavGrid();
  }

  function jumpMockNavNext(predicate) {
    const m = state.mock;
    if (!m.active || m.inReview || m.items.length === 0) return;
    for (let offset = 1; offset <= m.items.length; offset++) {
      const idx = (m.index + offset) % m.items.length;
      if (predicate(m.items[idx])) {
        recordMockQTime();
        m.index = idx;
        m.qStartMs = Date.now();
        closeMockNavPopover();
        renderMockQuestion();
        return;
      }
    }
  }

  function renderMockNavGrid() {
    const m = state.mock;
    const answeredCount = m.items.filter((it) => Boolean(m.answers[it.id])).length;
    const unansweredCount = m.items.length - answeredCount;
    const flaggedCount = m.items.filter((it) => m.marked.has(it.id)).length;
    const uncertainCount = m.items.filter((it) => m.uncertain.has(it.id)).length;
    $("mock-nav-popover-meta").textContent = `${answeredCount}/${m.items.length} answered`;

    const summaryEl = $("mock-nav-summary-pills");
    if (summaryEl) {
      summaryEl.innerHTML = `
        <span class="badge badge-blue tabular">Answered: ${answeredCount}</span>
        <span class="badge ${unansweredCount > 0 ? "badge-warn" : "badge-ok"} tabular">Unanswered: ${unansweredCount}</span>
        <span class="badge ${flaggedCount > 0 ? "badge-warn" : ""} tabular">Flagged: ${flaggedCount}</span>
        <span class="badge ${uncertainCount > 0 ? "badge-warn" : ""} tabular">? Uncertain: ${uncertainCount}</span>
      `;
    }

    const curQ = m.items[m.index];
    const markBadge = $("mock-nav-mark-badge");
    if (markBadge) {
      const isCurMarked = curQ && m.marked.has(curQ.id);
      markBadge.classList.toggle("active", Boolean(isCurMarked));
      markBadge.innerHTML = isCurMarked ? `<kbd>M</kbd> Flagged` : `<kbd>M</kbd> Mark`;
    }

    if ($("mock-nav-next-unanswered")) $("mock-nav-next-unanswered").disabled = unansweredCount === 0;
    if ($("mock-nav-first-flagged")) $("mock-nav-first-flagged").disabled = flaggedCount === 0;
    if ($("mock-nav-next-flagged")) $("mock-nav-next-flagged").disabled = flaggedCount === 0;

    const counts = {
      all: m.items.length,
      unanswered: unansweredCount,
      flagged: flaggedCount,
      uncertain: uncertainCount,
    };

    document.querySelectorAll("#mock-nav-popover-filters [data-mock-nav-filter]").forEach((btn) => {
      const f = btn.dataset.mockNavFilter;
      btn.classList.toggle("active", f === m.navFilter);
      const label =
        f === "all"
          ? "All"
          : f === "unanswered"
          ? "Unanswered"
          : f === "flagged"
          ? "Flagged"
          : "Uncertain";
      btn.textContent = `${label} (${counts[f] ?? 0})`;
    });

    const visibleItems = m.items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        if (m.navFilter === "unanswered") return !m.answers[item.id];
        if (m.navFilter === "flagged") return m.marked.has(item.id);
        if (m.navFilter === "uncertain") return m.uncertain.has(item.id);
        if (m.navFilter === "wrong") return false;
        return true;
      });

    $("mock-nav-popover-grid").innerHTML =
      visibleItems.length === 0
        ? `<p class="muted" style="grid-column:1/-1;margin:6px 0;font-size:0.82rem;">No questions in "${esc(m.navFilter)}" filter.</p>`
        : visibleItems
            .map(({ item, idx }) => {
              const cls = [
                "nav-dot",
                idx === m.index ? "current" : "",
                m.answers[item.id] ? "answered" : "",
                m.marked.has(item.id) ? "marked" : "",
                m.uncertain.has(item.id) ? "uncertain" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return `<button type="button" class="${cls}" data-mnav="${idx}">${idx + 1}</button>`;
            })
            .join("");

    document.querySelectorAll("#mock-nav-popover-grid .nav-dot").forEach((b) => {
      b.addEventListener("click", () => {
        recordMockQTime();
        m.index = Number(b.dataset.mnav);
        m.qStartMs = Date.now();
        closeMockNavPopover();
        renderMockQuestion();
      });
    });
  }

  function renderMockNoteDrawer(q, focusInput = false) {
    const m = state.mock;
    const drawerEl = $("mock-note-drawer");
    const noteBtn = $("mock-note-btn");
    const ts = q ? getQuestionToolState(q.id) : { note: "" };
    const hasNote = Boolean(ts.note && ts.note.trim());
    if (noteBtn) {
      noteBtn.classList.toggle("active", Boolean(m.noteOpen));
      noteBtn.textContent = hasNote ? "Note (saved)" : "Note";
    }
    if (!drawerEl || !q) return;
    drawerEl.classList.toggle("hidden", !m.noteOpen);
    if (m.noteOpen && window.RecallithmTools && typeof window.RecallithmTools.renderPerQuestionNoteWidget === "function") {
      const handle = window.RecallithmTools.renderPerQuestionNoteWidget(drawerEl, q.id, ts.note, async (qid, noteText) => {
        await persistQuestionToolState(qid, { note: noteText });
        const latestHas = Boolean(String(noteText || "").trim());
        if (noteBtn) noteBtn.textContent = latestHas ? "Note (saved)" : "Note";
      });
      if (focusInput && handle && typeof handle.focus === "function") {
        handle.focus();
      }
    }
  }

  function renderMockQuestion() {
    const m = state.mock;
    const q = m.items[m.index];
    if (!q) return;

    const toolState = getQuestionToolState(q.id);
    if (!m.highlights[q.id] && toolState.highlightsHtml) {
      m.highlights[q.id] = toolState.highlightsHtml;
    }
    if (!m.eliminated[q.id] && toolState.strikeouts.length > 0) {
      m.eliminated[q.id] = new Set(toolState.strikeouts);
    }
    if (toolState.flagged) m.marked.add(q.id);
    if (toolState.uncertain) m.uncertain.add(q.id);

    $("mock-q-counter").textContent = `Question ${m.index + 1} of ${m.items.length}`;
    $("mock-q-domain").textContent = q.domain;
    $("mock-nav-pill-label").textContent = `Q ${m.index + 1} / ${m.items.length}`;
    if ($("mock-bottom-nav-label")) {
      $("mock-bottom-nav-label").textContent = `Question ${m.index + 1} of ${m.items.length}`;
    }

    const answeredCount = Object.keys(m.answers).filter((id) => m.items.some((it) => it.id === id && m.answers[id])).length;
    $("mock-progress-fill").style.width = `${Math.round((answeredCount / Math.max(1, m.items.length)) * 100)}%`;
    if ($("mock-bottom-status")) {
      $("mock-bottom-status").textContent = `${$("mock-module-label")?.textContent || "Mock"} · ${answeredCount}/${m.items.length} answered`;
    }

    if ($("mock-elim-mode-btn")) {
      $("mock-elim-mode-btn").classList.toggle("active", Boolean(m.eliminatorMode));
    }
    if ($("mock-elim-mode-pill")) {
      $("mock-elim-mode-pill").classList.toggle("hidden", !m.eliminatorMode || q.type === "spr");
    }

    const canPdf = q.source === "official_cb" && Boolean(q.cb_qid);
    const pdfActive = isPdfViewActive(q, m.pdfViewOverride);
    const mockPdfBtn = $("mock-pdf-toggle-btn");
    if (mockPdfBtn) {
      mockPdfBtn.classList.toggle("hidden", !canPdf);
      if (canPdf) {
        mockPdfBtn.classList.toggle("active", pdfActive);
        mockPdfBtn.textContent = pdfActive ? "Text View" : "Official PDF";
      }
    }

    const passageEl = $("mock-passage");
    if (pdfActive) {
      const fallbackText = [q.passage, q.prompt].filter(Boolean).map(esc).join("<br><br>") || "Official PDF unavailable.";
      passageEl.innerHTML = buildPdfPaperHtml(q.cb_qid, "question", `Official SAT Question · ${q.id}`, fallbackText);
      if (q.render_mode === "pdf_image") {
        $("mock-prompt").textContent =
          "Refer to the Official College Board PDF on the left, then select or enter your answer below.";
      } else {
        renderRichText($("mock-prompt"), q.prompt, q);
      }
    } else {
      const figHtml = q.image_url
        ? `<div class="cb-pdf-paper" style="margin-bottom:14px;"><img class="cb-pdf-img" src="${esc(q.image_url)}" alt="Question Figure" /></div>`
        : "";
      if (m.highlights[q.id] && String(m.highlights[q.id]).includes("bb-highlight")) {
        passageEl.innerHTML = figHtml + m.highlights[q.id];
        renderMathSafe(passageEl);
      } else if (q.passage && q.passage.trim()) {
        passageEl.innerHTML = `${figHtml}<div class="passage-text-body"></div>`;
        renderRichText(passageEl.querySelector(".passage-text-body"), q.passage, q);
      } else {
        passageEl.innerHTML = figHtml || `<span class="muted">Solve directly from the question prompt.</span>`;
      }
      renderRichText($("mock-prompt"), q.prompt, q);
    }

    renderMathSafe(passageEl);
    renderMathSafe($("mock-prompt"));
    updateMockClockDisplay();

    const sel = m.answers[q.id] || "";
    const elimSet = m.eliminated[q.id] || new Set();

    if (q.type === "spr") {
      $("mock-choices").classList.add("hidden");
      $("mock-spr-area").classList.remove("hidden");
      $("mock-spr-input").value = sel;
    } else {
      $("mock-spr-area").classList.add("hidden");
      $("mock-choices").classList.remove("hidden");
      renderTactileChoices($("mock-choices"), q.choices, {
        selected: sel,
        eliminatedSet: elimSet,
        eliminatorMode: m.eliminatorMode,
        question: q,
        onSelect: (l) => selectMockAnswer(q, l),
        onEliminate: (l) => {
          const set = m.eliminated[q.id] || new Set();
          if (set.has(l)) set.delete(l);
          else set.add(l);
          m.eliminated[q.id] = set;
          persistQuestionToolState(q.id, { strikeouts: Array.from(set) });
          renderMockQuestion();
        },
      });
    }

    renderMockNoteDrawer(q, false);

    const isLast = m.index >= m.items.length - 1;
    $("mock-prev-btn").disabled = m.index === 0;
    $("mock-next-btn").disabled = false;
    $("mock-next-btn").textContent = isLast ? "Check Your Work →" : "Next →";
    if ($("mock-bottom-prev-btn")) $("mock-bottom-prev-btn").disabled = m.index === 0;
    if ($("mock-bottom-next-btn")) {
      $("mock-bottom-next-btn").disabled = false;
      $("mock-bottom-next-btn").textContent = isLast ? "Check Work →" : "Next";
    }
    $("mock-mark-btn").classList.toggle("active", m.marked.has(q.id));
    $("mock-mark-btn").textContent = m.marked.has(q.id) ? "Flagged" : "Flag";
    const mockUncBtn = $("mock-uncertain-btn");
    if (mockUncBtn) {
      const isUnc = m.uncertain.has(q.id);
      mockUncBtn.classList.toggle("active", isUnc);
      mockUncBtn.textContent = isUnc ? "Uncertain" : "? (U)";
    }

    renderMockNavGrid();
    updateMockClockDisplay();
  }

  function showMockReviewScreen() {
    const m = state.mock;
    if (!m.active || m.stage === "BREAK") return;
    recordMockQTime();
    m.inReview = true;
    closeMockNavPopover();
    $("mock-calc-drawer")?.classList.add("hidden");
    if (window.RecallithmTools) window.RecallithmTools.disableLineReader();
    syncLineReaderButtons();

    $("mock-split-body").classList.add("hidden");
    $("mock-bottom-footer")?.classList.add("hidden");
    const rev = $("mock-review-screen");
    if (!rev) {
      finishCurrentMockModule();
      return;
    }
    rev.classList.remove("hidden");

    const answered = m.items.filter((it) => Boolean(m.answers[it.id])).length;
    const unanswered = m.items.length - answered;
    const flagged = m.items.filter((it) => m.marked.has(it.id)).length;

    $("mock-review-sub").textContent = `${$("mock-module-label")?.textContent || "Module"} — Click any question tile to return and verify before submitting.`;
    $("mock-review-stats").innerHTML = `
      <span class="badge badge-blue tabular">Answered: ${answered}/${m.items.length}</span>
      <span class="badge ${unanswered > 0 ? "badge-danger" : "badge-ok"} tabular">Unanswered: ${unanswered}</span>
      <span class="badge ${flagged > 0 ? "badge-warn" : ""} tabular">Flagged: ${flagged}</span>
    `;

    $("mock-review-grid").innerHTML = m.items
      .map((item, idx) => {
        const isAns = Boolean(m.answers[item.id]);
        const isFlag = m.marked.has(item.id);
        const cls = [
          "mock-review-tile",
          isAns ? "is-answered" : "is-unanswered",
          isFlag ? "is-flagged" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return `
          <button type="button" class="${cls}" data-review-idx="${idx}">
            <span class="mock-review-num">${idx + 1}</span>
            <span class="mock-review-state">${isAns ? "Answered" : "Blank"}</span>
          </button>
        `;
      })
      .join("");

    rev.querySelectorAll("[data-review-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        exitMockReviewScreen(Number(btn.dataset.reviewIdx));
      });
    });
  }

  function exitMockReviewScreen(targetIdx = null) {
    const m = state.mock;
    m.inReview = false;
    if (typeof targetIdx === "number" && Number.isFinite(targetIdx)) {
      m.index = Math.max(0, Math.min(m.items.length - 1, targetIdx));
    }
    m.qStartMs = Date.now();
    $("mock-review-screen")?.classList.add("hidden");
    $("mock-split-body").classList.remove("hidden");
    $("mock-bottom-footer")?.classList.remove("hidden");
    renderMockQuestion();
  }

  async function finishCurrentMockModule() {
    const m = state.mock;
    clearInterval(m.timerHandle);
    recordMockQTime();
    m.inReview = false;
    $("mock-five-min-banner")?.classList.add("hidden");
    $("mock-review-screen")?.classList.add("hidden");
    closeAllToolsPopovers();
    if (window.RecallithmTools) window.RecallithmTools.disableLineReader();
    syncLineReaderButtons();

    let correct = 0;
    const total = m.items.length;
    for (const q of m.items) {
      const ua = m.answers[q.id] || "";
      const ok = checkAnswerLocal(q, ua);
      if (ok) correct += 1;
      m.collectedAttempts.push({
        questionId: q.id,
        section: q.section,
        domain: q.domain,
        firstAnswer: m.firstAnswers[q.id] || ua,
        userAnswer: ua,
        correct: ok,
        timeSec: Math.max(1, Math.round(m.itemTimes[q.id] || 45)),
        changedAnswerCount: m.changedCounts[q.id] || 0,
      });
    }

    if (m.stage === "RW_M1") {
      m.rwM1Correct = correct;
      m.rwM1Total = total;
      m.rwTrack = total > 0 && correct / total >= 0.65 ? "hard" : "easy";
      showToast(`RW M1: ${correct}/${total} → Routed to ${m.rwTrack.toUpperCase()} Module 2`);
      startMockModule("RW_M2", m.rwTargetCount, m.rwTrack);
    } else if (m.stage === "RW_M2") {
      m.rwM2Correct = correct;
      m.rwM2Total = total;
      m.stage = "BREAK";
      $("mock-split-body").classList.add("hidden");
      $("mock-bottom-footer")?.classList.add("hidden");
      $("mock-calc-drawer")?.classList.add("hidden");
      $("mock-break-banner").classList.remove("hidden");
      $("mock-rw-summary").textContent = `Reading & Writing Complete — M1: ${m.rwM1Correct}/${m.rwM1Total}, M2 (${m.rwTrack}): ${m.rwM2Correct}/${m.rwM2Total}`;
    } else if (m.stage === "MATH_M1") {
      m.mathM1Correct = correct;
      m.mathM1Total = total;
      m.mathTrack = total > 0 && correct / total >= 0.65 ? "hard" : "easy";
      showToast(`Math M1: ${correct}/${total} → Routed to ${m.mathTrack.toUpperCase()} Module 2`);
      startMockModule("MATH_M2", m.mathTargetCount, m.mathTrack);
    } else if (m.stage === "MATH_M2") {
      m.mathM2Correct = correct;
      m.mathM2Total = total;
      await finalizeAdaptiveMock();
    }
  }

  async function finalizeAdaptiveMock() {
    const m = state.mock;
    m.active = false;
    m.inReview = false;
    cleanupFocusTools();
    setFocusMode(false);
    const durationSec = Math.round((Date.now() - m.startedAtMs) / 1000);

    try {
      let r = null;
      try {
        const res = await api("/api/mock-submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: m.sizeMode,
            rwM1Correct: m.rwM1Correct,
            rwM1Total: m.rwM1Total,
            rwM2Correct: m.rwM2Correct,
            rwM2Total: m.rwM2Total,
            rwTrack: m.rwTrack,
            mathM1Correct: m.mathM1Correct,
            mathM1Total: m.mathM1Total,
            mathM2Correct: m.mathM2Correct,
            mathM2Total: m.mathM2Total,
            mathTrack: m.mathTrack,
            itemAttempts: m.collectedAttempts,
            durationSec,
          }),
        });
        state.userProgress = res.userProgress;
        state.analytics = res.analytics;
        state.dynamicSchedule = res.dynamicSchedule;
        await refreshCoachSnapshot();
        renderAll();
        r = res.mockResult;
        if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.track === "function") {
          window.RecallithmTelemetry.track("mock_complete", { mode: m.sizeMode });
        }
      } catch (err) {
        if (!err.isNetworkError) throw err;
        // Offline graceful summary + queue individual attempts into outbox
        for (const att of m.collectedAttempts) {
          if (window.RecallithmOfflineDb) {
            await window.RecallithmOfflineDb.enqueueMutation("attempt", { ...att, mode: "mock" }, "POST");
          }
          if (state.userProgress?.attempts) {
            state.userProgress.attempts.push({ ...att, mode: "mock", timestamp: new Date().toISOString() });
          }
        }
        await cacheCurrentSnapshots();
        await updateOfflineOutboxBadge();
        const rwAcc = (m.rwM1Total + m.rwM2Total) > 0 ? (m.rwM1Correct + m.rwM2Correct) / (m.rwM1Total + m.rwM2Total) : 0;
        const mathAcc = (m.mathM1Total + m.mathM2Total) > 0 ? (m.mathM1Correct + m.mathM2Correct) / (m.mathM1Total + m.mathM2Total) : 0;
        const estRw = Math.round((200 + rwAcc * 600) / 10) * 10;
        const estMath = Math.round((200 + mathAcc * 600) / 10) * 10;
        r = {
          timestamp: new Date().toISOString(),
          durationSec,
          rw: estRw,
          math: estMath,
          total: estRw + estMath,
          rwM1Correct: m.rwM1Correct,
          rwM1Total: m.rwM1Total,
          rwM2Correct: m.rwM2Correct,
          rwM2Total: m.rwM2Total,
          rwTrack: m.rwTrack,
          mathM1Correct: m.mathM1Correct,
          mathM1Total: m.mathM1Total,
          mathM2Correct: m.mathM2Correct,
          mathM2Total: m.mathM2Total,
          mathTrack: m.mathTrack,
        };
        showToast("Mock completed offline — attempts queued for sync!");
      }

      const staleReport = $("post-attempt-time-report");
      if (staleReport) staleReport.remove();

      $("mock-runner-view").classList.add("hidden");
      $("mock-report-view").classList.remove("hidden");
      $("mock-report-date").textContent = `Completed ${new Date(r.timestamp).toLocaleString()} · Duration ${fmtDuration(r.durationSec)}`;
      $("mock-report-body").innerHTML = `
        <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:0;">
          <div class="kpi-card">
            <div class="kpi-label">Bluebook Scaled Score</div>
            <div class="kpi-val">${r.total} / 1600</div>
            <div class="kpi-sub">Test-Day Buffered: ${Math.max(400, r.total - 50)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Reading &amp; Writing</div>
            <div class="kpi-val">${r.rw} / 800</div>
            <div class="kpi-sub">M1 ${r.rwM1Correct}/${r.rwM1Total} → ${r.rwTrack.toUpperCase()} M2 ${r.rwM2Correct}/${r.rwM2Total}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Math</div>
            <div class="kpi-val">${r.math} / 800</div>
            <div class="kpi-sub">M1 ${r.mathM1Correct}/${r.mathM1Total} → ${r.mathTrack.toUpperCase()} M2 ${r.mathM2Correct}/${r.mathM2Total}</div>
          </div>
        </div>
        <div id="post-attempt-time-report" style="margin-top:14px;"></div>
      `;

      const qById = new Map(state.questions.map((q) => [q.id, q]));
      const reportItems = (m.collectedAttempts || []).map((att) => {
        const q = qById.get(att.questionId);
        return {
          questionId: att.questionId,
          section: att.section,
          domain: att.domain,
          skill: q?.skill || att.domain,
          topic: q?.skill || att.domain,
          timeSec: att.timeSec,
          targetSec: q?.target_sec || (att.section === "RW" ? 71 : 95),
          correct: att.correct,
        };
      });
      if (
        $("post-attempt-time-report") &&
        window.RecallithmAnalytics &&
        typeof window.RecallithmAnalytics.renderPostAttemptTimeReport === "function"
      ) {
        window.RecallithmAnalytics.renderPostAttemptTimeReport($("post-attempt-time-report"), buildSessionTimeReport(reportItems));
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderMockHistory() {
    const list = (state.userProgress?.mockHistory || []).slice().reverse();
    $("mock-history-list").innerHTML = list.length
      ? list
          .map(
            (r) => `
          <div class="q-row">
            <div>
              <strong class="tabular">${r.total} / 1600</strong> · RW ${r.rw} (${r.rwTrack}) · Math ${r.math} (${r.mathTrack})
              <div class="muted">${new Date(r.timestamp).toLocaleString()} · Mode: ${esc(r.mode)}</div>
            </div>
            <span class="badge badge-blue tabular">RW ${r.rwM1Correct + r.rwM2Correct}/${r.rwM1Total + r.rwM2Total} · M ${r.mathM1Correct + r.mathM2Correct}/${r.mathM1Total + r.mathM2Total}</span>
          </div>`
          )
          .join("")
      : `<p class="muted">No mock exams completed yet.</p>`;
  }

  function bindMockEvents() {
    $("btn-start-mock").addEventListener("click", startAdaptiveMock);
    $("mock-five-min-dismiss")?.addEventListener("click", () => {
      $("mock-five-min-banner")?.classList.add("hidden");
    });
    $("mock-abort-btn").addEventListener("click", () => {
      clearInterval(state.mock.timerHandle);
      state.mock.active = false;
      state.mock.inReview = false;
      cleanupFocusTools();
      closeAllToolsPopovers();
      setFocusMode(false);
      $("mock-five-min-banner")?.classList.add("hidden");
      $("mock-calc-drawer").classList.add("hidden");
      $("mock-review-screen")?.classList.add("hidden");
      $("mock-runner-view").classList.add("hidden");
      $("mock-setup-view").classList.remove("hidden");
    });

    $("mock-nav-pill").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMockNavPopover();
    });
    $("mock-bottom-nav-pill")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMockNavPopover();
    });
    $("mock-nav-next-unanswered")?.addEventListener("click", (e) => {
      e.stopPropagation();
      jumpMockNavNext((q) => !state.mock.answers[q.id]);
    });
    $("mock-nav-first-flagged")?.addEventListener("click", (e) => {
      e.stopPropagation();
      const m = state.mock;
      const firstIdx = m.items.findIndex((q) => m.marked.has(q.id));
      if (firstIdx >= 0) {
        recordMockQTime();
        m.index = firstIdx;
        m.qStartMs = Date.now();
        closeMockNavPopover();
        renderMockQuestion();
      }
    });
    $("mock-nav-next-flagged")?.addEventListener("click", (e) => {
      e.stopPropagation();
      jumpMockNavNext((q) => state.mock.marked.has(q.id));
    });
    document.querySelectorAll("#mock-nav-popover-filters [data-mock-nav-filter]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.mock.navFilter = btn.dataset.mockNavFilter || "all";
        renderMockNavGrid();
      });
    });

    $("mock-toggle-clock-btn").addEventListener("click", () => {
      syncHideClockState(!state.mock.clockHidden);
    });

    const goMockPrev = () => {
      recordMockQTime();
      if (state.mock.index > 0) {
        state.mock.index -= 1;
        state.mock.qStartMs = Date.now();
        renderMockQuestion();
      }
    };
    const goMockNext = () => {
      recordMockQTime();
      if (state.mock.index < state.mock.items.length - 1) {
        state.mock.index += 1;
        state.mock.qStartMs = Date.now();
        renderMockQuestion();
      } else {
        showMockReviewScreen();
      }
    };

    $("mock-prev-btn").addEventListener("click", goMockPrev);
    $("mock-next-btn").addEventListener("click", goMockNext);
    $("mock-bottom-prev-btn")?.addEventListener("click", goMockPrev);
    $("mock-bottom-next-btn")?.addEventListener("click", goMockNext);
    $("mock-bottom-review-btn")?.addEventListener("click", showMockReviewScreen);

    const recordMockSprFirst = () => {
      const q = state.mock.items[state.mock.index];
      const val = $("mock-spr-input").value.trim();
      if (q && val && !state.mock.firstAnswers[q.id]) {
        state.mock.firstAnswers[q.id] = val;
      }
    };
    $("mock-spr-input").addEventListener("input", (e) => {
      const q = state.mock.items[state.mock.index];
      if (q) state.mock.answers[q.id] = e.target.value;
    });
    $("mock-spr-input").addEventListener("blur", recordMockSprFirst);
    $("mock-spr-input").addEventListener("change", recordMockSprFirst);
    $("mock-mark-btn").addEventListener("click", () => {
      const q = state.mock.items[state.mock.index];
      if (!q) return;
      const nextFlagged = !state.mock.marked.has(q.id);
      if (nextFlagged) state.mock.marked.add(q.id);
      else state.mock.marked.delete(q.id);
      persistQuestionToolState(q.id, { flagged: nextFlagged });
      renderMockQuestion();
    });

    $("mock-uncertain-btn")?.addEventListener("click", () => {
      const q = state.mock.items[state.mock.index];
      if (!q) return;
      const nextUnc = !state.mock.uncertain.has(q.id);
      if (nextUnc) state.mock.uncertain.add(q.id);
      else state.mock.uncertain.delete(q.id);
      persistQuestionToolState(q.id, { uncertain: nextUnc });
      renderMockQuestion();
    });

    $("mock-note-btn")?.addEventListener("click", () => {
      const q = state.mock.items[state.mock.index];
      state.mock.noteOpen = !state.mock.noteOpen;
      renderMockNoteDrawer(q, state.mock.noteOpen);
    });

    $("mock-elim-mode-btn")?.addEventListener("click", toggleMockEliminatorMode);
    $("mock-tools-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleToolsPopover("mock");
    });
    $("mock-line-reader-btn")?.addEventListener("click", () => {
      toggleRunnerLineReader($("mock-passage-pane"));
    });
    $("mock-font-dec-btn")?.addEventListener("click", () => stepFocusFontScale(-0.05));
    $("mock-font-inc-btn")?.addEventListener("click", () => stepFocusFontScale(0.05));
    $("mock-paper-dim-btn")?.addEventListener("click", toggleRunnerPaperDim);
    $("mock-zen-btn")?.addEventListener("click", toggleRunnerZenMode);
    $("mock-shortcuts-btn")?.addEventListener("click", () => {
      closeAllToolsPopovers();
      if (window.RecallithmTools && typeof window.RecallithmTools.toggleShortcutsModal === "function") {
        window.RecallithmTools.toggleShortcutsModal(true);
      }
    });

    $("mock-finish-mod-btn").addEventListener("click", showMockReviewScreen);
    $("mock-review-return-btn")?.addEventListener("click", () => exitMockReviewScreen());
    $("mock-review-submit-btn")?.addEventListener("click", finishCurrentMockModule);
    $("mock-resume-math-btn").addEventListener("click", () => {
      startMockModule("MATH_M1", state.mock.mathTargetCount, "m1");
    });

    $("mock-desmos-btn").addEventListener("click", () => toggleDrawerTab("mock", "desmos"));
    $("mock-ref-btn")?.addEventListener("click", () => toggleDrawerTab("mock", "ref"));
    $("mock-scratch-btn")?.addEventListener("click", () => {
      closeAllToolsPopovers();
      toggleDrawerTab("mock", "scratch");
    });
    $("mock-drawer-reset-pos-btn")?.addEventListener("click", () => resetRunnerDrawerPosition("mock"));
    $("mock-calc-close-btn").addEventListener("click", () => $("mock-calc-drawer").classList.add("hidden"));
    $("mock-desmos-cheat-toggle")?.addEventListener("click", () => {
      $("mock-desmos-cheatsheet")?.classList.toggle("hidden");
    });
    $("mock-tab-desmos").addEventListener("click", () => setDrawerTab("mock", "desmos"));
    $("mock-tab-ref")?.addEventListener("click", () => setDrawerTab("mock", "ref"));
    $("mock-tab-scratch").addEventListener("click", () => setDrawerTab("mock", "scratch"));

    if ($("mock-pdf-toggle-btn")) {
      $("mock-pdf-toggle-btn").addEventListener("click", () => {
        const m = state.mock;
        const q = m.items[m.index];
        if (!q || q.source !== "official_cb" || !q.cb_qid) return;
        m.pdfViewOverride[q.id] = !isPdfViewActive(q, m.pdfViewOverride);
        renderMockQuestion();
      });
    }

    document.querySelectorAll("#mock-hl-tools .hl-pen-btn[data-mock-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mock.activePen = btn.dataset.mockHl;
        document.querySelectorAll("#mock-hl-tools .hl-pen-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        const q = state.mock.items[state.mock.index];
        if (q && !isPdfViewActive(q, state.mock.pdfViewOverride)) {
          applyHighlightSelection($("mock-passage"), state.mock.activePen, (html) => {
            const cleanHtml = sanitizeHighlightHtmlForStorage(html);
            state.mock.highlights[q.id] = cleanHtml;
            persistQuestionToolState(q.id, { highlightsHtml: cleanHtml });
          });
        }
      });
    });
    $("mock-eraser-btn").addEventListener("click", () => {
      state.mock.activePen = "eraser";
      document.querySelectorAll("#mock-hl-tools .hl-pen-btn").forEach((b) => {
        b.classList.toggle("active", b.id === "mock-eraser-btn");
      });
    });

    wirePassageHighlightEvents(
      $("mock-passage"),
      () => state.mock.activePen,
      () => {
        const q = state.mock.items[state.mock.index];
        return q ? isPdfViewActive(q, state.mock.pdfViewOverride) : false;
      },
      (html) => {
        const q = state.mock.items[state.mock.index];
        if (q) {
          const cleanHtml = sanitizeHighlightHtmlForStorage(html);
          state.mock.highlights[q.id] = cleanHtml;
          persistQuestionToolState(q.id, { highlightsHtml: cleanHtml });
        }
      }
    );

    $("mock-back-btn").addEventListener("click", () => {
      $("mock-report-body").innerHTML = "";
      $("mock-report-view").classList.add("hidden");
      $("mock-setup-view").classList.remove("hidden");
    });

    initSplitResizer("mock-split-body", "mock-split-resizer");
    initScratchpadTextarea("mock-scratchpad-textarea", "mock-clear-scratch-btn");
  }

  function populateRushDomains() {
    const domSel = $("rush-domain");
    if (!domSel) return;
    const secVal = $("rush-section") ? $("rush-section").value : "all";
    const list = secVal === "RW" ? RW_DOMAINS : secVal === "Math" ? MATH_DOMAINS : ALL_DOMAINS;
    const prev = domSel.value;
    domSel.innerHTML =
      `<option value="all">All Domains</option>` +
      list.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
    domSel.value = list.includes(prev) ? prev : "all";
  }

  // ---------------- TAB 4: QUESTION RUSH (FOCUS MODE) ----------------
  function dedupeRushPool(list) {
    const out = [];
    const seenIds = new Set();
    const seenCbQids = new Set();
    for (const q of list) {
      if (!q || !q.id) continue;
      if (seenIds.has(q.id)) continue;
      const cbKey = q.cb_qid ? String(q.cb_qid).trim() : "";
      if (cbKey && seenCbQids.has(cbKey)) continue;
      seenIds.add(q.id);
      if (cbKey) seenCbQids.add(cbKey);
      out.push(q);
    }
    return out;
  }

  function startRush() {
    const modeVal = $("rush-mode").value;
    const secVal = $("rush-section").value;
    const domVal = $("rush-domain") ? $("rush-domain").value : "all";
    const srcVal = $("rush-source") ? $("rush-source").value : "all";
    const r = state.rush;

    const rawPool = state.questions.filter(
      (q) =>
        q.spoiler_safe !== false &&
        matchesSourceFilter(q, srcVal) &&
        (secVal === "all" || q.section === secVal) &&
        (domVal === "all" || q.domain === domVal)
    );
    r.pool = dedupeRushPool(rawPool);
    if (r.pool.length === 0) {
      showToast("No questions available for Question Rush in this filter.");
      return;
    }

    r.adaptive = modeVal.startsWith("adaptive");
    r.totalSec = modeVal.endsWith("180") ? 180 : modeVal.endsWith("120") ? 120 : 60;
    r.remainSec = r.totalSec;
    r.score = 0;
    r.streak = 0;
    r.bestStreak = 0;
    r.tier = r.adaptive ? "easy" : "medium";
    r.solved = 0;
    r.correctCount = 0;
    r.misses = [];
    r.usedIds = new Set();
    r.usedCbQids = new Set();
    r.recentIds = [];
    r.currentQ = null;
    r.pdfViewOverride = {};
    r.active = true;
    r.clockHidden = window.RecallithmTools ? window.RecallithmTools.getSavedHideClock() : r.clockHidden;

    setFocusMode(true);
    closeAllToolsPopovers();
    $("rush-setup-card").classList.add("hidden");
    $("rush-summary-card").classList.add("hidden");
    $("rush-play-card").classList.remove("hidden");
    $("rush-feedback-banner").classList.add("hidden");
    syncHideClockState(r.clockHidden);
    syncLineReaderButtons();
    syncZenButtons();
    syncFontScaleUI();
    syncPaperDimUI();

    nextRushQuestion();
    clearInterval(r.timerHandle);
    r.timerHandle = setInterval(() => {
      r.remainSec -= 1;
      updateRushHud();
      if (r.remainSec <= 0) stopRush();
    }, 1000);
  }

  function renderCurrentRushQuestion() {
    const r = state.rush;
    const q = r.currentQ;
    if (!q) return;

    $("rush-meta").textContent = `${q.id} · ${q.section} · ${q.domain} · ${q.difficulty}`;
    const canPdf = q.source === "official_cb" && Boolean(q.cb_qid);
    const pdfActive = isPdfViewActive(q, r.pdfViewOverride);
    const pdfBtn = $("rush-pdf-toggle-btn");
    if (pdfBtn) {
      pdfBtn.classList.toggle("hidden", !canPdf);
      if (canPdf) {
        pdfBtn.classList.toggle("active", pdfActive);
        pdfBtn.textContent = pdfActive ? "Text View" : "Official PDF";
      }
    }

    const passagePane = $("rush-passage-pane");
    const resizer = $("rush-split-resizer");
    if (pdfActive) {
      passagePane.classList.remove("hidden");
      resizer.classList.remove("hidden");
      const fallbackText = [q.passage, q.prompt].filter(Boolean).map(esc).join("<br><br>") || "Official PDF unavailable.";
      $("rush-passage").innerHTML = buildPdfPaperHtml(q.cb_qid, "question", `Official SAT · ${q.id}`, fallbackText);
      if (q.render_mode === "pdf_image") {
        $("rush-prompt").textContent = "Select or enter your answer below:";
      } else {
        renderRichText($("rush-prompt"), q.prompt, q);
      }
    } else if (q.passage && q.passage.trim()) {
      passagePane.classList.remove("hidden");
      resizer.classList.remove("hidden");
      renderRichText($("rush-passage"), q.passage, q);
      renderRichText($("rush-prompt"), q.prompt, q);
    } else {
      passagePane.classList.add("hidden");
      resizer.classList.add("hidden");
      $("rush-split-container").style.gridTemplateColumns = "1fr";
      renderRichText($("rush-prompt"), q.prompt, q);
    }

    if (!passagePane.classList.contains("hidden") && !$("rush-split-container").style.gridTemplateColumns.includes("8px")) {
      $("rush-split-container").style.gridTemplateColumns = "";
    }

    renderMathSafe($("rush-passage"));
    renderMathSafe($("rush-prompt"));

    if (q.type === "spr") {
      $("rush-choices").classList.add("hidden");
      $("rush-spr-row").classList.remove("hidden");
      $("rush-spr-input").value = "";
      $("rush-spr-input").focus();
    } else {
      $("rush-spr-row").classList.add("hidden");
      $("rush-choices").classList.remove("hidden");
      renderTactileChoices($("rush-choices"), q.choices, {
        question: q,
        onSelect: (l) => submitRushAnswer(l),
        onEliminate: () => {},
      });
    }
    updateRushHud();
  }

  function nextRushQuestion() {
    const r = state.rush;
    const isUnseen = (q) => {
      if (!q || r.usedIds.has(q.id)) return false;
      const cbKey = q.cb_qid ? String(q.cb_qid).trim() : "";
      if (cbKey && r.usedCbQids.has(cbKey)) return false;
      return true;
    };

    let candidates = r.pool.filter(isUnseen);
    if (candidates.length === 0) {
      const keepRecentCount = Math.min(18, Math.max(1, r.pool.length - 1));
      const recentKeep = r.pool.length > 1 ? r.recentIds.slice(-keepRecentCount) : [];
      r.usedIds.clear();
      r.usedCbQids.clear();
      for (const rid of recentKeep) {
        r.usedIds.add(rid);
        const foundQ = r.pool.find((item) => item.id === rid);
        if (foundQ?.cb_qid) r.usedCbQids.add(String(foundQ.cb_qid).trim());
      }
      if (r.pool.length > 1 && r.currentQ) {
        r.usedIds.add(r.currentQ.id);
        if (r.currentQ.cb_qid) r.usedCbQids.add(String(r.currentQ.cb_qid).trim());
      }
      candidates = r.pool.filter(isUnseen);
      if (candidates.length === 0) candidates = r.pool;
    }

    if (r.adaptive) {
      const tiered = candidates.filter((q) => q.difficulty === r.tier);
      if (tiered.length > 0) candidates = tiered;
    }

    const q = candidates[Math.floor(Math.random() * candidates.length)];
    r.usedIds.add(q.id);
    if (q.cb_qid) r.usedCbQids.add(String(q.cb_qid).trim());
    r.recentIds.push(q.id);
    const maxRecent = Math.max(20, Math.min(80, Math.floor(r.pool.length * 0.6)));
    if (r.recentIds.length > maxRecent) {
      r.recentIds.splice(0, r.recentIds.length - maxRecent);
    }

    r.currentQ = q;
    r.firstAnswer = "";
    r.qStartMs = Date.now();
    renderCurrentRushQuestion();
  }

  async function submitRushAnswer(ans) {
    const r = state.rush;
    const q = r.currentQ;
    if (!r.active || !q) return;

    const firstAnswer = r.firstAnswer || ans;
    const timeSec = Math.max(1, Math.round((Date.now() - r.qStartMs) / 1000));
    const ok = checkAnswerLocal(q, ans);
    r.solved += 1;

    if (ok) {
      r.correctCount += 1;
      r.streak += 1;
      r.bestStreak = Math.max(r.bestStreak, r.streak);
      const mult = r.streak >= 6 ? 3 : r.streak >= 3 ? 2 : 1;
      r.score += 100 * mult;
      if (r.adaptive) {
        if (r.streak >= 4) r.tier = "hard";
        else if (r.streak >= 2) r.tier = "medium";
      }
    } else {
      r.streak = 0;
      r.misses = r.misses || [];
      r.misses.push({ q, userAnswer: ans, timeSec });
      if (r.adaptive) {
        r.tier = r.tier === "hard" ? "medium" : "easy";
      }
    }

    const banner = $("rush-feedback-banner");
    banner.className = `rush-banner ${ok ? "ok" : "err"}`;
    banner.classList.remove("hidden");
    banner.textContent = ok
      ? `Correct in ${timeSec}s`
      : `Wrong (Answer: ${q.answer}) — ${q.trap_note || ""}`;

    api("/api/attempt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: q.id,
        section: q.section,
        domain: q.domain,
        firstAnswer,
        userAnswer: ans,
        timeSec,
        mode: "rush",
      }),
    })
      .then((res) => {
        state.userProgress = res.userProgress;
        state.analytics = res.analytics;
        state.dynamicSchedule = res.dynamicSchedule;
        renderHeader();
        refreshCoachSnapshot();
      })
      .catch(() => {});

    nextRushQuestion();
  }

  function updateRushHud() {
    const r = state.rush;
    const mult = r.streak >= 6 ? "3x" : r.streak >= 3 ? "2x" : "1x";
    const timerEl = $("rush-timer");
    if (r.clockHidden) {
      timerEl.textContent = "Clock Hidden";
      timerEl.classList.add("clock-hidden");
    } else {
      timerEl.classList.remove("clock-hidden");
      timerEl.textContent = `${Math.max(0, r.remainSec)}s`;
    }
    $("rush-score").textContent = `Score: ${r.score}`;
    $("rush-streak").textContent = `Streak: ${r.streak} (${mult})`;
    $("rush-tier").textContent = r.tier;
    $("rush-solved").textContent = `${r.correctCount} / ${r.solved}`;
    const pct = Math.max(0, Math.min(100, (r.remainSec / r.totalSec) * 100));
    $("rush-progress-fill").style.width = `${pct}%`;
  }

  function stopRush() {
    const r = state.rush;
    clearInterval(r.timerHandle);
    r.active = false;
    cleanupFocusTools();
    closeAllToolsPopovers();
    setFocusMode(false);
    $("rush-calc-drawer").classList.add("hidden");
    $("rush-play-card").classList.add("hidden");
    $("rush-summary-card").classList.remove("hidden");
    const acc = r.solved > 0 ? Math.round((r.correctCount / r.solved) * 100) : 0;
    const avgSec = r.solved > 0 ? Math.round((r.totalSec - r.remainSec) / r.solved) : 0;
    const misses = r.misses || [];
    const missListHtml =
      misses.length === 0
        ? `<p class="badge badge-ok" style="margin-top:10px;">Clean sweep — zero misses this round!</p>`
        : `
          <div style="margin-top:14px;">
            <strong style="font-size:0.92rem;">Missed Items (${misses.length}) — Log Directly to Miss Journal</strong>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
              ${misses
                .map(
                  (m, idx) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:2px;background:var(--bg);flex-wrap:wrap;">
                    <div>
                      <strong>${esc(m.q.id)}</strong>
                      <span class="badge">${esc(m.q.domain)}</span>
                      <span class="muted" style="font-size:0.84rem;margin-left:6px;">You picked <strong>${esc(m.userAnswer)}</strong> · Correct: <strong>${esc(m.q.answer)}</strong> (${m.timeSec}s)</span>
                    </div>
                    <button type="button" class="btn btn-primary btn-xs rush-log-mj-btn" data-idx="${idx}">Log to Miss Journal</button>
                  </div>
                `
                )
                .join("")}
            </div>
          </div>
        `;
    $("rush-summary-body").innerHTML = `
      <p class="tabular"><strong>Final Score:</strong> ${r.score} · <strong>Accuracy:</strong> ${r.correctCount}/${r.solved} (${acc}%) · <strong>Best Streak:</strong> ${r.bestStreak} · <strong>Avg Pace:</strong> ${avgSec}s/Q</p>
      ${missListHtml}
    `;
    $("rush-summary-body")
      .querySelectorAll(".rush-log-mj-btn")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const item = misses[Number(btn.dataset.idx)];
          if (!item) return;
          openMissJournalModal({
            questionId: item.q.id,
            cb_qid: item.q.cb_qid || "",
            section: item.q.section,
            domain: item.q.domain,
            skill: item.q.skill || "",
            whyMissed: `Question Rush miss: selected ${item.userAnswer} instead of ${item.q.answer} (${item.timeSec}s).`,
            trapTemptation: "",
            fixingRule: item.q.trap_note || "",
          });
        });
      });
    renderDashboard();
    refreshCoachSnapshot();
  }

  function bindRushEvents() {
    populateRushDomains();
    if ($("rush-section")) {
      $("rush-section").addEventListener("change", populateRushDomains);
    }
    $("btn-start-rush").addEventListener("click", startRush);
    $("rush-stop-btn").addEventListener("click", stopRush);
    $("rush-again-btn").addEventListener("click", () => {
      $("rush-summary-card").classList.add("hidden");
      $("rush-setup-card").classList.remove("hidden");
    });
    $("rush-toggle-clock-btn").addEventListener("click", () => {
      syncHideClockState(!state.rush.clockHidden);
    });
    $("rush-tools-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleToolsPopover("rush");
    });
    $("rush-line-reader-btn")?.addEventListener("click", () => {
      toggleRunnerLineReader($("rush-passage-pane"));
    });
    $("rush-font-dec-btn")?.addEventListener("click", () => stepFocusFontScale(-0.05));
    $("rush-font-inc-btn")?.addEventListener("click", () => stepFocusFontScale(0.05));
    $("rush-paper-dim-btn")?.addEventListener("click", toggleRunnerPaperDim);
    $("rush-zen-btn")?.addEventListener("click", toggleRunnerZenMode);
    $("rush-shortcuts-btn")?.addEventListener("click", () => {
      closeAllToolsPopovers();
      if (window.RecallithmTools && typeof window.RecallithmTools.toggleShortcutsModal === "function") {
        window.RecallithmTools.toggleShortcutsModal(true);
      }
    });
    $("rush-desmos-btn").addEventListener("click", () => toggleDrawerTab("rush", "desmos"));
    $("rush-ref-btn")?.addEventListener("click", () => toggleDrawerTab("rush", "ref"));
    $("rush-scratch-btn")?.addEventListener("click", () => toggleDrawerTab("rush", "scratch"));
    $("rush-drawer-reset-pos-btn")?.addEventListener("click", () => resetRunnerDrawerPosition("rush"));
    $("rush-calc-close-btn").addEventListener("click", () => $("rush-calc-drawer").classList.add("hidden"));
    $("rush-desmos-cheat-toggle")?.addEventListener("click", () => {
      $("rush-desmos-cheatsheet")?.classList.toggle("hidden");
    });
    $("rush-tab-desmos").addEventListener("click", () => setDrawerTab("rush", "desmos"));
    $("rush-tab-ref")?.addEventListener("click", () => setDrawerTab("rush", "ref"));
    $("rush-tab-scratch").addEventListener("click", () => setDrawerTab("rush", "scratch"));

    if ($("rush-pdf-toggle-btn")) {
      $("rush-pdf-toggle-btn").addEventListener("click", () => {
        const r = state.rush;
        const q = r.currentQ;
        if (!q || q.source !== "official_cb" || !q.cb_qid) return;
        r.pdfViewOverride[q.id] = !isPdfViewActive(q, r.pdfViewOverride);
        renderCurrentRushQuestion();
      });
    }
    const recordRushSprFirst = () => {
      const val = $("rush-spr-input").value.trim();
      if (val && !state.rush.firstAnswer) {
        state.rush.firstAnswer = val;
      }
    };
    $("rush-spr-input").addEventListener("blur", recordRushSprFirst);
    $("rush-spr-input").addEventListener("change", recordRushSprFirst);
    $("rush-spr-submit").addEventListener("click", () => {
      submitRushAnswer($("rush-spr-input").value.trim());
    });
    $("rush-spr-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitRushAnswer($("rush-spr-input").value.trim());
      }
    });

    initSplitResizer("rush-split-container", "rush-split-resizer");
    initScratchpadTextarea("rush-scratchpad-textarea", "rush-clear-scratch-btn");
  }

  // ---------------- TAB 5: MISS JOURNAL & COLD RE-SOLVE ----------------
  function populateMissJournalDomains() {
    const secEl = $("mj-section");
    const domEl = $("mj-domain");
    if (!secEl || !domEl) return;
    const sec = secEl.value;
    const allowed = sec === "Math" ? ALL_DOMAINS.slice(4) : ALL_DOMAINS.slice(0, 4);
    const prev = domEl.value;
    domEl.innerHTML = allowed.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("");
    domEl.value = allowed.includes(prev) ? prev : allowed[0];
  }

  function findQuestionForMissEntry(entry) {
    if (!entry) return null;
    const pools = [
      state.questions || [],
      state.practice6Bank || [],
      state.practice5Bank || [],
      state.practice4Bank || [],
      state.richMediaFixture || [],
    ];
    if (entry.questionId) {
      for (const list of pools) {
        const match = list.find((q) => q && q.id === entry.questionId);
        if (match) return match;
      }
    }
    if (entry.cb_qid) {
      for (const list of pools) {
        const match = list.find((q) => q && q.cb_qid === entry.cb_qid);
        if (match) return match;
      }
    }
    return null;
  }

  function getMissRootCause(entry) {
    if (window.RecallithmFsrsUi && typeof window.RecallithmFsrsUi.inferRootCauseClient === "function") {
      return window.RecallithmFsrsUi.inferRootCauseClient(entry);
    }
    return entry?.rootCause || entry?.inferredRootCause || "conceptual";
  }

  function getRootCauseLabel(causeKey) {
    const labels = window.RecallithmFsrsUi?.ROOT_CAUSE_LABELS || {
      conceptual: "Conceptual Gap",
      careless: "Careless / Arithmetic",
      misread_trap: "Misread / Trap",
      pacing_panic: "Pacing / Panic",
      desmos_missed: "Desmos Shortcut Missed",
    };
    return labels[causeKey] || causeKey;
  }

  function isMissQuestionDue(entry, todayStr = todayLocalYmd()) {
    if (!entry || entry.coldResolved) return false;
    if (!entry.fsrs || !entry.fsrs.dueDate) {
      if (!entry.createdAt) return true;
      const ms = Date.parse(entry.createdAt);
      const createdKl = Number.isFinite(ms) ? new Date(ms + 8 * 3600_000).toISOString().slice(0, 10) : todayStr;
      return createdKl <= todayStr;
    }
    return String(entry.fsrs.dueDate).slice(0, 10) <= todayStr;
  }

  function buildMissQuestionPreviewHtml(q) {
    if (!q) return "";
    const parts = [];
    if (q.image_url) {
      parts.push(`<div class="cb-pdf-paper" style="margin:8px 0;"><img class="cb-pdf-img" src="${esc(q.image_url)}" alt="${esc(q.id)}" /></div>`);
    } else if (q.source === "official_cb" && q.cb_qid && q.render_mode === "pdf_image") {
      parts.push(`<div class="cb-pdf-paper" style="margin:8px 0;"><img class="cb-pdf-img" src="/api/cb-render/${encodeURIComponent(q.cb_qid)}/question" alt="${esc(q.id)}" /></div>`);
    }
    if (q.passage && q.passage.trim()) {
      parts.push(`<div class="passage-prose" style="max-width:65ch;margin:8px 0;font-family:var(--font-serif);line-height:1.7;">${esc(q.passage)}</div>`);
    }
    if (q.prompt && q.render_mode !== "pt4_image") {
      parts.push(`<p style="font-weight:600;margin:8px 0;">${esc(q.prompt)}</p>`);
    }
    if (Array.isArray(q.choices) && q.choices.length > 0 && q.render_mode !== "pt4_image") {
      const items = q.choices
        .map((c) => {
          const letter = String(c).trim().slice(0, 1).toUpperCase();
          const isAns = letter === String(q.answer).toUpperCase();
          const isUser = q.user_baseline_answer && letter === String(q.user_baseline_answer).toUpperCase();
          const tag = isAns
            ? ` <span class="badge badge-ok">Correct</span>`
            : isUser
            ? ` <span class="badge badge-err">Your P4 Pick</span>`
            : "";
          return `<li style="margin:4px 0;">${esc(c)}${tag}</li>`;
        })
        .join("");
      parts.push(`<ul style="list-style:none;padding-left:0;margin:8px 0;">${items}</ul>`);
    } else {
      const userPick = q.user_baseline_answer ? ` · <span class="badge badge-err">Your P4 Answer: ${esc(q.user_baseline_answer)}</span>` : "";
      parts.push(`<p style="margin:8px 0;"><span class="badge badge-ok">Correct Answer: ${esc(q.answer)}</span>${userPick}</p>`);
    }
    if (q.explanation) {
      parts.push(`<div class="muted" style="margin-top:8px;font-size:0.88rem;line-height:1.6;"><strong>Official Rationale:</strong> ${esc(q.explanation)}</div>`);
    }
    return parts.join("");
  }

  function launchColdResolveQueueEntries(queue, label = "Cold Re-Solve") {
    if (!queue || queue.length === 0) {
      showToast("No unresolved Miss Journal entries pending Cold Re-Solve!");
      return;
    }

    const items = [];
    const entryByQid = {};
    let manualOnlyCount = 0;

    for (const entry of queue) {
      const q = findQuestionForMissEntry(entry);
      if (q) {
        if (!entryByQid[q.id]) {
          items.push(q);
          entryByQid[q.id] = entry;
        }
      } else {
        manualOnlyCount += 1;
      }
    }

    if (items.length === 0) {
      showToast(
        `${manualOnlyCount} pending miss(es) are manual Bluebook entries not in the local bank — re-solve in Bluebook and click "Mark Cold Resolved" below.`,
        4000
      );
      switchTab("miss-journal");
      return;
    }

    if (manualOnlyCount > 0) {
      showToast(`Launching ${items.length} bank item(s) cold (${manualOnlyCount} manual Bluebook entries remain in list).`, 3500);
    }

    launchBluebookDrill(items, 0, {
      mode: "cold_resolve",
      label,
      coldEntryByQid: entryByQid,
    });
  }

  function launchColdResolveFlow(specificEntry = null) {
    const queue = specificEntry
      ? [specificEntry]
      : state.coldResolveQueue.length > 0
      ? state.coldResolveQueue
      : (state.missJournal || []).filter((e) => !e.coldResolved);
    launchColdResolveQueueEntries(queue, specificEntry ? `Cold Re-Solve · ${specificEntry.questionId}` : "Cold Re-Solve");
  }

  function launchFsrsColdResolveFlow() {
    const todayStr = todayLocalYmd();
    const unresolved = (state.missJournal || [])
      .filter((e) => !e.coldResolved)
      .slice()
      .sort((a, b) => (Number(a.dayLogged) || 1) - (Number(b.dayLogged) || 1) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

    if (unresolved.length === 0) {
      showToast("All Miss Journal entries are Cold Resolved.");
      return;
    }

    const dueUnresolved = unresolved.filter((e) => isMissQuestionDue(e, todayStr));
    const dueWithBank = dueUnresolved.filter((e) => Boolean(findQuestionForMissEntry(e)));
    const queue = dueWithBank.length > 0 ? dueUnresolved : unresolved;
    const label = dueWithBank.length > 0 ? "FSRS Due Cold Re-Solve" : "Cold Re-Solve (All Unresolved)";
    launchColdResolveQueueEntries(queue, label);
  }

  function renderRuleRecallDeck() {
    const deckEl = $("mj-rule-deck-section");
    const toggleBtn = $("btn-toggle-rule-deck");
    if (toggleBtn) {
      toggleBtn.classList.toggle("active", Boolean(state.mjRuleDeckOpen));
      toggleBtn.textContent = state.mjRuleDeckOpen ? "Hide Rule Recall Deck" : "Rule Active-Recall Deck (Optional)";
    }
    if (!deckEl) return;
    if (!state.mjRuleDeckOpen) {
      deckEl.classList.add("hidden");
      return;
    }
    deckEl.classList.remove("hidden");
    if (!window.RecallithmFsrsUi || typeof window.RecallithmFsrsUi.renderRuleFlashcardStage !== "function") return;

    const deckMisses = (state.missJournal || []).map((m) => ({ ...m }));
    const requestRetention = Number(state.settings?.fsrsRetention ?? 0.9);
    window.RecallithmFsrsUi.renderRuleFlashcardStage(deckEl, deckMisses, async (missId, rating) => {
      const res = await api(`/api/miss-journal/${encodeURIComponent(missId)}/fsrs-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "rule", rating, requestRetention }),
      });
      state.missJournal = res.missJournal || state.missJournal;
      state.coldResolveQueue = res.coldResolveQueue || state.coldResolveQueue;
      if (res.entry) {
        const localIdx = deckMisses.findIndex((x) => x.id === missId);
        if (localIdx >= 0) Object.assign(deckMisses[localIdx], res.entry);
      }
      await refreshCoachSnapshot(res.coachSnapshot);
      renderHeader();
      renderDashboard();
      renderMissJournalSummaryAndList();
    });
  }

  function parseTagsInput(raw) {
    return String(raw || "")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
  }

  function handleTriageQuickLog(item) {
    if (!item) return;
    const qid = String(item.question_id || item.questionId || "").trim();
    const cbQid = item.cb_qid ? String(item.cb_qid).trim() : "";
    const q = findQuestionForMissEntry({ questionId: qid, cb_qid: cbQid });

    if ($("mj-edit-id")) $("mj-edit-id").value = "";
    if ($("mj-qid")) $("mj-qid").value = qid;
    if ($("mj-cb-qid")) $("mj-cb-qid").value = cbQid || q?.cb_qid || "";
    if ($("mj-section")) $("mj-section").value = item.section === "Math" ? "Math" : "RW";
    populateMissJournalDomains();
    if ($("mj-domain") && item.domain) {
      const hasDom = Array.from($("mj-domain").options).some((o) => o.value === item.domain);
      if (hasDom) $("mj-domain").value = item.domain;
    }
    if ($("mj-skill")) $("mj-skill").value = normalizeSkillName(item.skill || q?.skill || "");
    if ($("mj-day")) $("mj-day").value = currentStudyDayIndex();
    if ($("mj-root-cause")) {
      $("mj-root-cause").value = item.inferred_root_cause || "";
    }

    const userAns = item.user_answer || "(blank)";
    const correctAns = item.correct_answer || q?.answer || "?";
    const timeSec = Number.isFinite(Number(item.time_sec)) ? Math.round(Number(item.time_sec)) : "?";
    const targetSec = Number.isFinite(Number(item.target_sec))
      ? Math.round(Number(item.target_sec))
      : item.section === "Math"
        ? 95
        : 71;

    if ($("mj-why")) {
      $("mj-why").value =
        item.pacing_archetype === "slow_correct"
          ? `Time trap (${timeSec}s vs ${targetSec}s target) — solved correctly (${userAns}) but need faster approach.`
          : `Answered ${userAns} instead of ${correctAns} (${timeSec}s vs ${targetSec}s target).`;
    }
    if ($("mj-trap")) {
      $("mj-trap").value = q?.trap_note || "";
    }
    if ($("mj-rule")) {
      $("mj-rule").value = q?.desmos_recipe ? `Desmos: ${q.desmos_recipe}` : q?.trap_note || "";
    }
    if ($("mj-tags")) {
      $("mj-tags").value =
        item.pacing_archetype === "slow_correct" || item.pacing_archetype === "time_trap"
          ? "time-trap"
          : "";
    }
    if ($("mj-form-title")) $("mj-form-title").textContent = `+ Log Triage Item: ${qid}`;
    if ($("mj-submit-btn")) $("mj-submit-btn").textContent = "Save to Miss Journal";
    if ($("mj-cancel-edit-btn")) $("mj-cancel-edit-btn").classList.add("hidden");

    $("mj-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("mj-why")?.focus();
  }

  async function handleTriageCopyTutor(item) {
    if (!item) return;
    const qid = String(item.question_id || item.questionId || "").trim();
    const q = findQuestionForMissEntry({ questionId: qid, cb_qid: item.cb_qid || null });
    const targetSec = Number.isFinite(Number(item.target_sec))
      ? Math.round(Number(item.target_sec))
      : item.section === "Math"
        ? 95
        : 71;
    const timeSec = Number.isFinite(Number(item.time_sec)) ? Math.round(Number(item.time_sec)) : "?";
    const promptText = [
      `SAT Triage Autopsy (${qid} · ${item.section || q?.section || "SAT"} · ${item.domain || q?.domain || ""} · ${item.difficulty || q?.difficulty || "medium"})`,
      item.skill ? `Skill: ${normalizeSkillName(item.skill)}` : "",
      q?.passage ? `Passage:\n${q.passage}` : "",
      q?.prompt ? `Question:\n${q.prompt}` : "",
      q?.choices?.length ? `Choices:\n${q.choices.join("\n")}` : "",
      `My Answer: ${item.user_answer || "(blank)"} (Time: ${timeSec}s vs ${targetSec}s target · Archetype: ${item.pacing_archetype || "unlogged"})`,
      `Official Answer: ${item.correct_answer || q?.answer || "N/A"}`,
      item.inferred_root_cause ? `Inferred Root Cause: ${getRootCauseLabel(item.inferred_root_cause)}` : "",
      q?.trap_note ? `Trap Note: ${q.trap_note}` : "",
      `Please diagnose why I missed or slowed down on this, and give me the fastest repeatable fixing rule or Desmos shortcut.`,
    ]
      .filter(Boolean)
      .join("\n\n");

    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(promptText);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = promptText;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:-9999px;left:-9999px;";
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      ta.remove();
    }
    showToast(
      copied ? "Copied triage autopsy prompt for AI Tutor!" : "Clipboard unavailable — copy from preview",
      copied ? 2600 : 3200
    );
  }

  function renderMissJournalSummaryAndList() {
    const entries = state.missJournal || [];
    const todayStr = todayLocalYmd();
    const resolvedCount = entries.filter((e) => e.coldResolved).length;
    const pendingDays14 = (state.coldResolveQueue || []).length;
    const totalUnresolved = entries.length - resolvedCount;
    const fsrsDueCount = entries.filter((e) => isMissQuestionDue(e, todayStr)).length;

    $("mj-summary-bento").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Total Logged</div>
        <div class="kpi-val">${entries.length}</div>
        <div class="kpi-sub">Bluebook + Question Bank misses</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">FSRS Due Cold Re-Solve</div>
        <div class="kpi-val">${fsrsDueCount}</div>
        <div class="kpi-sub">${pendingDays14} Days 1–4 · ${totalUnresolved} unresolved total</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Cold Resolved</div>
        <div class="kpi-val">${resolvedCount}</div>
        <div class="kpi-sub">${entries.length ? Math.round((resolvedCount / entries.length) * 100) : 0}% fixed cold</div>
      </div>
      <div class="mj-cta-card">
        <div>
          <strong style="font-size:1rem;">FSRS-6 Cold Re-Solve Launcher</strong>
          <p class="muted" style="margin:4px 0 0;font-size:0.83rem;">Re-solve due misses blind in Focus Mode and rate Again / Hard / Good / Easy.</p>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-light btn-sm" id="btn-launch-fsrs-cold">
            FSRS Due Cold Re-Solve (${fsrsDueCount}) →
          </button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-launch-cold-resolve" style="background:rgba(255,255,255,0.14);color:#ffffff;border-color:rgba(255,255,255,0.35);">
            Days 1–4 (${pendingDays14})
          </button>
        </div>
      </div>
    `;

    $("btn-launch-fsrs-cold")?.addEventListener("click", launchFsrsColdResolveFlow);
    $("btn-launch-cold-resolve").addEventListener("click", () => launchColdResolveFlow());

    document.querySelectorAll("#mj-section-pills [data-mj-section]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mjSection === state.mjSectionFilter);
    });
    document.querySelectorAll("#mj-status-pills [data-mj-status]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mjStatus === state.mjStatusFilter);
    });

    const activeTagChipEl = $("mj-active-tag-chip");
    if ($("mj-quick-pt5-chip")) {
      $("mj-quick-pt5-chip").classList.toggle("active", state.mjTagFilter === "pt5");
    }
    if ($("mj-quick-pt6-chip")) {
      $("mj-quick-pt6-chip").classList.toggle("active", state.mjTagFilter === "pt6");
    }
    if (activeTagChipEl) {
      if (state.mjTagFilter) {
        activeTagChipEl.classList.remove("hidden");
        activeTagChipEl.innerHTML = `
          <button type="button" class="mj-tag-chip active" id="mj-clear-tag-btn" title="Clear tag filter">
            Tag: #${esc(state.mjTagFilter)} (Clear)
          </button>
        `;
        $("mj-clear-tag-btn")?.addEventListener("click", () => {
          state.mjTagFilter = "";
          renderMissJournalSummaryAndList();
        });
      } else {
        activeTagChipEl.classList.add("hidden");
        activeTagChipEl.innerHTML = "";
      }
    }

    const search = state.mjSearch.trim().toLowerCase();
    const preCauseFiltered = entries.filter((e) => {
      if (state.mjSectionFilter !== "all" && e.section !== state.mjSectionFilter) return false;
      if (state.mjStatusFilter === "unresolved" && e.coldResolved) return false;
      if (state.mjStatusFilter === "due" && !isMissQuestionDue(e, todayStr)) return false;
      if (state.mjStatusFilter === "resolved" && !e.coldResolved) return false;
      const entryTags = Array.isArray(e.tags) ? e.tags : [];
      if (state.mjTagFilter && !entryTags.includes(state.mjTagFilter)) return false;
      if (search) {
        const hay = `${e.questionId} ${e.cb_qid || ""} ${e.domain} ${e.skill || ""} ${e.whyMissed} ${e.trapTemptation} ${e.fixingRule} ${entryTags.join(" ")}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    if ($("mj-recurring-errors") && window.RecallithmFsrsUi && typeof window.RecallithmFsrsUi.renderRecurringErrorRecommendations === "function") {
      let recList = state.coachSnapshot?.recurring_error_categories;
      if (!Array.isArray(recList) || recList.length === 0) {
        const countsByCat = new Map();
        for (const e of entries) {
          if (e.coldResolved) continue;
          const cat = window.RecallithmFsrsUi.normalizeErrorCategoryClient(e.error_category || e.errorCategory, e.rootCause);
          const cur = countsByCat.get(cat) || { error_category: cat, count: 0, recommended_domain: e.domain, recommended_skill: e.skill || "" };
          cur.count += 1;
          countsByCat.set(cat, cur);
        }
        recList = Array.from(countsByCat.values()).filter((x) => x.count >= 2).sort((a, b) => b.count - a.count);
      }
      window.RecallithmFsrsUi.renderRecurringErrorRecommendations($("mj-recurring-errors"), recList, (recItem) => {
        const dom = recItem.recommended_domain || recItem.recommendedDomain || recItem.domain || "";
        const skill = recItem.recommended_skill || recItem.recommendedSkill || recItem.skill || "";
        let pool = state.questions.filter((q) => {
          if (q.spoiler_safe === false) return false;
          if (skill && normalizeSkillName(q.skill).toLowerCase() === normalizeSkillName(skill).toLowerCase()) return true;
          if (dom && q.domain === dom) return true;
          return false;
        });
        if (pool.length === 0) pool = [...state.questions, ...state.practice5Bank].slice(0, 10);
        const picked = pool.slice(0, 8);
        launchBluebookDrill(picked, 0, {
          mode: "drill",
          label: `Targeted · ${recItem.label || recItem.error_category || "Recurring Error"}`,
        });
      });
    }

    if ($("mj-root-cause-bar") && window.RecallithmFsrsUi && typeof window.RecallithmFsrsUi.renderRootCauseBar === "function") {
      window.RecallithmFsrsUi.renderRootCauseBar(
        $("mj-root-cause-bar"),
        preCauseFiltered,
        state.mjRootCauseFilter,
        (cause) => {
          state.mjRootCauseFilter = cause || "all";
          renderMissJournalSummaryAndList();
        }
      );
    }

    if ($("mj-pareto-box") && window.RecallithmFsrsUi && typeof window.RecallithmFsrsUi.renderRootCausePareto === "function") {
      window.RecallithmFsrsUi.renderRootCausePareto($("mj-pareto-box"), preCauseFiltered);
    }

    if ($("mj-unlogged-triage") && window.RecallithmFsrsUi && typeof window.RecallithmFsrsUi.renderUnloggedTriageInbox === "function") {
      window.RecallithmFsrsUi.renderUnloggedTriageInbox(
        $("mj-unlogged-triage"),
        state.coachSnapshot?.unlogged_triage || [],
        handleTriageQuickLog,
        handleTriageCopyTutor
      );
    }

    const filtered = preCauseFiltered.filter((e) => {
      if (state.mjRootCauseFilter !== "all" && getMissRootCause(e) !== state.mjRootCauseFilter) return false;
      return true;
    });

    if ($("mj-count-badge")) {
      $("mj-count-badge").textContent = `Showing ${filtered.length} of ${entries.length}`;
    }

    const filteredUnresolvedBank = filtered.filter(
      (e) => !e.coldResolved && Boolean(findQuestionForMissEntry(e))
    );
    state._filteredColdQueue = filteredUnresolvedBank;
    const launchFilteredBtn = $("btn-launch-filtered-cold");
    if (launchFilteredBtn) {
      launchFilteredBtn.textContent = `Launch Filtered Cold Re-Solve (${filteredUnresolvedBank.length}) →`;
      launchFilteredBtn.disabled = filteredUnresolvedBank.length === 0;
    }

    const listEl = $("mj-list");
    if (filtered.length === 0) {
      listEl.innerHTML = `<p class="muted">No Miss Journal entries match these filters. Try clearing filters or logging a miss on the left!</p>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((e) => {
        const bankMatch = findQuestionForMissEntry(e);
        const causeKey = getMissRootCause(e);
        const causeLabel = getRootCauseLabel(causeKey);
        const entryTags = Array.isArray(e.tags) ? e.tags : [];
        const fsrsDueBadge =
          e.fsrs && e.fsrs.dueDate
            ? `<span class="badge tabular">FSRS Due: ${esc(e.fsrs.dueDate)} · S=${Number(e.fsrs.stability || 0).toFixed(1)}d</span>`
            : "";
        const tagsHtml =
          entryTags.length > 0
            ? `<div class="mj-tag-row">${entryTags
                .map(
                  (t) =>
                    `<button type="button" class="mj-tag-chip ${state.mjTagFilter === t ? "active" : ""}" data-mj-tag="${esc(t)}" title="Filter by #${esc(t)}">#${esc(t)}</button>`
                )
                .join("")}</div>`
            : "";
        return `
          <div class="mj-entry-card ${e.coldResolved ? "resolved" : ""}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <strong>${esc(e.questionId)}</strong>
                <span class="badge ${e.section === "RW" ? "badge-blue" : "badge-navy"}">${esc(e.section)} · ${esc(e.domain)}</span>
                ${
                  e.createdAt
                    ? `<span class="badge tabular">${esc(String(e.createdAt).slice(0, 10))}</span>`
                    : Number.isFinite(Number(e.dayLogged)) && Number(e.dayLogged) > 0
                    ? `<span class="badge tabular">Day ${Number(e.dayLogged)}</span>`
                    : ""
                }
                ${e.skill ? `<span class="badge">${esc(e.skill)}</span>` : ""}
                <span class="badge badge-cause badge-cause-${esc(causeKey)}">${esc(causeLabel)}</span>
                ${fsrsDueBadge}
                ${
                  e.coldResolved
                    ? `<span class="badge badge-ok">Cold Resolved (${e.coldAttempts || 1}x)</span>`
                    : `<span class="badge badge-warn">Pending Cold (${e.coldAttempts || 0} tries)</span>`
                }
              </div>
              <div class="btn-row">
                ${bankMatch ? `<button type="button" class="btn btn-outline btn-xs mj-toggle-q-btn" data-id="${esc(e.id)}">Show Question</button>` : ""}
                ${bankMatch && !e.coldResolved ? `<button type="button" class="btn btn-primary btn-xs mj-resolve-drill-btn" data-id="${esc(e.id)}">Re-Solve Cold</button>` : ""}
                <button type="button" class="btn btn-outline btn-xs mj-analogous-btn" data-id="${esc(e.id)}" title="Launch 3 fresh matching CB questions">3-Q Analogous Drill</button>
                ${
                  window.RecallithmSocratic
                    ? `<button type="button" class="btn btn-outline btn-xs mj-socratic-btn" data-id="${esc(e.id)}" aria-expanded="false">Socratic Tutor</button>`
                    : ""
                }
                ${!e.coldResolved ? `<button type="button" class="btn btn-outline btn-xs mj-mark-resolved-btn" data-id="${esc(e.id)}">Mark Cold Resolved</button>` : ""}
                <button type="button" class="btn btn-outline btn-xs mj-edit-btn" data-id="${esc(e.id)}">Edit</button>
                <button type="button" class="btn btn-ghost btn-xs mj-del-btn" data-id="${esc(e.id)}" title="Delete entry">Delete</button>
              </div>
            </div>
            ${tagsHtml}
            ${
              bankMatch
                ? `<div class="mj-question-preview hidden" id="mj-qprev-${esc(e.id)}" style="margin-top:10px;padding:12px 14px;border:1px solid var(--border);border-radius:2px;background:var(--bg);">${buildMissQuestionPreviewHtml(bankMatch)}</div>`
                : ""
            }
            <div class="mj-entry-columns">
              <div class="mj-col-box"><strong>Why I Missed</strong>${esc(e.whyMissed || "—")}</div>
              <div class="mj-col-box"><strong>Trap Temptation</strong>${esc(e.trapTemptation || e.whyTrapTempted || "—")}</div>
              <div class="mj-col-box"><strong>Fixing Rule</strong>${esc(e.fixingRule || "—")}</div>
            </div>
            ${
              window.RecallithmSocratic
                ? `<div class="mj-socratic-panel hidden" id="mj-socratic-${esc(e.id)}">${window.RecallithmSocratic.renderBridgeHtml({
                    idPrefix: `mj-socratic-${e.id}`,
                    compact: true,
                  })}</div>`
                : ""
            }
          </div>
        `;
      })
      .join("");

    renderMathSafe(listEl);

    listEl.querySelectorAll(".mj-tag-chip[data-mj-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = btn.dataset.mjTag || "";
        state.mjTagFilter = state.mjTagFilter === tag ? "" : tag;
        renderMissJournalSummaryAndList();
      });
    });

    listEl.querySelectorAll(".mj-toggle-q-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const box = document.getElementById(`mj-qprev-${btn.dataset.id}`);
        if (!box) return;
        const willShow = box.classList.contains("hidden");
        box.classList.toggle("hidden", !willShow);
        btn.textContent = willShow ? "Hide Question" : "Show Question";
        if (willShow) renderMathSafe(box);
      });
    });

    if (window.RecallithmSocratic && typeof window.RecallithmSocratic.wireBridge === "function") {
      listEl.querySelectorAll(".mj-socratic-btn").forEach((btn) => {
        const entryId = btn.dataset.id;
        const panel = document.getElementById(`mj-socratic-${entryId}`);
        const entry = entries.find((x) => x.id === entryId);
        if (!panel || !entry) return;
        let wired = false;
        btn.addEventListener("click", () => {
          const willShow = panel.classList.contains("hidden");
          if (willShow && !wired) {
            wired = true;
            window.RecallithmSocratic.wireBridge(
              panel,
              () => {
                const bankMatch = findQuestionForMissEntry(entry);
                const latestAttempt = (state.userProgress?.attempts || [])
                  .slice()
                  .reverse()
                  .find((a) => a.questionId === (bankMatch?.id || entry.questionId));
                return {
                  questionId: bankMatch?.id || entry.questionId,
                  section: bankMatch?.section || entry.section,
                  domain: bankMatch?.domain || entry.domain,
                  skill: bankMatch?.skill || entry.skill || "",
                  difficulty: bankMatch?.difficulty || "",
                  type: bankMatch?.type || "mcq",
                  passage: bankMatch?.passage || "",
                  prompt: bankMatch?.prompt || "",
                  choices: Array.isArray(bankMatch?.choices) ? bankMatch.choices : [],
                  userAnswer: latestAttempt?.userAnswer || "",
                  correctAnswer: bankMatch?.answer || "",
                  acceptedAnswers: Array.isArray(bankMatch?.accepted_answers)
                    ? bankMatch.accepted_answers
                    : [],
                  correct: latestAttempt ? Boolean(latestAttempt.correct) : null,
                  timeSec: latestAttempt?.timeSec,
                  targetSec: bankMatch?.target_sec || (entry.section === "RW" ? 71 : 95),
                  trapNote: entry.trapTemptation || entry.whyTrapTempted || bankMatch?.trap_note || "",
                  desmosRecipe: bankMatch?.desmos_recipe || "",
                  whyMissed: entry.whyMissed || "",
                  existingFixingRule: entry.fixingRule || "",
                };
              },
              showToast
            );
          }
          panel.classList.toggle("hidden", !willShow);
          btn.setAttribute("aria-expanded", String(willShow));
          btn.textContent = willShow ? "Hide Tutor" : "Socratic Tutor";
        });
      });
    }

    listEl.querySelectorAll(".mj-resolve-drill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = entries.find((x) => x.id === btn.dataset.id);
        if (entry) launchColdResolveFlow(entry);
      });
    });

    listEl.querySelectorAll(".mj-analogous-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = entries.find((x) => x.id === btn.dataset.id);
        if (!entry || !window.RecallithmFsrsUi || typeof window.RecallithmFsrsUi.buildAnalogousMicroDrill !== "function") return;
        const picked = window.RecallithmFsrsUi.buildAnalogousMicroDrill(
          entry,
          state.questions,
          state.userProgress?.attempts || []
        );
        if (!picked || picked.length === 0) {
          showToast("No fresh unanswered Official CB questions found for this skill/domain.");
          return;
        }
        showToast(`Launching ${picked.length}-Q Analogous Drill (${entry.skill || entry.domain})`);
        launchBluebookDrill(picked, 0, {
          mode: "drill",
          label: `${picked.length}-Q Analogous · ${entry.skill || entry.domain}`,
        });
      });
    });

    listEl.querySelectorAll(".mj-mark-resolved-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const res = await api("/api/miss-journal/resolve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: btn.dataset.id, passed: true }),
          });
          state.missJournal = res.missJournal;
          state.coldResolveQueue = res.coldResolveQueue;
          await refreshCoachSnapshot();
          renderHeader();
          renderDashboard();
          renderMissJournalTab();
          showToast("Marked Cold Resolved");
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    listEl.querySelectorAll(".mj-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = entries.find((x) => x.id === btn.dataset.id);
        if (!entry) return;
        $("mj-edit-id").value = entry.id;
        $("mj-qid").value = entry.questionId;
        $("mj-cb-qid").value = entry.cb_qid || "";
        $("mj-section").value = entry.section;
        populateMissJournalDomains();
        $("mj-domain").value = entry.domain;
        $("mj-skill").value = entry.skill || "";
        $("mj-day").value = entry.dayLogged || 1;
        if ($("mj-root-cause")) $("mj-root-cause").value = entry.rootCause || "";
        $("mj-why").value = entry.whyMissed;
        $("mj-trap").value = entry.trapTemptation;
        $("mj-rule").value = entry.fixingRule;
        if ($("mj-tags")) $("mj-tags").value = Array.isArray(entry.tags) ? entry.tags.join(", ") : "";
        $("mj-form-title").textContent = `Edit Miss: ${entry.questionId}`;
        $("mj-submit-btn").textContent = "Update Entry";
        $("mj-cancel-edit-btn").classList.remove("hidden");
        $("mj-qid").focus();
      });
    });

    listEl.querySelectorAll(".mj-del-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const res = await api(`/api/miss-journal/${encodeURIComponent(btn.dataset.id)}`, {
            method: "DELETE",
          });
          state.missJournal = res.missJournal;
          state.coldResolveQueue = res.coldResolveQueue;
          await refreshCoachSnapshot();
          renderHeader();
          renderDashboard();
          renderMissJournalTab();
          showToast("Miss Journal entry deleted");
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  function renderMissJournalTab() {
    renderMissJournalSummaryAndList();
    renderRuleRecallDeck();
  }

  function resetMissJournalForm() {
    $("mj-edit-id").value = "";
    $("mj-form").reset();
    $("mj-day").value = currentStudyDayIndex();
    if ($("mj-root-cause")) $("mj-root-cause").value = "";
    if ($("mj-tags")) $("mj-tags").value = "";
    populateMissJournalDomains();
    $("mj-form-title").textContent = "+ Log SAT Question Miss";
    $("mj-submit-btn").textContent = "Save to Miss Journal";
    $("mj-cancel-edit-btn").classList.add("hidden");
  }

  function openMissJournalModal(prefill) {
    $("mjm-qid").value = prefill.questionId || "";
    $("mjm-cb-qid").value = prefill.cb_qid || "";
    $("mjm-section").value = prefill.section || "RW";
    $("mjm-domain").value = prefill.domain || "Standard English Conventions";
    $("mjm-skill").value = prefill.skill || "";
    $("mjm-day").value = currentStudyDayIndex();
    if ($("mjm-root-cause")) $("mjm-root-cause").value = prefill.rootCause || "";
    $("mjm-q-display").textContent = `${prefill.questionId} · ${prefill.section} · ${prefill.domain}`;
    $("mjm-why").value = prefill.whyMissed || "";
    $("mjm-trap").value = prefill.trapTemptation || "";
    $("mjm-rule").value = prefill.fixingRule || "";
    if ($("mjm-tags")) {
      $("mjm-tags").value = Array.isArray(prefill.tags) ? prefill.tags.join(", ") : prefill.tags || "";
    }
    $("mj-modal").classList.remove("hidden");
    $("mjm-why").focus();
  }

  function closeMissJournalModal() {
    $("mj-modal").classList.add("hidden");
  }

  function bindMissJournalEvents() {
    $("mj-day").value = currentStudyDayIndex();
    populateMissJournalDomains();
    syncSettingsUI();

    $("mj-section").addEventListener("change", populateMissJournalDomains);
    $("mj-cancel-edit-btn").addEventListener("click", resetMissJournalForm);
    $("btn-toggle-rule-deck")?.addEventListener("click", () => {
      state.mjRuleDeckOpen = !state.mjRuleDeckOpen;
      renderRuleRecallDeck();
    });

    $("mj-fsrs-retention")?.addEventListener("change", (e) => {
      saveUserSettings({ fsrsRetention: Number(e.target.value) });
    });
    $("mj-auto-fsrs-toggle")?.addEventListener("change", (e) => {
      saveUserSettings({ autoFsrsOnNext: Boolean(e.target.checked) });
    });

    $("mj-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const editId = $("mj-edit-id").value.trim();
        const rootCauseVal = $("mj-root-cause") ? $("mj-root-cause").value.trim() : "";
        const tags = parseTagsInput($("mj-tags")?.value || "");
        const mjPayload = {
          id: editId || undefined,
          questionId: $("mj-qid").value.trim(),
          cb_qid: $("mj-cb-qid").value.trim() || undefined,
          section: $("mj-section").value,
          domain: $("mj-domain").value,
          skill: $("mj-skill").value.trim(),
          dayLogged: Number($("mj-day").value) || 1,
          rootCause: rootCauseVal || null,
          whyMissed: $("mj-why").value.trim(),
          trapTemptation: $("mj-trap").value.trim(),
          fixingRule: $("mj-rule").value.trim(),
          tags,
        };
        const res = await mutateWithOutbox({
          endpoint: "/api/miss-journal",
          outboxType: "miss_journal",
          payload: mjPayload,
          optimisticApply: () => {
            const localEntry = {
              ...mjPayload,
              id: mjPayload.id || `local-${Date.now().toString(36)}`,
              coldResolved: false,
              coldAttempts: 0,
              fsrs: { dueDate: todayLocalYmd(), stability: 1, difficulty: 5 },
            };
            state.missJournal = [...(state.missJournal || []), localEntry];
          },
        });
        if (!res.offlineQueued) {
          state.missJournal = res.missJournal;
          state.coldResolveQueue = res.coldResolveQueue;
          await refreshCoachSnapshot();
        }
        resetMissJournalForm();
        $("mj-form-status").textContent = res.offlineQueued ? "Queued offline!" : "Saved!";
        renderHeader();
        renderDashboard();
        renderMissJournalTab();
        showToast(res.offlineQueued ? "Miss queued offline for sync" : "Miss logged for FSRS-6 Cold Re-Solve");
      } catch (err) {
        $("mj-form-status").textContent = err.message;
      }
    });

    $("mj-quick-pt5-chip")?.addEventListener("click", () => {
      state.mjTagFilter = state.mjTagFilter === "pt5" ? "" : "pt5";
      renderMissJournalSummaryAndList();
    });

    $("mj-quick-pt6-chip")?.addEventListener("click", () => {
      state.mjTagFilter = state.mjTagFilter === "pt6" ? "" : "pt6";
      renderMissJournalSummaryAndList();
    });

    document.querySelectorAll("#mj-section-pills [data-mj-section]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mjSectionFilter = btn.dataset.mjSection || "all";
        renderMissJournalSummaryAndList();
      });
    });

    document.querySelectorAll("#mj-status-pills [data-mj-status]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.mjStatusFilter = btn.dataset.mjStatus || "all";
        renderMissJournalSummaryAndList();
      });
    });

    $("mj-clear-filters-btn")?.addEventListener("click", () => {
      state.mjSectionFilter = "all";
      state.mjStatusFilter = "all";
      state.mjRootCauseFilter = "all";
      state.mjTagFilter = "";
      state.mjSearch = "";
      if ($("mj-search")) $("mj-search").value = "";
      renderMissJournalSummaryAndList();
    });

    $("btn-launch-filtered-cold")?.addEventListener("click", () => {
      const queue = state._filteredColdQueue || [];
      launchColdResolveQueueEntries(queue, "Filtered Cold Re-Solve");
    });

    $("mj-search").addEventListener("input", (e) => {
      state.mjSearch = e.target.value;
      renderMissJournalSummaryAndList();
    });

    // Modal events
    $("mj-modal-close").addEventListener("click", closeMissJournalModal);
    $("mj-modal-cancel").addEventListener("click", closeMissJournalModal);
    $("mj-modal").addEventListener("click", (e) => {
      if (e.target === $("mj-modal")) closeMissJournalModal();
    });
    $("mj-modal-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const rootCauseVal = $("mjm-root-cause") ? $("mjm-root-cause").value.trim() : "";
        const tags = parseTagsInput($("mjm-tags")?.value || "");
        const mjPayload = {
          questionId: $("mjm-qid").value,
          cb_qid: $("mjm-cb-qid").value || undefined,
          section: $("mjm-section").value,
          domain: $("mjm-domain").value,
          skill: $("mjm-skill").value,
          dayLogged: Number($("mjm-day").value) || 1,
          rootCause: rootCauseVal || null,
          whyMissed: $("mjm-why").value.trim(),
          trapTemptation: $("mjm-trap").value.trim(),
          fixingRule: $("mjm-rule").value.trim(),
          tags,
        };
        const res = await mutateWithOutbox({
          endpoint: "/api/miss-journal",
          outboxType: "miss_journal",
          payload: mjPayload,
          optimisticApply: () => {
            const localEntry = {
              ...mjPayload,
              id: `local-${Date.now().toString(36)}`,
              coldResolved: false,
              coldAttempts: 0,
              fsrs: { dueDate: todayLocalYmd(), stability: 1, difficulty: 5 },
            };
            state.missJournal = [...(state.missJournal || []), localEntry];
          },
        });
        if (!res.offlineQueued) {
          state.missJournal = res.missJournal;
          state.coldResolveQueue = res.coldResolveQueue;
          await refreshCoachSnapshot();
        }
        closeMissJournalModal();
        renderHeader();
        renderDashboard();
        renderMissJournalTab();
        showToast(res.offlineQueued ? "Miss queued offline for sync!" : "Saved to Miss Journal!");
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  // ---------------- TAB 6: EXAM-DAY TIPS & PACKLIST ----------------
  function getPacklistCheckedMap() {
    try {
      return JSON.parse(localStorage.getItem(PACKLIST_KEY) || "{}") || {};
    } catch {
      return {};
    }
  }

  function renderTipsTab() {
    const tipsData = state.examDayTips || {};
    const categories = tipsData.categories || [];
    const youtube = tipsData.youtube_resources || [];
    const packlist = (tipsData.exam_day_packlist && tipsData.exam_day_packlist.length > 0)
      ? tipsData.exam_day_packlist
      : FALLBACK_PACKLIST;

    if ($("tips-buffer-badge")) {
      $("tips-buffer-badge").textContent = `Bluebook Buffer: ~${tipsData.bluebook_buffer_points || 50} pts`;
    }

    const q = state.tipsSearch.trim().toLowerCase();
    const catFilter = state.tipsCat;

    // 1. Categories
    const catContainer = $("tips-categories-container");
    const showTipsSections = catFilter === "all" || catFilter === "RW" || catFilter === "Math" || catFilter === "Desmos";

    if (!showTipsSections) {
      catContainer.innerHTML = "";
    } else {
      const catHtml = categories
        .filter((cat) => {
          if (catFilter === "RW") return cat.section === "RW";
          if (catFilter === "Math") return cat.section === "Math";
          if (catFilter === "Desmos") {
            return String(cat.id || "").toLowerCase().includes("desmos") || String(cat.title || "").toLowerCase().includes("desmos");
          }
          return true;
        })
        .map((cat) => {
          const matchingTips = (cat.tips || []).filter((t) => {
            if (!q) return true;
            const hay = `${cat.title} ${t.title} ${t.source} ${t.rule} ${t.trigger} ${t.example}`.toLowerCase();
            return hay.includes(q);
          });
          if (matchingTips.length === 0) return "";
          return `
            <article class="card">
              <div class="card-header">
                <div>
                  <h2>${esc(cat.title)}</h2>
                  <p class="muted">${esc(cat.subtitle || "")}</p>
                </div>
                <span class="badge ${cat.section === "RW" ? "badge-blue" : "badge-navy"}">${esc(cat.section)} · ${matchingTips.length} rules</span>
              </div>
              <div class="tips-bento-grid">
                ${matchingTips
                  .map(
                    (t) => `
                  <div class="tip-card">
                    <div class="tip-card-head">
                      <strong style="font-size:0.96rem;">${esc(t.title)}</strong>
                      <span class="badge badge-indigo">${esc(t.source || "SAT Strategy")}</span>
                    </div>
                    ${t.trigger ? `<div class="tip-block"><strong>Trigger:</strong> ${esc(t.trigger)}</div>` : ""}
                    ${t.rule ? `<div class="tip-block"><strong>Rule:</strong> ${esc(t.rule)}</div>` : ""}
                    ${t.example ? `<div class="tip-block"><strong>Example:</strong> ${esc(t.example)}</div>` : ""}
                  </div>
                `
                  )
                  .join("")}
              </div>
            </article>
          `;
        })
        .filter(Boolean)
        .join("");

      catContainer.innerHTML =
        catHtml ||
        (categories.length === 0
          ? `<article class="card"><p class="muted">Tips library loading or empty — waiting for <code>data/exam_day_tips.json</code>.</p></article>`
          : `<article class="card"><p class="muted">No strategy rules match "${esc(state.tipsSearch)}".</p></article>`);
      renderMathSafe(catContainer);
    }

    // 2. YouTube Cram Guides
    const ytContainer = $("tips-youtube-container");
    const showYt = catFilter === "all" || catFilter === "youtube" || catFilter === "RW" || catFilter === "Math";
    if (!showYt || youtube.length === 0) {
      ytContainer.innerHTML = "";
    } else {
      const ytFiltered = youtube.filter((y) => {
        if (catFilter === "RW" && y.section !== "RW") return false;
        if (catFilter === "Math" && y.section !== "Math") return false;
        if (q) {
          const hay = `${y.title} ${y.creator} ${y.section} ${y.focus}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      ytContainer.innerHTML = ytFiltered.length
        ? `
          <article class="card">
            <div class="card-header">
              <div>
                <h2>Curated YouTube Cram Guides</h2>
                <p class="muted">High-yield walkthroughs — opens in a new tab</p>
              </div>
              <span class="badge badge-blue">${ytFiltered.length} videos</span>
            </div>
            <div class="yt-grid">
              ${ytFiltered
                .map(
                  (y) => `
                <a class="yt-card" href="${esc(y.url)}" target="_blank" rel="noopener noreferrer">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <span class="badge ${y.section === "RW" ? "badge-blue" : y.section === "Math" ? "badge-navy" : "badge-indigo"}">${esc(y.section)}</span>
                    <span class="muted" style="font-size:0.78rem;">Watch</span>
                  </div>
                  <strong>${esc(y.title)}</strong>
                  <span class="badge">${esc(y.creator)}</span>
                  <p class="muted" style="margin:0;font-size:0.84rem;">${esc(y.focus)}</p>
                </a>
              `
                )
                .join("")}
            </div>
          </article>
        `
        : "";
    }

    // 3. Interactive Exam-Day Packlist
    const packContainer = $("tips-packlist-container");
    const showPack = catFilter === "all" || catFilter === "packlist";
    if (!showPack) {
      packContainer.innerHTML = "";
    } else {
      const checkedMap = getPacklistCheckedMap();
      const filteredPack = packlist.filter((item) => !q || item.toLowerCase().includes(q));
      const doneCount = packlist.filter((item) => Boolean(checkedMap[item])).length;

      packContainer.innerHTML = `
        <article class="card">
          <div class="card-header">
            <div>
              <h2>Dec 5 Exam-Day Packlist</h2>
              <p class="muted">Saved automatically in browser storage — pack on Day 8 (Fri Dec 4) before 16:00 cutoff</p>
            </div>
            <span class="badge ${doneCount === packlist.length ? "badge-ok" : "badge-warn"} tabular">${doneCount} / ${packlist.length} packed</span>
          </div>
          <div class="packlist-grid">
            ${filteredPack
              .map((item) => {
                const isChecked = Boolean(checkedMap[item]);
                return `
                  <label class="packlist-item ${isChecked ? "checked" : ""}">
                    <input type="checkbox" class="packlist-chk" data-item="${esc(item)}" ${isChecked ? "checked" : ""} />
                    <span>${esc(item)}</span>
                  </label>
                `;
              })
              .join("")}
          </div>
        </article>
      `;

      packContainer.querySelectorAll(".packlist-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
          const map = getPacklistCheckedMap();
          map[chk.dataset.item] = chk.checked;
          try {
            localStorage.setItem(PACKLIST_KEY, JSON.stringify(map));
          } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
          renderTipsTab();
        });
      });
    }
  }

  function bindTipsEvents() {
    $("tips-search").addEventListener("input", (e) => {
      state.tipsSearch = e.target.value;
      renderTipsTab();
    });
    document.querySelectorAll("#tips-category-pills .filter-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tipsCat = btn.dataset.tipsCat;
        document.querySelectorAll("#tips-category-pills .filter-pill").forEach((b) => b.classList.toggle("active", b === btn));
        renderTipsTab();
      });
    });
  }

  // ---------------- TAB 7: VOCAB BUILDER (OPTIONAL · FSRS-5) ----------------
  function isVocabCardDue(st, todayYmd = todayLocalYmd()) {
    if (!st) return true;
    const dueRaw = st.dueDate || st.dueAt;
    if (!dueRaw) return true;
    const dueStr = String(dueRaw).trim();
    const dueYmd = /^\d{4}-\d{2}-\d{2}$/.test(dueStr)
      ? dueStr
      : new Date(Date.parse(dueStr) + 8 * 3600_000).toISOString().slice(0, 10);
    return dueYmd <= todayYmd;
  }

  function computeClientVocabMetrics(st) {
    if (!st) return null;
    const sVal =
      typeof st.stability === "number" && st.stability > 0
        ? st.stability
        : Math.max(0.4, Number(st.interval ?? st.intervalDays ?? 1));
    const lastRaw = st.lastReview || st.lastReviewedAt;
    let rPct = 100;
    if (lastRaw && sVal > 0) {
      const todayYmd = todayLocalYmd();
      const lastStr = String(lastRaw).trim();
      const lastYmd = /^\d{4}-\d{2}-\d{2}$/.test(lastStr)
        ? lastStr
        : new Date(Date.parse(lastStr) + 8 * 3600_000).toISOString().slice(0, 10);
      const elapsed = Math.max(
        0,
        Math.round((Date.parse(`${todayYmd}T00:00:00Z`) - Date.parse(`${lastYmd}T00:00:00Z`)) / 86_400_000)
      );
      const r = Math.pow(1 + (19 / 81) * (elapsed / sVal), -0.5);
      rPct = Math.max(0, Math.min(100, Math.round(r * 100)));
    } else if (typeof st.retrievability === "number") {
      rPct = Math.max(0, Math.min(100, Math.round(st.retrievability * 100)));
    }
    const dueRaw = st.dueDate || st.dueAt || "";
    const dueDisp = dueRaw ? String(dueRaw).slice(0, 10) : todayLocalYmd();
    const reps = Number(st.reps ?? st.repetitions ?? 0);
    return { sDays: sVal.toFixed(1), rPct, dueDisp, reps };
  }

  function buildVocabQueue() {
    const mode = $("vocab-filter").value;
    const progress = state.userProgress?.vocabProgress || {};
    const todayYmd = todayLocalYmd();

    let cards = [...state.vocab];
    if (mode === "due") {
      cards = cards.filter((c) => isVocabCardDue(progress[c.id], todayYmd));
    } else if (mode === "high_frequency" || mode === "challenge") {
      cards = cards.filter((c) => c.tier === mode);
    }

    state.vocabSession.queue = cards;
    state.vocabSession.index = 0;
    state.vocabSession.revealed = false;
  }

  function renderVocabTab() {
    const progress = state.userProgress?.vocabProgress || {};
    const todayYmd = todayLocalYmd();
    const dueCount = state.vocab.filter((c) => isVocabCardDue(progress[c.id], todayYmd)).length;
    const masteredCount = Object.values(progress).filter((s) => Number(s.reps ?? s.repetitions ?? 0) >= 2).length;
    $("vocab-stats-line").textContent = `${state.vocab.length} total · ${dueCount} due now · ${masteredCount} mastered (2+ reps)`;

    if (state.vocabSession.queue.length === 0) {
      buildVocabQueue();
    }
    const q = state.vocabSession.queue;
    const card = q[state.vocabSession.index];

    if (!card) {
      $("vocab-flashcard").classList.add("hidden");
      $("vocab-empty").classList.remove("hidden");
      return;
    }

    $("vocab-empty").classList.add("hidden");
    $("vocab-flashcard").classList.remove("hidden");

    const st = progress[card.id];
    const metrics = computeClientVocabMetrics(st);
    $("voc-pos").textContent = card.pos;
    $("voc-tier").textContent = card.tier;
    $("voc-srs-info").textContent = metrics
      ? `S: ${metrics.sDays}d · R: ${metrics.rPct}% · Due: ${metrics.dueDisp} · Reps: ${metrics.reps}`
      : `New Card (${state.vocabSession.index + 1}/${q.length})`;
    $("voc-word").textContent = card.word;
    $("voc-def").textContent = card.definition;
    $("voc-ctx").textContent = card.sat_context;
    $("voc-syns").innerHTML = (card.synonyms || []).map((s) => `<span class="badge badge-blue">${esc(s)}</span>`).join("");
    $("voc-trap").textContent = card.trap_contrast;

    $("voc-back").classList.toggle("hidden", !state.vocabSession.revealed);
    $("voc-reveal-btn").classList.toggle("hidden", state.vocabSession.revealed);
  }

  async function rateVocabCard(rating) {
    const card = state.vocabSession.queue[state.vocabSession.index];
    if (!card) return;
    const payload = { id: card.id, rating, requestRetention: Number(state.settings?.fsrsRetention ?? 0.9) };
    try {
      const res = await mutateWithOutbox({
        endpoint: "/api/vocab-review",
        outboxType: "vocab_review",
        payload,
        optimisticApply: async () => {
          if (!state.userProgress.vocabProgress) state.userProgress.vocabProgress = {};
          const prev = state.userProgress.vocabProgress[card.id] || { stability: 1, difficulty: 5, reps: 0, lapses: 0 };
          const days = rating === 1 ? 1 : rating === 2 ? 2 : rating === 3 ? 4 : 7;
          const dueDate = new Date(Date.now() + days * 86_400_000 + 8 * 3600_000).toISOString().slice(0, 10);
          state.userProgress.vocabProgress[card.id] = {
            ...prev,
            stability: days,
            reps: (prev.reps || 0) + 1,
            dueDate,
            lastReview: todayLocalYmd(),
          };
          if (window.RecallithmOfflineDb && typeof window.RecallithmOfflineDb.appendLocalReviewLog === "function") {
            await window.RecallithmOfflineDb.appendLocalReviewLog({
              itemId: card.id,
              target: "vocab",
              rating,
              dueDate,
            });
          }
        },
      });
      if (!res.offlineQueued) {
        state.userProgress.vocabProgress = res.vocabProgress;
        state.userProgress.streak = res.streak;
        refreshCoachSnapshot();
      }
      state.vocabSession.index += 1;
      state.vocabSession.revealed = false;
      if (state.vocabSession.index >= state.vocabSession.queue.length) {
        buildVocabQueue();
      }
      renderHeader();
      renderVocabTab();
      if (res.offlineQueued) {
        showToast("Vocab review queued offline!");
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function bindVocabEvents() {
    $("vocab-filter").addEventListener("change", () => {
      buildVocabQueue();
      renderVocabTab();
    });
    $("voc-reveal-btn").addEventListener("click", () => {
      state.vocabSession.revealed = true;
      renderVocabTab();
    });
    document.querySelectorAll(".fsrs-vocab-buttons .btn[data-rating]").forEach((btn) => {
      btn.addEventListener("click", () => rateVocabCard(Number(btn.dataset.rating)));
    });
  }

  // ---------------- TAB 8: DYNAMIC 8-DAY PLANNER ----------------
  function renderPlanner() {
    const days = state.dynamicSchedule || [];
    const logs = state.userProgress?.dailyLog || {};

    $("planner-days-list").innerHTML = days
      .map((day) => {
        const log = logs[day.date] || {};
        const cardCls = day.bluebook_day ? "bluebook-day" : day.taper_day ? "taper-day" : "";
        const badge = day.bluebook_day
          ? `<span class="badge badge-indigo">WINDOWS BLUEBOOK DAY</span>`
          : day.taper_day
          ? `<span class="badge badge-ok">DAY 8 TAPER</span>`
          : `<span class="badge tabular">Target ${day.target_questions} Qs</span>`;

        const domains = (day.rebalanced_focus_domains || day.focus_domains || [])
          .map((d) => `<span class="badge badge-blue">${esc(d)}</span>`)
          .join("");

        const extras = (day.recommended_extra_drills || [])
          .map((e) => `<li>+${e.extra_questions} Qs <strong>${esc(e.domain)}</strong> (${esc(e.reason)})</li>`)
          .join("");

        return `
          <div class="day-card ${cardCls}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong>${esc(day.date)} · ${esc(day.title)}</strong>
              ${badge}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">${domains}</div>
            <label class="day-check-row">
              <input type="checkbox" class="plan-chk" data-date="${esc(day.date)}" data-block="morning" ${log.morningDone ? "checked" : ""} />
              <span><strong>Morning:</strong> ${esc(day.morning_block)}</span>
            </label>
            <label class="day-check-row">
              <input type="checkbox" class="plan-chk" data-date="${esc(day.date)}" data-block="afternoon" ${log.afternoonDone ? "checked" : ""} />
              <span><strong>Afternoon:</strong> ${esc(day.afternoon_block)}</span>
            </label>
            ${
              day.miss_journal_task
                ? `<div class="muted" style="font-size:0.82rem;"><strong>Miss Journal Rule:</strong> ${esc(day.miss_journal_task)}</div>`
                : ""
            }
            <div class="rebalance-box">
              <strong>Live Schedule Intelligence:</strong> ${esc(day.rebalance_note || "")}
              ${extras ? `<ul style="margin:4px 0 0;padding-left:18px;">${extras}</ul>` : ""}
            </div>
          </div>
        `;
      })
      .join("");

    document.querySelectorAll(".plan-chk").forEach((chk) => {
      chk.addEventListener("change", async () => {
        const date = chk.dataset.date;
        const field = chk.dataset.block === "morning" ? "morningDone" : "afternoonDone";
        try {
          const res = await api("/api/daily-log", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ date, [field]: chk.checked }),
          });
          state.userProgress.dailyLog = res.dailyLog;
          state.userProgress.streak = res.streak;
          renderHeader();
          refreshCoachSnapshot();
          showToast(`Updated ${date} ${chk.dataset.block} block`);
        } catch (err) {
          showToast(err.message);
        }
      });
    });
  }

  // ---------------- TAB 9: IMPORT / PAPERS ----------------
  async function loadAndRenderDbHealth() {
    const container = $("import-db-health");
    if (!container || !window.RecallithmAnalytics || typeof window.RecallithmAnalytics.renderDbHealthCard !== "function") {
      return;
    }
    try {
      const stats = await api("/api/db-stats");
      state.dbStats = stats;
      window.RecallithmAnalytics.renderDbHealthCard(container, stats, {
        onExportBackup: () => {
          const link = document.createElement("a");
          link.href = "/api/backup/export";
          link.download = "";
          document.body.appendChild(link);
          link.click();
          link.remove();
          if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.track === "function") {
            window.RecallithmTelemetry.track("backup_exported", { source: "db_health_card" });
          }
        },
        onSyncNow: async () => {
          try {
            const res = await api("/api/db-sync", { method: "POST" });
            if (res.coachSnapshot) {
              state.coachSnapshot = res.coachSnapshot;
              renderCoachAnalytics();
            }
            await loadAndRenderDbHealth();
            const okLabel = res.integrity?.quick_check_ok ? "PRAGMA quick_check OK" : "check integrity";
            showToast(`SQLite re-synced · ${okLabel}`);
          } catch (err) {
            showToast(err.message);
          }
        },
        onRestoreBackup: async (filename) => {
          if (!filename) return;
          const confirmed = window.confirm(
            `Restore backup "${filename}"?\n\nA pre-restore safety snapshot of your current progress will be saved automatically first.`
          );
          if (!confirmed) return;
          try {
            const res = await api("/api/backup/restore", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ filename }),
            });
            await loadBootstrap();
            showToast(`Restored ${filename} (pre-restore snapshot: ${res.preRestoreFilename || "saved"})`, 3600);
          } catch (err) {
            showToast(err.message);
          }
        },
      });
    } catch (err) {
      container.innerHTML = `<article class="card"><p class="muted">Unable to load Study Coach DB stats: ${esc(err.message)}</p></article>`;
    }
  }

  function bindImportEvents() {
    let selectedPdf = null;
    const dropzone = $("pdf-dropzone");
    const pdfInput = $("pdf-file-input");

    dropzone?.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("drag-over");
    });
    dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
    dropzone?.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag-over");
      if (e.dataTransfer.files?.length) {
        selectedPdf = e.dataTransfer.files[0];
        if ($("pdf-upload-status")) $("pdf-upload-status").textContent = `Selected: ${selectedPdf.name}`;
      }
    });
    pdfInput?.addEventListener("change", () => {
      if (pdfInput.files?.length) {
        selectedPdf = pdfInput.files[0];
        if ($("pdf-upload-status")) $("pdf-upload-status").textContent = `Selected: ${selectedPdf.name}`;
      }
    });

    $("btn-upload-pdf")?.addEventListener("click", async () => {
      if (state.demoMode) {
        showToast("Exit demo mode to import PDFs into your local bank.");
        return;
      }
      const file = selectedPdf || pdfInput?.files?.[0];
      if (!file) {
        showToast("Select or drop a PDF file first.");
        return;
      }
      const fd = new FormData();
      fd.append("file", file);
      fd.append("section", $("pdf-section-select")?.value || "auto");
      fd.append("domain", $("pdf-domain-select")?.value || "auto");

      if ($("pdf-upload-status")) $("pdf-upload-status").textContent = "Ingesting PDF via local parser...";
      try {
        const res = await api("/api/import-pdf", { method: "POST", body: fd });
        if ($("pdf-upload-status")) $("pdf-upload-status").textContent = `Imported ${res.addedCount} questions from ${res.pdfFile}.`;
        showToast(`Added ${res.addedCount} questions from PDF`);
        await loadBootstrap();
      } catch (err) {
        if ($("pdf-upload-status")) $("pdf-upload-status").textContent = `Error: ${err.message}`;
      }
    });

    $("json-file-input")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if ($("json-paste-area")) $("json-paste-area").value = await file.text();
    });

    $("btn-import-json")?.addEventListener("click", async () => {
      if (state.demoMode) {
        showToast("Exit demo mode to import JSON packs into your local bank.");
        return;
      }
      const jsonText = ($("json-paste-area")?.value || "").trim();
      if (!jsonText) {
        showToast("Paste JSON or select a .json file first.");
        return;
      }
      try {
        const res = await api("/api/import-json", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonText }),
        });
        if ($("json-import-status")) {
          $("json-import-status").textContent = `Imported ${res.addedCount} questions (total imported: ${res.totalImported}).`;
        }
        showToast(`Imported ${res.addedCount} JSON questions`);
        await loadBootstrap();
      } catch (err) {
        if ($("json-import-status")) $("json-import-status").textContent = `Error: ${err.message}`;
      }
    });
  }

  // ---------------- CONNECTION RESILIENCE ----------------
  function bindConnectionEvents() {
    window.addEventListener("offline", () => {
      setConnectionStatus(
        true,
        "Browser is offline — local study continues; server saves will resume once reconnected."
      );
    });
    window.addEventListener("online", async () => {
      if (state.simOffline) return;
      try {
        await api("/api/health");
        setConnectionStatus(false);
        await flushOfflineOutbox(false);
        if (state.questions.length === 0) {
          await loadBootstrap();
          await updateCalculator();
        }
        showToast("Connection restored");
      } catch (err) {
        console.warn("[recallithm] Reconnect check failed:", err);
      }
    });
    $("hdr-offline-sim-btn")?.addEventListener("click", async () => {
      if (!state.simOffline) {
        setSimOffline(true);
        showToast("Simulated offline mode active — saves queued locally");
      } else {
        await reconnectAndFlushOutbox("Back online — synced pending changes");
      }
    });
    $("offline-retry-btn")?.addEventListener("click", async () => {
      await reconnectAndFlushOutbox("Reconnected to RECALLITHM server");
    });
    if (isAppOffline()) {
      setConnectionStatus(
        true,
        state.simOffline
          ? "Simulated offline mode active — saves are queued locally in IndexedDB."
          : "Browser is offline — local study continues; server saves will resume once reconnected."
      );
    }
  }

  // ---------------- GLOBAL COMMAND PALETTE (Ctrl+K / Cmd+K) ----------------
  let cmdPaletteItems = [];
  let cmdPaletteSelectedIdx = 0;

  async function navigateFromCommandPalette(tabId) {
    if (state.mock.active && tabId !== "mock" && tabId !== "practice") {
      showToast("Finish or exit the active Adaptive Mock before switching views.");
      return;
    }
    if (state.rush.active && tabId !== "rush" && tabId !== "practice") {
      showToast("Finish or exit the active Question Rush before switching views.");
      return;
    }
    if (state.drill.active && state.drill.mode === "cold_resolve" && tabId !== "practice") {
      await exitDrillRunner();
    }
    switchTab(tabId);
  }

  function buildCommandPaletteItems(rawQuery) {
    const query = String(rawQuery || "").trim().toLowerCase();
    const actions = [
      {
        kind: "Preset",
        title: "Launch FSRS Due Cold Re-Solve",
        sub: "Review due Miss Journal items via FSRS-6",
        keywords: "fsrs due cold resolve review",
        run: () => launchFsrsColdResolveFlow(),
      },
      {
        kind: "Preset",
        title: "Drill Hard Math (D4–D5)",
        sub: "Hard Math questions in live focus stream",
        keywords: "preset hard math m2 d4 d5",
        run: () => {
          clearBankFiltersToDefaults(null, { save: false });
          updateBankCriteria({ section: "Math", difficulty: "hard" }, { resetPage: true, save: true, render: false });
          switchTab("practice");
          syncPracticeLiveStream(true);
        },
      },
      {
        kind: "Preset",
        title: "Drill Hard Reading & Writing",
        sub: "Hard RW questions in live focus stream",
        keywords: "preset hard rw reading writing boundaries",
        run: () => {
          clearBankFiltersToDefaults(null, { save: false });
          updateBankCriteria({ section: "RW", difficulty: "hard" }, { resetPage: true, save: true, render: false });
          switchTab("practice");
          syncPracticeLiveStream(true);
        },
      },
      {
        kind: "Action",
        title: state.demoMode ? "Exit Demo Mode" : "Load Sample Data (Demo Mode)",
        sub: state.demoMode ? "Return cleanly to your local workspace" : "Inspect populated 3-week telemetry in memory",
        keywords: "demo sample data preview",
        run: () => (state.demoMode ? exitDemoMode() : enterDemoMode()),
      },
      { kind: "View", title: "Today", sub: "Calm start screen, next action & quick launches", keywords: "tab today home start", run: () => navigateFromCommandPalette("today") },
      { kind: "View", title: "Practice (Drill Stream)", sub: "Live single-question SAT stream with filters", keywords: "tab practice bank drill stream", run: () => navigateFromCommandPalette("bank") },
      { kind: "View", title: "Practice · Adaptive Mock", sub: "2-stage RW + Math simulated Bluebook exam", keywords: "tab adaptive mock exam", run: () => navigateFromCommandPalette("mock") },
      { kind: "View", title: "Practice · Question Rush", sub: "60s speed & accuracy sprint", keywords: "tab question rush speed", run: () => navigateFromCommandPalette("rush") },
      { kind: "View", title: "Review · Due Queue", sub: "FSRS-6 spaced repetition & Cold Re-Solve queue", keywords: "tab review fsrs due queue", run: () => { state.reviewSubMode = "due"; navigateFromCommandPalette("review"); } },
      { kind: "View", title: "Review · Miss Journal", sub: "Auto-captured misses & fixing rules", keywords: "tab miss journal autopsy", run: () => navigateFromCommandPalette("miss-journal") },
      { kind: "View", title: "Review · Vocab", sub: "Words-in-Context FSRS flashcards", keywords: "tab vocab flashcards", run: () => navigateFromCommandPalette("vocab") },
      { kind: "View", title: "Analytics", sub: "Readiness, 8-domain mastery, quadrants, FSRS & calculator", keywords: "tab analytics dashboard score calculator", run: () => navigateFromCommandPalette("analytics") },
      { kind: "Action", title: "Import Official CB PDF / JSON", sub: "Open BYOD local question importer", keywords: "import pdf json college board byod", run: () => openImportModal() },
      { kind: "Action", title: "Settings, Profile & Diagnostics", sub: "Exam date, target score, export & local telemetry", keywords: "settings profile export erase telemetry", run: () => openSettingsModal() },
    ];

    const matchedActions = query
      ? actions.filter((a) => `${a.title} ${a.sub} ${a.keywords}`.toLowerCase().includes(query))
      : actions;

    let qMatches = [];
    if (query.length >= 2) {
      const scored = [];
      for (const q of getAllSearchableQuestions()) {
        const idLower = String(q.id || "").toLowerCase();
        const cbLower = String(q.cb_qid || "").toLowerCase();
        const hay = `${idLower} ${cbLower} ${q.section} ${q.domain} ${q.skill} ${q.prompt || ""}`.toLowerCase();
        if (!hay.includes(query)) continue;
        let score = 1;
        if (idLower === query || cbLower === query) score = 100;
        else if (idLower.startsWith(query) || cbLower.startsWith(query)) score = 60;
        else if (idLower.includes(query) || cbLower.includes(query)) score = 40;
        scored.push({ q, score });
      }
      scored.sort((a, b) => b.score - a.score || String(a.q.id).localeCompare(String(b.q.id)));
      qMatches = scored.slice(0, 12).map(({ q }) => ({
        kind: "Question",
        title: `${q.id} · ${q.section} · ${q.domain}`,
        sub: `${q.skill || "General"} — ${String(q.prompt || q.passage || "Open in Focus Mode").slice(0, 90)}`,
        run: () => {
          if (state.mock.active) {
            showToast("Finish or exit the active Adaptive Mock before opening a single question.");
            return;
          }
          launchBluebookDrill([q], 0, { mode: "drill", label: q.id });
        },
      }));
    }

    return [...qMatches, ...matchedActions];
  }

  function executeCommandPaletteItem(item) {
    if (!item || typeof item.run !== "function") return;
    closeCommandPalette();
    item.run();
  }

  function renderCommandPaletteResults() {
    const listEl = $("cmd-palette-results");
    const inputEl = $("cmd-palette-input");
    if (!listEl) return;
    cmdPaletteItems = buildCommandPaletteItems(inputEl ? inputEl.value : "");
    if (cmdPaletteSelectedIdx >= cmdPaletteItems.length) {
      cmdPaletteSelectedIdx = Math.max(0, cmdPaletteItems.length - 1);
    }

    if (cmdPaletteItems.length === 0) {
      listEl.innerHTML = `<p class="muted" style="padding:12px;margin:0;font-size:0.86rem;">No matching tabs, presets, or question IDs.</p>`;
      return;
    }

    listEl.innerHTML = cmdPaletteItems
      .map((item, idx) => {
        const badgeCls =
          item.kind === "Question" ? "badge-indigo" : item.kind === "Preset" ? "badge-warn" : "badge-blue";
        return `
          <button
            type="button"
            class="cmd-palette-item ${idx === cmdPaletteSelectedIdx ? "active" : ""}"
            role="option"
            aria-selected="${idx === cmdPaletteSelectedIdx ? "true" : "false"}"
            data-cmd-idx="${idx}"
          >
            <div class="cmd-palette-item-main">
              <div class="cmd-palette-item-title">${esc(item.title)}</div>
              <div class="cmd-palette-item-sub">${esc(item.sub)}</div>
            </div>
            <span class="badge ${badgeCls}">${esc(item.kind)}</span>
          </button>
        `;
      })
      .join("");

    listEl.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.cmdIdx);
        executeCommandPaletteItem(cmdPaletteItems[idx]);
      });
    });

    const activeEl = listEl.querySelector(".cmd-palette-item.active");
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }

  function openCommandPalette() {
    const backdrop = $("cmd-palette-backdrop");
    const input = $("cmd-palette-input");
    if (!backdrop) return;
    closeAllToolsPopovers();
    closeDrillNavPopover();
    closeMockNavPopover();
    backdrop.classList.remove("hidden");
    cmdPaletteSelectedIdx = 0;
    if (input) {
      input.value = "";
      renderCommandPaletteResults();
      requestAnimationFrame(() => input.focus());
    } else {
      renderCommandPaletteResults();
    }
  }

  function closeCommandPalette() {
    $("cmd-palette-backdrop")?.classList.add("hidden");
  }

  function toggleCommandPalette() {
    const backdrop = $("cmd-palette-backdrop");
    if (!backdrop) return;
    if (backdrop.classList.contains("hidden")) openCommandPalette();
    else closeCommandPalette();
  }

  function bindCommandPaletteEvents() {
    $("hdr-cmd-btn")?.addEventListener("click", openCommandPalette);
    $("cmd-palette-close")?.addEventListener("click", closeCommandPalette);
    $("cmd-palette-backdrop")?.addEventListener("click", (e) => {
      if (e.target === $("cmd-palette-backdrop")) {
        closeCommandPalette();
      }
    });
    $("cmd-palette-input")?.addEventListener("input", () => {
      cmdPaletteSelectedIdx = 0;
      renderCommandPaletteResults();
    });
    $("cmd-palette-input")?.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (cmdPaletteItems.length > 0) {
          cmdPaletteSelectedIdx = (cmdPaletteSelectedIdx + 1) % cmdPaletteItems.length;
          renderCommandPaletteResults();
        }
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (cmdPaletteItems.length > 0) {
          cmdPaletteSelectedIdx = (cmdPaletteSelectedIdx - 1 + cmdPaletteItems.length) % cmdPaletteItems.length;
          renderCommandPaletteResults();
        }
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (cmdPaletteItems[cmdPaletteSelectedIdx]) {
          executeCommandPaletteItem(cmdPaletteItems[cmdPaletteSelectedIdx]);
        }
      }
    });
  }

  // ---------------- GLOBAL KEYBOARD SHORTCUTS & POPOVER DISMISS ----------------
  function bindGlobalShortcuts() {
    document.addEventListener("click", (e) => {
      if (e.target?.closest && e.target.closest("[data-lr-close]")) {
        setTimeout(syncLineReaderButtons, 0);
      }
      if (
        $("bb-nav-popover") &&
        !$("bb-nav-popover").contains(e.target) &&
        !$("bb-nav-pill")?.contains(e.target) &&
        !$("bb-bottom-nav-pill")?.contains(e.target)
      ) {
        closeDrillNavPopover();
      }
      if (
        $("mock-nav-popover") &&
        !$("mock-nav-popover").contains(e.target) &&
        !$("mock-nav-pill")?.contains(e.target) &&
        !$("mock-bottom-nav-pill")?.contains(e.target)
      ) {
        closeMockNavPopover();
      }
      ["bb", "mock", "rush"].forEach((prefix) => {
        const pop = $(`${prefix}-tools-popover`);
        const wrap = $(`${prefix}-tools-wrap`);
        if (pop && !pop.classList.contains("hidden") && wrap && !wrap.contains(e.target)) {
          pop.classList.add("hidden");
          $(`${prefix}-tools-btn`)?.setAttribute("aria-expanded", "false");
        }
      });
    });

    document.addEventListener("keydown", (e) => {
      if (document.querySelector(".op-lightbox-backdrop")) return;

      if ((e.ctrlKey || e.metaKey) && String(e.key || "").toLowerCase() === "k") {
        e.preventDefault();
        toggleCommandPalette();
        return;
      }

      const tag = (e.target?.tagName || "").toUpperCase();
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable;

      if (typing) {
        if (e.key === "Escape" && typeof e.target?.blur === "function") {
          e.preventDefault();
          e.target.blur();
          return;
        }
        if (e.key === "Enter" && e.target?.id === "bb-spr-input") {
          e.preventDefault();
          submitCurrentDrillQuestion();
          return;
        }
        if (e.key === "Enter" && e.target?.id === "rush-spr-input") {
          e.preventDefault();
          submitRushAnswer($("rush-spr-input")?.value?.trim() || "");
          return;
        }
        return;
      }

      if (e.key === "Escape") {
        closeCommandPalette();
        closeMissJournalModal();
        closeImportModal();
        closeSettingsModal();
        closeDrillNavPopover();
        closeMockNavPopover();
        closeAllToolsPopovers();
        $("desmos-drawer")?.classList.add("hidden");
        $("mock-calc-drawer")?.classList.add("hidden");
        $("rush-calc-drawer")?.classList.add("hidden");
        if (window.RecallithmTools && typeof window.RecallithmTools.isZenMode === "function" && window.RecallithmTools.isZenMode()) {
          toggleRunnerZenMode();
        }
        requestAnimationFrame(syncLineReaderButtons);
        return;
      }

      if (
        !$("mj-modal").classList.contains("hidden") ||
        ($("import-modal") && !$("import-modal").classList.contains("hidden")) ||
        ($("settings-modal") && !$("settings-modal").classList.contains("hidden")) ||
        ($("cmd-palette-backdrop") && !$("cmd-palette-backdrop").classList.contains("hidden")) ||
        Boolean(document.querySelector(".shortcuts-modal-backdrop:not(.hidden)"))
      ) {
        return;
      }

      const keyUpper = e.key.toUpperCase();
      const letterMap = { "1": "A", "2": "B", "3": "C", "4": "D", A: "A", B: "B", C: "C", D: "D" };
      const shiftElimMap = {
        KeyA: "A",
        KeyB: "B",
        KeyC: "C",
        KeyD: "D",
        Digit1: "A",
        Digit2: "B",
        Digit3: "C",
        Digit4: "D",
        "!": "A",
        "@": "B",
        "#": "C",
        $: "D",
      };

      // 1. Drill / Cold Re-Solve Runner Shortcuts
      if (state.drill.active && state.activeTab === "practice" && state.practiceSubMode === "drill") {
        const d = state.drill;
        const q = d.items[d.index];
        if (!q) return;

        if (keyUpper === "G") {
          e.preventDefault();
          toggleDrillNavPopover();
          return;
        }
        if (keyUpper === "E") {
          e.preventDefault();
          toggleDrillEliminatorMode();
          return;
        }
        if (keyUpper === "L") {
          e.preventDefault();
          toggleRunnerLineReader($("bb-passage-pane"));
          return;
        }
        if (keyUpper === "F") {
          e.preventDefault();
          toggleRunnerZenMode();
          return;
        }
        if (keyUpper === "D") {
          e.preventDefault();
          toggleDrawerTab("bb", "desmos");
          return;
        }
        if (keyUpper === "R") {
          e.preventDefault();
          toggleDrawerTab("bb", "ref");
          return;
        }
        if (keyUpper === "H") {
          e.preventDefault();
          syncHideClockState(!d.clockHidden);
          return;
        }
        if (keyUpper === "X") {
          e.preventDefault();
          toggleDrillClauseXray();
          return;
        }
        if (
          d.mode === "cold_resolve" &&
          d.submitted[q.id] &&
          !d.fsrsRated[q.id] &&
          d.coldEntryByQid[q.id] &&
          ["1", "2", "3", "4"].includes(e.key)
        ) {
          e.preventDefault();
          rateColdResolveQuestion(q, Number(e.key));
          return;
        }
        if (e.shiftKey && q.type !== "spr" && !d.submitted[q.id]) {
          const elimLetter = shiftElimMap[e.code] || shiftElimMap[e.key] || letterMap[keyUpper];
          if (elimLetter) {
            e.preventDefault();
            toggleDrillChoiceElimination(q, elimLetter);
            return;
          }
        }
        if (letterMap[keyUpper] && q.type !== "spr" && !d.submitted[q.id]) {
          e.preventDefault();
          selectDrillAnswer(q, letterMap[keyUpper]);
          return;
        }
        if (keyUpper === "J" && d.submitted[q.id]) {
          e.preventDefault();
          const editor = $("auto-rule-editor");
          const ruleInput = $("auto-rule-input");
          if (editor && ruleInput && $("bb-auto-miss-strip") && !$("bb-auto-miss-strip").classList.contains("hidden")) {
            editor.classList.remove("hidden");
            requestAnimationFrame(() => {
              ruleInput.focus();
              ruleInput.select();
            });
          } else {
            $("bb-log-mj-btn")?.click();
          }
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          if (!d.submitted[q.id]) {
            submitCurrentDrillQuestion();
          } else if (d.index < d.items.length - 1) {
            maybeAutoRateColdResolve(q);
            commitCurrentQTime();
            d.index += 1;
            d.antiRushConfirmedId = null;
            d.qStartMs = Date.now();
            renderDrillQuestion();
          }
          return;
        }
        if (e.key === "ArrowRight" && d.index < d.items.length - 1) {
          e.preventDefault();
          maybeAutoRateColdResolve(q);
          commitCurrentQTime();
          d.index += 1;
          d.antiRushConfirmedId = null;
          d.qStartMs = Date.now();
          renderDrillQuestion();
          return;
        }
        if (e.key === "ArrowLeft" && d.index > 0) {
          e.preventDefault();
          commitCurrentQTime();
          d.index -= 1;
          d.antiRushConfirmedId = null;
          d.qStartMs = Date.now();
          renderDrillQuestion();
          return;
        }
        if (keyUpper === "M") {
          e.preventDefault();
          $("bb-mark-btn").click();
          return;
        }
        if (keyUpper === "U") {
          e.preventDefault();
          $("bb-uncertain-btn")?.click();
          return;
        }
        if (keyUpper === "N") {
          e.preventDefault();
          $("bb-note-btn")?.click();
          return;
        }
      }

      // 2. Adaptive Mock Shortcuts
      if (state.mock.active && state.activeTab === "practice" && state.practiceSubMode === "mock" && state.mock.stage !== "BREAK") {
        const m = state.mock;
        const q = m.items[m.index];
        if (!q) return;

        if (keyUpper === "F") {
          e.preventDefault();
          toggleRunnerZenMode();
          return;
        }
        if (keyUpper === "D") {
          e.preventDefault();
          toggleDrawerTab("mock", "desmos");
          return;
        }
        if (keyUpper === "R") {
          e.preventDefault();
          toggleDrawerTab("mock", "ref");
          return;
        }
        if (keyUpper === "H") {
          e.preventDefault();
          syncHideClockState(!m.clockHidden);
          return;
        }
        if (m.inReview) return;

        if (keyUpper === "G") {
          e.preventDefault();
          toggleMockNavPopover();
          return;
        }
        if (keyUpper === "E") {
          e.preventDefault();
          toggleMockEliminatorMode();
          return;
        }
        if (keyUpper === "L") {
          e.preventDefault();
          toggleRunnerLineReader($("mock-passage-pane"));
          return;
        }
        if (letterMap[keyUpper] && q.type !== "spr") {
          e.preventDefault();
          selectMockAnswer(q, letterMap[keyUpper]);
          return;
        }
        if (e.key === "ArrowRight" && m.index < m.items.length - 1) {
          e.preventDefault();
          recordMockQTime();
          m.index += 1;
          m.qStartMs = Date.now();
          renderMockQuestion();
          return;
        }
        if (e.key === "ArrowLeft" && m.index > 0) {
          e.preventDefault();
          recordMockQTime();
          m.index -= 1;
          m.qStartMs = Date.now();
          renderMockQuestion();
          return;
        }
        if (keyUpper === "M") {
          e.preventDefault();
          $("mock-mark-btn").click();
          return;
        }
        if (keyUpper === "U") {
          e.preventDefault();
          $("mock-uncertain-btn")?.click();
          return;
        }
        if (keyUpper === "N") {
          e.preventDefault();
          $("mock-note-btn")?.click();
          return;
        }
      }

      // 3. Question Rush Shortcuts
      if (state.rush.active && state.activeTab === "practice" && state.practiceSubMode === "rush") {
        const q = state.rush.currentQ;
        if (keyUpper === "L") {
          e.preventDefault();
          toggleRunnerLineReader($("rush-passage-pane"));
          return;
        }
        if (keyUpper === "F") {
          e.preventDefault();
          toggleRunnerZenMode();
          return;
        }
        if (keyUpper === "D") {
          e.preventDefault();
          toggleDrawerTab("rush", "desmos");
          return;
        }
        if (keyUpper === "R") {
          e.preventDefault();
          toggleDrawerTab("rush", "ref");
          return;
        }
        if (keyUpper === "H") {
          e.preventDefault();
          syncHideClockState(!state.rush.clockHidden);
          return;
        }
        if (q && q.type !== "spr" && letterMap[keyUpper]) {
          e.preventDefault();
          submitRushAnswer(letterMap[keyUpper]);
          return;
        }
      }

      // 4. Vocab Builder Spacebar Reveal & 1-4 Rating
      if (state.activeTab === "review" && state.reviewSubMode === "vocab") {
        if (e.key === " ") {
          if (!state.vocabSession.revealed) {
            e.preventDefault();
            state.vocabSession.revealed = true;
            renderVocabTab();
          }
          return;
        }
        if (state.vocabSession.revealed && ["1", "2", "3", "4"].includes(e.key)) {
          e.preventDefault();
          rateVocabCard(Number(e.key));
        }
      }
    });
  }

  // ---------------- INIT ----------------
  async function init() {
    initTheme();
    if (window.RecallithmTelemetry && typeof window.RecallithmTelemetry.init === "function") {
      window.RecallithmTelemetry.init();
    }
    try {
      state.simOffline = localStorage.getItem(SIM_OFFLINE_KEY) === "1";
    } catch {
      state.simOffline = false;
    }
    syncOfflineSimButton();
    if (window.RecallithmOfflineDb) {
      try {
        await window.RecallithmOfflineDb.init();
      } catch (err) { console.warn("[recallithm] Recoverable storage/cache error:", err); }
      if (typeof window.RecallithmOfflineDb.registerServiceWorker === "function") {
        window.RecallithmOfflineDb.registerServiceWorker().catch(() => {});
      }
    }
    if (window.RecallithmTools && typeof window.RecallithmTools.initLightbox === "function") {
      window.RecallithmTools.initLightbox();
    }
    initDrawerToolContents();
    initDraggableRunnerDrawers();
    syncFontScaleUI();
    syncPaperDimUI();
    if (window.RecallithmTools && typeof window.RecallithmTools.getSavedHideClock === "function") {
      syncHideClockState(window.RecallithmTools.getSavedHideClock());
    }
    if (window.RecallithmTools && typeof window.RecallithmTools.getSavedClauseXray === "function") {
      state.drill.clauseXray = window.RecallithmTools.getSavedClauseXray();
    }
    if (window.RecallithmTools && typeof window.RecallithmTools.getSavedAntiRushGuard === "function") {
      state.drill.antiRushGuard = window.RecallithmTools.getSavedAntiRushGuard();
    }
    syncDrillStudyGuardsUI();
    document.addEventListener("fullscreenchange", syncZenButtons);

    bindConnectionEvents();
    bindTabs();
    bindDashboardEvents();
    bindBankAndDrillEvents();
    const bfApi = getBankFiltersApi();
    const savedBank = bfApi && typeof bfApi.loadLastBankFilters === "function" ? bfApi.loadLastBankFilters() : null;
    state.bankCriteria = savedBank
      ? normalizeBankCriteria(savedBank)
      : normalizeBankCriteria({ sources: [], drillCount: "all" });
    state._bankFiltersHydrated = true;
    syncBankControlsFromCriteria();
    renderCustomPresets();
    bindMockEvents();
    bindRushEvents();
    bindMissJournalEvents();
    bindVocabEvents();
    bindImportEvents();
    bindCommandPaletteEvents();
    bindGlobalShortcuts();
    document.querySelectorAll('[data-launch-desmos="1"]').forEach((btn) => {
      btn.addEventListener("click", launchDesmosCompanionWindow);
    });
    $("bb-shortcuts-btn")?.addEventListener("click", () => {
      window.RecallithmTools?.toggleShortcutsModal?.(true);
    });
    window.addEventListener("recallithm:spoiler-settings-updated", () => {
      if (!state.demoMode) void loadBootstrap();
    });
    window.addEventListener("recallithm:byod-imported", () => {
      if (!state.demoMode) void loadBootstrap();
    });

    try {
      await loadBootstrap();
      await updateCalculator();
      if (!isAppOffline()) {
        flushOfflineOutbox(true).catch(() => {});
      }
    } catch (err) {
      showToast(`Startup error: ${err.message}`, 4000);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    void init();
  }
})();
