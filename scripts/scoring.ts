import {
  DEFAULT_FSRS6_W20,
  FSRS6_DEFAULT_WEIGHTS,
  computeFsrs6Retrievability,
  diffDaysYmd,
  getFsrs6DecayW20,
  toYmd,
  type FsrsCardState,
  type FsrsReviewLogEntry,
} from "./fsrs";

export type Section = "RW" | "Math";
export type ModuleTrack = "hard" | "easy";
export type Difficulty = "easy" | "medium" | "hard";
export type Sm2Quality = 0 | 1 | 2 | 3 | 4 | 5;
export type MissRootCause =
  | "conceptual"
  | "careless"
  | "misread_trap"
  | "pacing_panic"
  | "desmos_missed";

export type ErrorCategory =
  | "knowledge_gap"
  | "misread"
  | "threshold_confusion"
  | "timing"
  | "bias";

/** Legacy SM-2 is disabled in active production paths; FSRS-5 is canonical. */
export const ENABLE_LEGACY_SM2 = false;

export const RW_DOMAINS = [
  "Information and Ideas",
  "Expression of Ideas",
  "Craft and Structure",
  "Standard English Conventions",
] as const;

export const MATH_DOMAINS = [
  "Algebra",
  "Advanced Math",
  "Problem-Solving and Data Analysis",
  "Geometry and Trigonometry",
] as const;

export const ALL_DOMAINS = [...RW_DOMAINS, ...MATH_DOMAINS] as const;
export type DomainName = (typeof ALL_DOMAINS)[number];

/** Official College Board Digital SAT domain weights within each section. */
export const DOMAIN_WEIGHTS: Record<string, number> = {
  "Craft and Structure": 0.28,
  "Information and Ideas": 0.26,
  "Standard English Conventions": 0.26,
  "Expression of Ideas": 0.20,
  Algebra: 0.35,
  "Advanced Math": 0.35,
  "Problem-Solving and Data Analysis": 0.15,
  "Geometry and Trigonometry": 0.15,
};

/** Calibrated baseline bar (1..7) -> prior domain accuracy mapping. */
export const BAR_TO_PRIOR_ACC: Record<number, number> = {
  1: 0.25,
  2: 0.36,
  3: 0.48,
  4: 0.62,
  5: 0.74,
  6: 0.84,
  7: 0.94,
};

export const TARGET_PACING_SEC: Record<Section, number> = {
  RW: 71,
  Math: 95,
};

export const BLUEBOOK_INFLATION_BUFFER = 50;

export interface MissJournalEntry {
  id: string;
  questionId: string;
  cb_qid?: string | null;
  section: Section;
  domain: string;
  skill?: string;
  dayLogged: number;
  createdAt: string;
  whyMissed: string;
  trapTemptation: string;
  fixingRule: string;
  coldResolved: boolean;
  coldResolvedAt?: string | null;
  coldAttempts: number;
  rootCause?: MissRootCause;
  errorCategory?: ErrorCategory;
  tags?: string[];
  fsrs?: FsrsCardState;
  ruleFsrs?: FsrsCardState;
}

const VALID_ERROR_CATEGORIES: ReadonlySet<ErrorCategory> = new Set([
  "knowledge_gap",
  "misread",
  "threshold_confusion",
  "timing",
  "bias",
]);

/**
 * Normalizes both new canonical error categories and legacy root-cause labels
 * into one of the 5 Pillar 9 ErrorCategory values.
 */
export function normalizeErrorCategory(
  errorCategory?: string | null,
  legacyRootCause?: string | null
): ErrorCategory {
  const raw = String(errorCategory ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, "_");
  if (VALID_ERROR_CATEGORIES.has(raw as ErrorCategory)) {
    return raw as ErrorCategory;
  }
  if (raw === "bias_second_guess" || raw === "second_guess") return "bias";
  if (raw === "misread_trap") return "misread";
  if (raw === "pacing_panic" || raw === "time_trap" || raw === "rushed") return "timing";
  if (raw === "conceptual" || raw === "desmos_missed") return "knowledge_gap";
  if (raw === "careless") return "misread";

  const rc = String(legacyRootCause ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, "_");
  if (VALID_ERROR_CATEGORIES.has(rc as ErrorCategory)) {
    return rc as ErrorCategory;
  }
  switch (rc) {
    case "conceptual":
    case "desmos_missed":
      return "knowledge_gap";
    case "misread_trap":
    case "careless":
      return "misread";
    case "pacing_panic":
      return "timing";
    case "bias_second_guess":
    case "second_guess":
      return "bias";
    default:
      return "knowledge_gap";
  }
}

const VALID_ROOT_CAUSES: ReadonlySet<MissRootCause> = new Set([
  "conceptual",
  "careless",
  "misread_trap",
  "pacing_panic",
  "desmos_missed",
]);

/**
 * Deterministic keyword classifier over Miss Journal fields so legacy entries
 * without an explicit `rootCause` receive accurate diagnostic root-cause tags.
 */
export function inferRootCause(
  entry: Pick<MissJournalEntry, "rootCause" | "whyMissed" | "trapTemptation" | "fixingRule" | "section">
): MissRootCause {
  if (entry.rootCause && VALID_ROOT_CAUSES.has(entry.rootCause)) {
    return entry.rootCause;
  }

  const why = String(entry.whyMissed ?? "");
  const trap = String(entry.trapTemptation ?? "");
  const rule = String(entry.fixingRule ?? "");
  const whyTrap = `${why} ${trap}`.toLowerCase();
  const full = `${why} ${trap} ${rule}`.toLowerCase();

  // 1. Pacing / panic signals (rushed Rush clicks, timer panic, stopped reading early)
  if (
    /\b(rush(ed|ing)?|panic(ked)?|time[- ]trap|ran out of time|skipped reading|didn't read|stopped (at [a-d]|early)|read to the period|jump to the end|spent \d{2,3}s)\b/i.test(
      whyTrap
    ) ||
    /\b(panic rule|fatigue|too fast)\b/i.test(full)
  ) {
    return "pacing_panic";
  }

  // 2. Desmos shortcut missed (Math items where Desmos regression/intersection/slider prevents manual error)
  if (
    (entry.section === "Math" || /\bdesmos\b/i.test(full)) &&
    (/\bdesmos\b/i.test(full) || /y\s*=\s*lhs|b\s*\+\s*rate|\bregression\b|\bslider\b/i.test(full))
  ) {
    return "desmos_missed";
  }

  // 3. Careless / arithmetic / unit / sign / decimal slips
  if (
    /\b(arithmetic|sign flip|sign error|algebra slip|mental decimal|calculation|subtracted|divided|multiplied|rounding|unit[- ]check|delta\s*=|missed (the )?negative|forgot to)\b/i.test(
      full
    )
  ) {
    return "careless";
  }

  // 4. Misread / College Board distractor trap
  if (
    /\b(trap|sounded plausible|tempt(ing|ed)?|distractor|misread|overlooked|pivot|implanting|true-in-graph|irrelevant|without noticing|predict before peeking|word-by-word|extreme|opposite|confused .* with)\b/i.test(
      full
    )
  ) {
    return "misread_trap";
  }

  return "conceptual";
}

export interface DomainBaselineEntry {
  bars: number;
  max_bars: number;
  priority?: string | number;
}

export interface BaselineState {
  candidate_baseline: {
    total: number;
    rw: number;
    math: number;
    rw_correct: number;
    rw_total: number;
    math_correct: number;
    math_total: number;
    domains: Record<string, DomainBaselineEntry>;
  };
  target_score: number;
  exam_date: string;
  daily_plan: DailyPlanDay[];
}

export interface DailyPlanDay {
  day_index: number;
  date: string;
  title: string;
  bluebook_day: boolean;
  morning_block: string;
  afternoon_block: string;
  focus_domains: string[];
  target_questions: number;
  taper_day?: boolean;
  priority_weights?: Record<string, number>;
  recommended_extra_drills?: Array<{
    domain: string;
    reason: string;
    extra_questions: number;
    target_sec: number;
  }>;
  rebalanced_focus_domains?: string[];
  rebalance_note?: string;
}

export interface MockHistoryScoreRecord {
  id?: string;
  label?: string;
  timestamp?: string;
  mode?: string;
  total: number;
  rw: number;
  math: number;
  domainBars?: Record<
    string,
    {
      section?: Section;
      bars: number;
      maxBars?: number;
      max_bars?: number;
    }
  >;
}

export interface AttemptRecord {
  questionId?: string;
  id?: string;
  section: Section;
  domain: string;
  difficulty?: Difficulty;
  correct: boolean;
  timeSec?: number;
  elapsedSec?: number;
  timestamp?: string;
  mode?: string;
  changedAnswerCount?: number;
  firstAnswer?: string;
}

export interface DomainMasteryStat {
  domain: string;
  section: Section;
  baselineBars: number;
  projectedBars: number;
  attempts: number;
  correct: number;
  accuracy: number;
  avgSec: number;
  targetSec: number;
  pacingStatus: "fast" | "on_pace" | "slow" | "no_data";
  priorityWeight: number;
  needsRebalance: boolean;
}

