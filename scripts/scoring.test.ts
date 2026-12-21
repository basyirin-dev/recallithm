import { describe, expect, test } from "bun:test";
import {
  ALL_DOMAINS,
  BLUEBOOK_INFLATION_BUFFER,
  DEFAULT_BASELINE_STATE,
  DEFAULT_DAILY_PLAN,
  ENABLE_LEGACY_SM2,
  classifyAnswerChange,
  computeDecayAwareReadiness,
  computeDec5RetentionForecast,
  computeFatigueGuardrail,
  computeMeaningfulStreak,
  computePostAttemptTimeReport,
  computeSessionStaminaSplit,
  computeStudyDay,
  computeTimeAccuracyQuadrants,
  generateIcsFromPlan,
  getColdResolveQueue,
  inferRootCause,
  isSprEquivalent,
  normalizeErrorCategory,
  predictSectionScore,
  predictTotalFromDomainStats,
  rebalanceSchedule,
  routeModule2,
  updateSm2Card,
  type AttemptRecord,
  type MissJournalEntry,
} from "./scoring";

describe("routeModule2 adaptive threshold", () => {
  test("routes >= 65% to hard and < 65% to easy", () => {
    expect(routeModule2("RW", 18, 27)).toBe("hard"); // 66.7%
    expect(routeModule2("RW", 17, 27)).toBe("easy"); // 63.0%
    expect(routeModule2("Math", 15, 22)).toBe("hard"); // 68.2%
    expect(routeModule2("Math", 14, 22)).toBe("easy"); // 63.6%
    expect(routeModule2("Math", 65, 100)).toBe("hard"); // exact 65.0%
    expect(routeModule2("Math", 64, 100)).toBe("easy"); // 64.0%
    expect(routeModule2("RW", 0, 0)).toBe("easy");
  });
});

describe("predictSectionScore bounds, monotonicity, caps, and Practice 4 calibration", () => {
  test("stays within 200-800 in 10-point increments and respects Easy M2 cap vs Hard M2 ceiling", () => {
    for (const section of ["RW", "Math"] as const) {
      const m1Total = section === "RW" ? 27 : 22;
      const m2Total = section === "RW" ? 27 : 22;

      const minEasy = predictSectionScore(section, 0, m1Total, 0, m2Total, "easy");
      const maxEasy = predictSectionScore(section, m1Total, m1Total, m2Total, m2Total, "easy");
      const minHard = predictSectionScore(section, 0, m1Total, 0, m2Total, "hard");
      const maxHard = predictSectionScore(section, m1Total, m1Total, m2Total, m2Total, "hard");

      expect(minEasy).toBe(200);
      expect(maxEasy).toBeLessThanOrEqual(630);
      expect(maxEasy).toBeGreaterThanOrEqual(600);
      expect(minHard).toBe(200);
      expect(maxHard).toBe(800);

      // Monotonicity across both M1 and M2
      for (const track of ["easy", "hard"] as const) {
        let prevM1 = 0;
        for (let m1 = 0; m1 <= m1Total; m1++) {
          const s = predictSectionScore(section, m1, m1Total, Math.floor(m2Total / 2), m2Total, track);
          expect(s % 10).toBe(0);
          expect(s).toBeGreaterThanOrEqual(200);
          expect(s).toBeLessThanOrEqual(800);
          expect(s).toBeGreaterThanOrEqual(prevM1);
          prevM1 = s;
        }

        let prevM2 = 0;
        for (let m2 = 0; m2 <= m2Total; m2++) {
          const s = predictSectionScore(section, Math.floor(m1Total * 0.7), m1Total, m2, m2Total, track);
          expect(s % 10).toBe(0);
          expect(s).toBeGreaterThanOrEqual(prevM2);
          prevM2 = s;
        }
      }
    }
  });

  test("calibrates cleanly to Practice 4 baseline (39/54 RW ≈ 620, 25/44 Math ≈ 570)", () => {
    const rw = predictSectionScore("RW", 21, 27, 18, 27, "hard");
    const math = predictSectionScore("Math", 15, 22, 10, 22, "hard");
    expect(Math.abs(rw - 620)).toBeLessThanOrEqual(20);
    expect(Math.abs(math - 570)).toBeLessThanOrEqual(20);
    expect(rw + math).toBeGreaterThanOrEqual(1160);
    expect(rw + math).toBeLessThanOrEqual(1220);
  });
});

