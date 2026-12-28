import {
  addDaysYmd,
  calibrateFsrs6FromLogs,
  computeRetrievability,
  type FsrsCardState,
} from "../../scripts/fsrs.ts";
import {
  BLUEBOOK_INFLATION_BUFFER,
  computeTimeAccuracyQuadrants,
  domainSection,
  getColdResolveQueue,
  predictTotalFromDomainStats,
  TARGET_PACING_SEC,
  type AttemptRecord,
  type BaselineState,
  type DomainBaselineEntry,
  type MissJournalEntry,
} from "../../scripts/scoring.ts";
import { enrichBankFacets, summarizeFacetCoverage } from "../../scripts/facets.ts";
import { SAT_ALL_DOMAINS, SAT_BLUEBOOK_BUFFER, SAT_PACING_TARGETS_SEC } from "../config/sat_config.ts";
import type { QuestionItem, UserProgressState } from "./types.ts";

export interface DifficultySplit {
  attempts: number;
  correct: number;
}

export interface LocalDomainStat {
  section: "RW" | "Math";
  attempts: number;
  correct: number;
  accuracy_pct: number;
  avg_sec: number;
  bars: number;
  max_bars: number;
  target_sec: number;
  by_difficulty: {
    easy: DifficultySplit;
    medium: DifficultySplit;
    hard: DifficultySplit;
  };
}

export interface LocalSkillStat {
  skill: string;
  domain: string;
  section: "RW" | "Math";
  attempts: number;
  correct: number;
  accuracy_pct: number;
  avg_sec: number;
  by_difficulty: {
    easy: DifficultySplit;
    medium: DifficultySplit;
    hard: DifficultySplit;
  };
}

export interface LocalAnalyticsSummary {
  rw: number;
  math: number;
  total: number;
  bluebook_buffered_total: number;
  bluebook_target_for_goal: string;
  confidence_band: { low: number; high: number };
  anchor_label: string;
  anchor_rw: number;
  anchor_math: number;
  post_anchor_attempts: number;
  pacing_summary: {
    rwAvgSec: number;
    mathAvgSec: number;
    rwTargetSec: number;
    mathTargetSec: number;
  };
  domain_stats: Record<string, LocalDomainStat>;
  domain_mastery: Record<string, { accuracy: number; avgSec: number; attempts: number }>;
}

export interface LocalCoachSnapshot {
  generated_at: string;
  serverTime: string;
  exam_date: string;
  target_score: number;
  fsrs_miss_due_count: number;
  fsrs_w20: number;
  fsrs_calibrated: boolean;
  fsrs_log_count: number;
  fsrs_horizon_forecast: {
    examDate: string;
    meanRetrievabilityPct: number;
    atRiskCount: number;
    activeCards: number;
  };
  cold_resolve_transfer: {
    total_logged: number;
    cold_resolved: number;
    unresolved: number;
    transfer_rate_pct: number;
  };
  time_accuracy_quadrants: ReturnType<typeof computeTimeAccuracyQuadrants>;
  pacing_summary: LocalAnalyticsSummary["pacing_summary"];
  domain_stats: Record<string, LocalDomainStat>;
  skill_mastery: LocalSkillStat[];
  all_skills: LocalSkillStat[];
  readiness: {
    total: number;
    rw: number;
    math: number;
    dueCount: number;
    transferRatePct: number;
  };
}