export interface PredictedTotalResult {
  total: number;
  rw: number;
  math: number;
  bluebook_buffered_total: number;
  bluebook_target_for_goal: string;
  anchor_label?: string;
  anchor_total?: number;
  anchor_rw?: number;
  anchor_math?: number;
  post_anchor_attempts?: number;
  projection_mode?: "baseline" | "adaptive_mock";
  confidence_band: {
    low: number;
    high: number;
    spread: number;
  };
  domain_mastery: Record<string, DomainMasteryStat>;
  pacing_summary: {
    rwAvgSec: number;
    rwTargetSec: number;
    mathAvgSec: number;
    mathTargetSec: number;
  };
}

export interface Sm2CardState {
  id?: string;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: string;
  lastReviewedAt: string | null;
  lapses: number;
}

export const DEFAULT_DAILY_PLAN: DailyPlanDay[] = [
  {
    day_index: 1,
    date: "2026-11-27",
    title: "Day 1: Practice 4 Miss Journal + Formulas & Desmos Setup",
    bluebook_day: false,
    morning_block: "08:00–11:30: Practice 4 Autopsy -> Log Miss Journal entries + Formula & SEC 10-Rule Lock-In (35 Qs)",
    afternoon_block: "14:30–17:00: Desmos Core Syntax Lab + 20 Targeted Miss-Domain Drills + 15 Vocab SM-2",
    focus_domains: ["Standard English Conventions", "Geometry and Trigonometry", "Problem-Solving and Data Analysis"],
    target_questions: 55,
  },
  {
    day_index: 2,
    date: "2026-11-28",
    title: "Day 2: SEC Grammar Mechanics + Desmos/Algebra Speed",
    bluebook_day: false,
    morning_block: "08:00–11:30: SEC 10-Rule Timed Drills (35 Qs) + Algebra/Desmos Regression & Systems (30 Qs)",
    afternoon_block: "14:30–17:00: Question Rush SEC & Algebra + Miss Journal Updates + 15 Vocab SM-2",
    focus_domains: ["Standard English Conventions", "Algebra"],
    target_questions: 65,
  },
  {
    day_index: 3,
    date: "2026-11-29",
    title: "Day 3: Transitions/Synthesis + SEC/PSDA + Advanced Math",
    bluebook_day: false,
    morning_block: "08:00–11:30: Transitions & Rhetorical Synthesis + SEC Mixed + PSDA Ratios/Stats (45 Qs)",
    afternoon_block: "14:30–17:00: Advanced Math Quadratics/Exponentials + Desmos Sliders (25 Qs) + Vocab Review",
    focus_domains: ["Expression of Ideas", "Standard English Conventions", "Problem-Solving and Data Analysis", "Advanced Math"],
    target_questions: 70,
  },
  {
    day_index: 4,
    date: "2026-11-30",
    title: "Day 4: Words in Context/PSDA Warm-Up + Windows Bluebook Practice 5",
    bluebook_day: true,
    morning_block: "08:00–10:30: Quick WIC/PSDA Warm-Up + Official Windows Bluebook Practice 5 (Full Timed Simulation)",
    afternoon_block: "14:30–17:00: Practice 5 Score & Domain Capture + Initial Miss Journal Triage + Light Vocab",
    focus_domains: ["Craft and Structure", "Problem-Solving and Data Analysis", "Standard English Conventions"],
    target_questions: 98,
  },
  {
    day_index: 5,
    date: "2026-12-01",
    title: "Day 5: Practice 5 Autopsy + Info & Ideas Passages + Geo/Trig",
    bluebook_day: false,
    morning_block: "08:00–11:30: Full Practice 5 Autopsy -> Miss Journal + Info & Ideas Passages (30 Qs)",
    afternoon_block: "14:30–17:00: Geometry Circles/Triangles/Trig Intensive (35 Qs) + 20 Vocab SM-2",
    focus_domains: ["Information and Ideas", "Geometry and Trigonometry"],
    target_questions: 65,
  },
  {
    day_index: 6,
    date: "2026-12-02",
    title: "Day 6: Timed Mixed Hard + Cold Re-Solve Days 1–4 Misses",
    bluebook_day: false,
    morning_block: "08:00–11:30: Timed Mixed Hard RW + Math M2 Simulation w/ Q15 Micro-Reset (50 Qs)",
    afternoon_block: "14:30–17:00: Cold Re-Solve Queue (Days 1–4 Miss Journal) + Question Rush Adaptive + Due Vocab",
    focus_domains: ["Information and Ideas", "Standard English Conventions", "Advanced Math", "Geometry and Trigonometry"],
    target_questions: 75,
  },
  {
    day_index: 7,
    date: "2026-12-03",
    title: "Day 7: Windows Bluebook Practice 6 (Room Noise) + Miss-Only Audit",
    bluebook_day: true,
    morning_block: "08:00–10:30: Official Windows Bluebook Practice 6 w/ Ambient Room Noise & Exam-Day Nutrition",
    afternoon_block: "14:30–17:00: Miss-Only Audit (Practice 6 Miss Journal) + SEC & Geometry Formula Consolidation",
    focus_domains: [
      "Standard English Conventions",
      "Information and Ideas",
      "Problem-Solving and Data Analysis",
      "Geometry and Trigonometry",
    ],
    target_questions: 98,
  },
  {
    day_index: 8,
    date: "2026-12-04",
    title: "Day 8: Light Taper + External Mouse & Exam-Day Pack",
    bluebook_day: false,
    taper_day: true,
    morning_block: "08:30–10:30: Light Miss Journal Flashback + 10-Min Desmos Warm-Up (Max 20 Easy/Med Qs)",
    afternoon_block: "14:30–16:00: Pack External Mouse, Charger, ID, Snacks & Ticket — Cutoff 16:00, Sleep 22:00",
    focus_domains: ["Standard English Conventions", "Geometry and Trigonometry"],
    target_questions: 20,
  },
];

export const DEFAULT_BASELINE_STATE: BaselineState = {
  candidate_baseline: {
    total: 1190,
    rw: 620,
    math: 570,
    rw_correct: 39,
    rw_total: 54,
    math_correct: 25,
    math_total: 44,
    domains: {
      "Information and Ideas": { bars: 5, max_bars: 7, priority: "high" },
      "Expression of Ideas": { bars: 7, max_bars: 7, priority: "maintain" },
      "Craft and Structure": { bars: 7, max_bars: 7, priority: "maintain" },
      "Standard English Conventions": { bars: 3, max_bars: 7, priority: "critical" },
      Algebra: { bars: 5, max_bars: 7, priority: "medium" },
      "Advanced Math": { bars: 6, max_bars: 7, priority: "medium" },
      "Problem-Solving and Data Analysis": { bars: 4, max_bars: 7, priority: "critical" },
      "Geometry and Trigonometry": { bars: 4, max_bars: 7, priority: "critical" },
    },
  },
  target_score: 1430,
  exam_date: "2026-12-05",
  daily_plan: DEFAULT_DAILY_PLAN,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToTen(score: number): number {
  return Math.round(score / 10) * 10;
}

export function domainSection(domain: string): Section {
  return (RW_DOMAINS as readonly string[]).includes(domain) ? "RW" : "Math";
}

/**
 * Parses a numeric SAT Student-Produced Response (SPR) string into a finite number.
 * Supports integers, decimals (including leading dot like ".5"), and fractions ("1/2", "-3/4").
 */
export function parseSprNumber(raw: string): number | null {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/,/g, "")
    .replace(/^\+/, "");
  if (!cleaned) return null;

  if (cleaned.includes("/")) {
    const parts = cleaned.split("/");
    if (parts.length !== 2) return null;
    const numStr = parts[0].trim();
    const denStr = parts[1].trim();
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(numStr) || !/^-?(\d+\.?\d*|\.\d+)$/.test(denStr)) {
      return null;
    }
    const num = Number(numStr);
    const den = Number(denStr);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
    return num / den;
  }

  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(cleaned)) {
    return null;
  }
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