describe("predictTotalFromDomainStats", () => {
  test("returns baseline 1190 (620 RW + 570 Math) when no attempts exist yet", () => {
    const res = predictTotalFromDomainStats([], DEFAULT_BASELINE_STATE);
    expect(res.rw).toBe(620);
    expect(res.math).toBe(570);
    expect(res.total).toBe(1190);
    expect(res.confidence_band.low).toBeLessThan(res.total);
    expect(res.confidence_band.high).toBeGreaterThan(res.total);
    expect(Object.keys(res.domain_mastery).sort()).toEqual([...ALL_DOMAINS].sort());
  });

  test("raises predicted total and updates domain pacing when strong timed attempts are logged", () => {
    const strongAttempts: AttemptRecord[] = [];
    for (let i = 0; i < 20; i++) {
      strongAttempts.push({
        section: "RW",
        domain: "Standard English Conventions",
        correct: true,
        timeSec: 52,
      });
      strongAttempts.push({
        section: "Math",
        domain: "Geometry and Trigonometry",
        correct: true,
        timeSec: 75,
      });
      strongAttempts.push({
        section: "Math",
        domain: "Problem-Solving and Data Analysis",
        correct: true,
        timeSec: 80,
      });
    }
    const res = predictTotalFromDomainStats(strongAttempts, DEFAULT_BASELINE_STATE);
    expect(res.total).toBeGreaterThan(1260);
    expect(res.total).toBeLessThanOrEqual(1600);
    expect(res.domain_mastery["Standard English Conventions"].pacingStatus).toBe("fast");
    expect(res.domain_mastery["Geometry and Trigonometry"].accuracy).toBe(1);
    expect(res.pacing_summary.rwAvgSec).toBe(52);
    expect(res.pacing_summary.rwTargetSec).toBe(71);
    expect(res.pacing_summary.mathTargetSec).toBe(95);
  });

  test("preserves baselineBars when n=0 and rises monotonically for Day 1 84.6% Math & 7/7 domain preservation", () => {
    const empty = predictTotalFromDomainStats([], DEFAULT_BASELINE_STATE);
    for (const domain of ALL_DOMAINS) {
      expect(empty.domain_mastery[domain].projectedBars).toBe(
        DEFAULT_BASELINE_STATE.candidate_baseline.domains[domain].bars
      );
    }

    const day1Attempts: AttemptRecord[] = [
      // RW: Info 1/2, Expr 1/1, Craft 5/6, SEC 18/21
      { section: "RW", domain: "Information and Ideas", correct: true, timeSec: 47 },
      { section: "RW", domain: "Information and Ideas", correct: false, timeSec: 36 },
      { section: "RW", domain: "Expression of Ideas", correct: true, timeSec: 15 },
      ...Array.from({ length: 5 }, () => ({ section: "RW" as const, domain: "Craft and Structure", correct: true, timeSec: 18 })),
      { section: "RW", domain: "Craft and Structure", correct: false, timeSec: 16 },
      ...Array.from({ length: 18 }, () => ({ section: "RW" as const, domain: "Standard English Conventions", correct: true, timeSec: 32 })),
      ...Array.from({ length: 3 }, () => ({ section: "RW" as const, domain: "Standard English Conventions", correct: false, timeSec: 32 })),
      // Math: Algebra 5/6, AdvMath 2/2, PSDA 4/5, GeoTrig 0/0 (11/13 = 84.6%)
      ...Array.from({ length: 5 }, () => ({ section: "Math" as const, domain: "Algebra", correct: true, timeSec: 60 })),
      { section: "Math", domain: "Algebra", correct: false, timeSec: 60 },
      ...Array.from({ length: 2 }, () => ({ section: "Math" as const, domain: "Advanced Math", correct: true, timeSec: 36 })),
      ...Array.from({ length: 4 }, () => ({ section: "Math" as const, domain: "Problem-Solving and Data Analysis", correct: true, timeSec: 68 })),
      { section: "Math", domain: "Problem-Solving and Data Analysis", correct: false, timeSec: 68 },
    ];

    const res = predictTotalFromDomainStats(day1Attempts, DEFAULT_BASELINE_STATE);
    expect(res.rw).toBeGreaterThan(620);
    expect(res.math).toBeGreaterThan(570);
    expect(res.total).toBeGreaterThan(1190);
    expect(res.domain_mastery["Expression of Ideas"].projectedBars).toBe(7);
    expect(res.domain_mastery["Craft and Structure"].projectedBars).toBe(7);
    expect(res.domain_mastery["Advanced Math"].projectedBars).toBe(6);
    expect(res.domain_mastery["Standard English Conventions"].projectedBars).toBeGreaterThanOrEqual(5);
    expect(res.domain_mastery["Geometry and Trigonometry"].projectedBars).toBe(4);
  });
});

describe("rebalanceSchedule", () => {
  test("adds targeted drills for low-accuracy or slow domains while preserving Bluebook Days 4 & 7 and Day 8 taper", () => {
    const attempts: AttemptRecord[] = [
      { section: "RW", domain: "Standard English Conventions", correct: false, timeSec: 90 },
      { section: "RW", domain: "Standard English Conventions", correct: false, timeSec: 88 },
      { section: "Math", domain: "Geometry and Trigonometry", correct: true, timeSec: 130 },
      { section: "Math", domain: "Algebra", correct: true, timeSec: 60 },
    ];
    const stats = predictTotalFromDomainStats(attempts, DEFAULT_BASELINE_STATE).domain_mastery;
    const plan = rebalanceSchedule(
      DEFAULT_BASELINE_STATE.daily_plan,
      stats,
      DEFAULT_BASELINE_STATE.exam_date
    );

    expect(plan).toHaveLength(8);
    // Day 1 should have extra drills targeting slow/low-accuracy domains
    expect(plan[0].recommended_extra_drills!.length).toBeGreaterThan(0);
    const targetedDomains = plan[0].recommended_extra_drills!.map((d) => d.domain);
    expect(targetedDomains).toContain("Standard English Conventions");

    // Day 4 & Day 7 Bluebook days preserved with 0 extra drills
    expect(plan[3].bluebook_day).toBe(true);
    expect(plan[3].recommended_extra_drills).toEqual([]);
    expect(plan[6].bluebook_day).toBe(true);
    expect(plan[6].recommended_extra_drills).toEqual([]);

    // Day 8 taper preserved
    expect(plan[7].taper_day).toBe(true);
    expect(plan[7].recommended_extra_drills).toEqual([]);
  });
});