export function getTodayLocalYmd(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function buildNeutralBaseline(examDate: string, targetScore: number): BaselineState {
  const domains: Record<string, DomainBaselineEntry> = {};
  for (const dom of SAT_ALL_DOMAINS) {
    domains[dom] = {
      bars: 4,
      max_bars: 7,
      priority: "medium",
    };
  }
  return {
    candidate_baseline: {
      total: 1200,
      rw: 600,
      math: 600,
      rw_correct: 36,
      rw_total: 54,
      math_correct: 29,
      math_total: 44,
      domains,
    },
    target_score: targetScore,
    exam_date: examDate,
    daily_plan: [],
  };
}

export function computeDynamicMaxDueDate(progress: UserProgressState, todayYmd: string): string {
  const configuredExam = progress.settings?.studentProfile?.examDate;
  if (configuredExam && /^\d{4}-\d{2}-\d{2}$/.test(configuredExam) && configuredExam > todayYmd) {
    const eve = addDaysYmd(configuredExam, -1);
    return eve >= todayYmd ? eve : todayYmd;
  }
  return addDaysYmd(todayYmd, 365);
}

export function buildSkillsByDomainMap(questions: QuestionItem[]): Record<string, string[]> {
  const map: Record<string, Set<string>> = {};
  for (const dom of SAT_ALL_DOMAINS) {
    map[dom] = new Set();
  }
  for (const q of questions) {
    if (!q || !q.domain || !q.skill) continue;
    if (!map[q.domain]) map[q.domain] = new Set();
    map[q.domain].add(q.skill);
  }
  const out: Record<string, string[]> = {};
  for (const [dom, set] of Object.entries(map)) {
    out[dom] = Array.from(set).sort();
  }
  return out;
}

export function computeLocalDerivedState(
  progress: UserProgressState,
  questions: QuestionItem[],
  now: Date = new Date()
): {
  analytics: LocalAnalyticsSummary;
  coachSnapshot: LocalCoachSnapshot;
  coldResolveQueue: MissJournalEntry[];
  enrichedQuestions: QuestionItem[];
  facetSummary: ReturnType<typeof summarizeFacetCoverage>;
} {
  const todayYmd = getTodayLocalYmd(now);
  const enrichedQuestions = enrichBankFacets(questions as unknown as Parameters<typeof enrichBankFacets>[0]) as unknown as QuestionItem[];
  const facetSummary = summarizeFacetCoverage(enrichedQuestions as unknown as Parameters<typeof summarizeFacetCoverage>[0]);

  const qById = new Map<string, QuestionItem>();
  for (const q of enrichedQuestions) {
    if (q?.id) qById.set(q.id, q);
  }

  const attempts = Array.isArray(progress.attempts) ? progress.attempts : [];
  const missJournal = Array.isArray(progress.missJournal) ? progress.missJournal : [];
  const mockHistory = Array.isArray(progress.mockHistory) ? progress.mockHistory : [];

  const domainAgg: Record<
    string,
    {
      section: "RW" | "Math";
      attempts: number;
      correct: number;
      totalSec: number;
      byDiff: { easy: DifficultySplit; medium: DifficultySplit; hard: DifficultySplit };
    }
  > = {};

  for (const dom of SAT_ALL_DOMAINS) {
    domainAgg[dom] = {
      section: domainSection(dom),
      attempts: 0,
      correct: 0,
      totalSec: 0,
      byDiff: {
        easy: { attempts: 0, correct: 0 },
        medium: { attempts: 0, correct: 0 },
        hard: { attempts: 0, correct: 0 },
      },
    };
  }

  const skillAgg = new Map<
    string,
    {
      skill: string;
      domain: string;
      section: "RW" | "Math";
      attempts: number;
      correct: number;
      totalSec: number;
      byDiff: { easy: DifficultySplit; medium: DifficultySplit; hard: DifficultySplit };
    }
  >();

  let rwSecSum = 0;
  let rwCount = 0;
  let mathSecSum = 0;
  let mathCount = 0;

  for (const att of attempts) {
    const q = att.questionId ? qById.get(att.questionId) : undefined;
    const sec: "RW" | "Math" = (att.section || q?.section || "RW") === "Math" ? "Math" : "RW";
    const dom = att.domain || q?.domain || (sec === "RW" ? "Standard English Conventions" : "Algebra");
    const skill = q?.skill || dom;
    const diffRaw = String(q?.difficulty || "medium").toLowerCase();
    const diff: "easy" | "medium" | "hard" =
      diffRaw === "easy" ? "easy" : diffRaw === "hard" ? "hard" : "medium";
    const secSpent = Math.max(1, Number(att.timeSec || 0));

    if (sec === "RW") {
      rwSecSum += secSpent;
      rwCount += 1;
    } else {
      mathSecSum += secSpent;
      mathCount += 1;
    }

    if (!domainAgg[dom]) {
      domainAgg[dom] = {
        section: sec,
        attempts: 0,
        correct: 0,
        totalSec: 0,
        byDiff: {
          easy: { attempts: 0, correct: 0 },
          medium: { attempts: 0, correct: 0 },
          hard: { attempts: 0, correct: 0 },
        },
      };
    }
    const dBucket = domainAgg[dom];
    dBucket.attempts += 1;
    if (att.correct) dBucket.correct += 1;
    dBucket.totalSec += secSpent;
    dBucket.byDiff[diff].attempts += 1;
    if (att.correct) dBucket.byDiff[diff].correct += 1;

    const skKey = `${dom}::${skill}`;
    if (!skillAgg.has(skKey)) {
      skillAgg.set(skKey, {
        skill,
        domain: dom,
        section: sec,
        attempts: 0,
        correct: 0,
        totalSec: 0,
        byDiff: {
          easy: { attempts: 0, correct: 0 },
          medium: { attempts: 0, correct: 0 },
          hard: { attempts: 0, correct: 0 },
        },
      });
    }
    const sBucket = skillAgg.get(skKey)!;
    sBucket.attempts += 1;
    if (att.correct) sBucket.correct += 1;
    sBucket.totalSec += secSpent;
    sBucket.byDiff[diff].attempts += 1;
    if (att.correct) sBucket.byDiff[diff].correct += 1;
  }

  const domainStats: Record<string, LocalDomainStat> = {};
  const domainMastery: Record<string, { accuracy: number; avgSec: number; attempts: number }> = {};

  for (const dom of SAT_ALL_DOMAINS) {
    const agg = domainAgg[dom];
    const accPct = agg.attempts > 0 ? Math.round((agg.correct / agg.attempts) * 100) : 0;
    const avgSec = agg.attempts > 0 ? Math.round(agg.totalSec / agg.attempts) : 0;
    const bars = agg.attempts > 0 ? Math.max(1, Math.min(7, Math.round((agg.correct / agg.attempts) * 7))) : 4;
    domainStats[dom] = {
      section: agg.section,
      attempts: agg.attempts,
      correct: agg.correct,
      accuracy_pct: accPct,
      avg_sec: avgSec,
      bars,
      max_bars: 7,
      target_sec: TARGET_PACING_SEC[agg.section],
      by_difficulty: agg.byDiff,
    };
    domainMastery[dom] = {
      accuracy: agg.attempts > 0 ? agg.correct / agg.attempts : 0,
      avgSec,
      attempts: agg.attempts,
    };
  }

  const examDate = progress.settings?.studentProfile?.examDate || addDaysYmd(todayYmd, 30);
  const targetScore = Number(progress.settings?.studentProfile?.targetScore || 1500);
  const baseline = buildNeutralBaseline(examDate, targetScore);

  const predicted = predictTotalFromDomainStats(attempts as AttemptRecord[], baseline, mockHistory);

  const latestMock = mockHistory.length > 0 ? mockHistory[mockHistory.length - 1] : null;
  const rwScore = attempts.length > 0 || latestMock ? predicted.rw : 0;
  const mathScore = attempts.length > 0 || latestMock ? predicted.math : 0;
  const totalScore = attempts.length > 0 || latestMock ? predicted.total : 0;
  const bufferedTotal = totalScore > 0 ? Math.max(400, totalScore - SAT_BLUEBOOK_BUFFER) : 0;

  const pacingSummary = {
    rwAvgSec: rwCount > 0 ? Math.round(rwSecSum / rwCount) : 0,
    mathAvgSec: mathCount > 0 ? Math.round(mathSecSum / mathCount) : 0,
    rwTargetSec: SAT_PACING_TARGETS_SEC.RW,
    mathTargetSec: SAT_PACING_TARGETS_SEC.Math,
  };

  const analytics: LocalAnalyticsSummary = {
    rw: rwScore,
    math: mathScore,
    total: totalScore,
    bluebook_buffered_total: bufferedTotal,
    bluebook_target_for_goal: String(Math.min(1600, targetScore + BLUEBOOK_INFLATION_BUFFER)),
    confidence_band:
      totalScore > 0
        ? { low: Math.max(400, totalScore - 40), high: Math.min(1600, totalScore + 40) }
        : { low: 0, high: 0 },
    anchor_label: latestMock ? latestMock.label || "Latest Mock" : "Live Practice",
    anchor_rw: latestMock?.rw || Number(progress.settings?.studentProfile?.baselineScore ? Math.round(progress.settings.studentProfile.baselineScore / 2) : 0),
    anchor_math: latestMock?.math || Number(progress.settings?.studentProfile?.baselineScore ? Math.round(progress.settings.studentProfile.baselineScore / 2) : 0),
    post_anchor_attempts: attempts.length,
    pacing_summary: pacingSummary,
    domain_stats: domainStats,
    domain_mastery: domainMastery,
  };

  const unresolved = missJournal.filter((m) => !m.coldResolved);
  const resolved = missJournal.filter((m) => Boolean(m.coldResolved));
  const dueToday = unresolved.filter((m) => !m.fsrs?.dueDate || m.fsrs.dueDate <= todayYmd);
  const transferRate = missJournal.length > 0 ? Math.round((resolved.length / missJournal.length) * 100) : 0;

  // FSRS-6 calibration and horizon forecast using real scripts/fsrs.ts math
  const calibration = calibrateFsrs6FromLogs(progress.reviewLogs || []);
  const w20 = calibration.w20;
  let rSum = 0;
  let rCount = 0;
  let atRisk = 0;
  for (const m of unresolved) {
    const card: FsrsCardState | undefined = m.fsrs;
    if (!card || !Number.isFinite(card.stability) || card.stability <= 0) {
      atRisk += 1;
      continue;
    }
    const r = computeRetrievability(card, examDate, w20);
    rSum += r;
    rCount += 1;
    if (r < 0.85) atRisk += 1;
  }
  const meanRetrievabilityPct = rCount > 0 ? Math.round((rSum / rCount) * 100) : unresolved.length === 0 ? 100 : 0;

  const quadrants = computeTimeAccuracyQuadrants(attempts as AttemptRecord[]);

  const skillsArray: LocalSkillStat[] = Array.from(skillAgg.values()).map((sk) => ({
    skill: sk.skill,
    domain: sk.domain,
    section: sk.section,
    attempts: sk.attempts,
    correct: sk.correct,
    accuracy_pct: sk.attempts > 0 ? Math.round((sk.correct / sk.attempts) * 100) : 0,
    avg_sec: sk.attempts > 0 ? Math.round(sk.totalSec / sk.attempts) : 0,
    by_difficulty: sk.byDiff,
  }));

  const nowIso = now.toISOString();
  const coachSnapshot: LocalCoachSnapshot = {
    generated_at: nowIso,
    serverTime: nowIso,
    exam_date: examDate,
    target_score: targetScore,
    fsrs_miss_due_count: dueToday.length,
    fsrs_w20: w20,
    fsrs_calibrated: calibration.calibrated,
    fsrs_log_count: (progress.reviewLogs || []).length,
    fsrs_horizon_forecast: {
      examDate,
      meanRetrievabilityPct,
      atRiskCount: atRisk,
      activeCards: unresolved.length,
    },
    cold_resolve_transfer: {
      total_logged: missJournal.length,
      cold_resolved: resolved.length,
      unresolved: unresolved.length,
      transfer_rate_pct: transferRate,
    },
    time_accuracy_quadrants: quadrants,
    pacing_summary: pacingSummary,
    domain_stats: domainStats,
    skill_mastery: skillsArray,
    all_skills: skillsArray,
    readiness: {
      total: totalScore,
      rw: rwScore,
      math: mathScore,
      dueCount: dueToday.length,
      transferRatePct: transferRate,
    },
  };

  const coldResolveQueue = dueToday.length > 0 ? dueToday : getColdResolveQueue(missJournal);

  return {
    analytics,
    coachSnapshot,
    coldResolveQueue,
    enrichedQuestions,
    facetSummary,
  };
}