function splitCanonicalSprCandidates(raw: string): string[] {
  const norm = String(raw ?? "").trim();
  if (!norm) return [];
  // Preserve single thousands-formatted numbers like "1,200" or "-12,345.67"
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(norm)) {
    return [norm];
  }
  if (/,\s+/.test(norm)) {
    return norm
      .split(/,\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (norm.includes(",")) {
    return norm
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [norm];
}

function isLongDecimalOrNonTerminatingFraction(raw: string, val: number): boolean {
  const cleaned = raw.trim().replace(/,/g, "");
  if (/\.\d{4,}$/.test(cleaned)) return true;
  if (cleaned.includes("/") && Math.abs(val * 10000 - Math.round(val * 10000)) > 1e-9) {
    return true;
  }
  return false;
}

/**
 * Checks whether a student-produced response matches the canonical numeric answer
 * or any entry in acceptedAnswers (e.g. [".1764", ".1765", "3/17"]), supporting
 * comma-separated canonical strings and <= 1e-3 tolerance for 4-decimal CB truncated
 * decimals while keeping exact matching strict on integers and short decimals.
 */
export function isSprEquivalent(
  userAnswer: string,
  correctAnswer: string,
  acceptedAnswers?: string[]
): boolean {
  const normUser = String(userAnswer ?? "").trim();
  if (!normUser) return false;

  const candidates: string[] = [];
  for (const cand of splitCanonicalSprCandidates(correctAnswer)) {
    candidates.push(cand);
  }
  if (Array.isArray(acceptedAnswers)) {
    for (const entry of acceptedAnswers) {
      for (const cand of splitCanonicalSprCandidates(entry)) {
        candidates.push(cand);
      }
    }
  }

  if (candidates.length === 0) return false;
  const userNum = parseSprNumber(normUser);

  for (const cand of candidates) {
    if (normUser === cand) return true;
    if (userNum === null) continue;
    const candNum = parseSprNumber(cand);
    if (candNum === null) continue;

    if (Math.abs(userNum - candNum) <= 1e-9) return true;

    const allowTruncTol =
      isLongDecimalOrNonTerminatingFraction(cand, candNum) ||
      (normUser.includes("/") && isLongDecimalOrNonTerminatingFraction(normUser, userNum));
    if (allowTruncTol && Math.abs(userNum - candNum) <= 1e-3) {
      return true;
    }
  }

  return false;
}

/**
 * Routes Module 2 difficulty track based on Module 1 performance.
 * Digital SAT adaptive threshold: >= 65% routes to "hard", else "easy".
 */
export function routeModule2(section: Section, m1Correct: number, m1Total: number): ModuleTrack {
  void section;
  if (m1Total <= 0) return "easy";
  const clamped = clamp(m1Correct, 0, m1Total);
  return clamped / m1Total >= 0.65 ? "hard" : "easy";
}

/**
 * Predicts a Digital SAT 200-800 section score in 10-point increments.
 * - Easy M2 is capped at 620.
 * - Hard M2 scales up to 800.
 * - Monotonically non-decreasing with respect to both m1Correct and m2Correct.
 */
export function predictSectionScore(
  section: Section,
  m1Correct: number,
  m1Total: number,
  m2Correct: number,
  m2Total: number,
  m2Track: ModuleTrack
): number {
  const p1 = m1Total > 0 ? clamp(m1Correct / m1Total, 0, 1) : 0;
  const p2 = m2Total > 0 ? clamp(m2Correct / m2Total, 0, 1) : 0;

  if (m2Track === "easy") {
    const easyCap = 620;
    const eff = 0.55 * p1 + 0.45 * p2;
    const exponent = section === "RW" ? 0.85 : 0.8;
    const raw = 200 + (easyCap - 200) * Math.pow(eff, exponent);
    return clamp(roundToTen(raw), 200, easyCap);
  }

  const eff = 0.48 * p1 + 0.52 * p2;
  const exponent = section === "RW" ? 1.08 : 0.86;
  const raw = 200 + 600 * Math.pow(eff, exponent);
  return clamp(roundToTen(raw), 200, 800);
}

function sectionCurveAtAccuracy(section: Section, acc: number): number {
  const modTotal = section === "RW" ? 27 : 22;
  const m1Correct = Math.round(clamp(acc + 0.1, 0, 1) * modTotal);
  const m2Correct = Math.round(clamp(acc - 0.04, 0, 1) * modTotal);
  const track = routeModule2(section, m1Correct, modTotal);
  return predictSectionScore(section, m1Correct, modTotal, m2Correct, modTotal, track);
}

/**
 * Computes predicted RW, Math, Total (400-1600), confidence band, and 8-domain mastery + pacing
 * from live attempt history combined with either the latest Bluebook/mock anchor (adaptive mode)
 * or candidate baseline via Bayesian smoothing.
 */
export function predictTotalFromDomainStats(
  attempts: AttemptRecord[],
  baseline: BaselineState = DEFAULT_BASELINE_STATE,
  mockHistory?: ReadonlyArray<MockHistoryScoreRecord>
): PredictedTotalResult {
  const base = baseline?.candidate_baseline ?? DEFAULT_BASELINE_STATE.candidate_baseline;
  const domainGroups = new Map<string, AttemptRecord[]>();
  for (const domain of ALL_DOMAINS) {
    domainGroups.set(domain, []);
  }

  for (const att of attempts ?? []) {
    if (domainGroups.has(att.domain)) {
      domainGroups.get(att.domain)!.push(att);
    }
  }

  const validMocks = (Array.isArray(mockHistory) ? mockHistory : []).filter(
    (m) => m && Number(m.total) > 0 && Number(m.rw) > 0 && Number(m.math) > 0
  );

  if (validMocks.length > 0) {
    const sortedMocks = [...validMocks].sort((a, b) => {
      const tA = Date.parse(String(a.timestamp ?? "")) || 0;
      const tB = Date.parse(String(b.timestamp ?? "")) || 0;
      if (tA !== tB) return tA - tB;
      const offA = a.mode === "bluebook_official" ? 1 : 0;
      const offB = b.mode === "bluebook_official" ? 1 : 0;
      return offA - offB;
    });
    const latestMock = sortedMocks[sortedMocks.length - 1]!;
    const rawId = String(latestMock.id ?? latestMock.label ?? "").trim();
    const ptMatch = rawId.match(/^PT(\d+)/i);
    const anchorShort = ptMatch
      ? `PT${ptMatch[1]}`
      : String(latestMock.label || rawId || "Latest Mock").trim();
    const anchorTotal = clamp(roundToTen(Number(latestMock.total)), 400, 1600);
    const anchorRw = clamp(roundToTen(Number(latestMock.rw)), 200, 800);
    const anchorMath = clamp(roundToTen(Number(latestMock.math)), 200, 800);
    const anchorLabel = `${anchorShort} (${anchorTotal})`;
    const anchorMs = Date.parse(String(latestMock.timestamp ?? "")) || 0;

    const baseExpectedForDifficulty = (diff?: Difficulty): number => {
      if (diff === "easy") return 0.94;
      if (diff === "hard") return 0.58;
      return 0.82;
    };

    const postAnchorNonRush = (attempts ?? []).filter((att) => {
      if (!att || att.mode === "rush") return false;
      if (anchorMs <= 0) return true;
      const tsMs = Date.parse(String(att.timestamp ?? "")) || 0;
      return tsMs > anchorMs;
    });

    const computeAdaptiveSectionScore = (sec: Section, anchorSec: number): number => {
      const shift = clamp((anchorSec - 650) / 1000, -0.1, 0.12);
      let effN = 0;
      let weightedCorrect = 0;
      let weightedExpected = 0;

      for (const att of postAnchorNonRush) {
        const attSec: Section =
          att.section === "Math" ? "Math" : att.section === "RW" ? "RW" : domainSection(att.domain);
        if (attSec !== sec) continue;
        const w = att.mode === "cold_resolve" ? 0.6 : 1.0;
        const expected = clamp(baseExpectedForDifficulty(att.difficulty) + shift, 0.45, 0.96);
        effN += w;
        weightedCorrect += w * (att.correct ? 1 : 0);
        weightedExpected += w * expected;
      }

      if (effN <= 0) {
        return clamp(roundToTen(anchorSec), 200, 800);
      }
      const actualAcc = weightedCorrect / effN;
      const expectedAcc = weightedExpected / effN;
      const residual = actualAcc - expectedAcc;
      const shrink = effN / (effN + 25);
      const delta = clamp(roundToTen(residual * shrink * 240), -60, 90);
      return clamp(roundToTen(anchorSec + delta), 200, 800);
    };

    const rwScore = computeAdaptiveSectionScore("RW", anchorRw);
    const mathScore = computeAdaptiveSectionScore("Math", anchorMath);
    const total = clamp(rwScore + mathScore, 400, 1600);

    const domain_mastery: Record<string, DomainMasteryStat> = {};
    let rwTimeTotal = 0;
    let rwTimeCount = 0;
    let mathTimeTotal = 0;
    let mathTimeCount = 0;

    for (const domain of ALL_DOMAINS) {
      const sec = domainSection(domain);
      const targetSec = TARGET_PACING_SEC[sec];
      const mockDomBars = latestMock.domainBars?.[domain]?.bars;
      const bars = clamp(Math.round(mockDomBars ?? base.domains[domain]?.bars ?? 4), 1, 7);
      const priorAcc = BAR_TO_PRIOR_ACC[bars] ?? 0.62;

      const list = domainGroups.get(domain) ?? [];
      const n = list.length;
      const correctCount = list.filter((a) => a.correct).length;
      const timed = list
        .map((a) => a.timeSec ?? a.elapsedSec)
        .filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
      const avgSec = timed.length > 0 ? Math.round(timed.reduce((s, t) => s + t, 0) / timed.length) : 0;

      if (sec === "RW" && timed.length > 0) {
        rwTimeTotal += timed.reduce((s, t) => s + t, 0);
        rwTimeCount += timed.length;
      } else if (sec === "Math" && timed.length > 0) {
        mathTimeTotal += timed.reduce((s, t) => s + t, 0);
        mathTimeCount += timed.length;
      }

      const accuracy = n > 0 ? correctCount / n : priorAcc;
      const postList = list.filter((att) => {
        if (!att || att.mode === "rush") return false;
        if (anchorMs <= 0) return true;
        const tsMs = Date.parse(String(att.timestamp ?? "")) || 0;
        return tsMs > anchorMs;
      });

      const postCorrect = postList.filter((a) => a.correct).length;
      const postRawAcc = postList.length > 0 ? postCorrect / postList.length : priorAcc;
      const hardCount = postList.filter((a) => a.difficulty === "hard").length;
      const hardShare = postList.length > 0 ? hardCount / postList.length : 0;
      const postAcc = clamp(postRawAcc + hardShare * 0.15, 0, 1);

      const observedBars = postList.length > 0 ? clamp(1 + 6 * postAcc, 1, 7) : bars;
      const projectedBars = clamp(
        Math.round((10 * bars + postList.length * observedBars) / (10 + postList.length)),
        1,
        7
      );

      let pacingStatus: DomainMasteryStat["pacingStatus"] = "no_data";
      if (timed.length > 0) {
        if (avgSec <= targetSec * 0.9) pacingStatus = "fast";
        else if (avgSec <= targetSec) pacingStatus = "on_pace";
        else pacingStatus = "slow";
      }

      const needsRebalance =
        (postList.length > 0 && postAcc < 0.7) ||
        bars <= 5 ||
        (timed.length > 0 && avgSec > targetSec);

      const pacePenalty = timed.length > 0 && avgSec > targetSec ? Math.min(30, avgSec - targetSec) : 0;
      const priorityWeight = Math.round((1 - (postList.length > 0 ? postAcc : priorAcc)) * 100 + pacePenalty);

      domain_mastery[domain] = {
        domain,
        section: sec,
        baselineBars: bars,
        projectedBars,
        attempts: n,
        correct: correctCount,
        accuracy: Number((n > 0 ? accuracy : priorAcc).toFixed(3)),
        avgSec,
        targetSec,
        pacingStatus,
        priorityWeight,
        needsRebalance,
      };
    }

    const postAnchorCount = postAnchorNonRush.length;
    const spread = clamp(Math.round(40 - Math.min(20, postAnchorCount * 0.25)), 20, 40);

    return {
      total,
      rw: rwScore,
      math: mathScore,
      bluebook_buffered_total: Math.max(400, total - BLUEBOOK_INFLATION_BUFFER),
      bluebook_target_for_goal: "1450–1500",
      anchor_label: anchorLabel,
      anchor_total: anchorTotal,
      anchor_rw: anchorRw,
      anchor_math: anchorMath,
      post_anchor_attempts: postAnchorCount,
      projection_mode: "adaptive_mock",
      confidence_band: {
        low: clamp(roundToTen(total - spread), 400, 1600),
        high: clamp(roundToTen(total + spread), 400, 1600),
        spread,
      },
      domain_mastery,
      pacing_summary: {
        rwAvgSec: rwTimeCount > 0 ? Math.round(rwTimeTotal / rwTimeCount) : 0,
        rwTargetSec: TARGET_PACING_SEC.RW,
        mathAvgSec: mathTimeCount > 0 ? Math.round(mathTimeTotal / mathTimeCount) : 0,
        mathTargetSec: TARGET_PACING_SEC.Math,
      },
    };
  }

  const domain_mastery: Record<string, DomainMasteryStat> = {};
  let rwPriorWeighted = 0;
  let rwPostWeighted = 0;
  let mathPriorWeighted = 0;
  let mathPostWeighted = 0;
  let rwTimeTotal = 0;
  let rwTimeCount = 0;
  let mathTimeTotal = 0;
  let mathTimeCount = 0;

  const priorWeight = 12;

  for (const domain of ALL_DOMAINS) {
    const sec = domainSection(domain);
    const targetSec = TARGET_PACING_SEC[sec];
    const bars = clamp(Math.round(base.domains[domain]?.bars ?? 4), 1, 7);
    const priorAcc = BAR_TO_PRIOR_ACC[bars] ?? 0.62;
    const domainWeight = DOMAIN_WEIGHTS[domain] ?? 0.25;

    const list = domainGroups.get(domain) ?? [];
    const n = list.length;
    const correctCount = list.filter((a) => a.correct).length;
    const timed = list
      .map((a) => a.timeSec ?? a.elapsedSec)
      .filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t > 0);
    const avgSec = timed.length > 0 ? Math.round(timed.reduce((s, t) => s + t, 0) / timed.length) : 0;

    if (sec === "RW" && timed.length > 0) {
      rwTimeTotal += timed.reduce((s, t) => s + t, 0);
      rwTimeCount += timed.length;
    } else if (sec === "Math" && timed.length > 0) {
      mathTimeTotal += timed.reduce((s, t) => s + t, 0);
      mathTimeCount += timed.length;
    }

    const accuracy = n > 0 ? correctCount / n : priorAcc;
    const posteriorAcc = (priorWeight * priorAcc + correctCount) / (priorWeight + n);

    if (sec === "RW") {
      rwPriorWeighted += domainWeight * priorAcc;
      rwPostWeighted += domainWeight * posteriorAcc;
    } else {
      mathPriorWeighted += domainWeight * priorAcc;
      mathPostWeighted += domainWeight * posteriorAcc;
    }

    let pacingStatus: DomainMasteryStat["pacingStatus"] = "no_data";
    if (timed.length > 0) {
      if (avgSec <= targetSec * 0.9) pacingStatus = "fast";
      else if (avgSec <= targetSec) pacingStatus = "on_pace";
      else pacingStatus = "slow";
    }

    const needsRebalance =
      (n > 0 && accuracy < 0.7) ||
      (timed.length > 0 && avgSec > targetSec) ||
      (n === 0 && bars <= 4);

    const pacePenalty = timed.length > 0 && avgSec > targetSec ? Math.min(30, avgSec - targetSec) : 0;
    const priorityWeight = Math.round((1 - (n > 0 ? accuracy : priorAcc)) * 100 + pacePenalty);

    const observedBars = n > 0 ? clamp(1 + 6 * accuracy, 1, 7) : bars;
    const projectedBars = clamp(
      Math.round((priorWeight * bars + n * observedBars) / (priorWeight + n)),
      1,
      7
    );

    domain_mastery[domain] = {
      domain,
      section: sec,
      baselineBars: bars,
      projectedBars,
      attempts: n,
      correct: correctCount,
      accuracy: Number((n > 0 ? accuracy : priorAcc).toFixed(3)),
      avgSec,
      targetSec,
      pacingStatus,
      priorityWeight,
      needsRebalance,
    };
  }

  let rwScore: number;
  let mathScore: number;

  const rwAttempts = (attempts ?? []).filter((a) => a.section === "RW" || domainSection(a.domain) === "RW").length;
  const mathAttempts = (attempts ?? []).filter((a) => a.section === "Math" || domainSection(a.domain) === "Math").length;

  if (rwAttempts === 0) {
    rwScore = clamp(roundToTen(base.rw), 200, 800);
  } else {
    const rwDelta =
      sectionCurveAtAccuracy("RW", rwPostWeighted) -
      sectionCurveAtAccuracy("RW", rwPriorWeighted);
    rwScore = clamp(roundToTen(base.rw + rwDelta), 200, 800);
  }

  if (mathAttempts === 0) {
    mathScore = clamp(roundToTen(base.math), 200, 800);
  } else {
    const mathDelta =
      sectionCurveAtAccuracy("Math", mathPostWeighted) -
      sectionCurveAtAccuracy("Math", mathPriorWeighted);
    mathScore = clamp(roundToTen(base.math + mathDelta), 200, 800);
  }

  const total = clamp(rwScore + mathScore, 400, 1600);
  const totalAttempts = (attempts ?? []).length;
  const spread = clamp(Math.round(50 - Math.min(30, totalAttempts * 0.3)), 20, 50);

  return {
    total,
    rw: rwScore,
    math: mathScore,
    bluebook_buffered_total: Math.max(400, total - BLUEBOOK_INFLATION_BUFFER),
    bluebook_target_for_goal: "1450–1500",
    anchor_label: `PT4 (${clamp(roundToTen(base.total), 400, 1600)})`,
    anchor_total: clamp(roundToTen(base.total), 400, 1600),
    anchor_rw: clamp(roundToTen(base.rw), 200, 800),
    anchor_math: clamp(roundToTen(base.math), 200, 800),
    post_anchor_attempts: totalAttempts,
    projection_mode: "baseline",
    confidence_band: {
      low: clamp(roundToTen(total - spread), 400, 1600),
      high: clamp(roundToTen(total + spread), 400, 1600),
      spread,
    },
    domain_mastery,
    pacing_summary: {
      rwAvgSec: rwTimeCount > 0 ? Math.round(rwTimeTotal / rwTimeCount) : 0,
      rwTargetSec: TARGET_PACING_SEC.RW,
      mathAvgSec: mathTimeCount > 0 ? Math.round(mathTimeTotal / mathTimeCount) : 0,
      mathTargetSec: TARGET_PACING_SEC.Math,
    },
  };
}

/**
 * Computes default study day index (1..8) relative to 2026-11-27 in Asia/Kuala_Lumpur (+08:00).
 */
export function computeStudyDay(nowMs: number = Date.now()): number {
  const localYmd = new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10);
  const startMs = Date.parse("2026-11-27T00:00:00Z");
  const currMs = Date.parse(`${localYmd}T00:00:00Z`);
  if (!Number.isFinite(currMs)) return 1;
  const diffDays = Math.floor((currMs - startMs) / 86_400_000) + 1;
  return clamp(diffDays, 1, 8);
}