describe("updateSm2Card spaced repetition", () => {
  test("implements deterministic SM-2 intervals and lapse resets", () => {
    const t0 = "2026-11-27T08:00:00.000Z";
    const c1 = updateSm2Card(null, 4, t0);
    expect(c1.repetitions).toBe(1);
    expect(c1.intervalDays).toBe(1);
    expect(c1.dueAt).toBe("2026-11-28T08:00:00.000Z");

    const c2 = updateSm2Card(c1, 4, c1.dueAt);
    expect(c2.repetitions).toBe(2);
    expect(c2.intervalDays).toBe(6);
    expect(c2.dueAt).toBe("2026-12-04T08:00:00.000Z");

    const c3 = updateSm2Card(c2, 5, c2.dueAt);
    expect(c3.repetitions).toBe(3);
    expect(c3.intervalDays).toBeGreaterThanOrEqual(14);
    expect(c3.easeFactor).toBeGreaterThanOrEqual(2.5);

    // Lapse (quality < 3) resets repetitions to 0 and interval to 1 day
    const lapse = updateSm2Card(c3, 1, c3.dueAt);
    expect(lapse.repetitions).toBe(0);
    expect(lapse.intervalDays).toBe(1);
    expect(lapse.lapses).toBe(1);
    expect(lapse.easeFactor).toBeGreaterThanOrEqual(1.3);
  });
});

describe("generateIcsFromPlan", () => {
  test("produces valid RFC 5545 calendar with VEVENTs for all 8 days plus Dec 5 exam", () => {
    const ics = generateIcsFromPlan(DEFAULT_BASELINE_STATE.daily_plan, "2026-12-05");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("TZID:Asia/Kuala_Lumpur");
    expect(ics).toContain("20261127T080000");
    expect(ics).toContain("20261205T080000");
    const eventCount = (ics.match(/BEGIN:VEVENT/g) ?? []).length;
    expect(eventCount).toBe(17); // 8*2 blocks + 1 exam day
  });
});

describe("isSprEquivalent numeric SPR matching", () => {
  test("matches equivalent fractions, decimals, signs, and rejects invalid/wrong values", () => {
    expect(isSprEquivalent("0.5", "1/2")).toBe(true);
    expect(isSprEquivalent(".5", "0.50")).toBe(true);
    expect(isSprEquivalent("-3/4", "-0.75")).toBe(true);
    expect(isSprEquivalent("1,200", "1200")).toBe(true);
    expect(isSprEquivalent("1200", "1,200")).toBe(true);
    expect(isSprEquivalent(" 7/2 ", "3.5")).toBe(true);
    expect(isSprEquivalent("0.5", "1/3")).toBe(false);
    expect(isSprEquivalent("1/0", "0")).toBe(false);
    expect(isSprEquivalent("", "5")).toBe(false);
  });

  test("supports CB acceptedAnswers arrays, comma-separated canonicals, and 4-decimal tolerance while keeping integers/short decimals strict", () => {
    // acceptedAnswers array matching
    expect(isSprEquivalent(".1764", "3/17", [".1764", ".1765", "3/17"])).toBe(true);
    expect(isSprEquivalent(".1765", "3/17", [".1764", ".1765", "3/17"])).toBe(true);
    expect(isSprEquivalent("3/17", ".1764", [".1764", ".1765", "3/17"])).toBe(true);
    expect(isSprEquivalent(".1764", "", [".1764", ".1765", "3/17"])).toBe(true);

    // Comma-separated canonical strings
    expect(isSprEquivalent(".1765", ".1764, .1765, 3/17")).toBe(true);
    expect(isSprEquivalent("3/17", ".1764,.1765,3/17")).toBe(true);
    expect(isSprEquivalent("-2", "2, -2")).toBe(true);
    expect(isSprEquivalent("2", "2,-2")).toBe(true);
    expect(isSprEquivalent("1500", "1,200, 1,500")).toBe(true);

    // 4-decimal CB truncated decimal tolerance (<= 1e-3)
    expect(isSprEquivalent(".1764", "3/17")).toBe(true);
    expect(isSprEquivalent("3/17", ".1764")).toBe(true);
    expect(isSprEquivalent(".6666", "2/3")).toBe(true);
    expect(isSprEquivalent(".6667", "2/3")).toBe(true);
    expect(isSprEquivalent(".17", "3/17")).toBe(false);

    // Strict matching on integers and short decimals
    expect(isSprEquivalent("5.0005", "5")).toBe(false);
    expect(isSprEquivalent("5.0001", "5")).toBe(false);
    expect(isSprEquivalent("0.5005", "0.5")).toBe(false);
    expect(isSprEquivalent("0.5005", "1/2")).toBe(false);
    expect(isSprEquivalent("0.1255", "0.125")).toBe(false);
  });
});

