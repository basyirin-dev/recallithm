import { Database } from "bun:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { reviewFsrsCardWithLog, scheduleFsrsCard, initFsrsCard } from "./fsrs";
import {
  SYNC_SCHEMA_VERSION,
  queryFacetedAccuracy,
  readLatestPerformanceMeta,
  syncStudyCoachDb,
} from "./sync_study_db";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "..");
const tempDirs: string[] = [];

function buildSyntheticProgressFixture(): Record<string, unknown> {
  const attempts: Array<Record<string, unknown>> = [];
  const missJournal: Array<Record<string, unknown>> = [];
  const skills = [
    { section: "RW", domain: "Standard English Conventions", skill: "Boundaries" },
    { section: "RW", domain: "Craft and Structure", skill: "Words in Context" },
    { section: "Math", domain: "Algebra", skill: "Linear equations in one variable" },
    { section: "Math", domain: "Advanced Math", skill: "Nonlinear functions" },
    { section: "Math", domain: "Geometry and Trigonometry", skill: "Right triangles and trigonometry" },
  ];
  // Day 1 (2026-11-27 +08:00): exactly 43 attempts, 36 correct
  for (let i = 0; i < 43; i++) {
    const meta = skills[i % skills.length]!;
    const difficulty = i < 12 ? "easy" : i < 36 ? "medium" : "hard";
    const correct = i < 36;
    const sec = 35 + (i % 55);
    const id = `SYN-D1-${String(i + 1).padStart(3, "0")}`;
    attempts.push({
      id: `att-${id}`,
      questionId: id,
      section: meta.section,
      domain: meta.domain,
      skill: meta.skill,
      difficulty,
      correct,
      timeSec: sec,
      mode: "bank",
      timestamp: `2026-11-27T0${Math.floor(i / 10) + 1}:${String((i % 10) * 5).padStart(2, "0")}:00.000Z`,
    });
  }
  // Day 2 (2026-11-28 +08:00): 100 attempts (total = 143 >= 141)
  for (let i = 0; i < 100; i++) {
    const meta = skills[i % skills.length]!;
    const difficulty = i < 15 ? "easy" : i < 75 ? "medium" : "hard";
    const correct = i % 4 !== 0;
    const id = `SYN-D2-${String(i + 1).padStart(3, "0")}`;
    attempts.push({
      id: `att-${id}`,
      questionId: id,
      section: meta.section,
      domain: meta.domain,
      skill: meta.skill,
      difficulty,
      correct,
      timeSec: 40 + (i % 60),
      mode: "bank",
      timestamp: `2026-11-28T0${Math.floor(i / 25) + 1}:${String((i % 25) * 2).padStart(2, "0")}:00.000Z`,
    });
  }
  // 64 synthetic miss journal entries (>= 61), 10 logged on Day 1
  for (let i = 0; i < 64; i++) {
    const meta = skills[i % skills.length]!;
    const dayLogged = i < 10 ? 1 : 2;
    const dateStr = dayLogged === 1 ? "2026-11-27T04:00:00.000Z" : "2026-11-28T04:00:00.000Z";
    missJournal.push({
      id: `mj-${i + 1}`,
      questionId: `SYN-MJ-${String(i + 1).padStart(3, "0")}`,
      section: meta.section,
      domain: meta.domain,
      skill: meta.skill,
      whyMissed: "Synthetic fixture miss",
      trapTemptation: "Distractor wording",
      fixingRule: "Check boundary punctuation before choosing",
      errorCategory: i % 2 === 0 ? "conceptual" : "careless",
      dayLogged,
      resolved: i % 5 === 0,
      createdAt: dateStr,
    });
  }
  return {
    attempts,
    markedIds: [],
    vocabProgress: {},
    mockHistory: [],
    dailyLog: {
      "2026-11-27": { date: "2026-11-27", sleepHours: 8, fatigue: 2, focusScore: 4, updatedAt: "2026-11-27T14:00:00.000Z" },
      "2026-11-28": { date: "2026-11-28", sleepHours: 7.5, fatigue: 2, focusScore: 4, updatedAt: "2026-11-28T14:00:00.000Z" },
    },
    streak: { current: 2, longest: 2, lastDate: "2026-11-28" },
    importedQuestions: [],
    missJournal,
    reviewLogs: [],
    processedEventIds: [],
    questionToolsState: {},
    settings: { fsrsRetention: 0.9, autoFsrsOnNext: true },
  };
}

function createTempWorkspaceCopy(): string {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "sat-study-db-test-"));
  tempDirs.push(tmpRoot);
  const tmpData = path.join(tmpRoot, "data");
  cpSync(path.join(WORKSPACE_ROOT, "data"), tmpData, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return (
        base !== "render_cache" &&
        base !== "pt4_media" &&
        base !== "study_coach.db" &&
        base !== "study_coach.db-wal" &&
        base !== "study_coach.db-shm" &&
        base !== "backups"
      );
    },
  });
  const progressPath = path.join(tmpData, "user_progress.json");
  if (!existsSync(progressPath)) {
    writeFileSync(progressPath, JSON.stringify(buildSyntheticProgressFixture(), null, 2), "utf8");
  }
  return tmpRoot;
}