/**
 * Returns unresolved Miss Journal entries logged on or before maxDayLogged
 * (or all unresolved entries if none have dayLogged <= maxDayLogged),
 * sorted oldest-first by dayLogged then createdAt.
 */
export function getColdResolveQueue(
  entries: MissJournalEntry[],
  maxDayLogged = 4
): MissJournalEntry[] {
  const unresolved = (entries ?? []).filter((e) => e && !e.coldResolved);
  if (unresolved.length === 0) return [];

  const early = unresolved.filter((e) => (Number(e.dayLogged) || 1) <= maxDayLogged);
  const pool = early.length > 0 ? [...early] : [...unresolved];

  return pool.sort((a, b) => {
    const dayDiff = (Number(a.dayLogged) || 1) - (Number(b.dayLogged) || 1);
    if (dayDiff !== 0) return dayDiff;
    const tA = Date.parse(a.createdAt || "");
    const tB = Date.parse(b.createdAt || "");
    if (Number.isFinite(tA) && Number.isFinite(tB) && tA !== tB) {
      return tA - tB;
    }
    const cmp = String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
    if (cmp !== 0) return cmp;
    return String(a.id || "").localeCompare(String(b.id || ""));
  });
}

/**
 * Dynamically rebalances an 8-day study plan based on domain accuracy (<70%) and pacing (>71s RW / >95s Math).
 * Preserves Day 4 & Day 7 Windows Bluebook days and Day 8 taper!
 */