describe("Bluebook inflation buffer & DEFAULT_DAILY_PLAN", () => {
  test("computes bluebook_buffered_total with BLUEBOOK_INFLATION_BUFFER=50 and goal string", () => {
    expect(BLUEBOOK_INFLATION_BUFFER).toBe(50);
    const baselineRes = predictTotalFromDomainStats([], DEFAULT_BASELINE_STATE);
    expect(baselineRes.total).toBe(1190);
    expect(baselineRes.bluebook_buffered_total).toBe(1140);
    expect(baselineRes.bluebook_target_for_goal).toBe("1450–1500");

    const floorRes = predictTotalFromDomainStats([], {
      ...DEFAULT_BASELINE_STATE,
      candidate_baseline: {
        ...DEFAULT_BASELINE_STATE.candidate_baseline,
        total: 400,
        rw: 200,
        math: 200,
      },
    });
    expect(floorRes.total).toBe(400);
    expect(floorRes.bluebook_buffered_total).toBe(400);
  });

  test("DEFAULT_DAILY_PLAN covers Days 1-8 with Bluebook on Days 4 & 7 and taper on Day 8", () => {
    expect(DEFAULT_DAILY_PLAN).toHaveLength(8);
    expect(DEFAULT_DAILY_PLAN[3].bluebook_day).toBe(true);
    expect(DEFAULT_DAILY_PLAN[6].bluebook_day).toBe(true);
    expect(DEFAULT_DAILY_PLAN[7].taper_day).toBe(true);
    expect(computeStudyDay(Date.parse("2026-11-27T01:00:00Z"))).toBe(1);
    expect(computeStudyDay(Date.parse("2026-11-30T01:00:00Z"))).toBe(4);
    expect(computeStudyDay(Date.parse("2026-12-04T01:00:00Z"))).toBe(8);
    expect(computeStudyDay(Date.parse("2026-12-10T01:00:00Z"))).toBe(8);
  });
});

describe("getColdResolveQueue", () => {
  const mkEntry = (
    id: string,
    dayLogged: number,
    createdAt: string,
    coldResolved = false
  ): MissJournalEntry => ({
    id,
    questionId: `Q-${id}`,
    section: "Math",
    domain: "Algebra",
    dayLogged,
    createdAt,
    whyMissed: "rushed",
    trapTemptation: "sign flip",
    fixingRule: "check in Desmos",
    coldResolved,
    coldResolvedAt: coldResolved ? "2026-12-02T09:00:00.000Z" : null,
    coldAttempts: coldResolved ? 1 : 0,
  });

  test("returns unresolved entries <= maxDayLogged sorted oldest-first by dayLogged then createdAt", () => {
    const entries: MissJournalEntry[] = [
      mkEntry("d5", 5, "2026-12-01T08:00:00Z", false),
      mkEntry("d3-late", 3, "2026-11-29T12:00:00Z", false),
      mkEntry("d1-resolved", 1, "2026-11-27T08:00:00Z", true),
      mkEntry("d3-early", 3, "2026-11-29T08:00:00Z", false),
      mkEntry("d1-open", 1, "2026-11-27T10:00:00Z", false),
    ];

    const queue = getColdResolveQueue(entries, 4);
    expect(queue.map((e) => e.id)).toEqual(["d1-open", "d3-early", "d3-late"]);
  });

  test("falls back to all unresolved entries sorted oldest-first when none <= maxDayLogged", () => {
    const entries: MissJournalEntry[] = [
      mkEntry("d6", 6, "2026-12-02T08:00:00Z", false),
      mkEntry("d5", 5, "2026-12-01T09:00:00Z", false),
      mkEntry("d2-done", 2, "2026-11-28T08:00:00Z", true),
    ];

    const queue = getColdResolveQueue(entries, 4);
    expect(queue.map((e) => e.id)).toEqual(["d5", "d6"]);
    expect(getColdResolveQueue([], 4)).toEqual([]);
  });
});

describe("inferRootCause deterministic classifier", () => {
  test("respects explicit rootCause when set and classifies all 5 root-cause categories accurately", () => {
    expect(
      inferRootCause({
        rootCause: "careless",
        section: "RW",
        whyMissed: "rushed at 12s",
        trapTemptation: "",
        fixingRule: "",
      })
    ).toBe("careless");

    expect(
      inferRootCause({
        section: "Math",
        whyMissed: "Panicked at (x-19)/24 = (x-19)/8 by hand",
        trapTemptation: "Dividing out (x-19) gave 3",
        fixingRule: "Panic Rule = y = LHS & y = RHS in Desmos",
      })
    ).toBe("pacing_panic");

    expect(
      inferRootCause({
        section: "Math",
        whyMissed: "Subtracted 12 instead of 12 * 1.20 doing decimals mentally",
        trapTemptation: "Easy-looking numbers tempted mental math",
        fixingRule: "Zero Mental Decimals — type b + rate(t) in Desmos immediately",
      })
    ).toBe("desmos_missed");

    expect(
      inferRootCause({
        section: "Math",
        whyMissed: "Algebra slip isolating x instead of factoring target expression",
        trapTemptation: "Sign flip on negative coefficient",
        fixingRule: "Double-check arithmetic and sign",
      })
    ).toBe("careless");

    expect(
      inferRootCause({
        section: "RW",
        whyMissed: "Selected C (inaccurate conclusions) instead of B",
        trapTemptation: "Sounded plausible and implanted an unmentioned relationship",
        fixingRule: "Word-by-Word Elimination",
      })
    ).toBe("misread_trap");

    expect(
      inferRootCause({
        section: "RW",
        whyMissed: "Selected D (grains physical properties) instead of B (grains' physical properties)",
        trapTemptation: "Plural grains looked acceptable by ear",
        fixingRule: "Possessive 'of the X' Test: plural possessive grains'",
      })
    ).toBe("conceptual");
  });
});

