(() => {
  "use strict";

  const CUSTOM_PRESETS_KEY = "recallithm_bank_custom_presets_v1";
  const LAST_FILTERS_KEY = "recallithm_bank_last_filters_v1";

  const VALID_SECTIONS = new Set(["all", "RW", "Math"]);
  const VALID_DIFFICULTIES = new Set(["all", "easy", "medium", "hard"]);
  const VALID_TYPES = new Set(["all", "mcq", "spr"]);
  const VALID_SKILL_TIERS = new Set(["all", "weak", "untested"]);
  const VALID_SORT_MODES = new Set([
    "default",
    "shuffle",
    "weakness_first",
    "hardest_first",
    "easiest_first",
    "slowest_first",
  ]);

  const SOURCE_LABELS = {
    official_cb: "Official CB",
    arif_calibrated_clone: "ARIF Clones",
    practice5_missed: "PT5 Missed",
    practice6_missed: "PT6 Missed",
    practice4_missed: "PT4 Missed",
    rich_media_fixture: "Rich Media Fixture",
    imported: "User Imported",
    official_and_clones: "Official CB + Clones",
  };

  const SORT_LABELS = {
    default: "Default",
    shuffle: "Shuffle",
    weakness_first: "Weakness First",
    hardest_first: "Hardest First",
    easiest_first: "Easiest First",
    slowest_first: "Slowest First",
  };

  const BOOLEAN_FLAGS = [
    ["challenge", "Challenge Only"],
    ["marked", "Marked for Review"],
    ["incorrect", "Incorrect Only"],
    ["correctOnly", "Correct Only"],
    ["unanswered", "Unanswered Only"],
    ["timeTrap", "Time Trap"],
    ["inMj", "In Miss Journal"],
    ["fsrsDue", "FSRS Due"],
    ["hasGraphics", "Has Graphics"],
  ];

  function clampDiff(val, fallback) {
    if (val === undefined || val === null || val === "") return fallback;
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(5, Math.max(1, Math.round(n)));
  }

  function normalizeStringList(arrVal, singleFallback) {
    let rawList = [];
    if (Array.isArray(arrVal)) {
      rawList = arrVal;
    } else if (typeof arrVal === "string" && arrVal.trim() !== "") {
      rawList = [arrVal];
    } else if (typeof singleFallback === "string" && singleFallback.trim() !== "") {
      rawList = [singleFallback];
    }
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      const clean = String(item ?? "").trim();
      if (!clean || clean === "all") continue;
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }

  function normalizeSources(sourcesVal, singleSourceVal) {
    const rawList = Array.isArray(sourcesVal)
      ? sourcesVal
      : typeof sourcesVal === "string" && sourcesVal.trim() !== ""
      ? [sourcesVal]
      : typeof singleSourceVal === "string" && singleSourceVal.trim() !== ""
      ? [singleSourceVal]
      : [];

    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      const clean = String(item ?? "").trim();
      if (!clean) continue;
      if (clean === "all") return [];
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }

  function normalizeDiffLevels(val) {
    if (!Array.isArray(val)) return [];
    const seen = new Set();
    for (const item of val) {
      if (item === undefined || item === null || item === "") continue;
      const n = Number(item);
      if (!Number.isFinite(n)) continue;
      const clamped = Math.min(5, Math.max(1, Math.round(n)));
      seen.add(clamped);
    }
    return Array.from(seen).sort((a, b) => a - b);
  }

  function normalizeSection(val) {
    const s = String(val ?? "").trim();
    if (!s || s.toLowerCase() === "all") return "all";
    if (s.toUpperCase() === "RW") return "RW";
    if (s.toLowerCase() === "math") return "Math";
    return VALID_SECTIONS.has(s) ? s : "all";
  }

  function normalizeEnum(val, validSet, fallback) {
    const s = String(val ?? "").trim().toLowerCase();
    return validSet.has(s) ? s : fallback;
  }

  function normalizeDrillCount(val) {
    if (val === "all" || String(val ?? "").trim().toLowerCase() === "all") {
      return "all";
    }
    if (val === undefined || val === null || val === "") {
      return 15;
    }
    const n = Math.floor(Number(val));
    if (Number.isFinite(n) && n > 0) {
      return n;
    }
    return 15;
  }

  /**
   * Normalizes raw bank filter criteria into canonical defaults and invariants.
   */
  function normalizeCriteria(raw) {
    const src = raw && typeof raw === "object" ? raw : {};

    let diffMin = clampDiff(src.diffMin, 1);
    let diffMax = clampDiff(src.diffMax, 5);
    if (diffMin > diffMax) {
      const tmp = diffMin;
      diffMin = diffMax;
      diffMax = tmp;
    }

    const prereqRaw = String(src.prereq ?? "").trim();

    return {
      diffMin,
      diffMax,
      diffLevels: normalizeDiffLevels(src.diffLevels),
      sources: normalizeSources(src.sources, src.source),
      section: normalizeSection(src.section),
      domains: normalizeStringList(src.domains, src.domain),
      skills: normalizeStringList(src.skills, src.skill),
      cognitiveLevels: normalizeStringList(src.cognitiveLevels, src.cognitiveLevel),
      difficulty: normalizeEnum(src.difficulty, VALID_DIFFICULTIES, "all"),
      prereq: prereqRaw && prereqRaw !== "all" ? prereqRaw : "all",
      type: normalizeEnum(src.type, VALID_TYPES, "all"),
      skillTier: normalizeEnum(src.skillTier, VALID_SKILL_TIERS, "all"),
      search: String(src.search ?? "").trim(),
      challenge: Boolean(src.challenge),
      marked: Boolean(src.marked),
      incorrect: Boolean(src.incorrect),
      correctOnly: Boolean(src.correctOnly),
      unanswered: Boolean(src.unanswered),
      timeTrap: Boolean(src.timeTrap),
      inMj: Boolean(src.inMj),
      fsrsDue: Boolean(src.fsrsDue),
      hasGraphics: Boolean(src.hasGraphics),
      sortMode: normalizeEnum(src.sortMode, VALID_SORT_MODES, "default"),
      drillCount: normalizeDrillCount(src.drillCount),
    };
  }

  function defaultNormalizeSkillName(raw) {
    return String(raw ?? "")
      .replace(/\s*\(PT\d+-[^)]+\)\s*$/i, "")
      .trim();
  }

  function defaultGetFacets(q) {
    if (!q || typeof q !== "object") {
      return { difficulty_1_5: 3, cognitive_level: "apply", prerequisites: [] };
    }
    const diffFallback = q.difficulty === "hard" ? (q.challenge ? 5 : 4) : q.difficulty === "easy" ? 2 : 3;
    const rawDiff = q.difficulty_1_5 ?? q.facets?.difficulty_1_5 ?? diffFallback;
    const diffNum = Number.isFinite(Number(rawDiff)) ? Number(rawDiff) : diffFallback;
    const cog = String(q.cognitive_level ?? q.facets?.cognitive_level ?? "apply");
    const prereqs = Array.isArray(q.prerequisite_concepts)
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
    };
  }

  function toSet(val) {
    if (val instanceof Set) return val;
    if (Array.isArray(val)) return new Set(val);
    return new Set();
  }

  function toMap(val) {
    if (val instanceof Map) return val;
    if (val && typeof val === "object") return new Map(Object.entries(val));
    return new Map();
  }

  function resolveCtx(ctx) {
    const c = ctx && typeof ctx === "object" ? ctx : {};
    return {
      getFacets: typeof c.getFacets === "function" ? c.getFacets : defaultGetFacets,
      markedSet: toSet(c.markedSet),
      latestByQ: toMap(c.latestByQ),
      skillStatusMap: toMap(c.skillStatusMap),
      mjQidSet: toSet(c.mjQidSet),
      fsrsDueQidSet: toSet(c.fsrsDueQidSet),
      normalizeSkillName:
        typeof c.normalizeSkillName === "function" ? c.normalizeSkillName : defaultNormalizeSkillName,
      isQuestionDue: typeof c.isQuestionDue === "function" ? c.isQuestionDue : null,
    };
  }

  function matchesSingleSource(q, srcVal) {
    if (!srcVal || srcVal === "all") return true;
    if (srcVal === "official_and_clones") {
      return q.source === "official_cb" || q.source === "arif_calibrated_clone";
    }
    if (srcVal === "imported") {
      return (
        q.source === "imported" ||
        q.source === "user_imported" ||
        String(q.id || "").startsWith("IMP-")
      );
    }
    return q.source === srcVal;
  }

  function isQInSet(q, qidSet) {
    if (qidSet.has(q.id)) return true;
    if (q.cb_qid !== undefined && q.cb_qid !== null && q.cb_qid !== "") {
      const cb = String(q.cb_qid);
      if (qidSet.has(cb) || qidSet.has("CB-" + cb)) return true;
    }
    return false;
  }

  function isQFsrsDue(q, resolvedCtx) {
    if (resolvedCtx.isQuestionDue && resolvedCtx.isQuestionDue(q)) return true;
    return isQInSet(q, resolvedCtx.fsrsDueQidSet);
  }

  function getTargetSec(q) {
    const t = Number(q?.target_sec);
    if (Number.isFinite(t) && t > 0) return t;
    return q?.section === "RW" ? 71 : 95;
  }

  function getSkillStatus(q, resolvedCtx) {
    const normSkill = resolvedCtx.normalizeSkillName(q.skill);
    return (
      resolvedCtx.skillStatusMap.get(`${q.domain}::${normSkill}`) ||
      resolvedCtx.skillStatusMap.get(normSkill) ||
      "untested"
    );
  }

  /**
   * Filters a question pool according to normalized criteria and study context.
   */
  function filterQuestions(pool, rawCriteria, ctx) {
    const list = Array.isArray(pool) ? pool : [];
    const c = normalizeCriteria(rawCriteria);
    const rc = resolveCtx(ctx);
    const searchTokens = c.search ? c.search.toLowerCase().split(/\s+/).filter(Boolean) : [];

    return list.filter((q) => {
      if (!q || q.spoiler_safe === false) return false;

      if (c.sources.length > 0 && !c.sources.some((s) => matchesSingleSource(q, s))) {
        return false;
      }

      if (c.section !== "all" && q.section !== c.section) return false;
      if (c.domains.length > 0 && !c.domains.includes(q.domain)) return false;

      if (c.skills.length > 0) {
        const qNorm = rc.normalizeSkillName(q.skill);
        const matchedSkill = c.skills.some(
          (sk) => sk === q.skill || rc.normalizeSkillName(sk) === qNorm
        );
        if (!matchedSkill) return false;
      }

      if (c.difficulty !== "all" && q.difficulty !== c.difficulty) return false;
      if (c.type !== "all" && q.type !== c.type) return false;

      const facets = rc.getFacets(q) || defaultGetFacets(q);
      const dVal = Number(facets.difficulty_1_5 ?? q.difficulty_1_5 ?? 3);
      if (c.diffLevels.length > 0) {
        if (!c.diffLevels.includes(dVal)) return false;
      } else if (c.diffMin > 1 || c.diffMax < 5) {
        if (!Number.isFinite(dVal) || dVal < c.diffMin || dVal > c.diffMax) return false;
      }

      if (c.cognitiveLevels.length > 0 && !c.cognitiveLevels.includes(facets.cognitive_level)) {
        return false;
      }

      if (c.prereq !== "all") {
        const prereqs = Array.isArray(facets.prerequisites)
          ? facets.prerequisites
          : Array.isArray(facets.prerequisite_concepts)
          ? facets.prerequisite_concepts
          : [];
        if (!prereqs.includes(c.prereq)) return false;
      }

      if (c.skillTier !== "all") {
        if (getSkillStatus(q, rc) !== c.skillTier) return false;
      }

      if (c.challenge && !q.challenge) return false;
      if (c.marked && !rc.markedSet.has(q.id)) return false;

      const last = rc.latestByQ.get(q.id);
      if (c.incorrect && (!last || last.correct)) return false;
      if (c.correctOnly && (!last || !last.correct)) return false;
      if (c.unanswered && last) return false;

      if (c.timeTrap) {
        const target = getTargetSec(q);
        if (!last || !(Number(last.timeSec) > target)) return false;
      }

      if (c.inMj && !isQInSet(q, rc.mjQidSet)) return false;
      if (c.fsrsDue && !isQFsrsDue(q, rc)) return false;

      if (c.hasGraphics && !Boolean(q.has_graphics || q.render_mode === "pdf_image" || q.image_url)) {
        return false;
      }

      if (searchTokens.length > 0) {
        const hay = `${q.id || ""} ${q.cb_qid || ""} ${q.domain || ""} ${q.skill || ""} ${q.prompt || ""} ${q.passage || ""}`.toLowerCase();
        for (const tok of searchTokens) {
          if (!hay.includes(tok)) return false;
        }
      }

      return true;
    });
  }

  function makeMulberry32(seed) {
    let t = seed >>> 0;
    return () => {
      t += 0x6d2b79f5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  function computeWeaknessScore(q, rc) {
    let score = 0;
    if (isQFsrsDue(q, rc)) score += 1000;
    if (isQInSet(q, rc.mjQidSet)) score += 500;

    const last = rc.latestByQ.get(q.id);
    if (last && !last.correct) score += 300;
    if (!last) score += 50;

    const st = getSkillStatus(q, rc);
    if (st === "weak" || st === "untested") score += 200;

    if (last && Number(last.timeSec) > getTargetSec(q)) score += 120;

    const facets = rc.getFacets(q) || defaultGetFacets(q);
    const dVal = Number(facets.difficulty_1_5 ?? q.difficulty_1_5 ?? 3);
    score += (Number.isFinite(dVal) ? dVal : 3) * 15;

    return score;
  }

  /**
   * Sorts a filtered list using the requested sortMode and slices to drillCount.
   */
  function sortAndSampleQuestions(list, sortMode, drillCount, ctx, seed) {
    const arr = Array.isArray(list) ? list.slice() : [];
    const mode = normalizeEnum(sortMode, VALID_SORT_MODES, "default");
    const rc = resolveCtx(ctx);

    if (mode === "shuffle") {
      const rng = typeof seed === "number" && Number.isFinite(seed) ? makeMulberry32(seed) : Math.random;
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
    } else if (mode === "weakness_first") {
      arr.sort((a, b) => computeWeaknessScore(b, rc) - computeWeaknessScore(a, rc));
    } else if (mode === "hardest_first") {
      arr.sort((a, b) => {
        const da = Number((rc.getFacets(a) || defaultGetFacets(a)).difficulty_1_5 ?? 3);
        const db = Number((rc.getFacets(b) || defaultGetFacets(b)).difficulty_1_5 ?? 3);
        if (db !== da) return db - da;
        return (b.challenge ? 1 : 0) - (a.challenge ? 1 : 0);
      });
    } else if (mode === "easiest_first") {
      arr.sort((a, b) => {
        const da = Number((rc.getFacets(a) || defaultGetFacets(a)).difficulty_1_5 ?? 3);
        const db = Number((rc.getFacets(b) || defaultGetFacets(b)).difficulty_1_5 ?? 3);
        if (da !== db) return da - db;
        return (a.challenge ? 1 : 0) - (b.challenge ? 1 : 0);
      });
    } else if (mode === "slowest_first") {
      const paceRatio = (q) => {
        const last = rc.latestByQ.get(q.id);
        if (!last) return -1;
        return Number(last.timeSec || 0) / getTargetSec(q);
      };
      arr.sort((a, b) => paceRatio(b) - paceRatio(a));
    }

    if (drillCount === "all" || drillCount === undefined || drillCount === null || drillCount === "") {
      return arr;
    }
    const n = Math.floor(Number(drillCount));
    if (Number.isFinite(n) && n > 0) {
      return arr.slice(0, n);
    }
    return arr;
  }

  /**
   * Builds ordered removable active-filter chips for every non-default filter.
   */
  function buildActiveFilterChips(criteria) {
    const c = normalizeCriteria(criteria);
    const chips = [];

    for (const s of c.sources) {
      chips.push({
        key: `source:${s}`,
        label: `Source: ${SOURCE_LABELS[s] || s}`,
        removePatch: { sources: c.sources.filter((x) => x !== s) },
      });
    }

    if (c.section !== "all") {
      chips.push({
        key: "section",
        label: `Section: ${c.section}`,
        removePatch: { section: "all" },
      });
    }

    for (const d of c.domains) {
      chips.push({
        key: `domain:${d}`,
        label: `Domain: ${d}`,
        removePatch: { domains: c.domains.filter((x) => x !== d) },
      });
    }

    for (const sk of c.skills) {
      chips.push({
        key: `skill:${sk}`,
        label: `Skill: ${sk}`,
        removePatch: { skills: c.skills.filter((x) => x !== sk) },
      });
    }

    if (c.difficulty !== "all") {
      chips.push({
        key: "difficulty",
        label: `Difficulty: ${c.difficulty}`,
        removePatch: { difficulty: "all" },
      });
    }

    if (c.diffLevels.length > 0) {
      chips.push({
        key: "diffLevels",
        label: `Levels: ${c.diffLevels.map((n) => `D${n}`).join(", ")}`,
        removePatch: { diffLevels: [] },
      });
    } else if (c.diffMin !== 1 || c.diffMax !== 5) {
      chips.push({
        key: "diffRange",
        label: c.diffMin === c.diffMax ? `Difficulty: D${c.diffMin}` : `Difficulty: D${c.diffMin}–D${c.diffMax}`,
        removePatch: { diffMin: 1, diffMax: 5 },
      });
    }

    for (const cog of c.cognitiveLevels) {
      chips.push({
        key: `cognitiveLevel:${cog}`,
        label: `Cognitive: ${cog}`,
        removePatch: { cognitiveLevels: c.cognitiveLevels.filter((x) => x !== cog) },
      });
    }

    if (c.prereq !== "all") {
      chips.push({
        key: "prereq",
        label: `Prereq: ${c.prereq}`,
        removePatch: { prereq: "all" },
      });
    }

    if (c.type !== "all") {
      chips.push({
        key: "type",
        label: `Type: ${c.type.toUpperCase()}`,
        removePatch: { type: "all" },
      });
    }

    if (c.skillTier !== "all") {
      chips.push({
        key: "skillTier",
        label: `Skill Tier: ${c.skillTier}`,
        removePatch: { skillTier: "all" },
      });
    }

    if (c.search) {
      chips.push({
        key: "search",
        label: `Search: "${c.search}"`,
        removePatch: { search: "" },
      });
    }

    for (const [flag, label] of BOOLEAN_FLAGS) {
      if (c[flag]) {
        chips.push({
          key: flag,
          label,
          removePatch: { [flag]: false },
        });
      }
    }

    if (c.sortMode !== "default") {
      chips.push({
        key: "sortMode",
        label: `Sort: ${SORT_LABELS[c.sortMode] || c.sortMode}`,
        removePatch: { sortMode: "default" },
      });
    }

    return chips;
  }

  function getStorage() {
    try {
      if (typeof globalThis !== "undefined" && globalThis.localStorage) {
        return globalThis.localStorage;
      }
      if (typeof window !== "undefined" && window.localStorage) {
        return window.localStorage;
      }
    } catch {
      return null;
    }
    return null;
  }

  function loadCustomPresets() {
    const storage = getStorage();
    if (!storage) return [];
    try {
      const raw = storage.getItem(CUSTOM_PRESETS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((p) => p && typeof p === "object" && p.id && p.name)
        .map((p) => ({
          id: String(p.id),
          name: String(p.name),
          criteria: normalizeCriteria(p.criteria),
          createdAt: p.createdAt || null,
        }));
    } catch {
      return [];
    }
  }

  function saveCustomPreset(name, criteria) {
    const cleanName = String(name ?? "").trim() || "Custom Preset";
    const norm = normalizeCriteria(criteria);
    const preset = {
      id: `preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      criteria: norm,
      createdAt: new Date().toISOString(),
    };
    const existing = loadCustomPresets();
    const next = [...existing, preset];
    const storage = getStorage();
    if (storage) {
      try {
        storage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next));
      } catch (err) {
        console.warn("[recallithm:bank_filters] Storage write failed:", err);
      }
    }
    return preset;
  }

  function deleteCustomPreset(id) {
    const targetId = String(id ?? "");
    const existing = loadCustomPresets();
    const next = existing.filter((p) => String(p.id) !== targetId);
    const storage = getStorage();
    if (storage) {
      try {
        storage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next));
      } catch (err) {
        console.warn("[recallithm:bank_filters] Storage write failed:", err);
      }
    }
    return next;
  }

  function saveLastBankFilters(criteria) {
    const norm = normalizeCriteria(criteria);
    const storage = getStorage();
    if (storage) {
      try {
        storage.setItem(LAST_FILTERS_KEY, JSON.stringify(norm));
      } catch (err) {
        console.warn("[recallithm:bank_filters] Storage write failed:", err);
      }
    }
    return norm;
  }

  function loadLastBankFilters() {
    const storage = getStorage();
    if (!storage) return null;
    try {
      const raw = storage.getItem(LAST_FILTERS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return normalizeCriteria(parsed);
    } catch {
      return null;
    }
  }

  const api = {
    CUSTOM_PRESETS_KEY,
    LAST_FILTERS_KEY,
    normalizeCriteria,
    filterQuestions,
    sortAndSampleQuestions,
    buildActiveFilterChips,
    loadCustomPresets,
    saveCustomPreset,
    deleteCustomPreset,
    saveLastBankFilters,
    loadLastBankFilters,
  };

  if (typeof window !== "undefined") {
    window.RecallithmBankFilters = api;
  }
  if (typeof globalThis !== "undefined") {
    globalThis.RecallithmBankFilters = api;
  }
})();