export function rebalanceSchedule(
  dailyPlan: DailyPlanDay[],
  domainStats: Record<string, DomainMasteryStat>,
  examDate: string
): DailyPlanDay[] {
  void examDate;
  const allStats = Object.values(domainStats ?? {});
  const flagged = allStats
    .filter(
      (s) =>
        (s.attempts >= 3 && s.accuracy < 0.7) ||
        (s.avgSec > 0 && s.avgSec > s.targetSec) ||
        (s.attempts === 0 && s.baselineBars <= 4)
    )
    .sort((a, b) => b.priorityWeight - a.priorityWeight);

  const priorityWeights: Record<string, number> = {};
  for (const s of allStats) {
    priorityWeights[s.domain] = s.priorityWeight;
  }

  return (dailyPlan ?? []).map((day, idx) => {
    const isTaper = Boolean(day.taper_day) || day.day_index === 8 || day.date === "2026-12-04";
    if (day.bluebook_day) {
      return {
        ...day,
        priority_weights: { ...priorityWeights },
        recommended_extra_drills: [],
        rebalanced_focus_domains: [...day.focus_domains],
        rebalance_note: "Windows Bluebook Practice Day preserved — full simulation + error autopsy only.",
      };
    }

    if (isTaper) {
      return {
        ...day,
        taper_day: true,
        priority_weights: { ...priorityWeights },
        recommended_extra_drills: [],
        rebalanced_focus_domains: [...day.focus_domains],
        rebalance_note: "Day 8 taper preserved — light error-log review & sleep protection (cutoff 16:00).",
      };
    }

    const extraDrills = flagged.slice(0, 2).map((stat) => {
      const reasons: string[] = [];
      if (stat.attempts > 0 && stat.accuracy < 0.7) {
        reasons.push(`accuracy ${Math.round(stat.accuracy * 100)}% < 70%`);
      }
      if (stat.avgSec > 0 && stat.avgSec > stat.targetSec) {
        reasons.push(`pace ${stat.avgSec}s/Q > ${stat.targetSec}s target`);
      }
      if (reasons.length === 0) {
        reasons.push(`baseline ${stat.baselineBars}/7 bars`);
      }
      return {
        domain: stat.domain,
        reason: reasons.join(" & "),
        extra_questions: stat.accuracy < 0.6 ? 12 : 8,
        target_sec: stat.targetSec,
      };
    });

    const mergedFocus = Array.from(
      new Set([
        ...extraDrills.map((d) => d.domain),
        ...(day.focus_domains ?? []),
      ])
    );

    const extraCount = extraDrills.reduce((sum, d) => sum + d.extra_questions, 0);
    const rebalanceNote =
      extraDrills.length > 0
        ? `Auto-rebalanced (Day ${day.day_index || idx + 1}): +${extraCount} targeted Qs for ${extraDrills
            .map((d) => `${d.domain} (${d.reason})`)
            .join("; ")}.`
        : "On track — all active domains >= 70% accuracy and within target pacing.";

    return {
      ...day,
      priority_weights: { ...priorityWeights },
      recommended_extra_drills: extraDrills,
      rebalanced_focus_domains: mergedFocus,
      rebalance_note: rebalanceNote,
    };
  });
}

/**
 * Deterministic SM-2 spaced repetition algorithm for SAT Vocab Builder.
 * Quality scale: 0 (blackout) .. 5 (perfect recall); UI maps Again=1, Hard=3, Good=4, Easy=5.
 */
export function updateSm2Card(
  cardState: Partial<Sm2CardState> | null | undefined,
  quality: Sm2Quality,
  nowIso: string = new Date().toISOString()
): Sm2CardState {
  const q = clamp(Math.round(quality), 0, 5) as Sm2Quality;
  const prevReps = cardState?.repetitions ?? 0;
  const prevInterval = cardState?.intervalDays ?? 0;
  const prevEf = cardState?.easeFactor ?? 2.5;
  const prevLapses = cardState?.lapses ?? 0;

  let repetitions: number;
  let intervalDays: number;
  let lapses = prevLapses;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 1;
    lapses += 1;
  } else {
    if (prevReps === 0) {
      intervalDays = 1;
    } else if (prevReps === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(1, Math.round(prevInterval * prevEf));
    }
    repetitions = prevReps + 1;
  }

  const nextEfRaw = prevEf + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  const easeFactor = Number(Math.max(1.3, nextEfRaw).toFixed(2));

  const baseMs = Date.parse(nowIso);
  const safeBaseMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  const dueAt = new Date(safeBaseMs + intervalDays * 86_400_000).toISOString();

  return {
    ...(cardState?.id ? { id: cardState.id } : {}),
    repetitions,
    intervalDays,
    easeFactor,
    dueAt,
    lastReviewedAt: new Date(safeBaseMs).toISOString(),
    lapses,
  };
}

function escapeIcsText(value: string): string {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function toCompactDate(isoDate: string): string {
  return String(isoDate ?? "").replace(/-/g, "").slice(0, 8);
}

/**
 * Generates an RFC 5545 compliant .ics calendar string for Asia/Kuala_Lumpur (UTC+08:00)
 * containing Morning, Afternoon, Bluebook, and Dec 5 Exam Day blocks.
 */
export function generateIcsFromPlan(
  dailyPlan: DailyPlanDay[],
  examDate: string = "2026-12-05"
): string {
  const dtStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ARIF Lab//RECALLITHM 8-Day Sprint//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:SAT 8-Day Sprint (Dec 5 Target)",
    "X-WR-TIMEZONE:Asia/Kuala_Lumpur",
    "BEGIN:VTIMEZONE",
    "TZID:Asia/Kuala_Lumpur",
    "BEGIN:STANDARD",
    "DTSTART:19820101T000000",
    "TZOFFSETFROM:+0800",
    "TZOFFSETTO:+0800",
    "TZNAME:+08",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];

  for (const day of dailyPlan ?? []) {
    const ymd = toCompactDate(day.date);
    if (!/^\d{8}$/.test(ymd)) continue;

    const focusText = (day.rebalanced_focus_domains ?? day.focus_domains ?? []).join(", ");
    const morningStart = day.taper_day ? "083000" : "080000";
    const morningEnd = day.bluebook_day || day.taper_day ? "103000" : "113000";
    const morningTag = day.bluebook_day ? "[WINDOWS BLUEBOOK]" : day.taper_day ? "[TAPER]" : "[MORNING PEAK]";

    lines.push(
      "BEGIN:VEVENT",
      `UID:sat-day${day.day_index}-morning-${ymd}@recallithm-lite.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;TZID=Asia/Kuala_Lumpur:${ymd}T${morningStart}`,
      `DTEND;TZID=Asia/Kuala_Lumpur:${ymd}T${morningEnd}`,
      `SUMMARY:${escapeIcsText(`${morningTag} ${day.title}`)}`,
      `DESCRIPTION:${escapeIcsText(`${day.morning_block}\nFocus: ${focusText}\n${day.rebalance_note ?? ""}`)}`,
      "END:VEVENT"
    );

    const afternoonEnd = day.taper_day ? "160000" : "170000";
    lines.push(
      "BEGIN:VEVENT",
      `UID:sat-day${day.day_index}-afternoon-${ymd}@recallithm-lite.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;TZID=Asia/Kuala_Lumpur:${ymd}T143000`,
      `DTEND;TZID=Asia/Kuala_Lumpur:${ymd}T${afternoonEnd}`,
      `SUMMARY:${escapeIcsText(`[AFTERNOON REVIEW] Day ${day.day_index} Consolidation`)}`,
      `DESCRIPTION:${escapeIcsText(`${day.afternoon_block}\nFocus: ${focusText}`)}`,
      "END:VEVENT"
    );
  }

  const examYmd = toCompactDate(examDate);
  if (/^\d{8}$/.test(examYmd)) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:sat-exam-day-${examYmd}@recallithm-lite.local`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;TZID=Asia/Kuala_Lumpur:${examYmd}T080000`,
      `DTEND;TZID=Asia/Kuala_Lumpur:${examYmd}T113000`,
      "SUMMARY:OFFICIAL DIGITAL SAT EXAM DAY (Target 1400-1450+)",
      "DESCRIPTION:06:30 wake & protein breakfast. 10-min break nutrition before Math. Micro-reset at Math M2 Q15.",
      "END:VEVENT"
    );
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