describe("classifyAnswerChange", () => {
  test("classifies kept_right, kept_wrong, wrong_to_right, right_to_wrong, wrong_to_wrong, and fallback/unknown", () => {
    expect(classifyAnswerChange("b", " B ", "b")).toBe("kept_right");
    expect(classifyAnswerChange("a", "A", "c")).toBe("kept_wrong");
    expect(classifyAnswerChange("a", "C", "c")).toBe("wrong_to_right");
    expect(classifyAnswerChange("c", "b", "C")).toBe("right_to_wrong");
    expect(classifyAnswerChange("a", "b", "c")).toBe("wrong_to_wrong");

    // Fallback when firstAnswer omitted
    expect(classifyAnswerChange(undefined, "b", "B")).toBe("kept_right");
    expect(classifyAnswerChange("", "a", "B")).toBe("kept_wrong");

    // Missing finalAnswer or correctAnswer -> unknown
    expect(classifyAnswerChange("a", "", "b")).toBe("unknown");
    expect(classifyAnswerChange("a", "b", null)).toBe("unknown");
    expect(classifyAnswerChange(undefined, undefined, undefined)).toBe("unknown");
  });
});

describe("computeSessionStaminaSplit", () => {
  test("groups by KL (+08:00) date for days with >= 4 attempts and computes half-split metrics", () => {
    // 2026-11-28T16:30:00Z is 2026-11-29 00:30+08:00 (Day 3 in KL!)
    const attempts = [
      // Day 2 KL (2026-11-28): 4 attempts -> first 2 right (30s, 40s), second 2 wrong (80s, 90s)
      { timestamp: "2026-11-28T02:00:00.000Z", correct: true, timeSec: 30 },
      { timestamp: "2026-11-28T03:00:00.000Z", correct: true, timeSec: 40 },
      { timestamp: "2026-11-28T04:00:00.000Z", correct: false, timeSec: 80 },
      { timestamp: "2026-11-28T05:00:00.000Z", correct: false, timeSec: 90 },
      // Day 3 KL (2026-11-29): only 2 attempts (< 4), ignored when >=4 day exists
      { timestamp: "2026-11-28T16:30:00.000Z", correct: false, timeSec: 50 },
      { timestamp: "2026-11-28T17:00:00.000Z", correct: true, timeSec: 50 },
    ];

    const split = computeSessionStaminaSplit(attempts);
    expect(split).toEqual({
      first_half_n: 2,
      first_half_acc: 1,
      first_half_avg_sec: 35,
      second_half_n: 2,
      second_half_acc: 0,
      second_half_avg_sec: 85,
      acc_delta_pp: -100,
    });
  });

  test("falls back to chronological split when no single day has >= 4 attempts, and zeroes when < 4 total", () => {
    expect(computeSessionStaminaSplit([{ timestamp: "2026-11-28T01:00:00Z", correct: true, timeSec: 20 }])).toEqual({
      first_half_n: 0,
      first_half_acc: 0,
      first_half_avg_sec: 0,
      second_half_n: 0,
      second_half_acc: 0,
      second_half_avg_sec: 0,
      acc_delta_pp: 0,
    });

    const split = computeSessionStaminaSplit([
      { timestamp: "2026-11-27T01:00:00Z", correct: false, timeSec: 40 },
      { timestamp: "2026-11-27T02:00:00Z", correct: true, timeSec: 60 },
      { timestamp: "2026-11-28T01:00:00Z", correct: true, timeSec: 20 },
      { timestamp: "2026-11-28T02:00:00Z", correct: true, timeSec: 30 },
    ]);
    expect(split.first_half_n).toBe(2);
    expect(split.first_half_acc).toBe(0.5);
    expect(split.second_half_n).toBe(2);
    expect(split.second_half_acc).toBe(1);
    expect(split.acc_delta_pp).toBe(50);
  });
});

describe("computeFatigueGuardrail", () => {
  test("triggers stop, caution, and ok thresholds accurately", () => {
    const okRes = computeFatigueGuardrail(40, { fatigue: 2, focusScore: 4, sleepHours: 8 });
    expect(okRes.level).toBe("ok");
    expect(okRes.today_attempts).toBe(40);
    expect(okRes.fatigue).toBe(2);
    expect(okRes.focus_score).toBe(4);
    expect(okRes.sleep_hours).toBe(8);

    expect(computeFatigueGuardrail(85, { fatigue: 1, focusScore: 4 }).level).toBe("caution");
    expect(computeFatigueGuardrail(20, { fatigue: 3, focusScore: 4 }).level).toBe("caution");
    expect(computeFatigueGuardrail(20, { fatigue: 1, focusScore: 2 }).level).toBe("caution");

    expect(computeFatigueGuardrail(115, { fatigue: 1, focusScore: 5 }).level).toBe("stop");
    expect(computeFatigueGuardrail(10, { fatigue: 4, focusScore: 4 }).level).toBe("stop");
    expect(computeFatigueGuardrail(0, null).level).toBe("ok");
  });
});