function createIsolatedEmptyWorkspace(): string {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "sat-study-db-iso-"));
  tempDirs.push(tmpRoot);
  mkdirSync(path.join(tmpRoot, "data"), { recursive: true });
  writeFileSync(
    path.join(tmpRoot, "data", "vocab_bank.json"),
    JSON.stringify([{ id: "VOC-T1", word: "cogent", tier: "high_frequency" }]),
    "utf8"
  );
  return tmpRoot;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("syncStudyCoachDb", () => {
  test("populates all 5 SQLite tables in WAL mode with indexes and enriched CoachSnapshot invariants", () => {
    const tmpRoot = createTempWorkspaceCopy();
    const userProgressPath = path.join(tmpRoot, "data", "user_progress.json");
    const beforeUserProgress = readFileSync(userProgressPath, "utf8");
    const rawProgress = JSON.parse(beforeUserProgress) as {
      attempts: unknown[];
      missJournal: Array<{ createdAt?: string }>;
    };
    const expectedDay1Misses = rawProgress.missJournal.filter((m) => {
      if (!m.createdAt) return false;
      const ms = Date.parse(m.createdAt);
      return Number.isFinite(ms) && new Date(ms + 8 * 3600_000).toISOString().slice(0, 10) === "2026-11-27";
    }).length;

    const t0 = performance.now();
    const snap1 = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-11-28T16:00:00.000Z" });
    const elapsedMs = performance.now() - t0;
    const snap2 = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-11-28T16:00:00.000Z" });

    expect(elapsedMs).toBeLessThan(500);
    // Must never mutate user_progress.json
    expect(readFileSync(userProgressPath, "utf8")).toBe(beforeUserProgress);

    const dbPath = path.join(tmpRoot, "data", "study_coach.db");
    const snapshotPath = path.join(tmpRoot, "data", "coach_snapshot.json");
    expect(existsSync(dbPath)).toBe(true);
    expect(existsSync(snapshotPath)).toBe(true);

    const db = new Database(dbPath, { readonly: true });
    try {
      const jm = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(jm.journal_mode.toLowerCase()).toBe("wal");

      const tables = db
        .query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{ name: string }>;
      expect(tables.map((t) => t.name)).toEqual([
        "attempts_enriched",
        "daily_summaries",
        "fsrs_review_logs",
        "miss_journal_log",
        "skill_mastery",
        "sync_meta",
        "vocab_status",
      ]);

      const indexes = db
        .query("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name")
        .all() as Array<{ name: string }>;
      expect(indexes.map((i) => i.name)).toEqual([
        "idx_attempts_mode",
        "idx_attempts_skill",
        "idx_attempts_study_day",
        "idx_miss_domain_resolved",
        "idx_revlog_item_ts",
      ]);

      const attemptCount = (db.query("SELECT COUNT(*) AS c FROM attempts_enriched").get() as { c: number }).c;
      const skillCount = (db.query("SELECT COUNT(*) AS c FROM skill_mastery").get() as { c: number }).c;
      const vocabCount = (db.query("SELECT COUNT(*) AS c FROM vocab_status").get() as { c: number }).c;
      const missCount = (db.query("SELECT COUNT(*) AS c FROM miss_journal_log").get() as { c: number }).c;
      const dailyCount = (db.query("SELECT COUNT(*) AS c FROM daily_summaries").get() as { c: number }).c;

      expect(attemptCount).toBe(rawProgress.attempts.length);
      expect(attemptCount).toBeGreaterThanOrEqual(141);
      expect(skillCount).toBe(29);
      expect(vocabCount).toBe(120);
      expect(missCount).toBe(rawProgress.missJournal.length);
      expect(missCount).toBeGreaterThanOrEqual(61);
      expect(dailyCount).toBeGreaterThanOrEqual(2);

      // Verify easy / medium / hard classification sums cleanly
      const diffRows = db
        .query("SELECT difficulty, COUNT(*) AS n, SUM(correct) AS ok FROM attempts_enriched GROUP BY difficulty")
        .all() as Array<{ difficulty: string; n: number; ok: number }>;
      const diffMap = new Map(diffRows.map((r) => [r.difficulty, r]));
      expect(diffMap.get("easy")?.n ?? 0).toBeGreaterThanOrEqual(9);
      expect(diffMap.get("medium")?.n ?? 0).toBeGreaterThanOrEqual(29);
      expect(diffMap.get("hard")?.n ?? 0).toBeGreaterThanOrEqual(5);
      expect(
        (diffMap.get("easy")?.n ?? 0) +
          (diffMap.get("medium")?.n ?? 0) +
          (diffMap.get("hard")?.n ?? 0)
      ).toBe(attemptCount);

      // Verify pacing_archetype & root_cause columns are populated
      const missingArch = (
        db.query("SELECT COUNT(*) AS c FROM attempts_enriched WHERE pacing_archetype IS NULL").get() as { c: number }
      ).c;
      expect(missingArch).toBe(0);

      const missingRootCause = (
        db.query("SELECT COUNT(*) AS c FROM miss_journal_log WHERE root_cause IS NULL").get() as { c: number }
      ).c;
      expect(missingRootCause).toBe(0);

      // Verify Day 1 summary invariants in +08:00 local date
      const day1 = db
        .query("SELECT * FROM daily_summaries WHERE local_date = '2026-11-27'")
        .get() as Record<string, unknown>;
      expect(day1.study_day).toBe(1);
      expect(day1.total_attempts).toBe(43);
      expect(day1.total_correct).toBe(36);
      expect(day1.miss_logged).toBe(expectedDay1Misses);
      expect(day1.sleep_hours).toBe(8);
    } finally {
      db.close();
    }

    // Verify enriched CoachSnapshot invariants & idempotency + cache-hit memoization
    const parsedSnap = JSON.parse(readFileSync(snapshotPath, "utf8"));
    expect(snap1.cache_hit).toBe(false);
    expect(snap2.cache_hit).toBe(true);
    expect(snap2.elapsed_ms).toBeLessThan(15);
    expect(parsedSnap).toEqual(snap1);
    expect(snap1.totals).toEqual(snap2.totals);
    expect(snap1.benchmarks).toBeDefined();
    expect(snap1.mock_progression.length).toBeGreaterThanOrEqual(1);
    expect(snap1.time_accuracy_quadrants.total).toBe(snap1.totals.attempts);
    expect(snap1.fsrs6_calibration.w20).toBeGreaterThanOrEqual(0.05);
    expect(snap1.dec5_forecast.examDate).toBe("2026-12-05");
    expect(snap1.all_skills).toHaveLength(29);
    expect(snap1.readiness.overall_pct).toBeGreaterThanOrEqual(0);
    expect(snap1.readiness.overall_pct).toBeLessThanOrEqual(100);
    expect(typeof snap1.readiness.label).toBe("string");
    expect(snap1.pacing_archetypes.slowest_skills.length).toBeLessThanOrEqual(5);
    expect(snap1.pacing_archetypes.slowest_skills.length).toBeGreaterThan(0);

    const rcSum = Object.values(snap1.root_cause_breakdown).reduce((s, n) => s + n, 0);
    expect(rcSum).toBe(snap1.totals.miss_total);

    const archSum =
      snap1.pacing_archetypes.fast_correct +
      snap1.pacing_archetypes.slow_correct +
      snap1.pacing_archetypes.rushed_miss +
      snap1.pacing_archetypes.time_trap +
      snap1.pacing_archetypes.normal_miss;
    expect(archSum).toBe(snap1.totals.attempts);
    expect(snap1.fsrs_miss_due_count).toBeGreaterThanOrEqual(0);
    expect(snap1.domain_difficulty_matrix).toHaveLength(8);
    expect(snap1.db_integrity).toEqual({
      quick_check_ok: true,
      json_attempts: rawProgress.attempts.length,
      db_attempts: rawProgress.attempts.length,
      parity_ok: true,
    });
    expect(snap1.unlogged_triage.length).toBeLessThanOrEqual(30);
    expect(snap1.cold_resolve_transfer.resolved_count + snap1.cold_resolve_transfer.open_count).toBe(
      snap1.totals.miss_total
    );
  });

  test("deterministic isolated workspace verifies exact pacing archetypes, root-cause breakdown, FSRS due counts, and readiness math", () => {
    const tmpRoot = createIsolatedEmptyWorkspace();
    const fsrsFuture = scheduleFsrsCard(initFsrsCard("2026-11-28"), 3, "2026-11-28"); // due 2026-12-01

    const progress = {
      attempts: [
        // fast_correct (RW <= 71s), changed 0
        {
          id: "A1",
          questionId: "Q1",
          section: "RW",
          domain: "Standard English Conventions",
          skill: "Boundaries",
          difficulty: "medium",
          correct: true,
          timeSec: 40,
          changedAnswerCount: 0,
          mode: "drill",
          timestamp: "2026-11-28T04:00:00.000Z",
        },
        // slow_correct (Math > 95s), changed 2
        {
          id: "A2",
          questionId: "Q2",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          difficulty: "medium",
          correct: true,
          timeSec: 120,
          changedAnswerCount: 2,
          mode: "drill",
          timestamp: "2026-11-28T04:05:00.000Z",
        },
        // rushed_miss (RW < 25s), changed 1
        {
          id: "A3",
          questionId: "Q3",
          section: "RW",
          domain: "Information and Ideas",
          skill: "Inferences",
          difficulty: "hard",
          correct: false,
          timeSec: 10,
          changedAnswerCount: 1,
          mode: "rush",
          timestamp: "2026-11-28T04:10:00.000Z",
        },
        // time_trap (Math > 95s and wrong), changed 3
        {
          id: "A4",
          questionId: "Q4",
          section: "Math",
          domain: "Geometry and Trigonometry",
          skill: "Circles",
          difficulty: "hard",
          correct: false,
          timeSec: 140,
          changedAnswerCount: 3,
          mode: "drill",
          timestamp: "2026-11-28T04:15:00.000Z",
        },
        // normal_miss (Math 33..95s and wrong), changed 0
        {
          id: "A5",
          questionId: "Q5",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          difficulty: "easy",
          correct: false,
          timeSec: 60,
          changedAnswerCount: 0,
          mode: "drill",
          timestamp: "2026-11-28T04:20:00.000Z",
        },
      ],
      vocabProgress: {
        "VOC-T1": fsrsFuture,
      },
      dailyLog: {},
      streak: { current: 1, longest: 1, lastDate: "2026-11-28" },
      importedQuestions: [],
      missJournal: [
        // Due today (unscheduled -> created 2026-11-28 <= 2026-11-28), inferred desmos_missed
        {
          id: "M1",
          questionId: "Q4",
          section: "Math",
          domain: "Geometry and Trigonometry",
          skill: "Circles",
          dayLogged: 2,
          createdAt: "2026-11-28T04:16:00.000Z",
          whyMissed: "Mental algebra failed",
          trapTemptation: "Expanded manually",
          fixingRule: "Graph circle equation directly in Desmos",
          coldResolved: false,
          coldAttempts: 0,
        },
        // Scheduled into future (due 2026-12-01 > 2026-11-28), explicit rootCause
        {
          id: "M2",
          questionId: "Q3",
          section: "RW",
          domain: "Information and Ideas",
          skill: "Inferences",
          dayLogged: 2,
          createdAt: "2026-11-28T04:11:00.000Z",
          whyMissed: "Rushed",
          trapTemptation: "Picked quickly",
          fixingRule: "Slow down",
          rootCause: "pacing_panic",
          fsrs: fsrsFuture,
          coldResolved: false,
          coldAttempts: 1,
        },
      ],
    };

    writeFileSync(path.join(tmpRoot, "data", "user_progress.json"), JSON.stringify(progress, null, 2));
    const snap = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-11-28T08:00:00.000Z" });

    expect(snap.all_skills).toHaveLength(29);
    expect(snap.vocab_due_count).toBe(0); // VOC-T1 due 2026-12-01 > 2026-11-28
    expect(snap.fsrs_miss_due_count).toBe(1); // M1 due today, M2 due 2026-12-01

    expect(snap.pacing_archetypes.fast_correct).toBe(1);
    expect(snap.pacing_archetypes.slow_correct).toBe(1);
    expect(snap.pacing_archetypes.rushed_miss).toBe(1);
    expect(snap.pacing_archetypes.time_trap).toBe(1);
    expect(snap.pacing_archetypes.normal_miss).toBe(1);
    expect(snap.pacing_archetypes.avg_changed_answers).toBe(1.2); // (0+2+1+3+0)/5 = 1.2

    // Slowest skill should be Circles (140s / 95s = 1.47)
    expect(snap.pacing_archetypes.slowest_skills[0].skill).toBe("Circles");
    expect(snap.pacing_archetypes.slowest_skills[0].pace_ratio).toBe(1.47);

    expect(snap.root_cause_breakdown).toEqual({
      conceptual: 0,
      careless: 0,
      misread_trap: 0,
      pacing_panic: 1,
      desmos_missed: 1,
    });

    // Readiness check:
    // skill_coverage = 4/29 = 14%
    // medium_mastery = 2/2 = 100%
    // hard_conversion = 0/2 = 0%
    // onPaceRate = 3/5 = 0.6, resolveRate = 0/2 = 0 -> pacing_and_resolution_pct = 30%
    // overall = round(0.25*14 + 0.35*100 + 0.2*0 + 0.2*30) = round(3.5 + 35 + 6) = 45%
    expect(snap.readiness).toMatchObject({
      skill_coverage_pct: 14,
      medium_mastery_pct: 100,
      hard_conversion_pct: 0,
      pacing_and_resolution_pct: 30,
      overall_pct: 45,
      label: "Early Calibration",
    });
    expect(snap.readiness.decay_model.weights).toEqual({
      mastery: 0.35,
      coverage: 0.2,
      review_currency: 0.3,
      exam_preparedness: 0.15,
    });
    expect(snap.readiness.decay_model.due_cards).toBe(1);
    expect(snap.readiness.decay_model.review_currency_pct).toBeLessThan(100);

    const db = new Database(path.join(tmpRoot, "data", "study_coach.db"), { readonly: true });
    try {
      const a4 = db
        .query("SELECT changed_answer_count, pacing_archetype FROM attempts_enriched WHERE attempt_id = 'A4'")
        .get() as { changed_answer_count: number; pacing_archetype: string };
      expect(a4).toEqual({ changed_answer_count: 3, pacing_archetype: "time_trap" });

      const m1 = db
        .query("SELECT root_cause, fsrs_due_date FROM miss_journal_log WHERE id = 'M1'")
        .get() as { root_cause: string; fsrs_due_date: string };
      expect(m1).toEqual({ root_cause: "desmos_missed", fsrs_due_date: "2026-11-28" });
    } finally {
      db.close();
    }
  });

  test("Wave 6 snapshot keys: domain_difficulty_matrix, cold_resolve_transfer, pacing_distribution, answer_change_stats, stamina_split, unlogged_triage, fatigue_guardrail, db_integrity", () => {
    const tmpRoot = createIsolatedEmptyWorkspace();
    writeFileSync(
      path.join(tmpRoot, "data", "starter_bank.json"),
      JSON.stringify([
        {
          id: "Q-RW-1",
          cb_qid: "rw1111",
          section: "RW",
          domain: "Standard English Conventions",
          skill: "Boundaries",
          difficulty: "medium",
          type: "mcq",
          answer: "B",
          target_sec: 71,
        },
        {
          id: "Q-MATH-1",
          cb_qid: "m2222",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          difficulty: "hard",
          type: "mcq",
          answer: "C",
          target_sec: 95,
          desmos_recipe: "y=LHS and y=RHS",
        },
        {
          id: "Q-RW-2",
          cb_qid: "rw3333",
          section: "RW",
          domain: "Information and Ideas",
          skill: "Inferences",
          difficulty: "easy",
          type: "mcq",
          answer: "A",
          target_sec: 71,
        },
      ]),
      "utf8"
    );

    const progress = {
      attempts: [
        // 1. wrong_to_right (firstAnswer A, final B, correct B), RW under30
        {
          id: "W1",
          questionId: "Q-RW-1",
          section: "RW",
          domain: "Standard English Conventions",
          firstAnswer: "A",
          userAnswer: "B",
          correct: true,
          timeSec: 25,
          changedAnswerCount: 1,
          mode: "drill",
          timestamp: "2026-11-29T01:00:00.000Z",
        },
        // 2. right_to_wrong (firstAnswer C, final D, correct C), Math over95 & time_sink (> 142.5s), unlogged!
        {
          id: "W2",
          questionId: "Q-MATH-1",
          section: "Math",
          domain: "Algebra",
          firstAnswer: "C",
          userAnswer: "D",
          correct: false,
          timeSec: 150,
          changedAnswerCount: 1,
          mode: "drill",
          timestamp: "2026-11-29T02:00:00.000Z",
        },
        // 3. legacy omitted firstAnswer -> backfilled kept_wrong, RW s60_95, unlogged!
        {
          id: "W3",
          questionId: "Q-RW-2",
          section: "RW",
          domain: "Information and Ideas",
          userAnswer: "D",
          correct: false,
          timeSec: 65,
          changedAnswerCount: 0,
          mode: "drill",
          timestamp: "2026-11-29T03:00:00.000Z",
        },
        // 4. cold_resolve on Q-RW-1, kept_right
        {
          id: "W4",
          questionId: "Q-RW-1",
          section: "RW",
          domain: "Standard English Conventions",
          userAnswer: "B",
          correct: true,
          timeSec: 45,
          changedAnswerCount: 0,
          mode: "cold_resolve",
          timestamp: "2026-11-29T04:00:00.000Z",
        },
      ],
      vocabProgress: {},
      dailyLog: {
        "2026-11-29": {
          date: "2026-11-29",
          fatigue: 3,
          focusScore: 4,
          sleepHours: 7,
        },
      },
      streak: { current: 1, longest: 1, lastDate: "2026-11-29" },
      importedQuestions: [],
      missJournal: [
        // Q-RW-1 is already in missJournal so should NOT appear in unlogged_triage
        {
          id: "MJ-1",
          questionId: "Q-RW-1",
          section: "RW",
          domain: "Standard English Conventions",
          dayLogged: 3,
          createdAt: "2026-11-29T01:05:00.000Z",
          whyMissed: "comma splice",
          trapTemptation: "looked natural",
          fixingRule: "FANBOYS check",
          coldResolved: true,
          coldAttempts: 1,
        },
      ],
    };

    writeFileSync(path.join(tmpRoot, "data", "user_progress.json"), JSON.stringify(progress, null, 2));
    const snap = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-11-29T05:00:00.000Z" });

    expect(snap.domain_difficulty_matrix).toHaveLength(8);
    const secRow = snap.domain_difficulty_matrix.find(
      (r) => r.domain === "Standard English Conventions"
    )!;
    expect(secRow.section).toBe("RW");
    expect(secRow.medium).toEqual({ ok: 2, n: 2, acc: 1, avg_sec: 35 });

    expect(snap.cold_resolve_transfer).toEqual({
      first_pass_n: 3,
      first_pass_acc: 0.3333,
      cold_n: 1,
      cold_ok: 1,
      cold_acc: 1,
      resolved_count: 1,
      open_count: 0,
    });

    expect(snap.pacing_distribution).toEqual({
      rw: { under30: 1, s30_60: 1, s60_95: 1, over95: 0, time_sink_n: 0 },
      math: { under30: 0, s30_60: 0, s60_95: 0, over95: 1, time_sink_n: 1 },
    });

    expect(snap.answer_change_stats).toEqual({
      kept_right: 1,
      kept_wrong: 1,
      wrong_to_right: 1,
      right_to_wrong: 1,
      wrong_to_wrong: 0,
      tracked_switches: 2,
    });

    expect(snap.stamina_split.first_half_n).toBe(2);
    expect(snap.stamina_split.second_half_n).toBe(2);
    expect(snap.stamina_split.first_half_acc).toBe(0.5);
    expect(snap.stamina_split.second_half_acc).toBe(0.5);
    expect(snap.stamina_split.acc_delta_pp).toBe(0);

    expect(snap.unlogged_triage.map((u) => u.question_id)).toEqual(["Q-RW-2", "Q-MATH-1"]);
    expect(snap.unlogged_triage[0].inferred_root_cause).toBe("careless");
    expect(snap.unlogged_triage[1].inferred_root_cause).toBe("pacing_panic");

    expect(snap.fatigue_guardrail.level).toBe("caution");
    expect(snap.fatigue_guardrail.today_attempts).toBe(4);
    expect(snap.fatigue_guardrail.fatigue).toBe(3);

    expect(snap.db_integrity).toEqual({
      quick_check_ok: true,
      json_attempts: 4,
      db_attempts: 4,
      parity_ok: true,
    });

    const db = new Database(path.join(tmpRoot, "data", "study_coach.db"), { readonly: true });
    try {
      const w1 = db
        .query("SELECT first_answer, answer_change_outcome FROM attempts_enriched WHERE attempt_id = 'W1'")
        .get() as { first_answer: string | null; answer_change_outcome: string };
      expect(w1).toEqual({ first_answer: "A", answer_change_outcome: "wrong_to_right" });

      const w3 = db
        .query("SELECT first_answer, answer_change_outcome FROM attempts_enriched WHERE attempt_id = 'W3'")
        .get() as { first_answer: string | null; answer_change_outcome: string };
      expect(w3).toEqual({ first_answer: "D", answer_change_outcome: "kept_wrong" });
    } finally {
      db.close();
    }
  });

  test("Pillars 3, 7, 8, 9, 10: fsrs_review_logs, faceted accuracy, recurring errors, post_attempt_report, meaningful streak", () => {
    const tmpRoot = createIsolatedEmptyWorkspace();
    writeFileSync(
      path.join(tmpRoot, "data", "starter_bank.json"),
      JSON.stringify([
        {
          id: "F-1",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          difficulty: "hard",
          challenge: true,
          type: "spr",
          answer: "12",
          target_sec: 95,
        },
        {
          id: "F-2",
          section: "RW",
          domain: "Craft and Structure",
          skill: "Words in Context",
          difficulty: "medium",
          challenge: false,
          type: "mcq",
          answer: "B",
          target_sec: 71,
        },
      ]),
      "utf8"
    );

    const rev1 = reviewFsrsCardWithLog(initFsrsCard("2026-11-28"), 3, "2026-11-28", {
      itemId: "VOC-T1",
      target: "vocab",
      logId: "REV-TEST-1",
      timestamp: "2026-11-28T09:00:00.000Z",
    });

    const progress = {
      attempts: [
        {
          id: "FA-1",
          questionId: "F-1",
          section: "Math",
          domain: "Algebra",
          userAnswer: "10",
          correct: false,
          timeSec: 130,
          mode: "drill",
          timestamp: "2026-11-28T03:00:00.000Z",
        },
        {
          id: "FA-2",
          questionId: "F-1",
          section: "Math",
          domain: "Algebra",
          userAnswer: "12",
          correct: true,
          timeSec: 50,
          mode: "cold_resolve",
          timestamp: "2026-11-29T03:00:00.000Z",
        },
        {
          id: "FA-3",
          questionId: "F-2",
          section: "RW",
          domain: "Craft and Structure",
          userAnswer: "A",
          correct: false,
          timeSec: 15,
          mode: "drill",
          timestamp: "2026-11-29T04:00:00.000Z",
        },
      ],
      vocabProgress: {
        "VOC-T1": rev1.card,
      },
      reviewLogs: [rev1.revlog],
      dailyLog: {
        // App open only on Nov 30 should NOT extend meaningful streak!
        "2026-11-30": { date: "2026-11-30", fatigue: 2 },
      },
      streak: { current: 99, longest: 99, lastDate: "2026-11-30" },
      importedQuestions: [],
      missJournal: [
        {
          id: "MJ-R1",
          questionId: "F-1",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          dayLogged: 2,
          createdAt: "2026-11-28T03:05:00.000Z",
          whyMissed: "Missed <= boundary",
          trapTemptation: "Picked strict <",
          fixingRule: "Check endpoints",
          errorCategory: "threshold_confusion",
          coldResolved: false,
          coldAttempts: 0,
        },
        {
          id: "MJ-R2",
          questionId: "F-1B",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          dayLogged: 3,
          createdAt: "2026-11-29T03:05:00.000Z",
          whyMissed: "Inclusive vs exclusive",
          trapTemptation: "Boundary off by 1",
          fixingRule: "Verify inequality direction",
          errorCategory: "threshold_confusion",
          coldResolved: false,
          coldAttempts: 0,
        },
      ],
    };

    writeFileSync(path.join(tmpRoot, "data", "user_progress.json"), JSON.stringify(progress, null, 2));
    const snap = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-11-30T08:00:00.000Z" });

    // Meaningful streak: Nov 28 + Nov 29 active; Nov 30 only dailyLog -> current is 2 (yesterday), not 99 or 3!
    expect(snap.streak).toEqual({
      current: 2,
      longest: 2,
      lastDate: "2026-11-29",
      activeDays: 2,
    });

    // Recurring error categories (>= 2)
    expect(snap.recurring_error_categories).toHaveLength(1);
    expect(snap.recurring_error_categories[0]).toMatchObject({
      error_category: "threshold_confusion",
      count: 2,
      open_count: 2,
      recommended_domain: "Algebra",
      recommended_skill: "Linear equations in one variable",
    });
    expect(snap.recurring_error_categories[0].filter_query).toContain("errorCategory=threshold_confusion");

    // Post-attempt time report
    expect(snap.post_attempt_report.top_time_sinks[0].question_id).toBe("FA-1" === "FA-1" ? "F-1" : "");
    expect(snap.post_attempt_report.rush_correlated_count).toBe(1);
    expect(snap.post_attempt_report.rush_correlated_errors[0].question_id).toBe("F-2");
    expect(snap.post_attempt_report.total_time_sec).toBe(195);
    expect(snap.post_attempt_report.over_pace_count).toBe(1);

    // SQLite check for fsrs_review_logs, attempts_enriched new columns, and queryFacetedAccuracy
    const db = new Database(path.join(tmpRoot, "data", "study_coach.db"), { readonly: true });
    try {
      const revRows = db.query("SELECT * FROM fsrs_review_logs").all() as Array<Record<string, unknown>>;
      expect(revRows).toHaveLength(1);
      expect(revRows[0].id).toBe("REV-TEST-1");
      expect(revRows[0].item_id).toBe("VOC-T1");

      const enrichedRows = db.query("SELECT * FROM attempts_enriched").all() as Array<Record<string, unknown>>;
      expect(enrichedRows).toHaveLength(3);

      const fa1 = enrichedRows.find((r) => r.attempt_id === "FA-1")!;
      expect(fa1.difficulty_1_5).toBe(5);
      expect(fa1.cognitive_level).toBe("apply");
      expect(fa1.question_type).toBe("spr");
      expect(fa1.is_review).toBe(0);
      expect(fa1.time_bucket).toBe("sink_>95s");
      expect(fa1.error_category).toBe("threshold_confusion");

      const fa2 = enrichedRows.find((r) => r.attempt_id === "FA-2")!;
      expect(fa2.is_review).toBe(1);
      expect(fa2.time_bucket).toBe("normal_30_60s");
      expect(fa2.error_category).toBeNull();

      const fa3 = enrichedRows.find((r) => r.attempt_id === "FA-3")!;
      expect(fa3.time_bucket).toBe("fast_<30s");
      expect(fa3.error_category).toBe("timing");

      const mathHardReview = queryFacetedAccuracy(enrichedRows, {
        subject: "Math",
        minDifficulty: 5,
        questionType: "spr",
        exposure: "review",
      });
      expect(mathHardReview.total).toBe(1);
      expect(mathHardReview.correct).toBe(1);
      expect(mathHardReview.accuracy).toBe(1);

      const firstPassOnly = queryFacetedAccuracy(enrichedRows, { exposure: "first" });
      expect(firstPassOnly.total).toBe(2);
      expect(firstPassOnly.correct).toBe(0);
    } finally {
      db.close();
    }
  });

  test("SQLite sync_meta memoization, force rebuild, readLatestPerformanceMeta, and FSRS-6/quadrant/benchmark snapshot fields", () => {
    const tmpRoot = createIsolatedEmptyWorkspace();
    const progressPath = path.join(tmpRoot, "data", "user_progress.json");

    const logs24 = Array.from({ length: 24 }, (_, i) => ({
      id: `RL-${i + 1}`,
      itemId: `MJ-${(i % 2) + 1}`,
      target: "question" as const,
      grade: (i % 4 === 0 ? 1 : 3) as 1 | 3,
      timestamp: "2026-12-02T08:00:00.000Z",
      elapsedDays: 3,
      scheduledDays: 4,
      priorState: "review" as const,
      newState: (i % 4 === 0 ? "relearning" : "review") as "relearning" | "review",
      priorD: 5,
      priorS: 2,
      newD: 5,
      newS: 3,
      retrievability: 0.85,
    }));

    const progress = {
      attempts: [
        {
          id: "Q-A1",
          questionId: "Q1",
          section: "RW",
          domain: "Craft and Structure",
          correct: true,
          timeSec: 40,
          timestamp: "2026-12-03T01:00:00.000Z",
        },
        {
          id: "Q-A2",
          questionId: "Q2",
          section: "Math",
          domain: "Algebra",
          correct: false,
          timeSec: 120,
          timestamp: "2026-12-03T01:05:00.000Z",
        },
      ],
      vocabProgress: {},
      dailyLog: {},
      streak: { current: 1, longest: 1, lastDate: "2026-12-03" },
      importedQuestions: [],
      reviewLogs: logs24,
      mockHistory: [
        {
          id: "PT5-2026-11-30",
          timestamp: "2026-11-30T03:30:00.000Z",
          total: 1290,
          rw: 660,
          math: 630,
          domainBars: { Algebra: { section: "Math", bars: 7, maxBars: 7 } },
        },
        {
          id: "PT6-2026-12-03",
          timestamp: "2026-12-03T04:00:00.000Z",
          total: 1380,
          rw: 640,
          math: 740,
          domainBars: { Algebra: { section: "Math", bars: 7, maxBars: 7 } },
        },
      ],
      missJournal: [
        {
          id: "MJ-1",
          questionId: "Q2",
          section: "Math",
          domain: "Algebra",
          skill: "Linear equations in one variable",
          dayLogged: 6,
          createdAt: "2026-12-02T08:00:00.000Z",
          whyMissed: "rushed",
          trapTemptation: "sign",
          fixingRule: "check",
          coldResolved: false,
          coldAttempts: 0,
          fsrs: {
            difficulty: 5,
            stability: 1.5,
            retrievability: 1,
            reps: 1,
            lapses: 0,
            state: "review",
            lastReview: "2026-12-02",
            dueDate: "2026-12-03",
          },
        },
      ],
    };

    writeFileSync(progressPath, JSON.stringify(progress, null, 2));

    // 1. Initial sync -> cache_hit: false
    const first = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-12-03T08:00:00.000Z" });
    expect(first.cache_hit).toBe(false);
    expect(first.schema_version).toBe(SYNC_SCHEMA_VERSION);
    expect(first.benchmarks).toEqual({ pt4: 1190, pt5: 1290, pt6: 1380 });
    expect(first.mock_progression.map((m) => m.id)).toEqual([
      "PT4-baseline",
      "PT5-2026-11-30",
      "PT6-2026-12-03",
    ]);
    expect(first.time_accuracy_quadrants.fast_accurate).toBe(1);
    expect(first.time_accuracy_quadrants.sink_error).toBe(1);
    expect(first.time_accuracy_quadrants.slow_sink_error).toBe(1);
    expect(first.fsrs6_calibration.calibrated).toBe(true);
    expect(first.fsrs6_calibration.eligibleCount).toBe(24);
    expect(first.dec5_forecast.activeCount).toBe(1);
    expect(first.dec5_forecast.minimumDueToday).toBe(1);

    const perfMeta = readLatestPerformanceMeta(tmpRoot);
    expect(perfMeta.ok).toBe(true);
    expect(perfMeta.schema_version).toBe(SYNC_SCHEMA_VERSION);
    expect(perfMeta.progress_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(perfMeta.db_size_bytes).toBeGreaterThan(0);

    // 2. Second sync with unchanged inputs -> cache_hit: true in < 5ms
    const second = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-12-03T08:00:00.000Z" });
    expect(second.cache_hit).toBe(true);
    expect(second.elapsed_ms).toBeLessThan(5);
    expect(second.totals).toEqual(first.totals);

    // 3. force: true bypasses memoization
    const forced = syncStudyCoachDb({
      rootDir: tmpRoot,
      nowIso: "2026-12-03T08:00:00.000Z",
      force: true,
    });
    expect(forced.cache_hit).toBe(false);

    // 4. Modifying user_progress.json invalidates hash and rebuilds cleanly
    const updatedProgress = {
      ...progress,
      attempts: [
        ...progress.attempts,
        {
          id: "Q-A3",
          questionId: "Q3",
          section: "RW",
          domain: "Standard English Conventions",
          correct: false,
          timeSec: 15,
          timestamp: "2026-12-03T01:10:00.000Z",
        },
      ],
    };
    writeFileSync(progressPath, JSON.stringify(updatedProgress, null, 2));
    const afterEdit = syncStudyCoachDb({ rootDir: tmpRoot, nowIso: "2026-12-03T08:00:00.000Z" });
    expect(afterEdit.cache_hit).toBe(false);
    expect(afterEdit.totals.attempts).toBe(3);
    expect(afterEdit.time_accuracy_quadrants.rush_error).toBe(1);
  });
});