export type AnswerChangeOutcome =
  | "kept_right"
  | "kept_wrong"
  | "wrong_to_right"
  | "right_to_wrong"
  | "wrong_to_wrong"
  | "unknown";

/**
 * Classifies first-answer vs final-answer switching behavior using trimmed,
 * case-insensitive comparison. Falls back cleanly when firstAnswer is omitted.
 */
export function classifyAnswerChange(
  firstAnswer: string | null | undefined,
  finalAnswer: string | null | undefined,
  correctAnswer: string | null | undefined
): AnswerChangeOutcome {
  const first = String(firstAnswer ?? "").trim().toLowerCase();
  const final = String(finalAnswer ?? "").trim().toLowerCase();
  const correct = String(correctAnswer ?? "").trim().toLowerCase();

  if (!final || !correct) {
    return "unknown";
  }
  if (!first) {
    return final === correct ? "kept_right" : "kept_wrong";
  }

  const firstRight = first === correct;
  const finalRight = final === correct;

  if (first === final) {
    return finalRight ? "kept_right" : "kept_wrong";
  }
  if (!firstRight && finalRight) return "wrong_to_right";
  if (firstRight && !finalRight) return "right_to_wrong";
  return "wrong_to_wrong";
}

export interface StaminaSplitResult {
  first_half_n: number;
  first_half_acc: number;
  first_half_avg_sec: number;
  second_half_n: number;
  second_half_acc: number;
  second_half_avg_sec: number;
  acc_delta_pp: number;
}

/**
 * Groups attempts by KL (+08:00) local date, splitting sessions/days with >= 4 attempts
 * chronologically into first-half vs second-half (falling back to overall chronological
 * split if no single day has >= 4 attempts), returning aggregate stamina metrics.
 */
export function computeSessionStaminaSplit(
  attempts: Array<Pick<AttemptRecord, "correct" | "timeSec" | "elapsedSec" | "timestamp"> & { time_sec?: number }>
): StaminaSplitResult {
  const list = Array.isArray(attempts) ? attempts : [];
  if (list.length < 4) {
    return {
      first_half_n: 0,
      first_half_acc: 0,
      first_half_avg_sec: 0,
      second_half_n: 0,
      second_half_acc: 0,
      second_half_avg_sec: 0,
      acc_delta_pp: 0,
    };
  }

  type NormAttempt = {
    idx: number;
    tsMs: number;
    localDate: string;
    correct: boolean;
    timeSec: number | null;
  };

  const normalized: NormAttempt[] = list.map((a, idx) => {
    const parsedMs = a.timestamp ? Date.parse(String(a.timestamp)) : NaN;
    const hasValidTs = Number.isFinite(parsedMs);
    const localDate = hasValidTs
      ? new Date(parsedMs + 8 * 3600_000).toISOString().slice(0, 10)
      : "undated";
    const rawTime = a.timeSec ?? a.elapsedSec ?? a.time_sec;
    const numTime = typeof rawTime === "number" && Number.isFinite(rawTime) && rawTime > 0 ? rawTime : null;
    return {
      idx,
      tsMs: hasValidTs ? parsedMs : idx,
      localDate,
      correct: Boolean(a.correct),
      timeSec: numTime,
    };
  });

  const byDate = new Map<string, NormAttempt[]>();
  for (const item of normalized) {
    if (!byDate.has(item.localDate)) byDate.set(item.localDate, []);
    byDate.get(item.localDate)!.push(item);
  }

  const firstHalf: NormAttempt[] = [];
  const secondHalf: NormAttempt[] = [];

  const validDays = Array.from(byDate.entries())
    .filter(([, arr]) => arr.length >= 4)
    .sort(([dA], [dB]) => dA.localeCompare(dB));

  if (validDays.length > 0) {
    for (const [, dayItems] of validDays) {
      const sorted = [...dayItems].sort((a, b) => a.tsMs - b.tsMs || a.idx - b.idx);
      const mid = Math.floor(sorted.length / 2);
      firstHalf.push(...sorted.slice(0, mid));
      secondHalf.push(...sorted.slice(mid));
    }
  } else {
    const sortedAll = [...normalized].sort((a, b) => a.tsMs - b.tsMs || a.idx - b.idx);
    const mid = Math.floor(sortedAll.length / 2);
    firstHalf.push(...sortedAll.slice(0, mid));
    secondHalf.push(...sortedAll.slice(mid));
  }

  const summarize = (items: NormAttempt[]) => {
    const n = items.length;
    const ok = items.filter((i) => i.correct).length;
    const acc = n > 0 ? Number((ok / n).toFixed(4)) : 0;
    const timed = items.map((i) => i.timeSec).filter((t): t is number => t !== null);
    const avgSec = timed.length > 0 ? Math.round(timed.reduce((s, t) => s + t, 0) / timed.length) : 0;
    return { n, ok, acc, avgSec };
  };

  const h1 = summarize(firstHalf);
  const h2 = summarize(secondHalf);
  const rawAcc1 = h1.n > 0 ? h1.ok / h1.n : 0;
  const rawAcc2 = h2.n > 0 ? h2.ok / h2.n : 0;
  const accDeltaPp =
    h1.n > 0 && h2.n > 0 ? Number(((rawAcc2 - rawAcc1) * 100).toFixed(1)) : 0;

  return {
    first_half_n: h1.n,
    first_half_acc: h1.acc,
    first_half_avg_sec: h1.avgSec,
    second_half_n: h2.n,
    second_half_acc: h2.acc,
    second_half_avg_sec: h2.avgSec,
    acc_delta_pp: accDeltaPp,
  };
}

export interface FatigueGuardrailResult {
  level: "ok" | "caution" | "stop";
  headline: string;
  guidance: string;
  today_attempts: number;
  fatigue: number | null;
  focus_score: number | null;
  sleep_hours: number | null;
}

/**
 * Evaluates cognitive fatigue and daily question-volume guardrails.
 * - "stop": fatigue >= 4 or todayAttemptsCount >= 115
 * - "caution": fatigue >= 3 or todayAttemptsCount >= 85 or focusScore <= 2
 * - "ok": otherwise
 */
export function computeFatigueGuardrail(
  todayAttemptsCount: number,
  dailyLogEntry?: {
    fatigue?: number | null;
    focusScore?: number | null;
    focus_score?: number | null;
    sleepHours?: number | null;
    sleep_hours?: number | null;
  } | null
): FatigueGuardrailResult {
  const todayAttempts = Math.max(0, Math.round(Number(todayAttemptsCount) || 0));
  const rawFatigue = dailyLogEntry?.fatigue;
  const fatigue =
    rawFatigue !== undefined && rawFatigue !== null && Number.isFinite(Number(rawFatigue))
      ? Number(rawFatigue)
      : null;

  const rawFocus = dailyLogEntry?.focusScore ?? dailyLogEntry?.focus_score;
  const focusScore =
    rawFocus !== undefined && rawFocus !== null && Number.isFinite(Number(rawFocus))
      ? Number(rawFocus)
      : null;

  const rawSleep = dailyLogEntry?.sleepHours ?? dailyLogEntry?.sleep_hours;
  const sleepHours =
    rawSleep !== undefined && rawSleep !== null && Number.isFinite(Number(rawSleep))
      ? Number(rawSleep)
      : null;

  let level: FatigueGuardrailResult["level"] = "ok";
  let headline = "Green Light — Ready for Focused Practice";
  let guidance =
    "Fatigue and daily volume are within healthy limits. Stay disciplined on target pacing (71s RW / 95s Math).";

  if ((fatigue !== null && fatigue >= 4) || todayAttempts >= 115) {
    level = "stop";
    const triggers: string[] = [];
    if (fatigue !== null && fatigue >= 4) triggers.push(`fatigue ${fatigue}/5`);
    if (todayAttempts >= 115) triggers.push(`${todayAttempts} attempts today (>= 115 cap)`);
    headline = "Stop New Timed Sets — Protect Accuracy & Sleep";
    guidance = `Guardrail triggered (${triggers.join(", ")}). Stop new timed drills now; switch to light Miss Journal reading or rest to prevent late-session tilt.`;
  } else if (
    (fatigue !== null && fatigue >= 3) ||
    todayAttempts >= 85 ||
    (focusScore !== null && focusScore <= 2)
  ) {
    level = "caution";
    const triggers: string[] = [];
    if (fatigue !== null && fatigue >= 3) triggers.push(`fatigue ${fatigue}/5`);
    if (todayAttempts >= 85) triggers.push(`${todayAttempts} attempts today (>= 85)`);
    if (focusScore !== null && focusScore <= 2) triggers.push(`focus ${focusScore}/5`);
    headline = "Caution — Take a Reset Before Hard Questions";
    guidance = `Guardrail triggered (${triggers.join(", ")}). Take a 10–15 min break, enable Hide Clock if needed, and keep sets short (5–10 Qs).`;
  }

  return {
    level,
    headline,
    guidance,
    today_attempts: todayAttempts,
    fatigue,
    focus_score: focusScore,
    sleep_hours: sleepHours,
  };
}