describe("Pillars 3, 8, 9, 10: ENABLE_LEGACY_SM2, error categories, time report, decay readiness, meaningful streak", () => {
  test("ENABLE_LEGACY_SM2 is false while updateSm2Card remains directly testable", () => {
    expect(ENABLE_LEGACY_SM2).toBe(false);
    expect(typeof updateSm2Card).toBe("function");
  });

  test("normalizeErrorCategory maps canonical categories and legacy rootCauses cleanly", () => {
    expect(normalizeErrorCategory("threshold_confusion")).toBe("threshold_confusion");
    expect(normalizeErrorCategory("Bias / Second-Guess")).toBe("bias");
    expect(normalizeErrorCategory("knowledge gap")).toBe("knowledge_gap");
    expect(normalizeErrorCategory(undefined, "conceptual")).toBe("knowledge_gap");
    expect(normalizeErrorCategory(undefined, "desmos_missed")).toBe("knowledge_gap");
    expect(normalizeErrorCategory(undefined, "misread_trap")).toBe("misread");
    expect(normalizeErrorCategory(undefined, "careless")).toBe("misread");
    expect(normalizeErrorCategory(undefined, "pacing_panic")).toBe("timing");
    expect(normalizeErrorCategory(null, null)).toBe("knowledge_gap");
  });

  test("computePostAttemptTimeReport surfaces top 3 time sinks and rush-correlated errors", () => {
    const report = computePostAttemptTimeReport([
      { questionId: "Q1", section: "RW", domain: "Craft and Structure", skill: "Words in Context", timeSec: 12, targetSec: 71, correct: false, timestamp: "2026-11-29T01:00:00Z" },
      { questionId: "Q2", section: "Math", domain: "Algebra", skill: "Linear functions", timeSec: 180, targetSec: 95, correct: false, timestamp: "2026-11-29T01:05:00Z" },
      { questionId: "Q3", section: "Math", domain: "Circles", skill: "Circles", timeSec: 150, targetSec: 95, correct: true, timestamp: "2026-11-29T01:10:00Z" },
      { questionId: "Q4", section: "RW", domain: "Information and Ideas", skill: "Inferences", timeSec: 110, targetSec: 71, correct: false, timestamp: "2026-11-29T01:15:00Z" },
      { questionId: "Q5", section: "Math", domain: "Algebra", skill: "Linear functions", timeSec: 20, targetSec: 95, correct: true, timestamp: "2026-11-29T01:20:00Z" },
      { questionId: "Q6", section: "Math", domain: "Geometry and Trigonometry", skill: "Area and volume", timeSec: 18, targetSec: 95, correct: false, timestamp: "2026-11-29T01:25:00Z" },
    ]);

    expect(report.top_time_sinks).toHaveLength(3);
    expect(report.top_time_sinks.map((s) => s.question_id)).toEqual(["Q2", "Q3", "Q4"]);
    expect(report.rush_correlated_errors.map((r) => r.question_id)).toEqual(["Q1", "Q6"]);
    expect(report.rush_correlated_count).toBe(2);
    expect(report.total_time_sec).toBe(490);
    expect(report.avg_sec).toBe(82);
    expect(report.over_pace_count).toBe(3);
  });

  test("computeDecayAwareReadiness weights 35/20/30/15 and missed/overdue reviews measurably lower readiness", () => {
    const fresh = computeDecayAwareReadiness({
      masteryPct: 80,
      coveragePct: 75,
      dueCards: 0,
      totalActiveCards: 20,
      overdueDaysSum: 0,
      daysToExam: 5,
    });
    const mildDue = computeDecayAwareReadiness({
      masteryPct: 80,
      coveragePct: 75,
      dueCards: 6,
      totalActiveCards: 20,
      overdueDaysSum: 8,
      daysToExam: 5,
    });
    const heavyOverdue = computeDecayAwareReadiness({
      masteryPct: 80,
      coveragePct: 75,
      dueCards: 16,
      totalActiveCards: 20,
      overdueDaysSum: 40,
      daysToExam: 5,
    });

    expect(fresh.weights).toEqual({
      mastery: 0.35,
      coverage: 0.2,
      review_currency: 0.3,
      exam_preparedness: 0.15,
    });
    expect(fresh.review_currency_pct).toBe(100);
    expect(fresh.decay_penalty_pts).toBe(0);
    expect(mildDue.review_currency_pct).toBeLessThan(fresh.review_currency_pct);
    expect(mildDue.overall_pct).toBeLessThan(fresh.overall_pct);
    expect(heavyOverdue.review_currency_pct).toBeLessThan(mildDue.review_currency_pct);
    expect(heavyOverdue.overall_pct).toBeLessThan(mildDue.overall_pct);
    expect(heavyOverdue.decay_penalty_pts).toBeGreaterThan(mildDue.decay_penalty_pts);
  });

  test("computeMeaningfulStreak counts attempts or FSRS reviewLogs in KL (+08:00) and breaks when a day has 0 review activity", () => {
    // 2026-11-27T16:30:00Z is 2026-11-28 00:30+08:00 in KL!
    const attempts = [
      { timestamp: "2026-11-27T04:00:00.000Z" }, // Nov 27 KL
      { timestamp: "2026-11-27T16:30:00.000Z" }, // Nov 28 KL
    ];
    const reviewLogs = [
      {
        id: "R1",
        itemId: "VOC-001",
        target: "vocab" as const,
        grade: 3 as const,
        timestamp: "2026-11-29T02:00:00.000Z", // Nov 29 KL
        elapsedDays: 1,
        scheduledDays: 3,
        priorState: "new" as const,
        newState: "review" as const,
        priorD: 0,
        priorS: 0,
        newD: 5,
        newS: 3,
        retrievability: 1,
      },
    ];

    const alive = computeMeaningfulStreak(attempts, reviewLogs, "2026-11-29");
    expect(alive.current).toBe(3);
    expect(alive.longest).toBe(3);
    expect(alive.lastDate).toBe("2026-11-29");
    expect(alive.activeDays).toBe(3);

    // Skipping Nov 30 (0 attempts and 0 reviewLogs) -> by Dec 01 streak is broken (0)!
    const brokenAfterGap = computeMeaningfulStreak(attempts, reviewLogs, "2026-12-01");
    expect(brokenAfterGap.current).toBe(0);
    expect(brokenAfterGap.longest).toBe(3);

    // Resuming on Dec 01 starts a new streak of 1 (not 4)
    const resumed = computeMeaningfulStreak(
      [...attempts, { timestamp: "2026-12-01T01:00:00.000Z" }],
      reviewLogs,
      "2026-12-01"
    );
    expect(resumed.current).toBe(1);
    expect(resumed.longest).toBe(3);

    // Empty activity -> 0
    expect(computeMeaningfulStreak([], [], "2026-11-29")).toEqual({
      current: 0,
      longest: 0,
      lastDate: null,
      activeDays: 0,
    });
  });
});

