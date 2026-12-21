import { describe, expect, test } from "bun:test";
import {
  DEFAULT_FSRS6_W20,
  DEFAULT_MAX_DUE_DATE,
  FSRS5_DEFAULT_WEIGHTS,
  FSRS6_DEFAULT_WEIGHTS,
  calibrateFsrs6FromLogs,
  clampRetention,
  computeFsrs6Factor,
  computeFsrs6Retrievability,
  computeRetrievability,
  getFsrs6DecayW20,
  initFsrsCard,
  isCardDue,
  migrateLegacySm2ToFsrs,
  previewNextIntervals,
  reviewFsrsCardWithLog,
  scheduleFsrsCard,
  sm2QualityToFsrsRating,
  type FsrsReviewLogEntry,
} from "./fsrs";

describe("FSRS-6 DSR scheduler", () => {
  test("exports 21-weight FSRS6_DEFAULT_WEIGHTS and preserves 19-weight FSRS5_DEFAULT_WEIGHTS", () => {
    expect(FSRS6_DEFAULT_WEIGHTS).toHaveLength(21);
    expect(FSRS6_DEFAULT_WEIGHTS[0]).toBe(0.212);
    expect(FSRS6_DEFAULT_WEIGHTS[20]).toBe(0.1542);
    expect(FSRS5_DEFAULT_WEIGHTS).toHaveLength(19);
    expect(FSRS5_DEFAULT_WEIGHTS[2]).toBe(3.173);
  });

  test("initFsrsCard creates deterministic new card due immediately with schedulerVersion fsrs-6", () => {
    const c = initFsrsCard("2026-11-28");
    expect(c.schedulerVersion).toBe("fsrs-6");
    expect(c.state).toBe("new");
    expect(c.reps).toBe(0);
    expect(c.lapses).toBe(0);
    expect(c.stability).toBe(0);
    expect(c.difficulty).toBe(0);
    expect(c.retrievability).toBe(1);
    expect(c.dueDate).toBe("2026-11-28");
    expect(isCardDue(c, "2026-11-28")).toBe(true);
    expect(isCardDue(c, "2026-11-27")).toBe(true); // new cards are always due
  });

  test("first review ordering: Again <= Hard <= Good <= Easy stability and interval", () => {
    const t0 = "2026-11-27";
    const fresh = initFsrsCard(t0);
    const cAgain = scheduleFsrsCard(fresh, 1, t0);
    const cHard = scheduleFsrsCard(fresh, 2, t0);
    const cGood = scheduleFsrsCard(fresh, 3, t0);
    const cEasy = scheduleFsrsCard(fresh, 4, t0);

    expect(cAgain.schedulerVersion).toBe("fsrs-6");
    expect(cAgain.stability).toBeLessThan(cHard.stability);
    expect(cHard.stability).toBeLessThan(cGood.stability);
    expect(cGood.stability).toBeLessThan(cEasy.stability);

    expect(cAgain.difficulty).toBeGreaterThan(cGood.difficulty);
    expect(cGood.difficulty).toBeGreaterThan(cEasy.difficulty);

    expect(cAgain.state).toBe("learning");
    expect(cAgain.lapses).toBe(1);
    expect(cGood.state).toBe("review");
    // FSRS-6 w[2] = 2.3065 -> round(2.3065) = 2 days from Nov 27
    expect(cGood.dueDate).toBe("2026-11-29");
    // Easy (8.2956 days from Nov 27 -> Dec 05) MUST be capped at exam horizon 2026-12-04
    expect(cEasy.dueDate).toBe(DEFAULT_MAX_DUE_DATE);
  });

  test("FSRS-6 personalizable forgetting curve maintains R(t=S) = 0.9 across w20 and clamps w20", () => {
    expect(getFsrs6DecayW20(0.01)).toBe(0.05);
    expect(getFsrs6DecayW20(0.99)).toBe(0.85);
    expect(getFsrs6DecayW20(undefined)).toBe(DEFAULT_FSRS6_W20);

    for (const w20 of [0.05, 0.1, 0.1542, 0.4, 0.85]) {
      const s = 5.5;
      const rAtS = computeFsrs6Retrievability(s, s, w20);
      expect(rAtS).toBeCloseTo(0.9, 3);
      const factor = computeFsrs6Factor(w20);
      expect(Math.pow(1 + factor, -w20)).toBeCloseTo(0.9, 6);
    }

    // Higher w20 yields steeper long-term forgetting at t > S
    const rLowW20 = computeFsrs6Retrievability(12, 3, 0.1);
    const rHighW20 = computeFsrs6Retrievability(12, 3, 0.7);
    expect(rHighW20).toBeLessThan(rLowW20);

    const t0 = "2026-11-27";
    const c = scheduleFsrsCard(initFsrsCard(t0), 3, t0);
    expect(computeRetrievability(c, t0)).toBe(1);

    const r2 = computeRetrievability(c, "2026-11-29");
    expect(r2).toBeGreaterThan(0.89);
    expect(r2).toBeLessThan(0.93);

    const r7 = computeRetrievability(c, "2026-12-04");
    expect(r7).toBeLessThan(r2);
    expect(r7).toBeGreaterThan(0.7);
  });

  test("FSRS-6 interval inversion scales accurately with custom w20", () => {
    const t0 = "2026-11-20";
    const customWeights = [...FSRS6_DEFAULT_WEIGHTS.slice(0, 20), 0.75];
    const card = scheduleFsrsCard(initFsrsCard(t0), 3, t0, "2026-12-30", 0.9, customWeights);
    // At requestRetention = 0.90, I(0.9, S) = S regardless of w20 -> round(2.3065) = 2
    expect(card.intervalDays).toBe(2);

    // At requestRetention = 0.85, higher w20 decays faster beyond t=S so interval is shorter
    const pDefault85 = previewNextIntervals(card, "2026-11-22", "2026-12-30", 0.85, FSRS6_DEFAULT_WEIGHTS);
    const pSteep85 = previewNextIntervals(card, "2026-11-22", "2026-12-30", 0.85, customWeights);
    expect(pSteep85[3].intervalDays).toBeLessThanOrEqual(pDefault85[3].intervalDays);
  });

  test("FSRS-6 same-day short-term stability update uses w[17..19] with S^(-w19) damping", () => {
    const t0 = "2026-11-28";
    const base = scheduleFsrsCard(initFsrsCard(t0), 3, t0, "2026-12-30");
    // Same-day review (elapsedDays === 0)
    const sameAgain = scheduleFsrsCard(base, 1, t0, "2026-12-30");
    const sameHard = scheduleFsrsCard(base, 2, t0, "2026-12-30");
    const sameGood = scheduleFsrsCard(base, 3, t0, "2026-12-30");
    const sameEasy = scheduleFsrsCard(base, 4, t0, "2026-12-30");

    expect(sameAgain.stability).toBeLessThan(sameHard.stability);
    expect(sameHard.stability).toBeLessThan(sameGood.stability);
    expect(sameGood.stability).toBeLessThan(sameEasy.stability);

    // Exact formula check: S' = S * exp(w17 * (G - 3 + w18)) * S^(-w19)
    const s = base.stability;
    const expectedGoodS = Number(
      (
        s *
        Math.exp(FSRS6_DEFAULT_WEIGHTS[17] * (3 - 3 + FSRS6_DEFAULT_WEIGHTS[18])) *
        Math.pow(s, -FSRS6_DEFAULT_WEIGHTS[19])
      ).toFixed(4)
    );
    expect(sameGood.stability).toBe(expectedGoodS);

    // Higher initial S produces smaller relative growth ratio due to S^(-w19) damping
    const highS = { ...base, stability: 40 };
    const highSameGood = scheduleFsrsCard(highS, 3, t0, "2026-12-30");
    expect(highSameGood.stability / 40).toBeLessThan(sameGood.stability / s);
  });

  test("lapse recovery avoids SM-2 ease-hell (stability recovers cleanly on Good)", () => {
    let card = initFsrsCard("2026-11-20");
    card = scheduleFsrsCard(card, 4, "2026-11-20", "2026-12-30");
    const peakStability = card.stability;
    expect(peakStability).toBeGreaterThan(7);

    // Lapse on Nov 25
    const lapsed = scheduleFsrsCard(card, 1, "2026-11-25", "2026-12-30");
    expect(lapsed.state).toBe("relearning");
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.stability).toBeLessThan(peakStability);
    expect(lapsed.stability).toBeGreaterThan(1);

    // Recover with Good on Nov 26 -> stability grows meaningfully, no ease-hell trap
    const recovered1 = scheduleFsrsCard(lapsed, 3, "2026-11-26", "2026-12-30");
    expect(recovered1.state).toBe("review");
    expect(recovered1.stability).toBeGreaterThan(lapsed.stability);

    const recovered2 = scheduleFsrsCard(recovered1, 3, recovered1.dueDate, "2026-12-30");
    expect(recovered2.stability).toBeGreaterThan(recovered1.stability * 1.3);
  });

  test("exam-horizon cap prevents scheduling any review after 2026-12-04", () => {
    const c1 = scheduleFsrsCard(initFsrsCard("2026-12-01"), 4, "2026-12-01");
    expect(c1.dueDate <= "2026-12-04").toBe(true);
    expect(c1.dueDate).toBe("2026-12-04");

    const c2 = scheduleFsrsCard(initFsrsCard("2026-12-04"), 3, "2026-12-04");
    expect(c2.dueDate).toBe("2026-12-04");
    expect(isCardDue(c2, "2026-12-04")).toBe(true);
  });

  test("determinism: identical inputs produce byte-identical states", () => {
    const a = scheduleFsrsCard(initFsrsCard("2026-11-28"), 3, "2026-11-28");
    const b = scheduleFsrsCard(initFsrsCard("2026-11-28"), 3, "2026-11-28");
    expect(a).toEqual(b);
  });

  test("legacy SM-2 migration & quality mapping", () => {
    expect(sm2QualityToFsrsRating(0)).toBe(1);
    expect(sm2QualityToFsrsRating(1)).toBe(1);
    expect(sm2QualityToFsrsRating(3)).toBe(2);
    expect(sm2QualityToFsrsRating(4)).toBe(3);
    expect(sm2QualityToFsrsRating(5)).toBe(4);

    // Real VOC-001 style entry from user_progress.json
    const migrated = migrateLegacySm2ToFsrs(
      {
        id: "VOC-001",
        repetitions: 1,
        intervalDays: 1,
        easeFactor: 1.82,
        dueAt: "2026-11-29T13:05:06.938Z",
        lastReviewedAt: "2026-11-28T13:05:06.938Z",
        lapses: 1,
      },
      "2026-11-28"
    );

    expect(migrated.id).toBe("VOC-001");
    expect(migrated.schedulerVersion).toBe("fsrs-6");
    expect(migrated.state).toBe("review");
    expect(migrated.lapses).toBe(1);
    expect(migrated.lastReview).toBe("2026-11-28");
    expect(migrated.dueDate).toBe("2026-11-29");
    expect(migrated.stability).toBeGreaterThanOrEqual(1);
    expect(isCardDue(migrated, "2026-11-28")).toBe(false);
    expect(isCardDue(migrated, "2026-11-29")).toBe(true);

    // Low EF 1.3 card migrates without ease-hell and recovers cleanly on Good
    const lowEf = migrateLegacySm2ToFsrs(
      {
        id: "VOC-002",
        repetitions: 0,
        intervalDays: 1,
        easeFactor: 1.3,
        dueAt: "2026-11-29T08:00:00.000Z",
        lastReviewedAt: "2026-11-28T08:00:00.000Z",
        lapses: 3,
      },
      "2026-11-29"
    );
    expect(lowEf.state).toBe("relearning");
    const next = scheduleFsrsCard(lowEf, 3, "2026-11-29");
    expect(next.state).toBe("review");
    expect(next.interval).toBeGreaterThanOrEqual(2);
  });

  test("clampRetention clamps to [0.85, 0.95] and falls back to 0.90 for invalid inputs", () => {
    expect(clampRetention(0.92)).toBe(0.92);
    expect(clampRetention(0.75)).toBe(0.85);
    expect(clampRetention(0.99)).toBe(0.95);
    expect(clampRetention(0.85)).toBe(0.85);
    expect(clampRetention(0.95)).toBe(0.95);
    expect(clampRetention(Number.NaN)).toBe(0.9);
    expect(clampRetention(undefined as unknown as number)).toBe(0.9);
    expect(clampRetention(null as unknown as number)).toBe(0.9);
  });

  test("previewNextIntervals returns all 4 rating previews without mutating card and respects retention & maxDueDate", () => {
    const card = scheduleFsrsCard(initFsrsCard("2026-11-25"), 3, "2026-11-25", "2026-12-30");
    const frozenBefore = JSON.stringify(card);

    const p90 = previewNextIntervals(card, "2026-11-29", "2026-12-30", 0.9);
    const p95 = previewNextIntervals(card, "2026-11-29", "2026-12-30", 0.95);
    const pCapped = previewNextIntervals(card, "2026-11-29", "2026-12-04", 0.85);

    expect(JSON.stringify(card)).toBe(frozenBefore);
    expect(Object.keys(p90).sort()).toEqual(["1", "2", "3", "4"]);
    expect(p90[1].intervalDays).toBe(1);
    expect(p90[1].dueDate).toBe("2026-11-30");
    expect(p90[2].intervalDays).toBeLessThanOrEqual(p90[3].intervalDays);
    expect(p90[3].intervalDays).toBeLessThanOrEqual(p90[4].intervalDays);
    expect(p95[3].intervalDays).toBeLessThanOrEqual(p90[3].intervalDays);
    expect(pCapped[4].dueDate <= "2026-12-04").toBe(true);
    expect(pCapped[4].intervalDays).toBeLessThanOrEqual(5);

    // Null card preview works as fresh card
    const freshPreview = previewNextIntervals(null, "2026-11-29", "2026-12-04", 0.9);
    expect(freshPreview[1]).toEqual({ dueDate: "2026-11-30", intervalDays: 1 });
    expect(freshPreview[3].dueDate).toBe("2026-12-01");
    expect(freshPreview[3].intervalDays).toBe(2);
  });

  test("reviewFsrsCardWithLog returns immutable card + ts-fsrs revlog entry with schedulerVersion fsrs-6", () => {
    const initial = { ...initFsrsCard("2026-11-27"), id: "VOC-010" };
    const frozenInitial = JSON.stringify(initial);

    const r1 = reviewFsrsCardWithLog(initial, 3, "2026-11-27", {
      target: "vocab",
      logId: "REV-1",
      maxDueDate: "2026-12-30",
    });

    expect(JSON.stringify(initial)).toBe(frozenInitial);
    expect(r1.card.state).toBe("review");
    expect(r1.card.schedulerVersion).toBe("fsrs-6");
    expect(r1.revlog).toEqual({
      id: "REV-1",
      itemId: "VOC-010",
      target: "vocab",
      grade: 3,
      timestamp: "2026-11-27T08:00:00.000Z",
      elapsedDays: 0,
      scheduledDays: r1.card.intervalDays!,
      priorState: "new",
      newState: "review",
      priorD: 0,
      priorS: 0,
      newD: r1.card.difficulty,
      newS: r1.card.stability,
      retrievability: 1,
      schedulerVersion: "fsrs-6",
    });

    const frozenAfter1 = JSON.stringify(r1.card);
    const r2 = reviewFsrsCardWithLog(r1.card, 1, "2026-11-30", {
      itemId: "MJ-001",
      target: "question",
      logId: "REV-2",
      maxDueDate: "2026-12-30",
    });

    expect(JSON.stringify(r1.card)).toBe(frozenAfter1);
    expect(r2.revlog.id).toBe("REV-2");
    expect(r2.revlog.itemId).toBe("MJ-001");
    expect(r2.revlog.target).toBe("question");
    expect(r2.revlog.grade).toBe(1);
    expect(r2.revlog.elapsedDays).toBe(3);
    expect(r2.revlog.scheduledDays).toBe(1);
    expect(r2.revlog.priorState).toBe("review");
    expect(r2.revlog.newState).toBe("relearning");
    expect(r2.revlog.priorD).toBe(r1.card.difficulty);
    expect(r2.revlog.priorS).toBe(r1.card.stability);
    expect(r2.revlog.newD).toBe(r2.card.difficulty);
    expect(r2.revlog.newS).toBe(r2.card.stability);
    expect(r2.revlog.retrievability).toBeGreaterThan(0.88);
    expect(r2.revlog.retrievability).toBeLessThan(0.93);
    expect(r2.revlog.schedulerVersion).toBe("fsrs-6");
  });

  test("calibrateFsrs6FromLogs returns uncalibrated default when < 20 eligible non-same-day logs exist", () => {
    const sameDayOnly: Partial<FsrsReviewLogEntry>[] = Array.from({ length: 25 }, (_, i) => ({
      id: `SD-${i}`,
      elapsedDays: 0,
      priorS: 2,
      grade: 3 as const,
    }));
    const fewEligible: Partial<FsrsReviewLogEntry>[] = [
      ...sameDayOnly,
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `ND-${i}`,
        elapsedDays: 2,
        priorS: 2,
        grade: 3 as const,
      })),
    ];

    const res = calibrateFsrs6FromLogs(fewEligible);
    expect(res.calibrated).toBe(false);
    expect(res.w20).toBe(0.1542);
    expect(res.sampleCount).toBe(35);
    expect(res.eligibleCount).toBe(10);
    expect(res.logLoss).toBeGreaterThan(0);
    expect(res.curvePoints.map((p) => p.day)).toEqual([0, 1, 2, 3, 5, 7]);
    expect(res.curvePoints[0].predictedR).toBe(1);
    expect(res.curvePoints[1].predictedR).toBeCloseTo(0.9, 3);
  });

  test("calibrateFsrs6FromLogs optimizes w20 deterministically when >= 20 eligible logs exist", () => {
    // Mostly lapses at t > S -> steeper forgetting curve (higher w20) lowers log-loss
    const steepLogs: Partial<FsrsReviewLogEntry>[] = Array.from({ length: 24 }, (_, i) => ({
      id: `STEEP-${i}`,
      elapsedDays: 6,
      priorS: 2,
      grade: i % 4 === 0 ? (3 as const) : (1 as const),
    }));
    const steepCal = calibrateFsrs6FromLogs(steepLogs);
    expect(steepCal.calibrated).toBe(true);
    expect(steepCal.eligibleCount).toBe(24);
    expect(steepCal.w20).toBeGreaterThan(0.1542);
    expect(steepCal.w20).toBeLessThanOrEqual(0.8);
    expect(steepCal.logLoss).toBeLessThanOrEqual(steepCal.defaultLogLoss);
    expect(steepCal.weights).toHaveLength(21);
    expect(steepCal.weights[20]).toBe(steepCal.w20);

    // Deterministic repeat check
    expect(calibrateFsrs6FromLogs(steepLogs)).toEqual(steepCal);

    // Mostly strong recalls far past S -> flatter curve (lower w20) lowers log-loss
    const flatLogs: Partial<FsrsReviewLogEntry>[] = Array.from({ length: 24 }, (_, i) => ({
      id: `FLAT-${i}`,
      elapsedDays: 10,
      priorS: 2,
      grade: 3 as const,
    }));
    const flatCal = calibrateFsrs6FromLogs(flatLogs);
    expect(flatCal.calibrated).toBe(true);
    expect(flatCal.w20).toBeLessThan(0.1542);
    expect(flatCal.w20).toBeGreaterThanOrEqual(0.1);
    expect(flatCal.logLoss).toBeLessThanOrEqual(flatCal.defaultLogLoss);
  });
});