export interface PostAttemptTimeItem {
  question_id: string;
  questionId: string;
  section: Section;
  domain: string;
  topic: string;
  skill: string;
  time_sec: number;
  timeSec: number;
  target_sec: number;
  targetSec: number;
  ratio: number;
  correct: boolean;
  timestamp: string;
}

export interface PostAttemptTimeReport {
  top_time_sinks: PostAttemptTimeItem[];
  rush_correlated_errors: PostAttemptTimeItem[];
  rush_correlated_count: number;
  rush_error_rate: number;
  total_time_sec: number;
  avg_sec: number;
  over_pace_count: number;
}

/**
 * Pillar 8: Computes post-attempt time sink and rush-correlated error report
 * from attempt records (supports both camelCase and snake_case fields).
 */
export function computePostAttemptTimeReport(
  attemptRows: ReadonlyArray<Record<string, unknown>>
): PostAttemptTimeReport {
  const rows = Array.isArray(attemptRows) ? attemptRows : [];
  const normalized: PostAttemptTimeItem[] = [];
  let totalTimeSec = 0;
  let overPaceCount = 0;
  let fastAttemptCount = 0;

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const questionId = String(row.question_id ?? row.questionId ?? "").trim();
    const domain = String(row.domain ?? "");
    const section: Section =
      row.section === "Math" ? "Math" : row.section === "RW" ? "RW" : domainSection(domain);
    const topic = String(row.topic ?? row.skill ?? "");
    const skill = String(row.skill ?? row.topic ?? "");
    const rawTime = row.time_sec ?? row.timeSec ?? row.elapsedSec ?? 0;
    const timeSec = Math.max(0, Math.round(Number(rawTime) || 0));
    const rawTarget = row.target_sec ?? row.targetSec ?? TARGET_PACING_SEC[section];
    const targetSec = Math.max(1, Math.round(Number(rawTarget) || TARGET_PACING_SEC[section]));
    const correct = row.correct === true || row.correct === 1;
    const timestamp = String(row.timestamp ?? "");
    const ratio = Number((timeSec / targetSec).toFixed(2));

    totalTimeSec += timeSec;
    if (timeSec > targetSec) overPaceCount += 1;
    if (timeSec < Math.round(targetSec * 0.35)) fastAttemptCount += 1;

    normalized.push({
      question_id: questionId,
      questionId,
      section,
      domain,
      topic,
      skill,
      time_sec: timeSec,
      timeSec,
      target_sec: targetSec,
      targetSec,
      ratio,
      correct,
      timestamp,
    });
  }

  const top_time_sinks = [...normalized]
    .sort(
      (a, b) =>
        b.time_sec - a.time_sec ||
        b.ratio - a.ratio ||
        b.timestamp.localeCompare(a.timestamp)
    )
    .slice(0, 3);

  const rush_correlated_errors = normalized
    .filter((item) => !item.correct && item.time_sec < Math.round(item.target_sec * 0.35))
    .sort((a, b) => a.time_sec - b.time_sec || b.timestamp.localeCompare(a.timestamp));

  const avg_sec = normalized.length > 0 ? Math.round(totalTimeSec / normalized.length) : 0;
  const rush_correlated_count = rush_correlated_errors.length;
  const rush_error_rate =
    fastAttemptCount > 0 ? Number((rush_correlated_count / fastAttemptCount).toFixed(4)) : 0;

  return {
    top_time_sinks,
    rush_correlated_errors,
    rush_correlated_count,
    rush_error_rate,
    total_time_sec: totalTimeSec,
    avg_sec,
    over_pace_count: overPaceCount,
  };
}

export interface DecayAwareReadinessInput {
  masteryPct: number;
  coveragePct: number;
  dueCards: number;
  totalActiveCards: number;
  overdueDaysSum: number;
  daysToExam: number;
}

export interface DecayAwareReadinessResult {
  overall_pct: number;
  mastery_pct: number;
  coverage_pct: number;
  review_currency_pct: number;
  exam_preparedness_pct: number;
  due_cards: number;
  total_active_cards: number;
  overdue_days_sum: number;
  days_to_exam: number;
  decay_penalty_pts: number;
  weights: {
    mastery: 0.35;
    coverage: 0.2;
    review_currency: 0.3;
    exam_preparedness: 0.15;
  };
  label: string;
}

/**
 * Pillar 10: Decay-aware readiness model:
 * 35% mastery + 20% coverage + 30% review currency (decays smoothly as due/overdue cards grow)
 * + 15% days-to-exam preparedness.
 */
export function computeDecayAwareReadiness(
  input: DecayAwareReadinessInput
): DecayAwareReadinessResult {
  const masteryPct = clamp(Number(input.masteryPct) || 0, 0, 100);
  const coveragePct = clamp(Number(input.coveragePct) || 0, 0, 100);
  const dueCards = Math.max(0, Number(input.dueCards) || 0);
  const totalActiveCards = Math.max(0, Number(input.totalActiveCards) || 0);
  const overdueDaysSum = Math.max(0, Number(input.overdueDaysSum) || 0);
  const daysToExam = Math.max(0, Number(input.daysToExam) || 0);

  let reviewCurrencyRaw = 100;
  if (dueCards > 0 || overdueDaysSum > 0) {
    const denom = Math.max(1, totalActiveCards, dueCards);
    const dueRatio = clamp(dueCards / denom, 0, 1);
    const duePenalty = dueRatio * 60;
    const overdueScale = Math.max(4, denom);
    const overduePenalty = 40 * (1 - Math.exp(-overdueDaysSum / overdueScale));
    reviewCurrencyRaw = clamp(100 - duePenalty - overduePenalty, 0, 100);
  }
  const reviewCurrencyPct = Math.round(reviewCurrencyRaw);
  const decayPenaltyPts = Math.round((100 - reviewCurrencyRaw) * 0.3);

  const examPreparednessPct = Math.round(clamp(55 + Math.min(9, daysToExam) * 5, 55, 100));

  const overall_pct = Math.round(
    clamp(
      0.35 * masteryPct +
        0.2 * coveragePct +
        0.3 * reviewCurrencyRaw +
        0.15 * examPreparednessPct,
      0,
      100
    )
  );

  let label = "Early Calibration";
  if (overall_pct >= 85) label = "Exam Ready (1430+ Pace)";
  else if (overall_pct >= 70) label = "Strong Momentum";
  else if (overall_pct >= 55) label = "Building Foundation";

  return {
    overall_pct,
    mastery_pct: Math.round(masteryPct),
    coverage_pct: Math.round(coveragePct),
    review_currency_pct: reviewCurrencyPct,
    exam_preparedness_pct: examPreparednessPct,
    due_cards: dueCards,
    total_active_cards: totalActiveCards,
    overdue_days_sum: overdueDaysSum,
    days_to_exam: daysToExam,
    decay_penalty_pts: decayPenaltyPts,
    weights: {
      mastery: 0.35,
      coverage: 0.2,
      review_currency: 0.3,
      exam_preparedness: 0.15,
    },
    label,
  };
}

export interface MeaningfulStreakResult {
  current: number;
  longest: number;
  lastDate: string | null;
  activeDays: number;
}