describe("Time-Accuracy Quadrants & Dec 5 Retention Forecast", () => {
  test("computeTimeAccuracyQuadrants classifies all 4 quadrants, slow_sink_error, pct, and sample questionIds", () => {
    const res = computeTimeAccuracyQuadrants([
      // fast_accurate: RW <= 71s
      { questionId: "Q-FA1", section: "RW", domain: "Craft and Structure", correct: true, timeSec: 71 },
      // deliberate_accurate: Math > 95s
      { questionId: "Q-DA1", section: "Math", domain: "Algebra", correct: true, timeSec: 110 },
      // rush_error: !correct && < 25s
      { questionId: "Q-RE1", section: "RW", domain: "Standard English Conventions", correct: false, timeSec: 12 },
      { questionId: "Q-RE2", section: "Math", domain: "Algebra", correct: false, timeSec: 20 },
      // sink_error normal (25..target)
      { questionId: "Q-NE1", section: "RW", domain: "Information and Ideas", correct: false, timeSec: 50 },
      // sink_error & slow_sink_error (> target)
      { question_id: "Q-SE1", section: "Math", domain: "Geometry and Trigonometry", correct: 0, time_sec: 165, target_sec: 95 },
      // custom target_sec override (target 40s, time 45s -> deliberate_accurate)
      { questionId: "Q-DA2", section: "RW", domain: "Craft and Structure", correct: true, timeSec: 45, target_sec: 40 },
      // empty/zero safety
    ]);

    expect(res.total).toBe(7);
    expect(res.fast_accurate).toBe(1);
    expect(res.deliberate_accurate).toBe(2);
    expect(res.rush_error).toBe(2);
    expect(res.sink_error).toBe(2);
    expect(res.slow_sink_error).toBe(1);
    expect(res.normal_error).toBe(1);
    expect(res.fast_accurate + res.deliberate_accurate + res.rush_error + res.sink_error).toBe(res.total);
    expect(res.pct.fast_accurate).toBe(14.3);
    expect(res.pct.deliberate_accurate).toBe(28.6);
    expect(res.pct.rush_error).toBe(28.6);
    expect(res.pct.sink_error).toBe(28.6);
    expect(res.pct.slow_sink_error).toBe(14.3);
    expect(res.samples.rush_error).toEqual(["Q-RE1", "Q-RE2"]);
    expect(res.samples.sink_error).toEqual(["Q-SE1", "Q-NE1"]);
    expect(res.samples.slow_sink_error).toEqual(["Q-SE1"]);

    expect(computeTimeAccuracyQuadrants([]).total).toBe(0);
  });

  test("computeDec5RetentionForecast projects FSRS-6 retrievability at Dec 5 and excludes resolved cards", () => {
    const entries: MissJournalEntry[] = [
      // Resolved -> excluded
      {
        id: "MJ-DONE",
        questionId: "Q0",
        section: "RW",
        domain: "Craft and Structure",
        dayLogged: 1,
        createdAt: "2026-11-27T08:00:00Z",
        whyMissed: "done",
        trapTemptation: "none",
        fixingRule: "fixed",
        coldResolved: true,
        coldAttempts: 1,
        fsrs: {
          difficulty: 5,
          stability: 1,
          retrievability: 1,
          reps: 1,
          lapses: 0,
          state: "review",
          lastReview: "2026-11-28",
          dueDate: "2026-11-29",
        },
      },
      // Strong active card: reviewed Dec 2 with S=20, due Dec 4 -> high R on Dec 5
      {
        id: "MJ-STRONG",
        questionId: "Q1",
        section: "Math",
        domain: "Algebra",
        skill: "Linear functions",
        dayLogged: 2,
        createdAt: "2026-11-28T08:00:00Z",
        whyMissed: "slip",
        trapTemptation: "sign",
        fixingRule: "check",
        coldResolved: false,
        coldAttempts: 1,
        fsrs: {
          difficulty: 4,
          stability: 20,
          retrievability: 1,
          reps: 2,
          lapses: 0,
          state: "review",
          lastReview: "2026-12-02",
          dueDate: "2026-12-04",
        },
      },
      // Weak active card: reviewed Nov 28 with S=0.5, due Nov 29 -> at risk & due today
      {
        id: "MJ-RISK",
        questionId: "Q2",
        section: "RW",
        domain: "Standard English Conventions",
        skill: "Boundaries",
        dayLogged: 2,
        createdAt: "2026-11-28T08:00:00Z",
        whyMissed: "comma",
        trapTemptation: "pause",
        fixingRule: "clause test",
        coldResolved: false,
        coldAttempts: 0,
        fsrs: {
          difficulty: 7,
          stability: 0.5,
          retrievability: 1,
          reps: 1,
          lapses: 1,
          state: "learning",
          lastReview: "2026-11-28",
          dueDate: "2026-11-29",
        },
      },
    ];

    const forecastDefault = computeDec5RetentionForecast(entries, 0.1542, "2026-12-03", "2026-12-05");
    expect(forecastDefault.examDate).toBe("2026-12-05");
    expect(forecastDefault.w20).toBe(0.1542);
    expect(forecastDefault.activeCount).toBe(2);
    expect(forecastDefault.atRiskCount).toBe(1);
    expect(forecastDefault.minimumDueToday).toBe(1);
    expect(forecastDefault.meanRetrievabilityPct).toBeGreaterThan(50);
    expect(forecastDefault.meanRetrievabilityPct).toBeLessThan(95);
    expect(forecastDefault.lowestCards[0].id).toBe("MJ-RISK");
    expect(forecastDefault.lowestCards[0].atRisk).toBe(true);
    expect(forecastDefault.lowestCards[1].id).toBe("MJ-STRONG");
    expect(forecastDefault.lowestCards[1].atRisk).toBe(false);

    // Higher w20 yields steeper forgetting and lower mean retrievability at Dec 5
    const forecastSteep = computeDec5RetentionForecast(entries, 0.6, "2026-12-03", "2026-12-05");
    expect(forecastSteep.meanRetrievabilityPct).toBeLessThan(forecastDefault.meanRetrievabilityPct);

    // Empty miss journal
    expect(computeDec5RetentionForecast([], 0.1542, "2026-12-03")).toMatchObject({
      examDate: "2026-12-05",
      activeCount: 0,
      meanRetrievabilityPct: 100,
      atRiskCount: 0,
      minimumDueToday: 0,
      lowestCards: [],
    });
  });

  test("predictTotalFromDomainStats adaptive mode anchors to latest mock (PT6 1360), weights difficulty, and ignores rush drills", () => {
    const mockHistory = [
      {
        id: "PT5-2026-11-30",
        timestamp: "2026-11-30T03:30:00.000Z",
        mode: "bluebook_official",
        total: 1280,
        rw: 650,
        math: 630,
      },
      {
        id: "PT6-2026-12-03",
        timestamp: "2026-12-03T04:00:00.000Z",
        mode: "bluebook_official",
        total: 1360,
        rw: 620,
        math: 740,
        domainBars: {
          "Information and Ideas": { section: "RW" as const, bars: 7 },
          "Expression of Ideas": { section: "RW" as const, bars: 7 },
          "Craft and Structure": { section: "RW" as const, bars: 5 },
          "Standard English Conventions": { section: "RW" as const, bars: 4 },
          Algebra: { section: "Math" as const, bars: 7 },
          "Advanced Math": { section: "Math" as const, bars: 7 },
          "Problem-Solving and Data Analysis": { section: "Math" as const, bars: 6 },
          "Geometry and Trigonometry": { section: "Math" as const, bars: 7 },
        },
      },
    ];

    // 1. No post-PT6 attempts -> anchored cleanly at PT6 (620 RW / 740 Math = 1360, buffered 1310)
    const zeroPost = predictTotalFromDomainStats([], DEFAULT_BASELINE_STATE, mockHistory);
    expect(zeroPost.projection_mode).toBe("adaptive_mock");
    expect(zeroPost.anchor_label).toBe("PT6 (1360)");
    expect(zeroPost.rw).toBe(620);
    expect(zeroPost.math).toBe(740);
    expect(zeroPost.total).toBe(1360);
    expect(zeroPost.bluebook_buffered_total).toBe(1310);
    expect(zeroPost.domain_mastery.Algebra.projectedBars).toBe(7);
    expect(zeroPost.domain_mastery["Standard English Conventions"].baselineBars).toBe(4);

    // 2. Rush-only misses after PT6 do NOT drag down projected full-test score
    const rushOnly: AttemptRecord[] = Array.from({ length: 10 }, () => ({
      section: "RW",
      domain: "Standard English Conventions",
      difficulty: "hard",
      correct: false,
      timeSec: 12,
      mode: "rush",
      timestamp: "2026-12-03T12:00:00.000Z",
    }));
    const withRush = predictTotalFromDomainStats(rushOnly, DEFAULT_BASELINE_STATE, mockHistory);
    expect(withRush.total).toBe(1360);

    // 3. Strong post-PT6 Hard attempts (75% on Hard RW SEC & 75% on Hard Math) lift score above 1360
    const strongPost: AttemptRecord[] = [
      ...Array.from({ length: 15 }, () => ({
        section: "RW" as const,
        domain: "Standard English Conventions",
        difficulty: "hard" as const,
        correct: true,
        timeSec: 32,
        mode: "drill",
        timestamp: "2026-12-03T13:00:00.000Z",
      })),
      ...Array.from({ length: 5 }, () => ({
        section: "RW" as const,
        domain: "Standard English Conventions",
        difficulty: "hard" as const,
        correct: false,
        timeSec: 30,
        mode: "drill",
        timestamp: "2026-12-03T13:05:00.000Z",
      })),
      ...Array.from({ length: 15 }, () => ({
        section: "Math" as const,
        domain: "Algebra",
        difficulty: "hard" as const,
        correct: true,
        timeSec: 55,
        mode: "drill",
        timestamp: "2026-12-03T13:10:00.000Z",
      })),
      ...Array.from({ length: 5 }, () => ({
        section: "Math" as const,
        domain: "Algebra",
        difficulty: "hard" as const,
        correct: false,
        timeSec: 60,
        mode: "drill",
        timestamp: "2026-12-03T13:15:00.000Z",
      })),
    ];
    const lifted = predictTotalFromDomainStats(strongPost, DEFAULT_BASELINE_STATE, mockHistory);
    expect(lifted.rw).toBeGreaterThan(620);
    expect(lifted.total).toBeGreaterThan(1360);
    expect(lifted.total).toBeLessThanOrEqual(1600);
    expect(lifted.post_anchor_attempts).toBe(40);
  });
});
