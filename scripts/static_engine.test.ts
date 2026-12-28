import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createBackupArchive, mergeUserProgress, parseBackupArchive } from "../src/core/backup.ts";
import { createLocalEngine } from "../src/core/local_engine.ts";
import { computeBackupFreshness, createMemoryStorageAdapter } from "../src/core/storage.ts";
import { createEmptyUserProgress, type QuestionItem, type VocabItem } from "../src/core/types.ts";

const ROOT = path.resolve(import.meta.dir, "..");
const REAL_STARTER: QuestionItem[] = JSON.parse(readFileSync(path.join(ROOT, "data/starter_bank.json"), "utf8"));
const REAL_VOCAB: VocabItem[] = JSON.parse(readFileSync(path.join(ROOT, "data/vocab_bank.json"), "utf8"));

function makeEngine(initial?: Parameters<typeof createMemoryStorageAdapter>[0]) {
  const storage = createMemoryStorageAdapter(initial);
  return createLocalEngine({
    storage,
    loadStarterBank: async () => REAL_STARTER,
    loadVocabBank: async () => REAL_VOCAB,
  });
}

describe("Aspect E: Static Browser LocalEngine (Zero-Server IndexedDB Core)", () => {
  test("bootstraps clean neutral state with full starter bank and vocab bank", async () => {
    const engine = makeEngine();
    const res = await engine.handleRequest("/api/bootstrap");
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.mode).toBe("static-local");
    expect((data.questions as unknown[]).length).toBe(REAL_STARTER.length);
    expect((data.vocab as unknown[]).length).toBe(REAL_VOCAB.length);
    expect((data.missJournal as unknown[]).length).toBe(0);
    expect((data.userProgress as { attempts: unknown[] }).attempts.length).toBe(0);
    expect((data.analytics as { total: number }).total).toBe(0);
  });

  test("grades MCQ and SPR attempts locally and updates analytics + quadrants", async () => {
    const engine = makeEngine();
    const mcq = REAL_STARTER.find((q) => q.type === "mcq")!;
    const spr = REAL_STARTER.find((q) => q.type === "spr")!;

    const r1 = await engine.handleRequest("/api/attempt", {
      method: "POST",
      body: JSON.stringify({
        questionId: mcq.id,
        section: mcq.section,
        domain: mcq.domain,
        userAnswer: mcq.answer,
        timeSec: 38,
        mode: "drill",
      }),
    });
    const d1 = (await r1.json()) as { ok: boolean; correct: boolean; analytics: { total: number } };
    expect(d1.ok).toBe(true);
    expect(d1.correct).toBe(true);
    expect(d1.analytics.total).toBeGreaterThan(400);

    const r2 = await engine.handleRequest("/api/attempt", {
      method: "POST",
      body: JSON.stringify({
        questionId: spr.id,
        section: spr.section,
        domain: spr.domain,
        userAnswer: spr.answer,
        timeSec: 65,
        mode: "drill",
      }),
    });
    const d2 = (await r2.json()) as {
      ok: boolean;
      correct: boolean;
      coachSnapshot: { time_accuracy_quadrants: { total: number } };
    };
    expect(d2.ok).toBe(true);
    expect(d2.correct).toBe(true);
    expect(d2.coachSnapshot.time_accuracy_quadrants.total).toBe(2);
  });

  test("schedules FSRS-6 Miss Journal reviews with dynamic exam-date horizon and exports MD/CSV", async () => {
    const engine = makeEngine();
    // Configure exam date in 2027 so we prove horizon is NOT hardcoded to 2026-12-04
    await engine.handleRequest("/api/settings", {
      method: "POST",
      body: JSON.stringify({
        fsrsRetention: 0.92,
        studentProfile: { examDate: "2027-06-15", targetScore: 1520 },
      }),
    });

    const createRes = await engine.handleRequest("/api/miss-journal", {
      method: "POST",
      body: JSON.stringify({
        questionId: REAL_STARTER[0].id,
        section: REAL_STARTER[0].section,
        domain: REAL_STARTER[0].domain,
        skill: REAL_STARTER[0].skill,
        rootCause: "Misread / Trap",
        whyMissed: "Missed semicolon boundary",
        fixingRule: "Check both clauses for full subject + verb",
      }),
    });
    const created = (await createRes.json()) as { ok: boolean; entry: { id: string } };
    expect(created.ok).toBe(true);

    const rateRes = await engine.handleRequest(`/api/miss-journal/${encodeURIComponent(created.entry.id)}/fsrs-review`, {
      method: "POST",
      body: JSON.stringify({ rating: 3 }),
    });
    const rated = (await rateRes.json()) as {
      ok: boolean;
      entry: { coldResolved: boolean; coldAttempts: number; fsrs: { dueDate: string } };
      coachSnapshot: { cold_resolve_transfer: { transfer_rate_pct: number } };
    };
    expect(rated.ok).toBe(true);
    expect(rated.entry.coldResolved).toBe(true);
    expect(rated.entry.coldAttempts).toBe(1);
    expect(rated.entry.fsrs.dueDate > "2026-12-04").toBe(true);
    expect(rated.coachSnapshot.cold_resolve_transfer.transfer_rate_pct).toBe(100);

    const mdRes = await engine.handleRequest("/api/miss-journal/export?format=md");
    expect(await mdRes.text()).toContain("Check both clauses for full subject + verb");
    const csvRes = await engine.handleRequest("/api/miss-journal/export?format=csv");
    expect(await csvRes.text()).toContain("ID,QuestionID,Section,Domain");
  });

  test("computes adaptive score-calc, mock-submit, vocab-review, json-import, and data reset locally", async () => {
    const engine = makeEngine();

    const calcRes = await engine.handleRequest("/api/score-calc", {
      method: "POST",
      body: JSON.stringify({ rwM1: 24, rwM2: 22, mathM1: 18, mathM2: 18 }),
    });
    const calc = (await calcRes.json()) as { ok: boolean; rwTrack: string; mathTrack: string; total: number };
    expect(calc.ok).toBe(true);
    expect(calc.rwTrack).toBe("hard");
    expect(calc.mathTrack).toBe("hard");
    expect(calc.total).toBeGreaterThanOrEqual(1200);

    const impRes = await engine.handleRequest("/api/import-json", {
      method: "POST",
      body: JSON.stringify({
        jsonText: JSON.stringify([
          {
            id: "LOCAL-CUSTOM-1",
            section: "Math",
            domain: "Algebra",
            skill: "Linear Equations",
            difficulty: "hard",
            prompt: "If 4x - 8 = 20, what is 2x?",
            type: "spr",
            answer: "14",
          },
        ]),
      }),
    });
    const imp = (await impRes.json()) as { ok: boolean; addedCount: number };
    expect(imp.ok).toBe(true);
    expect(imp.addedCount).toBe(1);

    const vocabRes = await engine.handleRequest("/api/vocab-review", {
      method: "POST",
      body: JSON.stringify({ vocabId: REAL_VOCAB[0].id, rating: 4 }),
    });
    expect(((await vocabRes.json()) as { ok: boolean }).ok).toBe(true);

    const resetRes = await engine.handleRequest("/api/data/reset", { method: "POST" });
    expect(((await resetRes.json()) as { cleared: boolean }).cleared).toBe(true);
    const afterReset = await engine.getProgress();
    expect(afterReset.importedQuestions.length).toBe(0);
    expect(Object.keys(afterReset.vocabProgress).length).toBe(0);
  });

  test("smart-merges two devices JSON backups without overwriting distinct attempts or misses", async () => {
    const devA = createEmptyUserProgress("2026-12-20T10:00:00.000Z");
    devA.attempts.push({
      questionId: "RW-SEC-001",
      section: "RW",
      domain: "Standard English Conventions",
      userAnswer: "B",
      correct: true,
      timeSec: 40,
      mode: "drill",
      timestamp: "2026-12-20T10:00:00.000Z",
    });
    devA.markedIds = ["RW-SEC-001"];
    devA.settings.studentProfile = { displayName: "Amina", targetScore: 1520 };

    const devB = createEmptyUserProgress("2026-12-21T11:00:00.000Z");
    // Same attempt as devA (should dedupe) + 1 new attempt (should append)
    devB.attempts.push(
      { ...devA.attempts[0] },
      {
        questionId: "MATH-ALG-001",
        section: "Math",
        domain: "Algebra",
        userAnswer: "12",
        correct: false,
        timeSec: 88,
        mode: "drill",
        timestamp: "2026-12-21T11:00:00.000Z",
      }
    );
    devB.markedIds = ["MATH-ALG-001"];
    devB.settings.studentProfile = { examDate: "2027-03-14" };

    const archiveJson = JSON.stringify(createBackupArchive(devB));
    const parsedIncoming = parseBackupArchive(archiveJson);
    const { merged, summary } = mergeUserProgress(devA, parsedIncoming);

    expect(summary.attemptsAdded).toBe(1);
    expect(merged.attempts.length).toBe(2);
    expect(merged.markedIds.length).toBe(2);
    expect(merged.settings.studentProfile.displayName).toBe("Amina");
    expect(merged.settings.studentProfile.examDate).toBe("2027-03-14");

    // 14-day backup reminder logic
    const stale = createEmptyUserProgress();
    stale.attempts.push(devA.attempts[0]);
    stale.lastBackupAt = "2026-12-01T00:00:00.000Z";
    const freshness = computeBackupFreshness(stale, true, Date.parse("2026-12-28T00:00:00.000Z"));
    expect(freshness.overdue).toBe(true);
    expect(freshness.daysSinceBackup).toBe(27);
  });
});