function toKlYmd(isoOrYmd: string | null | undefined): string | null {
  const raw = String(isoOrYmd ?? "").trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

function shiftKlYmd(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Pillar 10: Counts consecutive KL (+08:00) calendar days with >= 1 actual attempt
 * OR FSRS review log entry. App opens and dailyLog check-ins never count.
 */
export function computeMeaningfulStreak(
  attempts: ReadonlyArray<{ timestamp?: string | null }> | null | undefined,
  reviewLogs: ReadonlyArray<Pick<FsrsReviewLogEntry, "timestamp">> | null | undefined,
  todayStr?: string
): MeaningfulStreakResult {
  const todayKl =
    toKlYmd(todayStr) ?? new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const activeDates = new Set<string>();

  for (const att of attempts ?? []) {
    const d = toKlYmd(att?.timestamp);
    if (d) activeDates.add(d);
  }
  for (const log of reviewLogs ?? []) {
    const d = toKlYmd(log?.timestamp);
    if (d) activeDates.add(d);
  }

  if (activeDates.size === 0) {
    return { current: 0, longest: 0, lastDate: null, activeDays: 0 };
  }

  const sorted = Array.from(activeDates).sort((a, b) => a.localeCompare(b));
  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prevMs = Date.parse(`${sorted[i - 1]}T00:00:00Z`);
    const currMs = Date.parse(`${sorted[i]}T00:00:00Z`);
    const diff = Math.round((currMs - prevMs) / 86_400_000);
    if (diff === 1) {
      run += 1;
      if (run > longest) longest = run;
    } else if (diff > 1) {
      run = 1;
    }
  }

  const eligibleDates = sorted.filter((d) => d <= todayKl);
  const lastDate = eligibleDates.length > 0 ? eligibleDates[eligibleDates.length - 1] : sorted[sorted.length - 1];

  const yesterdayKl = shiftKlYmd(todayKl, -1);
  let anchor: string | null = null;
  if (activeDates.has(todayKl)) {
    anchor = todayKl;
  } else if (activeDates.has(yesterdayKl)) {
    anchor = yesterdayKl;
  }

  let current = 0;
  if (anchor) {
    let cursor = anchor;
    while (activeDates.has(cursor)) {
      current += 1;
      cursor = shiftKlYmd(cursor, -1);
    }
  }

  return {
    current,
    longest,
    lastDate,
    activeDays: activeDates.size,
  };
}

export interface TimeAccuracyQuadrantsResult {
  total: number;
  fast_accurate: number;
  deliberate_accurate: number;
  rush_error: number;
  sink_error: number;
  slow_sink_error: number;
  normal_error: number;
  pct: {
    fast_accurate: number;
    deliberate_accurate: number;
    rush_error: number;
    sink_error: number;
    slow_sink_error: number;
  };
  samples: {
    rush_error: string[];
    sink_error: string[];
    slow_sink_error: string[];
  };
}

/**
 * Classifies attempts into 4 mutually exclusive time-vs-accuracy quadrants
 * using each item's target_sec (default 71s RW / 95s Math), plus slow_sink_error
 * (!correct && timeSec > target).
 */
export function computeTimeAccuracyQuadrants(
  attempts: ReadonlyArray<Record<string, unknown> | AttemptRecord> | null | undefined
): TimeAccuracyQuadrantsResult {
  const rows = Array.isArray(attempts) ? attempts : [];
  let total = 0;
  let fastAccurate = 0;
  let deliberateAccurate = 0;
  let rushError = 0;
  let sinkError = 0;
  let slowSinkError = 0;
  let normalError = 0;

  const rushCandidates: Array<{ questionId: string; timeSec: number }> = [];
  const sinkCandidates: Array<{ questionId: string; timeSec: number }> = [];
  const slowSinkCandidates: Array<{ questionId: string; timeSec: number }> = [];

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const domain = String(rec.domain ?? "");
    const section: Section =
      rec.section === "Math" ? "Math" : rec.section === "RW" ? "RW" : domainSection(domain);
    const rawTarget = rec.target_sec ?? rec.targetSec ?? TARGET_PACING_SEC[section];
    const target =
      Number.isFinite(Number(rawTarget)) && Number(rawTarget) > 0
        ? Math.round(Number(rawTarget))
        : TARGET_PACING_SEC[section];
    const rawTime = rec.time_sec ?? rec.timeSec ?? rec.elapsedSec ?? 0;
    const timeSec = Math.max(0, Math.round(Number(rawTime) || 0));
    const correct = rec.correct === true || rec.correct === 1;
    const questionId = String(rec.question_id ?? rec.questionId ?? rec.id ?? "").trim();

    total += 1;
    if (correct) {
      if (timeSec <= target) {
        fastAccurate += 1;
      } else {
        deliberateAccurate += 1;
      }
    } else if (timeSec < 25) {
      rushError += 1;
      if (questionId) rushCandidates.push({ questionId, timeSec });
    } else {
      sinkError += 1;
      if (questionId) sinkCandidates.push({ questionId, timeSec });
      if (timeSec > target) {
        slowSinkError += 1;
        if (questionId) slowSinkCandidates.push({ questionId, timeSec });
      } else {
        normalError += 1;
      }
    }
  }

  const pct = (count: number) =>
    total > 0 ? Number(((count / total) * 100).toFixed(1)) : 0;

  const topUniqueIds = (
    list: Array<{ questionId: string; timeSec: number }>,
    order: "asc" | "desc",
    limit = 8
  ): string[] => {
    const sorted = [...list].sort((a, b) =>
      order === "asc"
        ? a.timeSec - b.timeSec || a.questionId.localeCompare(b.questionId)
        : b.timeSec - a.timeSec || a.questionId.localeCompare(b.questionId)
    );
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of sorted) {
      if (seen.has(item.questionId)) continue;
      seen.add(item.questionId);
      out.push(item.questionId);
      if (out.length >= limit) break;
    }
    return out;
  };

  return {
    total,
    fast_accurate: fastAccurate,
    deliberate_accurate: deliberateAccurate,
    rush_error: rushError,
    sink_error: sinkError,
    slow_sink_error: slowSinkError,
    normal_error: normalError,
    pct: {
      fast_accurate: pct(fastAccurate),
      deliberate_accurate: pct(deliberateAccurate),
      rush_error: pct(rushError),
      sink_error: pct(sinkError),
      slow_sink_error: pct(slowSinkError),
    },
    samples: {
      rush_error: topUniqueIds(rushCandidates, "asc"),
      sink_error: topUniqueIds(sinkCandidates, "desc"),
      slow_sink_error: topUniqueIds(slowSinkCandidates, "desc"),
    },
  };
}

export interface Dec5ForecastCardItem {
  id: string;
  questionId: string;
  section: Section;
  domain: string;
  skill: string;
  dueDate: string;
  stability: number;
  projectedRetrievability: number;
  projectedRetrievabilityPct: number;
  dueToday: boolean;
  atRisk: boolean;
}

export interface Dec5RetentionForecast {
  examDate: string;
  todayDate: string;
  w20: number;
  activeCount: number;
  meanRetrievabilityPct: number;
  atRiskCount: number;
  minimumDueToday: number;
  lowestCards: Dec5ForecastCardItem[];
}

/**
 * Projects FSRS-6 retrievability R(t, S, w20) at examYmd (default "2026-12-05")
 * for every active (unresolved) Miss Journal card.
 */
export function computeDec5RetentionForecast(
  missJournal: ReadonlyArray<MissJournalEntry> | null | undefined,
  w20: number = DEFAULT_FSRS6_W20,
  nowYmd?: string,
  examYmd: string = "2026-12-05"
): Dec5RetentionForecast {
  const clampedW20 = getFsrs6DecayW20(w20);
  const todayDate = toYmd(nowYmd);
  const examDate = toYmd(examYmd);
  const active = (Array.isArray(missJournal) ? missJournal : []).filter(
    (entry) => entry && !entry.coldResolved
  );

  if (active.length === 0) {
    return {
      examDate,
      todayDate,
      w20: clampedW20,
      activeCount: 0,
      meanRetrievabilityPct: 100,
      atRiskCount: 0,
      minimumDueToday: 0,
      lowestCards: [],
    };
  }

  let sumR = 0;
  let atRiskCount = 0;
  let minimumDueToday = 0;
  const projected: Dec5ForecastCardItem[] = [];

  for (let idx = 0; idx < active.length; idx += 1) {
    const entry = active[idx];
    const id = String(entry.id ?? `MJ-${idx + 1}`);
    const questionId = String(entry.questionId ?? "");
    const domain = String(entry.domain ?? "");
    const section: Section =
      entry.section === "Math" ? "Math" : entry.section === "RW" ? "RW" : domainSection(domain);
    const skill = String(entry.skill ?? "");

    const fsrs = entry.fsrs;
    const stability =
      fsrs && typeof fsrs.stability === "number" && fsrs.stability > 0
        ? fsrs.stability
        : FSRS6_DEFAULT_WEIGHTS[0];
    const lastReviewSource =
      fsrs?.lastReview ?? fsrs?.lastReviewedAt ?? entry.createdAt ?? todayDate;
    const lastReviewYmd = toYmd(lastReviewSource);
    const dueSource = fsrs?.dueDate ?? fsrs?.dueAt ?? entry.createdAt ?? todayDate;
    const dueDate = toYmd(dueSource);

    const elapsedToExam = Math.max(0, diffDaysYmd(lastReviewYmd, examDate));
    const projectedR = computeFsrs6Retrievability(elapsedToExam, stability, clampedW20);
    const projectedRPct = Number((projectedR * 100).toFixed(1));
    const dueToday = dueDate <= todayDate;
    const atRisk = projectedR < 0.85;

    sumR += projectedR;
    if (atRisk) atRiskCount += 1;
    if (dueToday) minimumDueToday += 1;

    projected.push({
      id,
      questionId,
      section,
      domain,
      skill,
      dueDate,
      stability: Number(stability.toFixed(4)),
      projectedRetrievability: projectedR,
      projectedRetrievabilityPct: projectedRPct,
      dueToday,
      atRisk,
    });
  }

  const meanRetrievabilityPct = Number(((sumR / active.length) * 100).toFixed(1));
  const lowestCards = [...projected]
    .sort(
      (a, b) =>
        a.projectedRetrievability - b.projectedRetrievability ||
        a.dueDate.localeCompare(b.dueDate) ||
        a.id.localeCompare(b.id)
    )
    .slice(0, 10);

  return {
    examDate,
    todayDate,
    w20: clampedW20,
    activeCount: active.length,
    meanRetrievabilityPct,
    atRiskCount,
    minimumDueToday,
    lowestCards,
  };
}
