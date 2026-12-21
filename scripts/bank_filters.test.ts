import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "../app/public/bank_filters.js";

const api = (globalThis as Record<string, unknown>).RecallithmBankFilters as {
  CUSTOM_PRESETS_KEY: string;
  LAST_FILTERS_KEY: string;
  normalizeCriteria: (raw?: Record<string, unknown>) => Record<string, unknown>;
  filterQuestions: (
    pool: Array<Record<string, unknown>>,
    rawCriteria?: Record<string, unknown>,
    ctx?: Record<string, unknown>
  ) => Array<Record<string, unknown>>;
  sortAndSampleQuestions: (
    list: Array<Record<string, unknown>>,
    sortMode?: string,
    drillCount?: number | "all",
    ctx?: Record<string, unknown>,
    seed?: number
  ) => Array<Record<string, unknown>>;
  buildActiveFilterChips: (
    criteria?: Record<string, unknown>
  ) => Array<{ key: string; label: string; removePatch: Record<string, unknown> }>;
  loadCustomPresets: () => Array<{
    id: string;
    name: string;
    criteria: Record<string, unknown>;
    createdAt: string | null;
  }>;
  saveCustomPreset: (
    name: string,
    criteria?: Record<string, unknown>
  ) => { id: string; name: string; criteria: Record<string, unknown>; createdAt: string };
  deleteCustomPreset: (id: string) => Array<Record<string, unknown>>;
  saveLastBankFilters: (criteria?: Record<string, unknown>) => Record<string, unknown>;
  loadLastBankFilters: () => Record<string, unknown> | null;
};

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, val: string) {
      store.set(key, String(val));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

const SAMPLE_POOL = [
  {
    id: "CB-101",
    cb_qid: "101",
    source: "official_cb",
    section: "Math",
    domain: "Algebra",
    skill: "Linear equations in one variable",
    difficulty: "easy",
    difficulty_1_5: 1,
    cognitive_level: "remember",
    prerequisite_concepts: ["linear_balance"],
    type: "mcq",
    challenge: false,
    target_sec: 95,
    prompt: "Solve 2x + 4 = 10 for x.",
    passage: "",
  },
  {
    id: "CLONE-202",
    cb_qid: "202",
    source: "arif_calibrated_clone",
    section: "Math",
    domain: "Advanced Math",
    skill: "Nonlinear functions",
    difficulty: "hard",
    difficulty_1_5: 5,
    cognitive_level: "analyze",
    prerequisite_concepts: ["quadratics", "vertex_form"],
    type: "spr",
    challenge: true,
    has_graphics: true,
    target_sec: 95,
    prompt: "Find the minimum value of the parabola shown in the graph.",
    passage: "",
  },
  {
    id: "PT5-RW-04",
    source: "practice5_missed",
    section: "RW",
    domain: "Craft and Structure",
    skill: "Words in Context (PT5-RW-M1)",
    difficulty: "medium",
    difficulty_1_5: 3,
    cognitive_level: "understand",
    prerequisite_concepts: ["contextual_clues"],
    type: "mcq",
    challenge: false,
    target_sec: 71,
    prompt: "Which choice completes the text with the most logical and precise word?",
    passage: "The astronomer remained sanguine despite the cloudy forecast.",
  },
  {
    id: "PT6-RW-09",
    source: "practice6_missed",
    section: "RW",
    domain: "Standard English Conventions",
    skill: "Boundaries",
    difficulty: "hard",
    difficulty_1_5: 4,
    cognitive_level: "apply",
    prerequisite_concepts: ["semicolon_usage"],
    type: "mcq",
    challenge: false,
    render_mode: "pdf_image",
    target_sec: 71,
    prompt: "Which choice completes the text so that it conforms to Standard English?",
    passage: "Bioluminescent fungi illuminate the forest floor.",
  },
  {
    id: "PT4-M-11",
    source: "practice4_missed",
    section: "Math",
    domain: "Geometry and Trigonometry",
    skill: "Right triangles and trigonometry",
    difficulty: "hard",
    difficulty_1_5: 4,
    cognitive_level: "apply",
    prerequisite_concepts: ["sohcahtoa"],
    type: "spr",
    challenge: true,
    image_url: "/media/tri.png",
    target_sec: 95,
    prompt: "In right triangle ABC, find sin(A).",
    passage: "",
  },
  {
    id: "RM-01",
    source: "rich_media_fixture",
    section: "RW",
    domain: "Information and Ideas",
    skill: "Command of Evidence",
    difficulty: "medium",
    difficulty_1_5: 3,
    cognitive_level: "evaluate",
    prerequisite_concepts: ["quantitative_graph_reading"],
    type: "mcq",
    challenge: false,
    has_graphics: true,
    target_sec: 71,
    prompt: "Which data from the table best supports the researchers' claim?",
    passage: "Coral reef recovery rates varied across temperature zones.",
  },
  {
    id: "IMP-77",
    source: "user_imported",
    section: "Math",
    domain: "Algebra",
    skill: "Linear functions",
    difficulty: "medium",
    difficulty_1_5: 2,
    cognitive_level: "understand",
    prerequisite_concepts: ["slope_intercept"],
    type: "mcq",
    challenge: false,
    target_sec: 95,
    prompt: "What is the y-intercept of line k?",
    passage: "",
  },
  {
    id: "SPOILER-999",
    cb_qid: "999",
    source: "official_cb",
    spoiler_safe: false,
    section: "Math",
    domain: "Algebra",
    skill: "Linear equations in one variable",
    difficulty: "easy",
    difficulty_1_5: 1,
    cognitive_level: "remember",
    type: "mcq",
    prompt: "Quarantined spoiler item",
    passage: "",
  },
];

describe("RecallithmBankFilters", () => {
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).localStorage = createMemoryStorage();
  });

  afterEach(() => {
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  });

  test("normalizeCriteria clamps, swaps diffMin..diffMax, handles discrete diffLevels & fallbacks", () => {
    const def = api.normalizeCriteria();
    expect(def.diffMin).toBe(1);
    expect(def.diffMax).toBe(5);
    expect(def.diffLevels).toEqual([]);
    expect(def.sources).toEqual([]);
    expect(def.section).toBe("all");
    expect(def.drillCount).toBe(15);
    expect(def.sortMode).toBe("default");

    expect(api.normalizeCriteria({ diffMin: 3, diffMax: 5 })).toMatchObject({
      diffMin: 3,
      diffMax: 5,
    });
    expect(api.normalizeCriteria({ diffMin: 2, diffMax: 4 })).toMatchObject({
      diffMin: 2,
      diffMax: 4,
    });
    expect(api.normalizeCriteria({ diffMin: 5, diffMax: 2 })).toMatchObject({
      diffMin: 2,
      diffMax: 5,
    });
    expect(api.normalizeCriteria({ diffMin: -3, diffMax: 99 })).toMatchObject({
      diffMin: 1,
      diffMax: 5,
    });

    const discrete = api.normalizeCriteria({
      diffLevels: [5, 1, 3, 1],
      sources: ["all"],
      domain: "Algebra",
      skill: "Linear functions",
      cognitiveLevel: "apply",
      search: "  parabola   minimum  ",
      drillCount: "all",
    });
    expect(discrete.diffLevels).toEqual([1, 3, 5]);
    expect(discrete.sources).toEqual([]);
    expect(discrete.domains).toEqual(["Algebra"]);
    expect(discrete.skills).toEqual(["Linear functions"]);
    expect(discrete.cognitiveLevels).toEqual(["apply"]);
    expect(discrete.search).toBe("parabola   minimum");
    expect(discrete.drillCount).toBe("all");
  });

  test("filterQuestions enforces spoiler_safe and supports difficulty ranges & discrete diffLevels", () => {
    const allSafe = api.filterQuestions(SAMPLE_POOL, {});
    expect(allSafe.map((q) => q.id)).not.toContain("SPOILER-999");
    expect(allSafe).toHaveLength(7);

    const range35 = api.filterQuestions(SAMPLE_POOL, { diffMin: 3, diffMax: 5 });
    expect(range35.map((q) => q.id)).toEqual([
      "CLONE-202",
      "PT5-RW-04",
      "PT6-RW-09",
      "PT4-M-11",
      "RM-01",
    ]);

    const swapped24 = api.filterQuestions(SAMPLE_POOL, { diffMin: 4, diffMax: 2 });
    expect(swapped24.map((q) => q.id)).toEqual([
      "PT5-RW-04",
      "PT6-RW-09",
      "PT4-M-11",
      "RM-01",
      "IMP-77",
    ]);

    const discrete135 = api.filterQuestions(SAMPLE_POOL, { diffLevels: [1, 3, 5] });
    expect(discrete135.map((q) => q.id)).toEqual([
      "CB-101",
      "CLONE-202",
      "PT5-RW-04",
      "RM-01",
    ]);
  });

  test("filterQuestions supports multi-source + multi-skill OR-within / AND-across matching", () => {
    const res = api.filterQuestions(SAMPLE_POOL, {
      sources: ["practice5_missed", "practice6_missed", "imported"],
      skills: ["Words in Context", "Boundaries", "Linear functions"],
    });
    expect(res.map((q) => q.id)).toEqual(["PT5-RW-04", "PT6-RW-09", "IMP-77"]);

    const andRestricted = api.filterQuestions(SAMPLE_POOL, {
      sources: ["practice5_missed", "practice6_missed", "imported"],
      skills: ["Words in Context", "Boundaries", "Linear functions"],
      section: "RW",
    });
    expect(andRestricted.map((q) => q.id)).toEqual(["PT5-RW-04", "PT6-RW-09"]);

    const cogAndDomain = api.filterQuestions(SAMPLE_POOL, {
      domains: ["Algebra", "Advanced Math"],
      cognitiveLevels: ["remember", "analyze"],
    });
    expect(cogAndDomain.map((q) => q.id)).toEqual(["CB-101", "CLONE-202"]);

    const pt4AndRich = api.filterQuestions(SAMPLE_POOL, {
      sources: ["practice4_missed", "rich_media_fixture"],
    });
    expect(pt4AndRich.map((q) => q.id)).toEqual(["PT4-M-11", "RM-01"]);
  });

  test("filterQuestions supports multi-word AND search across metadata, prompt, and passage", () => {
    const byPassageAndDomain = api.filterQuestions(SAMPLE_POOL, {
      search: "sanguine craft",
    });
    expect(byPassageAndDomain.map((q) => q.id)).toEqual(["PT5-RW-04"]);

    const byQidAndSkill = api.filterQuestions(SAMPLE_POOL, {
      search: "202 nonlinear",
    });
    expect(byQidAndSkill.map((q) => q.id)).toEqual(["CLONE-202"]);

    const missOneToken = api.filterQuestions(SAMPLE_POOL, {
      search: "sanguine parabola",
    });
    expect(missOneToken).toEqual([]);
  });

  test("filterQuestions supports hasGraphics, fsrsDue, correctOnly, timeTrap, inMj, marked, prereq, skillTier", () => {
    const ctx = {
      markedSet: new Set(["CB-101", "PT6-RW-09"]),
      latestByQ: new Map([
        ["CB-101", { correct: true, timeSec: 40 }],
        ["CLONE-202", { correct: false, timeSec: 130 }],
        ["PT6-RW-09", { correct: false, timeSec: 85 }],
        ["IMP-77", { correct: true, timeSec: 110 }],
      ]),
      mjQidSet: new Set(["CB-202", "PT6-RW-09"]),
      fsrsDueQidSet: new Set(["CB-101", "CB-202"]),
      skillStatusMap: new Map([
        ["Algebra::Linear equations in one variable", "mastered"],
        ["Advanced Math::Nonlinear functions", "weak"],
      ]),
    };

    expect(
      api.filterQuestions(SAMPLE_POOL, { hasGraphics: true }, ctx).map((q) => q.id)
    ).toEqual(["CLONE-202", "PT6-RW-09", "PT4-M-11", "RM-01"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { fsrsDue: true }, ctx).map((q) => q.id)
    ).toEqual(["CB-101", "CLONE-202"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { correctOnly: true }, ctx).map((q) => q.id)
    ).toEqual(["CB-101", "IMP-77"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { incorrect: true }, ctx).map((q) => q.id)
    ).toEqual(["CLONE-202", "PT6-RW-09"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { timeTrap: true }, ctx).map((q) => q.id)
    ).toEqual(["CLONE-202", "PT6-RW-09", "IMP-77"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { inMj: true }, ctx).map((q) => q.id)
    ).toEqual(["CLONE-202", "PT6-RW-09"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { marked: true }, ctx).map((q) => q.id)
    ).toEqual(["CB-101", "PT6-RW-09"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { prereq: "vertex_form" }, ctx).map((q) => q.id)
    ).toEqual(["CLONE-202"]);

    expect(
      api.filterQuestions(SAMPLE_POOL, { skillTier: "weak" }, ctx).map((q) => q.id)
    ).toEqual(["CLONE-202"]);
  });

  test("sortAndSampleQuestions supports all 6 sortModes, deterministic seeded shuffle, and drillCount slicing", () => {
    const safePool = api.filterQuestions(SAMPLE_POOL, {});
    const ctx = {
      fsrsDueQidSet: new Set(["CB-101"]),
      mjQidSet: new Set(["PT6-RW-09"]),
      latestByQ: new Map([
        ["CB-101", { correct: true, timeSec: 30 }],
        ["CLONE-202", { correct: false, timeSec: 150 }],
        ["PT6-RW-09", { correct: false, timeSec: 142 }],
        ["PT5-RW-04", { correct: true, timeSec: 50 }],
      ]),
      skillStatusMap: new Map([
        ["Algebra::Linear equations in one variable", "mastered"],
        ["Advanced Math::Nonlinear functions", "weak"],
        ["Standard English Conventions::Boundaries", "weak"],
        ["Craft and Structure::Words in Context", "mastered"],
        ["Geometry and Trigonometry::Right triangles and trigonometry", "mastered"],
        ["Information and Ideas::Command of Evidence", "mastered"],
        ["Algebra::Linear functions", "mastered"],
      ]),
    };

    expect(
      api.sortAndSampleQuestions(safePool, "default", "all", ctx).map((q) => q.id)
    ).toEqual(safePool.map((q) => q.id));

    expect(
      api.sortAndSampleQuestions(safePool, "hardest_first", "all", ctx).map((q) => q.id)
    ).toEqual([
      "CLONE-202",
      "PT4-M-11",
      "PT6-RW-09",
      "PT5-RW-04",
      "RM-01",
      "IMP-77",
      "CB-101",
    ]);

    expect(
      api.sortAndSampleQuestions(safePool, "easiest_first", 3, ctx).map((q) => q.id)
    ).toEqual(["CB-101", "IMP-77", "PT5-RW-04"]);

    expect(
      api.sortAndSampleQuestions(safePool, "slowest_first", 4, ctx).map((q) => q.id)
    ).toEqual(["PT6-RW-09", "CLONE-202", "PT5-RW-04", "CB-101"]);

    // weakness_first weights:
    // PT6-RW-09: MJ(500) + wrong(300) + weak(200) + timetrap(120) + D4(60) = 1180
    // CB-101: fsrsDue(1000) + D1(15) = 1015
    // CLONE-202: wrong(300) + weak(200) + timetrap(120) + D5(75) = 695
    // PT4-M-11: unseen(50) + D4(60) = 110
    // RM-01: unseen(50) + D3(45) = 95
    // IMP-77: unseen(50) + D2(30) = 80
    // PT5-RW-04: D3(45) = 45
    expect(
      api.sortAndSampleQuestions(safePool, "weakness_first", "all", ctx).map((q) => q.id)
    ).toEqual([
      "PT6-RW-09",
      "CB-101",
      "CLONE-202",
      "PT4-M-11",
      "RM-01",
      "IMP-77",
      "PT5-RW-04",
    ]);

    const shuf1 = api.sortAndSampleQuestions(safePool, "shuffle", "all", ctx, 42).map((q) => q.id);
    const shuf2 = api.sortAndSampleQuestions(safePool, "shuffle", "all", ctx, 42).map((q) => q.id);
    const shufOther = api.sortAndSampleQuestions(safePool, "shuffle", "all", ctx, 99).map((q) => q.id);
    expect(shuf1).toEqual(shuf2);
    expect(shuf1).not.toEqual(shufOther);
    expect(new Set(shuf1)).toEqual(new Set(safePool.map((q) => q.id)));
  });

  test("buildActiveFilterChips emits ordered chips and removePatch roundtrips cleanly", () => {
    expect(api.buildActiveFilterChips({})).toEqual([]);

    const initialState = api.normalizeCriteria({
      sources: ["official_cb", "practice6_missed"],
      section: "Math",
      domains: ["Algebra", "Advanced Math"],
      skills: ["Linear functions"],
      cognitiveLevels: ["apply", "analyze"],
      diffLevels: [2, 4],
      prereq: "vertex_form",
      type: "spr",
      skillTier: "weak",
      search: "parabola",
      challenge: true,
      hasGraphics: true,
      fsrsDue: true,
      sortMode: "weakness_first",
    });

    const initialChips = api.buildActiveFilterChips(initialState);
    expect(initialChips.length).toBe(17);

    // Each chip's removePatch applied to initialState removes only that single chip.
    for (const chip of initialChips) {
      const nextState = api.normalizeCriteria({ ...initialState, ...chip.removePatch });
      const nextChips = api.buildActiveFilterChips(nextState);
      expect(nextChips).toHaveLength(initialChips.length - 1);
      expect(nextChips.some((c) => c.key === chip.key)).toBe(false);
    }

    // Sequential removal re-building chips at each step clears all chips to [].
    let cur = initialState;
    while (true) {
      const chips = api.buildActiveFilterChips(cur);
      if (chips.length === 0) break;
      const removed = chips[0];
      cur = api.normalizeCriteria({ ...cur, ...removed.removePatch });
      const remaining = api.buildActiveFilterChips(cur);
      expect(remaining).toHaveLength(chips.length - 1);
      expect(remaining.some((c) => c.key === removed.key)).toBe(false);
    }
    expect(api.buildActiveFilterChips(cur)).toEqual([]);

    const rangeChips = api.buildActiveFilterChips({ diffMin: 3, diffMax: 5 });
    expect(rangeChips).toHaveLength(1);
    expect(rangeChips[0].key).toBe("diffRange");
    expect(
      api.buildActiveFilterChips(
        api.normalizeCriteria({ diffMin: 3, diffMax: 5, ...rangeChips[0].removePatch })
      )
    ).toEqual([]);
  });

  test("localStorage custom presets CRUD and last-filter persistence roundtrip cleanly", () => {
    expect(api.loadCustomPresets()).toEqual([]);
    expect(api.loadLastBankFilters()).toBeNull();

    const p1 = api.saveCustomPreset("Hard Math M2", {
      sources: ["official_cb"],
      section: "Math",
      diffMin: 4,
      diffMax: 5,
      unanswered: true,
      sortMode: "hardest_first",
      drillCount: 20,
    });
    const p2 = api.saveCustomPreset("FSRS Due Review", {
      fsrsDue: true,
      sortMode: "weakness_first",
      drillCount: "all",
    });

    const loaded = api.loadCustomPresets();
    expect(loaded).toHaveLength(2);
    expect(loaded[0].name).toBe("Hard Math M2");
    expect(loaded[0].criteria).toMatchObject({
      sources: ["official_cb"],
      section: "Math",
      diffMin: 4,
      diffMax: 5,
      unanswered: true,
      sortMode: "hardest_first",
      drillCount: 20,
    });
    expect(loaded[1].name).toBe("FSRS Due Review");

    api.deleteCustomPreset(p1.id);
    const afterDelete = api.loadCustomPresets();
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe(p2.id);

    api.saveLastBankFilters({
      domains: ["Algebra"],
      diffMin: 5,
      diffMax: 2,
      hasGraphics: true,
    });
    expect(api.loadLastBankFilters()).toMatchObject({
      domains: ["Algebra"],
      diffMin: 2,
      diffMax: 5,
      hasGraphics: true,
    });
  });
});
