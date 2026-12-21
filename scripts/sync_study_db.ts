import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ALL_DOMAINS,
  DEFAULT_BASELINE_STATE,
  RW_DOMAINS,
  TARGET_PACING_SEC,
  classifyAnswerChange,
  computeDecayAwareReadiness,
  computeDec5RetentionForecast,
  computeFatigueGuardrail,
  computeMeaningfulStreak,
  computePostAttemptTimeReport,
  computeSessionStaminaSplit,
  computeTimeAccuracyQuadrants,
  domainSection,
  inferRootCause,
  normalizeErrorCategory,
  predictTotalFromDomainStats,
  type AnswerChangeOutcome,
  type AttemptRecord,
  type BaselineState,
  type DecayAwareReadinessResult,
  type Dec5RetentionForecast,
  type ErrorCategory,
  type FatigueGuardrailResult,
  type MeaningfulStreakResult,
  type MissJournalEntry,
  type MissRootCause,
  type PostAttemptTimeReport,
  type Section,
  type Sm2CardState,
  type StaminaSplitResult,
  type TimeAccuracyQuadrantsResult,
} from "./scoring";
import {
  calibrateFsrs6FromLogs,
  diffDaysYmd,
  toYmd,
  type Fsrs6CalibrationResult,
  type FsrsCardState,
  type FsrsReviewLogEntry,
} from "./fsrs";
import { enrichQuestionFacets, resolveSkillFacetSpec, type CognitiveLevel, type Difficulty1To5 } from "./facets";

export const SYNC_SCHEMA_VERSION = "fsrs6-v2";

export interface SyncStudyDbOptions {
  rootDir?: string;
  nowIso?: string;
  force?: boolean;
}

interface QuestionRecord {
  id: string;
  cb_qid?: string;
  section?: Section;
  domain?: string;
  skill?: string;
  difficulty?: string;
  challenge?: boolean;
  difficulty_1_5?: number;
  type?: string;
  answer?: string;
  target_sec?: number;
  source?: string;
  desmos_recipe?: string | null;
}

interface VocabRecord {
  id: string;
  word: string;
  tier?: string;
}

interface DailyLogRecord {
  date?: string;
  fatigue?: number;
  sleepHours?: number;
  focusScore?: number;
  notes?: string;
}

interface MockHistoryRawEntry {
  id?: string;
  label?: string;
  timestamp?: string;
  total?: number;
  rw?: number;
  math?: number;
  domainBars?: Record<string, MockDomainBarEntry>;
}

export interface MockDomainBarEntry {
  section?: Section;
  bars: number;
  maxBars?: number;
  difficultyLevel?: string;
}

export interface MockProgressionItem {
  id: string;
  label: string;
  date: string;
  total: number;
  rw: number;
  math: number;
  domainBars: Record<string, MockDomainBarEntry>;
}

export interface SyncPerformanceMeta {
  ok: boolean;
  db_path: string;
  db_size_bytes: number;
  wal_size_bytes: number;
  progress_hash: string | null;
  schema_version: string | null;
  synced_at: string | null;
  last_sync_ms: number | null;
}

interface UserProgressData {
  attempts: Array<
    AttemptRecord & {
      id?: string;
      questionId?: string;
      firstAnswer?: string;
      first_answer?: string;
      userAnswer?: string;
      timestamp?: string;
      difficulty?: string;
      skill?: string;
      changedAnswerCount?: number;
    }
  >;
  vocabProgress: Record<string, Sm2CardState & Partial<FsrsCardState>>;
  dailyLog: Record<string, DailyLogRecord>;
  streak: {
    current: number;
    longest: number;
    lastDate: string | null;
  };
  importedQuestions: QuestionRecord[];
  missJournal: MissJournalEntry[];
  reviewLogs: FsrsReviewLogEntry[];
  mockHistory: MockHistoryRawEntry[];
}

export type TimeBucket = "fast_<30s" | "normal_30_60s" | "slow_60_95s" | "sink_>95s";

export interface EnrichedAttemptRow {
  attempt_id: string;
  study_day: number;
  local_date: string;
  question_id: string;
  cb_qid: string | null;
  section: Section;
  domain: string;
  skill: string;
  difficulty: "easy" | "medium" | "hard";
  difficulty_1_5: Difficulty1To5;
  cognitive_level: CognitiveLevel;
  question_type: "mcq" | "spr";
  q_type: string | null;
  source: string | null;
  mode: string;
  is_review: number;
  first_answer: string | null;
  user_answer: string;
  correct_answer: string | null;
  answer_change_outcome: AnswerChangeOutcome;
  correct: number;
  time_sec: number;
  time_bucket: TimeBucket;
  target_sec: number;
  over_pace: number;
  changed_answer_count: number;
  pacing_archetype: PacingArchetype;
  error_category: ErrorCategory | null;
  timestamp: string;
}

export interface FacetedAccuracyFilter {
  subject?: "RW" | "Math" | "all" | string;
  topic?: string;
  minDifficulty?: number;
  maxDifficulty?: number;
  cognitiveLevel?: CognitiveLevel | "all" | string;
  questionType?: "mcq" | "spr" | "all" | string;
  timeBucket?: TimeBucket | "all" | string;
  exposure?: "all" | "first" | "first_exposure" | "review" | string;
}

export interface FacetedAccuracyResult {
  total: number;
  correct: number;
  accuracy: number;
  avg_sec: number;
  by_topic: Array<{
    subject: Section;
    topic: string;
    total: number;
    correct: number;
    accuracy: number;
    avg_sec: number;
  }>;
  by_difficulty_1_5: Record<string, { total: number; correct: number; accuracy: number }>;
  by_cognitive_level: Record<string, { total: number; correct: number; accuracy: number }>;
  by_time_bucket: Record<string, { total: number; correct: number; accuracy: number }>;
}

export type PacingArchetype =
  | "fast_correct"
  | "slow_correct"
  | "rushed_miss"
  | "time_trap"
  | "normal_miss";

export interface DailySummaryRow {
  local_date: string;
  study_day: number;
  total_attempts: number;
  total_correct: number;
  accuracy: number;
  drill_n: number;
  rush_n: number;
  mock_n: number;
  easy_ok: number;
  easy_n: number;
  med_ok: number;
  med_n: number;
  hard_ok: number;
  hard_n: number;
  rw_avg_sec: number;
  math_avg_sec: number;
  vocab_reviewed: number;
  miss_logged: number;
  sleep_hours: number | null;
  fatigue: number | null;
  focus_score: number | null;
  notes: string;
}

export interface DifficultyBucketStat {
  ok: number;
  n: number;
  accuracy: number;
  avg_sec: number;
}

export interface RecurringErrorRecommendation {
  error_category: ErrorCategory;
  count: number;
  open_count: number;
  recommended_domain: string;
  recommended_skill: string;
  filter_query: string;
}

export interface CoachSnapshot {
  generated_at: string;
  streak: MeaningfulStreakResult;
  totals: {
    attempts: number;
    correct: number;
    accuracy: number;
    rw_attempts: number;
    rw_correct: number;
    rw_accuracy: number;
    rw_avg_sec: number;
    math_attempts: number;
    math_correct: number;
    math_accuracy: number;
    math_avg_sec: number;
    over_pace_count: number;
    skills_total: number;
    skills_tested: number;
    skills_mastered: number;
    skills_weak: number;
    skills_untested: number;
    vocab_total: number;
    vocab_reviewed: number;
    vocab_mastered: number;
    miss_total: number;
    miss_open: number;
    miss_resolved: number;
    predicted_total: number;
    predicted_rw: number;
    predicted_math: number;
    bluebook_buffered_total: number;
  };
  by_day: DailySummaryRow[];
  by_difficulty: {
    easy: DifficultyBucketStat;
    medium: DifficultyBucketStat;
    hard: DifficultyBucketStat;
  };
  untested_skills: Array<{
    domain: string;
    skill: string;
    section: Section;
    open_misses: number;
  }>;
  weak_skills: Array<{
    domain: string;
    skill: string;
    section: Section;
    total_ok: number;
    total_n: number;
    accuracy: number;
    avg_sec: number;
    open_misses: number;
  }>;
  open_misses_by_domain: Record<string, number>;
  vocab_due_count: number;
  recent_misses: Array<{
    id: string;
    question_id: string;
    cb_qid: string | null;
    section: string;
    domain: string;
    skill: string | null;
    day_logged: number;
    why_missed: string;
    trap_temptation: string;
    fixing_rule: string;
    root_cause: MissRootCause;
    error_category: ErrorCategory;
    fsrs_due_date: string;
    cold_resolved: boolean;
    cold_attempts: number;
    created_at: string;
  }>;
  all_skills: Array<{
    section: Section;
    domain: string;
    skill: string;
    status: "untested" | "weak" | "mastered" | "building";
    total_ok: number;
    total_n: number;
    accuracy: number;
    avg_sec: number;
    target_sec: number;
    open_misses: number;
  }>;
  pacing_archetypes: {
    fast_correct: number;
    slow_correct: number;
    rushed_miss: number;
    time_trap: number;
    normal_miss: number;
    avg_changed_answers: number;
    slowest_skills: Array<{
      section: Section;
      domain: string;
      skill: string;
      avg_sec: number;
      target_sec: number;
      pace_ratio: number;
      total_n: number;
      accuracy: number;
    }>;
  };
  root_cause_breakdown: Record<MissRootCause, number>;
  error_category_breakdown: Record<ErrorCategory, number>;
  recurring_error_categories: RecurringErrorRecommendation[];
  post_attempt_report: PostAttemptTimeReport;
  readiness: {
    overall_pct: number;
    skill_coverage_pct: number;
    medium_mastery_pct: number;
    hard_conversion_pct: number;
    pacing_and_resolution_pct: number;
    label: string;
    decay_model: DecayAwareReadinessResult;
  };
  fsrs_miss_due_count: number;
  domain_difficulty_matrix: Array<{
    section: Section;
    domain: string;
    easy: { ok: number; n: number; acc: number; avg_sec: number };
    medium: { ok: number; n: number; acc: number; avg_sec: number };
    hard: { ok: number; n: number; acc: number; avg_sec: number };
  }>;
  cold_resolve_transfer: {
    first_pass_n: number;
    first_pass_acc: number;
    cold_n: number;
    cold_ok: number;
    cold_acc: number;
    resolved_count: number;
    open_count: number;
  };
  pacing_distribution: {
    rw: { under30: number; s30_60: number; s60_95: number; over95: number; time_sink_n: number };
    math: { under30: number; s30_60: number; s60_95: number; over95: number; time_sink_n: number };
  };
  answer_change_stats: {
    kept_right: number;
    kept_wrong: number;
    wrong_to_right: number;
    right_to_wrong: number;
    wrong_to_wrong: number;
    tracked_switches: number;
  };
  stamina_split: StaminaSplitResult;
  unlogged_triage: Array<{
    question_id: string;
    cb_qid: string | null;
    section: Section;
    domain: string;
    skill: string;
    difficulty: "easy" | "medium" | "hard";
    user_answer: string;
    correct_answer: string | null;
    time_sec: number;
    target_sec: number;
    pacing_archetype: PacingArchetype;
    timestamp: string;
    inferred_root_cause: MissRootCause;
  }>;
  fatigue_guardrail: FatigueGuardrailResult;
  benchmarks: {
    pt4: number;
    pt5: number;
    pt6: number;
  };
  mock_progression: MockProgressionItem[];
  time_accuracy_quadrants: TimeAccuracyQuadrantsResult;
  fsrs6_calibration: Fsrs6CalibrationResult;
  dec5_forecast: Dec5RetentionForecast;
  schema_version: string;
  elapsed_ms: number;
  cache_hit: boolean;
  db_integrity: {
    quick_check_ok: boolean;
    json_attempts: number;
    db_attempts: number;
    parity_ok: boolean;
  };
}

const CANONICAL_SKILLS_FALLBACK: Record<string, string[]> = {
  "Advanced Math": [
    "Equivalent expressions",
    "Nonlinear equations in one variable and systems of equations in two variables",
    "Nonlinear functions",
  ],
  Algebra: [
    "Linear equations in one variable",
    "Linear equations in two variables",
    "Linear functions",
    "Linear inequalities in one or two variables",
    "Systems of two linear equations in two variables",
  ],
  "Craft and Structure": [
    "Cross-Text Connections",
    "Text Structure and Purpose",
    "Words in Context",
  ],
  "Expression of Ideas": ["Rhetorical Synthesis", "Transitions"],
  "Geometry and Trigonometry": [
    "Area and volume",
    "Circles",
    "Lines, angles, and triangles",
    "Right triangles and trigonometry",
  ],
  "Information and Ideas": [
    "Central Ideas and Details",
    "Command of Evidence",
    "Inferences",
  ],
  "Problem-Solving and Data Analysis": [
    "Evaluating statistical claims: Observational studies and experiments",
    "Inference from sample statistics and margin of error",
    "One-variable data: Distributions and measures of center and spread",
    "Percentages",
    "Probability and conditional probability",
    "Ratios, rates, proportional relationships, and units",
    "Two-variable data: Models and scatterplots",
  ],
  "Standard English Conventions": ["Boundaries", "Form, Structure, and Sense"],
};

const SPRINT_START_MS = Date.parse("2026-11-27T00:00:00Z");
const KL_OFFSET_MS = 8 * 3600_000;

const cachedJsonFiles = new Map<string, { mtimeMs: number; size: number; data: unknown }>();

function readJsonCached<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) {
      cachedJsonFiles.delete(filePath);
      return fallback;
    }
    const stat = statSync(filePath);
    const cached = cachedJsonFiles.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.data as T;
    }
    const raw = readFileSync(filePath, "utf-8").trim();
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    cachedJsonFiles.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, data: parsed });
    return parsed;
  } catch {
    return fallback;
  }
}

function readJsonFresh<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, "utf-8").trim();
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Converts an ISO timestamp to YYYY-MM-DD in Asia/Kuala_Lumpur (+08:00). */
function toKlLocalDate(isoOrDate: string | null | undefined, fallbackLocalDate: string): string {
  const raw = String(isoOrDate ?? "").trim();
  if (!raw) return fallbackLocalDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return fallbackLocalDate;
  return new Date(ms + KL_OFFSET_MS).toISOString().slice(0, 10);
}

/** Computes study day (days since 2026-11-27 + 1), clamped to 1..8 (or 0 for pre-sprint dailyLog). */
function computeStudyDayFromLocalDate(localDate: string, allowPreSprintZero = false): number {
  const currMs = Date.parse(`${localDate}T00:00:00Z`);
  if (!Number.isFinite(currMs)) return 1;
  const diffDays = Math.floor((currMs - SPRINT_START_MS) / 86_400_000) + 1;
  if (allowPreSprintZero && diffDays < 1) return 0;
  return Math.min(8, Math.max(1, diffDays));
}

function normalizeSkill(rawSkill: string | null | undefined): string {
  return String(rawSkill ?? "")
    .replace(/\s*\(PT4-[^)]+\)\s*$/i, "")
    .trim();
}

function normalizeDifficulty(rawDiff: string | null | undefined): "easy" | "medium" | "hard" {
  const d = String(rawDiff ?? "medium").toLowerCase().trim();
  if (d === "easy" || d === "hard") return d;
  return "medium";
}

function roundAcc(ok: number, n: number): number {
  return n > 0 ? Number((ok / n).toFixed(4)) : 0;
}

function classifyPacingArchetype(
  correct: boolean,
  timeSec: number,
  targetSec: number
): PacingArchetype {
  if (correct) {
    return timeSec <= targetSec ? "fast_correct" : "slow_correct";
  }
  if (timeSec < Math.round(targetSec * 0.35)) {
    return "rushed_miss";
  }
  if (timeSec > targetSec) {
    return "time_trap";
  }
  return "normal_miss";
}

function readinessLabel(overallPct: number): string {
  if (overallPct >= 85) return "Exam Ready (1430+ Pace)";
  if (overallPct >= 70) return "Strong Momentum";
  if (overallPct >= 55) return "Building Foundation";
  return "Early Calibration";
}

export function classifyTimeBucket(timeSec: number): TimeBucket {
  if (timeSec < 30) return "fast_<30s";
  if (timeSec < 60) return "normal_30_60s";
  if (timeSec <= 95) return "slow_60_95s";
  return "sink_>95s";
}

/**
 * Pillar 7: Queries faceted accuracy across enriched attempt rows by subject, topic,
 * difficulty_1_5 bounds, cognitive_level, question_type, time_bucket, and exposure.
 */
export function queryFacetedAccuracy(
  rows: ReadonlyArray<Record<string, unknown>>,
  filters: FacetedAccuracyFilter = {}
): FacetedAccuracyResult {
  const subjFilter =
    filters.subject && filters.subject !== "all" ? String(filters.subject).trim() : "";
  const topicFilterRaw = filters.topic ? String(filters.topic).trim() : "";
  const topicFilterSpec = topicFilterRaw ? resolveSkillFacetSpec(topicFilterRaw) : null;
  const topicFilterCanonical = topicFilterSpec
    ? topicFilterSpec.canonicalSkill.toLowerCase()
    : topicFilterRaw.toLowerCase();
  const minDiff =
    filters.minDifficulty !== undefined && Number.isFinite(Number(filters.minDifficulty))
      ? Number(filters.minDifficulty)
      : null;
  const maxDiff =
    filters.maxDifficulty !== undefined && Number.isFinite(Number(filters.maxDifficulty))
      ? Number(filters.maxDifficulty)
      : null;
  const cogFilter =
    filters.cognitiveLevel && filters.cognitiveLevel !== "all"
      ? String(filters.cognitiveLevel).trim().toLowerCase()
      : "";
  const typeFilter =
    filters.questionType && filters.questionType !== "all"
      ? String(filters.questionType).trim().toLowerCase()
      : "";
  const timeBucketFilter =
    filters.timeBucket && filters.timeBucket !== "all" ? String(filters.timeBucket).trim() : "";
  const exposureFilter =
    filters.exposure && filters.exposure !== "all"
      ? String(filters.exposure).trim().toLowerCase()
      : "";

  const matched: Array<{
    section: Section;
    topic: string;
    difficulty_1_5: number;
    cognitive_level: string;
    time_bucket: string;
    correct: number;
    time_sec: number;
  }> = [];

  for (const r of rows ?? []) {
    if (!r || typeof r !== "object") continue;
    const section: Section = r.section === "Math" ? "Math" : "RW";
    const rawSkill = String(r.skill ?? r.topic ?? "").trim();
    const skillSpec = resolveSkillFacetSpec(rawSkill);
    const canonicalSkill = skillSpec ? skillSpec.canonicalSkill : rawSkill;
    const diff15 = Number(r.difficulty_1_5 ?? 3);
    const cog = String(r.cognitive_level ?? "understand").toLowerCase();
    const qType = String(r.question_type ?? r.q_type ?? "mcq").toLowerCase();
    const timeSec = Math.max(0, Math.round(Number(r.time_sec ?? r.timeSec ?? 0) || 0));
    const timeBucket = String(r.time_bucket ?? classifyTimeBucket(timeSec));
    const isReview = Boolean(r.is_review === 1 || r.is_review === true || r.mode === "cold_resolve");
    const isCorrect = r.correct === 1 || r.correct === true ? 1 : 0;

    if (subjFilter && section !== subjFilter) continue;
    if (topicFilterCanonical) {
      const matchesTopic =
        rawSkill.toLowerCase() === topicFilterCanonical ||
        canonicalSkill.toLowerCase() === topicFilterCanonical;
      if (!matchesTopic) continue;
    }
    if (minDiff !== null && diff15 < minDiff) continue;
    if (maxDiff !== null && diff15 > maxDiff) continue;
    if (cogFilter && cog !== cogFilter) continue;
    if (typeFilter && qType !== typeFilter) continue;
    if (timeBucketFilter && timeBucket !== timeBucketFilter) continue;
    if (
      (exposureFilter === "first" || exposureFilter === "first_exposure") &&
      isReview
    ) {
      continue;
    }
    if (exposureFilter === "review" && !isReview) continue;

    matched.push({
      section,
      topic: canonicalSkill || rawSkill || "Unspecified",
      difficulty_1_5: diff15,
      cognitive_level: cog,
      time_bucket: timeBucket,
      correct: isCorrect,
      time_sec: timeSec,
    });
  }

  const total = matched.length;
  const correct = matched.reduce((s, m) => s + m.correct, 0);
  const timeSum = matched.reduce((s, m) => s + m.time_sec, 0);

  const topicAgg = new Map<
    string,
    { subject: Section; topic: string; total: number; correct: number; timeSum: number }
  >();
  const diffAgg: Record<string, { total: number; correct: number }> = {};
  const cogAgg: Record<string, { total: number; correct: number }> = {};
  const bucketAgg: Record<string, { total: number; correct: number }> = {};

  for (const m of matched) {
    const tKey = `${m.section}::${m.topic}`;
    const existing = topicAgg.get(tKey) ?? {
      subject: m.section,
      topic: m.topic,
      total: 0,
      correct: 0,
      timeSum: 0,
    };
    existing.total += 1;
    existing.correct += m.correct;
    existing.timeSum += m.time_sec;
    topicAgg.set(tKey, existing);

    const dKey = String(m.difficulty_1_5);
    if (!diffAgg[dKey]) diffAgg[dKey] = { total: 0, correct: 0 };
    diffAgg[dKey].total += 1;
    diffAgg[dKey].correct += m.correct;

    if (!cogAgg[m.cognitive_level]) cogAgg[m.cognitive_level] = { total: 0, correct: 0 };
    cogAgg[m.cognitive_level].total += 1;
    cogAgg[m.cognitive_level].correct += m.correct;

    if (!bucketAgg[m.time_bucket]) bucketAgg[m.time_bucket] = { total: 0, correct: 0 };
    bucketAgg[m.time_bucket].total += 1;
    bucketAgg[m.time_bucket].correct += m.correct;
  }

  const formatAgg = (src: Record<string, { total: number; correct: number }>) => {
    const out: Record<string, { total: number; correct: number; accuracy: number }> = {};
    for (const [k, v] of Object.entries(src)) {
      out[k] = {
        total: v.total,
        correct: v.correct,
        accuracy: roundAcc(v.correct, v.total),
      };
    }
    return out;
  };

  return {
    total,
    correct,
    accuracy: roundAcc(correct, total),
    avg_sec: total > 0 ? Math.round(timeSum / total) : 0,
    by_topic: Array.from(topicAgg.values())
      .map((t) => ({
        subject: t.subject,
        topic: t.topic,
        total: t.total,
        correct: t.correct,
        accuracy: roundAcc(t.correct, t.total),
        avg_sec: t.total > 0 ? Math.round(t.timeSum / t.total) : 0,
      }))
      .sort((a, b) => b.total - a.total || a.topic.localeCompare(b.topic)),
    by_difficulty_1_5: formatAgg(diffAgg),
    by_cognitive_level: formatAgg(cogAgg),
    by_time_bucket: formatAgg(bucketAgg),
  };
}

const SYNC_HASH_BANK_FILES = [
  "baseline_state.json",
  "official_cb_bank.json",
  "calibrated_clones.json",
  "practice4_missed_bank.json",
  "practice5_missed_bank.json",
  "practice6_missed_bank.json",
  "rich_media_fixture.json",
  "starter_bank.json",
  "vocab_bank.json",
  "cb_extraction_report.json",
] as const;

function computeSyncInputHash(dataDir: string, todayKl: string): string {
  const hash = createHash("sha256");
  hash.update(`schema:${SYNC_SCHEMA_VERSION}|day:${todayKl}|`);
  const progressPath = path.join(dataDir, "user_progress.json");
  if (existsSync(progressPath)) {
    hash.update(readFileSync(progressPath));
  } else {
    hash.update("<missing:user_progress.json>");
  }
  for (const fileName of SYNC_HASH_BANK_FILES) {
    const filePath = path.join(dataDir, fileName);
    try {
      if (existsSync(filePath)) {
        const st = statSync(filePath);
        hash.update(`|${fileName}:${st.size}:${st.mtimeMs}`);
      } else {
        hash.update(`|${fileName}:missing`);
      }
    } catch {
      hash.update(`|${fileName}:err`);
    }
  }
  return hash.digest("hex");
}

/**
 * Reads SQLite sync_meta and database/WAL file sizes for live /api/perf diagnostics.
 */
export function readLatestPerformanceMeta(
  rootDir: string = path.resolve(import.meta.dir, "..")
): SyncPerformanceMeta {
  const resolvedRoot = path.resolve(rootDir);
  const dbPath = path.join(resolvedRoot, "data", "study_coach.db");
  const walPath = `${dbPath}-wal`;
  let dbSizeBytes = 0;
  let walSizeBytes = 0;

  try {
    if (existsSync(dbPath)) dbSizeBytes = statSync(dbPath).size;
  } catch {
    dbSizeBytes = 0;
  }
  try {
    if (existsSync(walPath)) walSizeBytes = statSync(walPath).size;
  } catch {
    walSizeBytes = 0;
  }

  if (!existsSync(dbPath)) {
    return {
      ok: false,
      db_path: dbPath,
      db_size_bytes: 0,
      wal_size_bytes: walSizeBytes,
      progress_hash: null,
      schema_version: null,
      synced_at: null,
      last_sync_ms: null,
    };
  }

  try {
    const db = new Database(dbPath, { readonly: true });
    try {
      const row = db
        .query("SELECT progress_hash, schema_version, synced_at, last_sync_ms FROM sync_meta WHERE id = 1")
        .get() as
        | {
            progress_hash?: string;
            schema_version?: string;
            synced_at?: string;
            last_sync_ms?: number;
          }
        | null;
      return {
        ok: Boolean(row),
        db_path: dbPath,
        db_size_bytes: dbSizeBytes,
        wal_size_bytes: walSizeBytes,
        progress_hash: row?.progress_hash ?? null,
        schema_version: row?.schema_version ?? null,
        synced_at: row?.synced_at ?? null,
        last_sync_ms: typeof row?.last_sync_ms === "number" ? row.last_sync_ms : null,
      };
    } finally {
      db.close();
    }
  } catch {
    return {
      ok: false,
      db_path: dbPath,
      db_size_bytes: dbSizeBytes,
      wal_size_bytes: walSizeBytes,
      progress_hash: null,
      schema_version: null,
      synced_at: null,
      last_sync_ms: null,
    };
  }
}

/**
 * Synchronizes SAT-Prep study telemetry from JSON sources into `data/study_coach.db`
 * and writes a compact `data/coach_snapshot.json` summary. Never mutates `user_progress.json`.
 */
export function syncStudyCoachDb(options: SyncStudyDbOptions = {}): CoachSnapshot {
  const syncStartMs = performance.now();
  const rootDir = path.resolve(options.rootDir ?? path.resolve(import.meta.dir, ".."));
  const dataDir = path.join(rootDir, "data");
  if (!existsSync(dataDir)) {
    mkdirSync(dataDir, { recursive: true });
  }

  const nowDate = options.nowIso ? new Date(options.nowIso) : new Date();
  const nowIso = Number.isFinite(nowDate.getTime()) ? nowDate.toISOString() : new Date().toISOString();
  const todayKl = toKlLocalDate(nowIso, "2026-11-28");
  const dbPath = path.join(dataDir, "study_coach.db");
  const snapshotPath = path.join(dataDir, "coach_snapshot.json");
  const inputHash = computeSyncInputHash(dataDir, todayKl);

  if (options.force !== true && existsSync(dbPath) && existsSync(snapshotPath)) {
    try {
      const roDb = new Database(dbPath, { readonly: true });
      let metaMatch = false;
      try {
        const meta = roDb
          .query("SELECT progress_hash, schema_version FROM sync_meta WHERE id = 1")
          .get() as { progress_hash?: string; schema_version?: string } | null;
        metaMatch =
          meta?.progress_hash === inputHash && meta?.schema_version === SYNC_SCHEMA_VERSION;
      } finally {
        roDb.close();
      }
      if (metaMatch) {
        const cachedRaw = readFileSync(snapshotPath, "utf-8").trim();
        if (cachedRaw) {
          const cachedSnap = JSON.parse(cachedRaw) as CoachSnapshot;
          if (
            cachedSnap &&
            cachedSnap.schema_version === SYNC_SCHEMA_VERSION &&
            cachedSnap.db_integrity?.parity_ok === true
          ) {
            return {
              ...cachedSnap,
              elapsed_ms: Number((performance.now() - syncStartMs).toFixed(2)),
              cache_hit: true,
            };
          }
        }
      }
    } catch {
      // Cache lookup failed (e.g., missing sync_meta on legacy DB); proceed with full rebuild
    }
  }

  const progressRaw = readJsonFresh<Partial<UserProgressData>>(
    path.join(dataDir, "user_progress.json"),
    {}
  );
  const progress: UserProgressData = {
    attempts: Array.isArray(progressRaw.attempts) ? progressRaw.attempts : [],
    vocabProgress:
      progressRaw.vocabProgress && typeof progressRaw.vocabProgress === "object"
        ? progressRaw.vocabProgress
        : {},
    dailyLog:
      progressRaw.dailyLog && typeof progressRaw.dailyLog === "object"
        ? progressRaw.dailyLog
        : {},
    streak:
      progressRaw.streak && typeof progressRaw.streak === "object"
        ? {
            current: Number(progressRaw.streak.current) || 0,
            longest: Number(progressRaw.streak.longest) || 0,
            lastDate: progressRaw.streak.lastDate ?? null,
          }
        : { current: 0, longest: 0, lastDate: null },
    importedQuestions: Array.isArray(progressRaw.importedQuestions)
      ? progressRaw.importedQuestions
      : [],
    missJournal: Array.isArray(progressRaw.missJournal) ? progressRaw.missJournal : [],
    reviewLogs: Array.isArray(progressRaw.reviewLogs)
      ? (progressRaw.reviewLogs as FsrsReviewLogEntry[])
      : [],
    mockHistory: Array.isArray(progressRaw.mockHistory)
      ? (progressRaw.mockHistory as MockHistoryRawEntry[])
      : [],
  };

  const officialCb = readJsonCached<QuestionRecord[]>(
    path.join(dataDir, "official_cb_bank.json"),
    []
  );
  const clones = readJsonCached<QuestionRecord[]>(
    path.join(dataDir, "calibrated_clones.json"),
    []
  );
  const pt4Missed = readJsonCached<QuestionRecord[]>(
    path.join(dataDir, "practice4_missed_bank.json"),
    []
  );
  const pt5Missed = readJsonCached<QuestionRecord[]>(
    path.join(dataDir, "practice5_missed_bank.json"),
    []
  );
  const pt6Missed = readJsonCached<QuestionRecord[]>(
    path.join(dataDir, "practice6_missed_bank.json"),
    []
  );
  const richFixtureRaw = readJsonCached<QuestionRecord | QuestionRecord[] | null>(
    path.join(dataDir, "rich_media_fixture.json"),
    null
  );
  const richFixtureList: QuestionRecord[] = Array.isArray(richFixtureRaw)
    ? richFixtureRaw
    : richFixtureRaw && typeof richFixtureRaw === "object" && richFixtureRaw.id
      ? [richFixtureRaw]
      : [];
  const starterBank =
    officialCb.length === 0
      ? readJsonCached<QuestionRecord[]>(path.join(dataDir, "starter_bank.json"), [])
      : [];
  const vocabBank = readJsonCached<VocabRecord[]>(path.join(dataDir, "vocab_bank.json"), []);
  const baselineRaw = readJsonCached<Partial<BaselineState>>(
    path.join(dataDir, "baseline_state.json"),
    {}
  );
  const baseline: BaselineState =
    baselineRaw && baselineRaw.candidate_baseline && Array.isArray(baselineRaw.daily_plan)
      ? (baselineRaw as BaselineState)
      : DEFAULT_BASELINE_STATE;
  const extractionReport = readJsonCached<{ skills_by_domain?: Record<string, string[]> }>(
    path.join(dataDir, "cb_extraction_report.json"),
    {}
  );

  // Build question lookup map by id and CB-<cb_qid>
  const qMap = new Map<string, QuestionRecord>();
  for (const q of [
    ...starterBank,
    ...officialCb,
    ...clones,
    ...pt4Missed,
    ...pt5Missed,
    ...pt6Missed,
    ...richFixtureList,
    ...progress.importedQuestions,
  ]) {
    if (!q || !q.id) continue;
    qMap.set(q.id, q);
    if (q.cb_qid && !qMap.has(`CB-${q.cb_qid}`)) {
      qMap.set(`CB-${q.cb_qid}`, q);
    }
  }

  // 1. Miss Journal rows (parsed first so attempts can inherit logged error_category)
  interface MissJournalRow {
    id: string;
    question_id: string;
    cb_qid: string | null;
    section: Section;
    domain: string;
    skill: string;
    day_logged: number;
    why_missed: string;
    trap_temptation: string;
    fixing_rule: string;
    cold_resolved: number;
    cold_attempts: number;
    root_cause: MissRootCause;
    error_category: ErrorCategory;
    fsrs_due_date: string;
    fsrs_stability: number;
    fsrs_difficulty: number;
    created_at: string;
  }

  const missErrorCatByQid = new Map<string, ErrorCategory>();
  const missRows: MissJournalRow[] = progress.missJournal.map((mj, idx) => {
    const qId = String(mj.questionId ?? "").trim();
    const q = qMap.get(qId);
    const skill = normalizeSkill(mj.skill ?? q?.skill ?? "");
    const domain = String(mj.domain ?? q?.domain ?? "");
    const section: Section =
      mj.section === "Math" || q?.section === "Math"
        ? "Math"
        : mj.section === "RW" || q?.section === "RW"
          ? "RW"
          : domainSection(domain);
    const whyMissed = String(mj.whyMissed ?? "");
    const trapTemptation = String(mj.trapTemptation ?? "");
    const fixingRule = String(mj.fixingRule ?? "");
    const rootCause = inferRootCause({
      rootCause: mj.rootCause,
      section,
      whyMissed,
      trapTemptation,
      fixingRule,
    });
    const errorCategory = normalizeErrorCategory(mj.errorCategory, rootCause);
    const createdAt = String(mj.createdAt ?? "");
    const fsrsDueDate = mj.fsrs?.dueDate
      ? toYmd(mj.fsrs.dueDate)
      : toKlLocalDate(createdAt, todayKl);
    const fsrsStability = Number(mj.fsrs?.stability ?? 0) || 0;
    const fsrsDifficulty = Number(mj.fsrs?.difficulty ?? 0) || 0;

    if (qId) missErrorCatByQid.set(qId, errorCategory);
    if (mj.cb_qid) missErrorCatByQid.set(`CB-${mj.cb_qid}`, errorCategory);

    return {
      id: String(mj.id ?? `MJ-${idx + 1}`),
      question_id: qId,
      cb_qid: mj.cb_qid ?? q?.cb_qid ?? null,
      section,
      domain,
      skill,
      day_logged: Math.min(8, Math.max(1, Number(mj.dayLogged) || 1)),
      why_missed: whyMissed,
      trap_temptation: trapTemptation,
      fixing_rule: fixingRule,
      cold_resolved: mj.coldResolved ? 1 : 0,
      cold_attempts: Math.max(0, Number(mj.coldAttempts) || 0),
      root_cause: rootCause,
      error_category: errorCategory,
      fsrs_due_date: fsrsDueDate,
      fsrs_stability: fsrsStability,
      fsrs_difficulty: fsrsDifficulty,
      created_at: createdAt,
    };
  });

  // 2. Enrich attempts (computing chronological is_review flag accurately)
  const chronologicalOrder = progress.attempts
    .map((att, idx) => ({
      idx,
      tsMs: Date.parse(String(att.timestamp ?? "")) || idx,
    }))
    .sort((a, b) => a.tsMs - b.tsMs || a.idx - b.idx);
  const seenAttemptQids = new Set<string>();
  const isReviewByIdx = new Map<number, number>();
  for (const item of chronologicalOrder) {
    const att = progress.attempts[item.idx];
    const qId = String(att.questionId ?? "").trim();
    const mode = String(att.mode ?? "drill");
    const isReview = mode === "cold_resolve" || (qId !== "" && seenAttemptQids.has(qId)) ? 1 : 0;
    isReviewByIdx.set(item.idx, isReview);
    if (qId) seenAttemptQids.add(qId);
  }

  const attemptRows: EnrichedAttemptRow[] = [];
  const seenAttemptIds = new Set<string>();

  progress.attempts.forEach((att, idx) => {
    const questionId = String(att.questionId ?? "").trim();
    const q = qMap.get(questionId);
    const ts = String(att.timestamp ?? nowIso);
    const localDate = toKlLocalDate(ts, todayKl);
    const studyDay = computeStudyDayFromLocalDate(localDate, false);

    let attemptId = String(att.id ?? "").trim() || `ATT-IDX-${idx + 1}`;
    if (seenAttemptIds.has(attemptId)) {
      attemptId = `${attemptId}-${idx + 1}`;
    }
    seenAttemptIds.add(attemptId);

    const domain = String(q?.domain ?? att.domain ?? "Standard English Conventions");
    const section: Section =
      q?.section === "Math" || att.section === "Math"
        ? "Math"
        : q?.section === "RW" || att.section === "RW"
          ? "RW"
          : domainSection(domain);
    const cbQid = q?.cb_qid ?? (questionId.startsWith("CB-") ? questionId.slice(3) : null);
    const skill = normalizeSkill(att.skill ?? q?.skill ?? "");
    const difficulty = normalizeDifficulty(att.difficulty ?? q?.difficulty);
    const facets = enrichQuestionFacets({
      id: questionId || attemptId,
      section,
      domain,
      skill: skill || q?.skill || "",
      difficulty,
      challenge: q?.challenge ?? false,
      difficulty_1_5: q?.difficulty_1_5,
      type: q?.type ?? "mcq",
      source: q?.source ?? "unknown",
    });
    const targetSec =
      Number(q?.target_sec) > 0 ? Number(q?.target_sec) : section === "RW" ? 71 : 95;
    const timeSec = Math.max(0, Math.round(Number(att.timeSec ?? att.elapsedSec ?? 0) || 0));
    const timeBucket = classifyTimeBucket(timeSec);
    const changedAnswerCount = Math.max(0, Math.round(Number(att.changedAnswerCount ?? 0) || 0));
    const isCorrect = Boolean(att.correct);
    const pacingArchetype = classifyPacingArchetype(isCorrect, timeSec, targetSec);
    const userAnswer = String(att.userAnswer ?? "");
    const correctAnswer = q?.answer ?? null;
    const rawFirst = att.firstAnswer ?? att.first_answer;
    const explicitFirst =
      rawFirst !== undefined && rawFirst !== null && String(rawFirst).trim() !== ""
        ? String(rawFirst).trim()
        : null;
    const firstAnswer =
      explicitFirst ?? (changedAnswerCount === 0 && userAnswer.trim() !== "" ? userAnswer.trim() : null);
    const answerChangeOutcome = classifyAnswerChange(firstAnswer, userAnswer, correctAnswer);

    let errorCategory: ErrorCategory | null = null;
    if (!isCorrect) {
      if (missErrorCatByQid.has(questionId)) {
        errorCategory = missErrorCatByQid.get(questionId)!;
      } else if (answerChangeOutcome === "right_to_wrong") {
        errorCategory = "bias";
      } else if (pacingArchetype === "rushed_miss" || pacingArchetype === "time_trap") {
        errorCategory = "timing";
      } else if (section === "Math" && q?.desmos_recipe) {
        errorCategory = "knowledge_gap";
      } else if (difficulty === "easy") {
        errorCategory = "misread";
      } else if (section === "RW") {
        errorCategory = "misread";
      } else {
        errorCategory = "knowledge_gap";
      }
    }

    attemptRows.push({
      attempt_id: attemptId,
      study_day: studyDay,
      local_date: localDate,
      question_id: questionId,
      cb_qid: cbQid,
      section,
      domain,
      skill,
      difficulty,
      difficulty_1_5: facets.difficulty_1_5,
      cognitive_level: facets.cognitive_level,
      question_type: facets.question_type,
      q_type: q?.type ?? facets.question_type,
      source: q?.source ?? null,
      mode: String(att.mode ?? "drill"),
      is_review: isReviewByIdx.get(idx) ?? 0,
      first_answer: firstAnswer,
      user_answer: userAnswer,
      correct_answer: correctAnswer,
      answer_change_outcome: answerChangeOutcome,
      correct: isCorrect ? 1 : 0,
      time_sec: timeSec,
      time_bucket: timeBucket,
      target_sec: targetSec,
      over_pace: timeSec > targetSec ? 1 : 0,
      changed_answer_count: changedAnswerCount,
      pacing_archetype: pacingArchetype,
      error_category: errorCategory,
      timestamp: ts,
    });
  });

  // 3. Vocab status rows
  interface VocabStatusRow {
    card_id: string;
    word: string;
    tier: string;
    repetitions: number;
    interval_days: number;
    ease_factor: number;
    lapses: number;
    due_at: string | null;
    last_reviewed_at: string | null;
    is_due_today: number;
  }

  const vocabRows: VocabStatusRow[] = vocabBank.map((card) => {
    const st = progress.vocabProgress[card.id];
    const repetitions = st ? Number(st.reps ?? st.repetitions ?? 0) : 0;
    const intervalDays = st ? Number(st.interval ?? st.intervalDays ?? 0) : 0;
    const easeFactor = st ? Number(st.easeFactor ?? 2.5) : 2.5;
    const lapses = st ? Number(st.lapses ?? 0) : 0;
    const dueAt = st?.dueDate ?? st?.dueAt ?? null;
    const lastReviewedAt = st?.lastReview ?? st?.lastReviewedAt ?? null;
    const isDueToday = !st || !dueAt || toKlLocalDate(dueAt, todayKl) <= todayKl ? 1 : 0;

    return {
      card_id: card.id,
      word: card.word,
      tier: String(card.tier ?? ""),
      repetitions,
      interval_days: intervalDays,
      ease_factor: easeFactor,
      lapses,
      due_at: dueAt,
      last_reviewed_at: lastReviewedAt,
      is_due_today: isDueToday,
    };
  });

  // 4. Daily summaries aggregation
  const dailyDates = new Set<string>();
  for (const a of attemptRows) dailyDates.add(a.local_date);
  for (const d of Object.keys(progress.dailyLog)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) dailyDates.add(d);
  }
  for (const v of vocabRows) {
    if (v.last_reviewed_at) dailyDates.add(toKlLocalDate(v.last_reviewed_at, todayKl));
  }
  for (const m of missRows) {
    if (m.created_at) dailyDates.add(toKlLocalDate(m.created_at, todayKl));
  }

  const sortedDates = Array.from(dailyDates).sort((a, b) => a.localeCompare(b));
  const dailyRows: DailySummaryRow[] = sortedDates.map((localDate) => {
    const dayAttempts = attemptRows.filter((a) => a.local_date === localDate);
    const totalAttempts = dayAttempts.length;
    const totalCorrect = dayAttempts.reduce((s, a) => s + a.correct, 0);

    let drillN = 0;
    let rushN = 0;
    let mockN = 0;
    let easyOk = 0;
    let easyN = 0;
    let medOk = 0;
    let medN = 0;
    let hardOk = 0;
    let hardN = 0;
    let rwTimeSum = 0;
    let rwTimeN = 0;
    let mathTimeSum = 0;
    let mathTimeN = 0;

    for (const a of dayAttempts) {
      if (a.mode === "drill") drillN += 1;
      else if (a.mode === "rush") rushN += 1;
      else if (a.mode === "mock") mockN += 1;

      if (a.difficulty === "easy") {
        easyN += 1;
        easyOk += a.correct;
      } else if (a.difficulty === "hard") {
        hardN += 1;
        hardOk += a.correct;
      } else {
        medN += 1;
        medOk += a.correct;
      }

      if (a.section === "RW") {
        rwTimeSum += a.time_sec;
        rwTimeN += 1;
      } else {
        mathTimeSum += a.time_sec;
        mathTimeN += 1;
      }
    }

    const vocabReviewed = vocabRows.filter(
      (v) => v.last_reviewed_at && toKlLocalDate(v.last_reviewed_at, todayKl) === localDate
    ).length;
    const missLogged = missRows.filter(
      (m) => m.created_at && toKlLocalDate(m.created_at, todayKl) === localDate
    ).length;

    const log = progress.dailyLog[localDate];
    return {
      local_date: localDate,
      study_day: computeStudyDayFromLocalDate(localDate, true),
      total_attempts: totalAttempts,
      total_correct: totalCorrect,
      accuracy: roundAcc(totalCorrect, totalAttempts),
      drill_n: drillN,
      rush_n: rushN,
      mock_n: mockN,
      easy_ok: easyOk,
      easy_n: easyN,
      med_ok: medOk,
      med_n: medN,
      hard_ok: hardOk,
      hard_n: hardN,
      rw_avg_sec: rwTimeN > 0 ? Math.round(rwTimeSum / rwTimeN) : 0,
      math_avg_sec: mathTimeN > 0 ? Math.round(mathTimeSum / mathTimeN) : 0,
      vocab_reviewed: vocabReviewed,
      miss_logged: missLogged,
      sleep_hours: log?.sleepHours !== undefined ? Number(log.sleepHours) : null,
      fatigue: log?.fatigue !== undefined ? Number(log.fatigue) : null,
      focus_score: log?.focusScore !== undefined ? Number(log.focusScore) : null,
      notes: String(log?.notes ?? ""),
    };
  });

  // 5. Skill mastery (seeded with all 29 canonical CB skills)
  const skillsByDomain =
    extractionReport?.skills_by_domain && Object.keys(extractionReport.skills_by_domain).length > 0
      ? extractionReport.skills_by_domain
      : CANONICAL_SKILLS_FALLBACK;

  interface SkillAcc {
    domain: string;
    skill: string;
    section: Section;
    easy_ok: number;
    easy_n: number;
    med_ok: number;
    med_n: number;
    hard_ok: number;
    hard_n: number;
    total_ok: number;
    total_n: number;
    time_sum: number;
    open_misses: number;
  }

  const skillMap = new Map<string, SkillAcc>();
  for (const [domain, skills] of Object.entries(skillsByDomain)) {
    const section: Section = (RW_DOMAINS as readonly string[]).includes(domain) ? "RW" : "Math";
    for (const skill of skills) {
      const key = `${domain}::${skill}`;
      skillMap.set(key, {
        domain,
        skill,
        section,
        easy_ok: 0,
        easy_n: 0,
        med_ok: 0,
        med_n: 0,
        hard_ok: 0,
        hard_n: 0,
        total_ok: 0,
        total_n: 0,
        time_sum: 0,
        open_misses: 0,
      });
    }
  }

  const lookupSkill = (domain: string, rawSkill: string): SkillAcc | undefined => {
    const direct = skillMap.get(`${domain}::${rawSkill}`);
    if (direct) return direct;
    const spec = resolveSkillFacetSpec(rawSkill);
    if (spec) return skillMap.get(`${domain}::${spec.canonicalSkill}`);
    return undefined;
  };

  for (const a of attemptRows) {
    const acc = lookupSkill(a.domain, a.skill);
    if (!acc) continue;
    acc.total_n += 1;
    acc.total_ok += a.correct;
    acc.time_sum += a.time_sec;
    if (a.difficulty === "easy") {
      acc.easy_n += 1;
      acc.easy_ok += a.correct;
    } else if (a.difficulty === "hard") {
      acc.hard_n += 1;
      acc.hard_ok += a.correct;
    } else {
      acc.med_n += 1;
      acc.med_ok += a.correct;
    }
  }

  for (const m of missRows) {
    if (m.cold_resolved !== 0) continue;
    const acc = lookupSkill(m.domain, m.skill);
    if (acc) acc.open_misses += 1;
  }

  interface SkillMasteryRow {
    domain: string;
    skill: string;
    section: Section;
    easy_ok: number;
    easy_n: number;
    med_ok: number;
    med_n: number;
    hard_ok: number;
    hard_n: number;
    total_ok: number;
    total_n: number;
    accuracy: number;
    avg_sec: number;
    open_misses: number;
    status: "untested" | "weak" | "mastered" | "building";
  }

  const skillRows: SkillMasteryRow[] = Array.from(skillMap.values()).map((s) => {
    const accuracy = roundAcc(s.total_ok, s.total_n);
    const avgSec = s.total_n > 0 ? Math.round(s.time_sum / s.total_n) : 0;
    let status: SkillMasteryRow["status"];
    if (s.total_n === 0) {
      status = "untested";
    } else if (accuracy < 0.7 || s.open_misses >= 2) {
      status = "weak";
    } else if (s.total_n >= 5 && accuracy >= 0.85 && s.hard_n >= 2) {
      status = "mastered";
    } else {
      status = "building";
    }
    return {
      domain: s.domain,
      skill: s.skill,
      section: s.section,
      easy_ok: s.easy_ok,
      easy_n: s.easy_n,
      med_ok: s.med_ok,
      med_n: s.med_n,
      hard_ok: s.hard_ok,
      hard_n: s.hard_n,
      total_ok: s.total_ok,
      total_n: s.total_n,
      accuracy,
      avg_sec: avgSec,
      open_misses: s.open_misses,
      status,
    };
  });

  // 6. Rebuild SQLite database atomically in a single transaction
  let dbIntegrity = {
    quick_check_ok: false,
    json_attempts: progress.attempts.length,
    db_attempts: 0,
    parity_ok: false,
  };
  let dbWriteElapsedMs = 0;
  const db = new Database(dbPath, { create: true });
  try {
    db.run("PRAGMA journal_mode = WAL;");
    db.run("PRAGMA synchronous = NORMAL;");
    db.run("PRAGMA temp_store = MEMORY;");
    db.run("PRAGMA cache_size = -16000;");
    db.run("PRAGMA mmap_size = 67108864;");
    db.run("PRAGMA foreign_keys = ON;");

    const rebuild = db.transaction(() => {
      db.run("DROP TABLE IF EXISTS attempts_enriched");
      db.run("DROP TABLE IF EXISTS daily_summaries");
      db.run("DROP TABLE IF EXISTS skill_mastery");
      db.run("DROP TABLE IF EXISTS vocab_status");
      db.run("DROP TABLE IF EXISTS miss_journal_log");
      db.run("DROP TABLE IF EXISTS fsrs_review_logs");
      db.run("DROP TABLE IF EXISTS sync_meta");

      db.run(`
        CREATE TABLE attempts_enriched (
          attempt_id TEXT PRIMARY KEY,
          study_day INTEGER,
          local_date TEXT,
          question_id TEXT,
          cb_qid TEXT,
          section TEXT,
          domain TEXT,
          skill TEXT,
          difficulty TEXT,
          difficulty_1_5 INTEGER,
          cognitive_level TEXT,
          question_type TEXT,
          q_type TEXT,
          source TEXT,
          mode TEXT,
          is_review INTEGER DEFAULT 0,
          first_answer TEXT,
          user_answer TEXT,
          correct_answer TEXT,
          answer_change_outcome TEXT,
          correct INTEGER,
          time_sec INTEGER,
          time_bucket TEXT,
          target_sec INTEGER,
          over_pace INTEGER,
          changed_answer_count INTEGER DEFAULT 0,
          pacing_archetype TEXT,
          error_category TEXT,
          timestamp TEXT
        )
      `);

      db.run(`
        CREATE TABLE daily_summaries (
          local_date TEXT PRIMARY KEY,
          study_day INTEGER,
          total_attempts INTEGER,
          total_correct INTEGER,
          accuracy REAL,
          drill_n INTEGER,
          rush_n INTEGER,
          mock_n INTEGER,
          easy_ok INTEGER,
          easy_n INTEGER,
          med_ok INTEGER,
          med_n INTEGER,
          hard_ok INTEGER,
          hard_n INTEGER,
          rw_avg_sec INTEGER,
          math_avg_sec INTEGER,
          vocab_reviewed INTEGER,
          miss_logged INTEGER,
          sleep_hours REAL,
          fatigue INTEGER,
          focus_score INTEGER,
          notes TEXT
        )
      `);

      db.run(`
        CREATE TABLE skill_mastery (
          domain TEXT,
          skill TEXT,
          section TEXT,
          easy_ok INTEGER,
          easy_n INTEGER,
          med_ok INTEGER,
          med_n INTEGER,
          hard_ok INTEGER,
          hard_n INTEGER,
          total_ok INTEGER,
          total_n INTEGER,
          accuracy REAL,
          avg_sec INTEGER,
          open_misses INTEGER,
          status TEXT,
          PRIMARY KEY (domain, skill)
        )
      `);

      db.run(`
        CREATE TABLE vocab_status (
          card_id TEXT PRIMARY KEY,
          word TEXT,
          tier TEXT,
          repetitions INTEGER,
          interval_days INTEGER,
          ease_factor REAL,
          lapses INTEGER,
          due_at TEXT,
          last_reviewed_at TEXT,
          is_due_today INTEGER
        )
      `);

      db.run(`
        CREATE TABLE miss_journal_log (
          id TEXT PRIMARY KEY,
          question_id TEXT,
          cb_qid TEXT,
          section TEXT,
          domain TEXT,
          skill TEXT,
          day_logged INTEGER,
          why_missed TEXT,
          trap_temptation TEXT,
          fixing_rule TEXT,
          cold_resolved INTEGER,
          cold_attempts INTEGER,
          root_cause TEXT,
          error_category TEXT,
          fsrs_due_date TEXT,
          fsrs_stability REAL,
          fsrs_difficulty REAL,
          created_at TEXT
        )
      `);

      db.run(`
        CREATE TABLE fsrs_review_logs (
          id TEXT PRIMARY KEY,
          item_id TEXT,
          target TEXT,
          grade INTEGER,
          timestamp TEXT,
          local_date TEXT,
          elapsed_days INTEGER,
          scheduled_days INTEGER,
          prior_state TEXT,
          new_state TEXT,
          prior_d REAL,
          prior_s REAL,
          new_d REAL,
          new_s REAL,
          retrievability REAL
        )
      `);

      db.run(`
        CREATE TABLE sync_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          progress_hash TEXT NOT NULL,
          schema_version TEXT NOT NULL,
          synced_at TEXT NOT NULL,
          last_sync_ms REAL NOT NULL
        )
      `);

      db.run("CREATE INDEX idx_attempts_skill ON attempts_enriched(skill)");
      db.run("CREATE INDEX idx_attempts_study_day ON attempts_enriched(study_day)");
      db.run("CREATE INDEX idx_attempts_mode ON attempts_enriched(mode)");
      db.run("CREATE INDEX idx_miss_domain_resolved ON miss_journal_log(domain, cold_resolved)");
      db.run("CREATE INDEX idx_revlog_item_ts ON fsrs_review_logs(item_id, timestamp)");

      const insertAttempt = db.prepare(`
        INSERT INTO attempts_enriched (
          attempt_id, study_day, local_date, question_id, cb_qid, section, domain,
          skill, difficulty, difficulty_1_5, cognitive_level, question_type, q_type, source, mode, is_review,
          first_answer, user_answer, correct_answer, answer_change_outcome, correct,
          time_sec, time_bucket, target_sec, over_pace, changed_answer_count, pacing_archetype,
          error_category, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of attemptRows) {
        insertAttempt.run(
          r.attempt_id,
          r.study_day,
          r.local_date,
          r.question_id,
          r.cb_qid,
          r.section,
          r.domain,
          r.skill,
          r.difficulty,
          r.difficulty_1_5,
          r.cognitive_level,
          r.question_type,
          r.q_type,
          r.source,
          r.mode,
          r.is_review,
          r.first_answer,
          r.user_answer,
          r.correct_answer,
          r.answer_change_outcome,
          r.correct,
          r.time_sec,
          r.time_bucket,
          r.target_sec,
          r.over_pace,
          r.changed_answer_count,
          r.pacing_archetype,
          r.error_category,
          r.timestamp
        );
      }

      const insertDaily = db.prepare(`
        INSERT INTO daily_summaries (
          local_date, study_day, total_attempts, total_correct, accuracy,
          drill_n, rush_n, mock_n, easy_ok, easy_n, med_ok, med_n, hard_ok, hard_n,
          rw_avg_sec, math_avg_sec, vocab_reviewed, miss_logged,
          sleep_hours, fatigue, focus_score, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of dailyRows) {
        insertDaily.run(
          d.local_date,
          d.study_day,
          d.total_attempts,
          d.total_correct,
          d.accuracy,
          d.drill_n,
          d.rush_n,
          d.mock_n,
          d.easy_ok,
          d.easy_n,
          d.med_ok,
          d.med_n,
          d.hard_ok,
          d.hard_n,
          d.rw_avg_sec,
          d.math_avg_sec,
          d.vocab_reviewed,
          d.miss_logged,
          d.sleep_hours,
          d.fatigue,
          d.focus_score,
          d.notes
        );
      }

      const insertSkill = db.prepare(`
        INSERT INTO skill_mastery (
          domain, skill, section, easy_ok, easy_n, med_ok, med_n, hard_ok, hard_n,
          total_ok, total_n, accuracy, avg_sec, open_misses, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of skillRows) {
        insertSkill.run(
          s.domain,
          s.skill,
          s.section,
          s.easy_ok,
          s.easy_n,
          s.med_ok,
          s.med_n,
          s.hard_ok,
          s.hard_n,
          s.total_ok,
          s.total_n,
          s.accuracy,
          s.avg_sec,
          s.open_misses,
          s.status
        );
      }

      const insertVocab = db.prepare(`
        INSERT INTO vocab_status (
          card_id, word, tier, repetitions, interval_days, ease_factor,
          lapses, due_at, last_reviewed_at, is_due_today
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const v of vocabRows) {
        insertVocab.run(
          v.card_id,
          v.word,
          v.tier,
          v.repetitions,
          v.interval_days,
          v.ease_factor,
          v.lapses,
          v.due_at,
          v.last_reviewed_at,
          v.is_due_today
        );
      }

      const insertMiss = db.prepare(`
        INSERT INTO miss_journal_log (
          id, question_id, cb_qid, section, domain, skill, day_logged,
          why_missed, trap_temptation, fixing_rule, cold_resolved, cold_attempts,
          root_cause, error_category, fsrs_due_date, fsrs_stability, fsrs_difficulty, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of missRows) {
        insertMiss.run(
          m.id,
          m.question_id,
          m.cb_qid,
          m.section,
          m.domain,
          m.skill,
          m.day_logged,
          m.why_missed,
          m.trap_temptation,
          m.fixing_rule,
          m.cold_resolved,
          m.cold_attempts,
          m.root_cause,
          m.error_category,
          m.fsrs_due_date,
          m.fsrs_stability,
          m.fsrs_difficulty,
          m.created_at
        );
      }

      const insertRevlog = db.prepare(`
        INSERT OR REPLACE INTO fsrs_review_logs (
          id, item_id, target, grade, timestamp, local_date,
          elapsed_days, scheduled_days, prior_state, new_state,
          prior_d, prior_s, new_d, new_s, retrievability
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      progress.reviewLogs.forEach((log, idx) => {
        if (!log || typeof log !== "object") return;
        const logId = String(log.id ?? "").trim() || `REV-IDX-${idx + 1}`;
        const ts = String(log.timestamp ?? nowIso);
        insertRevlog.run(
          logId,
          String(log.itemId ?? ""),
          String(log.target ?? "vocab"),
          Number(log.grade ?? 3),
          ts,
          toKlLocalDate(ts, todayKl),
          Number(log.elapsedDays ?? 0),
          Number(log.scheduledDays ?? 0),
          String(log.priorState ?? "new"),
          String(log.newState ?? "review"),
          Number(log.priorD ?? 0),
          Number(log.priorS ?? 0),
          Number(log.newD ?? 0),
          Number(log.newS ?? 0),
          Number(log.retrievability ?? 1)
        );
      });
    });

    rebuild();
    const qcRow = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
    const quickCheckOk = String(qcRow?.quick_check ?? "").toLowerCase() === "ok";
    const dbAttemptsCount = (
      db.query("SELECT COUNT(*) AS c FROM attempts_enriched").get() as { c: number }
    ).c;
    dbIntegrity = {
      quick_check_ok: quickCheckOk,
      json_attempts: progress.attempts.length,
      db_attempts: dbAttemptsCount,
      parity_ok: quickCheckOk && progress.attempts.length === dbAttemptsCount,
    };
    dbWriteElapsedMs = Number((performance.now() - syncStartMs).toFixed(2));
    db.prepare(
      "INSERT OR REPLACE INTO sync_meta (id, progress_hash, schema_version, synced_at, last_sync_ms) VALUES (1, ?, ?, ?, ?)"
    ).run(inputHash, SYNC_SCHEMA_VERSION, nowIso, dbWriteElapsedMs);
  } finally {
    db.close();
  }

  // 7. Build compact CoachSnapshot JSON
  const rwAttempts = attemptRows.filter((a) => a.section === "RW");
  const mathAttempts = attemptRows.filter((a) => a.section === "Math");
  const rwCorrect = rwAttempts.reduce((s, a) => s + a.correct, 0);
  const mathCorrect = mathAttempts.reduce((s, a) => s + a.correct, 0);
  const totalCorrect = rwCorrect + mathCorrect;

  const rwAvgSec =
    rwAttempts.length > 0
      ? Math.round(rwAttempts.reduce((s, a) => s + a.time_sec, 0) / rwAttempts.length)
      : 0;
  const mathAvgSec =
    mathAttempts.length > 0
      ? Math.round(mathAttempts.reduce((s, a) => s + a.time_sec, 0) / mathAttempts.length)
      : 0;

  const byDifficultyAcc = {
    easy: { ok: 0, n: 0, time: 0 },
    medium: { ok: 0, n: 0, time: 0 },
    hard: { ok: 0, n: 0, time: 0 },
  };
  for (const a of attemptRows) {
    const b = byDifficultyAcc[a.difficulty];
    b.n += 1;
    b.ok += a.correct;
    b.time += a.time_sec;
  }

  const formatDiff = (b: { ok: number; n: number; time: number }): DifficultyBucketStat => ({
    ok: b.ok,
    n: b.n,
    accuracy: roundAcc(b.ok, b.n),
    avg_sec: b.n > 0 ? Math.round(b.time / b.n) : 0,
  });

  const openMissesByDomain: Record<string, number> = {};
  for (const d of ALL_DOMAINS) {
    openMissesByDomain[d] = 0;
  }
  for (const m of missRows) {
    if (m.cold_resolved === 0) {
      openMissesByDomain[m.domain] = (openMissesByDomain[m.domain] ?? 0) + 1;
    }
  }

  const untestedSkills = skillRows
    .filter((s) => s.status === "untested")
    .map((s) => ({
      domain: s.domain,
      skill: s.skill,
      section: s.section,
      open_misses: s.open_misses,
    }));

  const weakSkills = skillRows
    .filter((s) => s.status === "weak")
    .sort((a, b) => b.open_misses - a.open_misses || a.accuracy - b.accuracy)
    .map((s) => ({
      domain: s.domain,
      skill: s.skill,
      section: s.section,
      total_ok: s.total_ok,
      total_n: s.total_n,
      accuracy: s.accuracy,
      avg_sec: s.avg_sec,
      open_misses: s.open_misses,
    }));

  const skillsTested = skillRows.filter((s) => s.total_n > 0).length;
  const skillsMastered = skillRows.filter((s) => s.status === "mastered").length;

  const vocabReviewed = Object.keys(progress.vocabProgress).length;
  const vocabMastered = Object.values(progress.vocabProgress).filter(
    (v) => Number((v as Partial<FsrsCardState>)?.reps ?? v?.repetitions ?? 0) >= 2
  ).length;
  const vocabDueCount = vocabRows.filter((v) => v.is_due_today === 1).length;

  const missOpen = missRows.filter((m) => m.cold_resolved === 0).length;
  const missResolved = missRows.length - missOpen;
  const fsrsMissDueCount = missRows.filter(
    (m) => m.cold_resolved === 0 && m.fsrs_due_date <= todayKl
  ).length;

  const recentMisses = [...missRows]
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
    .slice(0, 10)
    .map((m) => ({
      id: m.id,
      question_id: m.question_id,
      cb_qid: m.cb_qid,
      section: m.section,
      domain: m.domain,
      skill: m.skill || null,
      day_logged: m.day_logged,
      why_missed: m.why_missed,
      trap_temptation: m.trap_temptation,
      fixing_rule: m.fixing_rule,
      root_cause: m.root_cause,
      error_category: m.error_category,
      fsrs_due_date: m.fsrs_due_date,
      cold_resolved: m.cold_resolved === 1,
      cold_attempts: m.cold_attempts,
      created_at: m.created_at,
    }));

  const allSkills = skillRows.map((s) => ({
    section: s.section,
    domain: s.domain,
    skill: s.skill,
    status: s.status,
    total_ok: s.total_ok,
    total_n: s.total_n,
    accuracy: s.accuracy,
    avg_sec: s.avg_sec,
    target_sec: TARGET_PACING_SEC[s.section],
    open_misses: s.open_misses,
  }));

  const pacingCounts: Record<PacingArchetype, number> = {
    fast_correct: 0,
    slow_correct: 0,
    rushed_miss: 0,
    time_trap: 0,
    normal_miss: 0,
  };
  let changedSum = 0;
  for (const a of attemptRows) {
    pacingCounts[a.pacing_archetype] += 1;
    changedSum += a.changed_answer_count;
  }

  const slowestSkills = allSkills
    .filter((s) => s.total_n > 0)
    .map((s) => ({
      section: s.section,
      domain: s.domain,
      skill: s.skill,
      avg_sec: s.avg_sec,
      target_sec: s.target_sec,
      pace_ratio: Number((s.avg_sec / s.target_sec).toFixed(2)),
      total_n: s.total_n,
      accuracy: s.accuracy,
    }))
    .sort((a, b) => b.pace_ratio - a.pace_ratio || b.avg_sec - a.avg_sec || a.skill.localeCompare(b.skill))
    .slice(0, 5);

  const rootCauseBreakdown: Record<MissRootCause, number> = {
    conceptual: 0,
    careless: 0,
    misread_trap: 0,
    pacing_panic: 0,
    desmos_missed: 0,
  };
  const errorCategoryBreakdown: Record<ErrorCategory, number> = {
    knowledge_gap: 0,
    misread: 0,
    threshold_confusion: 0,
    timing: 0,
    bias: 0,
  };
  for (const m of missRows) {
    rootCauseBreakdown[m.root_cause] = (rootCauseBreakdown[m.root_cause] ?? 0) + 1;
    errorCategoryBreakdown[m.error_category] = (errorCategoryBreakdown[m.error_category] ?? 0) + 1;
  }

  // Pillar 9: Recurring error categories (>= 2 occurrences ranked by count)
  const recurringMap = new Map<
    ErrorCategory,
    {
      count: number;
      open_count: number;
      pairStats: Map<string, { domain: string; skill: string; count: number; open: number }>;
    }
  >();
  for (const m of missRows) {
    const bucket = recurringMap.get(m.error_category) ?? {
      count: 0,
      open_count: 0,
      pairStats: new Map(),
    };
    bucket.count += 1;
    if (m.cold_resolved === 0) bucket.open_count += 1;
    const pKey = `${m.domain}::${m.skill}`;
    const p = bucket.pairStats.get(pKey) ?? {
      domain: m.domain,
      skill: m.skill,
      count: 0,
      open: 0,
    };
    p.count += 1;
    if (m.cold_resolved === 0) p.open += 1;
    bucket.pairStats.set(pKey, p);
    recurringMap.set(m.error_category, bucket);
  }
  const recurringErrorCategories: RecurringErrorRecommendation[] = Array.from(recurringMap.entries())
    .filter(([, data]) => data.count >= 2)
    .map(([category, data]) => {
      const topPair = Array.from(data.pairStats.values()).sort(
        (a, b) => b.open - a.open || b.count - a.count || a.domain.localeCompare(b.domain)
      )[0];
      const recommended_domain = topPair?.domain ?? "";
      const recommended_skill = topPair?.skill ?? "";
      const params = new URLSearchParams();
      params.set("errorCategory", category);
      if (recommended_domain) params.set("domain", recommended_domain);
      if (recommended_skill) params.set("skill", recommended_skill);
      return {
        error_category: category,
        count: data.count,
        open_count: data.open_count,
        recommended_domain,
        recommended_skill,
        filter_query: `?${params.toString()}`,
      };
    })
    .sort((a, b) => b.count - a.count || b.open_count - a.open_count || a.error_category.localeCompare(b.error_category));

  const overPaceCount = attemptRows.filter((a) => a.over_pace === 1).length;
  const skillCoveragePct = Math.round((skillsTested / Math.max(1, skillRows.length)) * 100);
  const mediumMasteryPct = Math.round(
    byDifficultyAcc.medium.n > 0 ? (byDifficultyAcc.medium.ok / byDifficultyAcc.medium.n) * 100 : 0
  );
  const hardConversionPct = Math.round(
    byDifficultyAcc.hard.n > 0 ? (byDifficultyAcc.hard.ok / byDifficultyAcc.hard.n) * 100 : 0
  );
  const onPaceRate = attemptRows.length > 0 ? 1 - overPaceCount / attemptRows.length : 1;
  const resolveRate = missRows.length > 0 ? missResolved / missRows.length : 1;
  const pacingAndResolutionPct = Math.round((0.5 * onPaceRate + 0.5 * resolveRate) * 100);
  const overallPct = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        0.25 * skillCoveragePct +
          0.35 * mediumMasteryPct +
          0.2 * hardConversionPct +
          0.2 * pacingAndResolutionPct
      )
    )
  );

  // Pillar 10: Decay-aware readiness & meaningful review-only streak
  let activeVocabDueCount = 0;
  let activeOverdueDaysSum = 0;
  const reviewedVocabCards = Object.values(progress.vocabProgress);
  for (const card of reviewedVocabCards) {
    const dueRaw = (card as Partial<FsrsCardState>)?.dueDate ?? card?.dueAt;
    const dueYmd = dueRaw ? toKlLocalDate(String(dueRaw), todayKl) : todayKl;
    if (dueYmd <= todayKl) {
      activeVocabDueCount += 1;
      activeOverdueDaysSum += Math.max(0, diffDaysYmd(dueYmd, todayKl));
    }
  }
  const openMissRows = missRows.filter((m) => m.cold_resolved === 0);
  for (const m of openMissRows) {
    if (m.fsrs_due_date <= todayKl) {
      activeOverdueDaysSum += Math.max(0, diffDaysYmd(m.fsrs_due_date, todayKl));
    }
  }
  const decayMasteryPct =
    byDifficultyAcc.hard.n > 0
      ? Math.round(0.6 * mediumMasteryPct + 0.4 * hardConversionPct)
      : byDifficultyAcc.medium.n > 0
        ? mediumMasteryPct
        : Math.round(roundAcc(totalCorrect, attemptRows.length) * 100);
  const daysToExam = Math.max(0, diffDaysYmd(todayKl, baseline.exam_date || "2026-12-05"));
  const decayModel = computeDecayAwareReadiness({
    masteryPct: decayMasteryPct,
    coveragePct: skillCoveragePct,
    dueCards: activeVocabDueCount + fsrsMissDueCount,
    totalActiveCards: reviewedVocabCards.length + openMissRows.length,
    overdueDaysSum: activeOverdueDaysSum,
    daysToExam,
  });
  const meaningfulStreak = computeMeaningfulStreak(progress.attempts, progress.reviewLogs, todayKl);
  const postAttemptReport = computePostAttemptTimeReport(attemptRows);

  const analytics = predictTotalFromDomainStats(
    attemptRows.map((a) => ({
      questionId: a.question_id,
      id: a.attempt_id,
      section: a.section,
      domain: a.domain,
      difficulty: a.difficulty,
      correct: a.correct === 1,
      timeSec: a.time_sec,
      timestamp: a.timestamp,
      mode: a.mode,
    })),
    baseline,
    progress.mockHistory
  );

  // Domain x Difficulty 8x3 matrix
  type DiffAcc = { ok: number; n: number; time: number };
  const domainDiffAcc = new Map<
    string,
    { easy: DiffAcc; medium: DiffAcc; hard: DiffAcc }
  >();
  for (const domain of ALL_DOMAINS) {
    domainDiffAcc.set(domain, {
      easy: { ok: 0, n: 0, time: 0 },
      medium: { ok: 0, n: 0, time: 0 },
      hard: { ok: 0, n: 0, time: 0 },
    });
  }
  for (const a of attemptRows) {
    const entry = domainDiffAcc.get(a.domain);
    if (!entry) continue;
    const bucket = entry[a.difficulty];
    bucket.n += 1;
    bucket.ok += a.correct;
    bucket.time += a.time_sec;
  }
  const formatMatrixCell = (b: DiffAcc) => ({
    ok: b.ok,
    n: b.n,
    acc: roundAcc(b.ok, b.n),
    avg_sec: b.n > 0 ? Math.round(b.time / b.n) : 0,
  });
  const domainDifficultyMatrix = ALL_DOMAINS.map((domain) => {
    const entry = domainDiffAcc.get(domain)!;
    return {
      section: domainSection(domain),
      domain,
      easy: formatMatrixCell(entry.easy),
      medium: formatMatrixCell(entry.medium),
      hard: formatMatrixCell(entry.hard),
    };
  });

  // Cold re-solve transfer stats
  const firstPassRows = attemptRows.filter((a) => a.mode !== "cold_resolve");
  const coldRows = attemptRows.filter((a) => a.mode === "cold_resolve");
  const firstPassOk = firstPassRows.reduce((s, a) => s + a.correct, 0);
  const coldOk = coldRows.reduce((s, a) => s + a.correct, 0);
  const coldResolveTransfer = {
    first_pass_n: firstPassRows.length,
    first_pass_acc: roundAcc(firstPassOk, firstPassRows.length),
    cold_n: coldRows.length,
    cold_ok: coldOk,
    cold_acc: roundAcc(coldOk, coldRows.length),
    resolved_count: missResolved,
    open_count: missOpen,
  };

  // Pacing distribution buckets (RW vs Math)
  const buildPacingBuckets = (rows: EnrichedAttemptRow[]) => {
    let under30 = 0;
    let s30_60 = 0;
    let s60_95 = 0;
    let over95 = 0;
    let time_sink_n = 0;
    for (const a of rows) {
      if (a.time_sec < 30) under30 += 1;
      else if (a.time_sec < 60) s30_60 += 1;
      else if (a.time_sec <= 95) s60_95 += 1;
      else over95 += 1;
      if (a.time_sec > 1.5 * a.target_sec) time_sink_n += 1;
    }
    return { under30, s30_60, s60_95, over95, time_sink_n };
  };
  const pacingDistribution = {
    rw: buildPacingBuckets(rwAttempts),
    math: buildPacingBuckets(mathAttempts),
  };

  // Answer-change outcome stats
  const answerChangeStats = {
    kept_right: 0,
    kept_wrong: 0,
    wrong_to_right: 0,
    right_to_wrong: 0,
    wrong_to_wrong: 0,
    tracked_switches: 0,
  };
  for (const a of attemptRows) {
    if (a.answer_change_outcome === "kept_right") answerChangeStats.kept_right += 1;
    else if (a.answer_change_outcome === "kept_wrong") answerChangeStats.kept_wrong += 1;
    else if (a.answer_change_outcome === "wrong_to_right") {
      answerChangeStats.wrong_to_right += 1;
      answerChangeStats.tracked_switches += 1;
    } else if (a.answer_change_outcome === "right_to_wrong") {
      answerChangeStats.right_to_wrong += 1;
      answerChangeStats.tracked_switches += 1;
    } else if (a.answer_change_outcome === "wrong_to_wrong") {
      answerChangeStats.wrong_to_wrong += 1;
      answerChangeStats.tracked_switches += 1;
    }
  }

  // Session stamina split
  const staminaSplit = computeSessionStaminaSplit(
    attemptRows.map((a) => ({
      timestamp: a.timestamp,
      correct: a.correct === 1,
      timeSec: a.time_sec,
    }))
  );

  // Unlogged triage queue (up to 30 newest wrong or time_trap attempts not in missJournal)
  const loggedQuestionIds = new Set<string>();
  for (const m of missRows) {
    if (m.question_id) loggedQuestionIds.add(m.question_id);
    if (m.cb_qid) {
      loggedQuestionIds.add(m.cb_qid);
      loggedQuestionIds.add(`CB-${m.cb_qid}`);
    }
  }
  const inferAttemptRootCause = (a: EnrichedAttemptRow): MissRootCause => {
    if (a.pacing_archetype === "rushed_miss" || a.pacing_archetype === "time_trap") {
      return "pacing_panic";
    }
    const q = qMap.get(a.question_id);
    if (a.section === "Math" && q?.desmos_recipe) {
      return "desmos_missed";
    }
    if (a.difficulty === "easy") {
      return "careless";
    }
    if (a.section === "RW") {
      return "misread_trap";
    }
    return "conceptual";
  };
  const seenTriageQids = new Set<string>();
  const unloggedTriage = [...attemptRows]
    .filter(
      (a) =>
        a.question_id &&
        (a.correct === 0 || a.pacing_archetype === "time_trap") &&
        !loggedQuestionIds.has(a.question_id)
    )
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .filter((a) => {
      if (seenTriageQids.has(a.question_id)) return false;
      seenTriageQids.add(a.question_id);
      return true;
    })
    .slice(0, 30)
    .map((a) => ({
      question_id: a.question_id,
      cb_qid: a.cb_qid,
      section: a.section,
      domain: a.domain,
      skill: a.skill,
      difficulty: a.difficulty,
      user_answer: a.user_answer,
      correct_answer: a.correct_answer,
      time_sec: a.time_sec,
      target_sec: a.target_sec,
      pacing_archetype: a.pacing_archetype,
      timestamp: a.timestamp,
      inferred_root_cause: inferAttemptRootCause(a),
    }));

  // Today's fatigue guardrail (KL +08:00)
  const todayAttemptsCount = attemptRows.filter((a) => a.local_date === todayKl).length;
  const fatigueGuardrail = computeFatigueGuardrail(
    todayAttemptsCount,
    progress.dailyLog[todayKl] ?? null
  );

  // Benchmarks & mock progression (PT4 baseline + mockHistory)
  const pt4DomainBars: Record<string, MockDomainBarEntry> = {};
  for (const [dom, info] of Object.entries(baseline?.candidate_baseline?.domains ?? {})) {
    pt4DomainBars[dom] = {
      section: domainSection(dom),
      bars: Number(info?.bars ?? 0),
      maxBars: Number(info?.max_bars ?? 7),
    };
  }
  const pt4Total = Number(baseline?.candidate_baseline?.total) || 1190;
  const pt4Rw = Number(baseline?.candidate_baseline?.rw) || 620;
  const pt4Math = Number(baseline?.candidate_baseline?.math) || 570;
  const pt4DateRaw = (baseline?.candidate_baseline as { date?: string } | undefined)?.date;

  const mockProgression: MockProgressionItem[] = [
    {
      id: "PT4-baseline",
      label: "Practice 4 (Baseline)",
      date: pt4DateRaw ? toKlLocalDate(pt4DateRaw, "2026-11-26") : "2026-11-26",
      total: pt4Total,
      rw: pt4Rw,
      math: pt4Math,
      domainBars: pt4DomainBars,
    },
  ];

  const sortedMocks = [...progress.mockHistory].sort((a, b) => {
    const tA = Date.parse(String(a?.timestamp ?? "")) || 0;
    const tB = Date.parse(String(b?.timestamp ?? "")) || 0;
    return tA - tB || String(a?.id ?? "").localeCompare(String(b?.id ?? ""));
  });
  for (const m of sortedMocks) {
    if (!m || typeof m !== "object") continue;
    const id = String(m.id ?? "MOCK");
    const label = /^PT5\b|^PT5-/i.test(id)
      ? "Practice 5 (Bluebook)"
      : /^PT6\b|^PT6-/i.test(id)
        ? "Practice 6 (Bluebook)"
        : String(m.label ?? id);
    const normBars: Record<string, MockDomainBarEntry> = {};
    for (const [dom, info] of Object.entries(m.domainBars ?? {})) {
      if (!info || typeof info !== "object") continue;
      normBars[dom] = {
        section: info.section ?? domainSection(dom),
        bars: Number(info.bars ?? 0),
        maxBars: Number(info.maxBars ?? 7),
        ...(info.difficultyLevel ? { difficultyLevel: info.difficultyLevel } : {}),
      };
    }
    mockProgression.push({
      id,
      label,
      date: toKlLocalDate(m.timestamp, todayKl),
      total: Number(m.total) || 0,
      rw: Number(m.rw) || 0,
      math: Number(m.math) || 0,
      domainBars: normBars,
    });
  }

  const pt5Mock = mockProgression.find(
    (m) => /^PT5\b|^PT5-/i.test(m.id) || /Practice\s*5/i.test(m.label)
  );
  const pt6Mock = mockProgression.find(
    (m) => /^PT6\b|^PT6-/i.test(m.id) || /Practice\s*6/i.test(m.label)
  );
  const benchmarks = {
    pt4: pt4Total,
    pt5: pt5Mock ? pt5Mock.total : 1280,
    pt6: pt6Mock ? pt6Mock.total : 1360,
  };

  const timeAccuracyQuadrants = computeTimeAccuracyQuadrants(attemptRows);
  const fsrs6Calibration = calibrateFsrs6FromLogs(progress.reviewLogs);
  const dec5Forecast = computeDec5RetentionForecast(
    progress.missJournal,
    fsrs6Calibration.w20,
    todayKl
  );
  const totalSyncElapsedMs = Number((performance.now() - syncStartMs).toFixed(2));

  const snapshot: CoachSnapshot = {
    generated_at: nowIso,
    streak: meaningfulStreak,
    totals: {
      attempts: attemptRows.length,
      correct: totalCorrect,
      accuracy: roundAcc(totalCorrect, attemptRows.length),
      rw_attempts: rwAttempts.length,
      rw_correct: rwCorrect,
      rw_accuracy: roundAcc(rwCorrect, rwAttempts.length),
      rw_avg_sec: rwAvgSec,
      math_attempts: mathAttempts.length,
      math_correct: mathCorrect,
      math_accuracy: roundAcc(mathCorrect, mathAttempts.length),
      math_avg_sec: mathAvgSec,
      over_pace_count: overPaceCount,
      skills_total: skillRows.length,
      skills_tested: skillsTested,
      skills_mastered: skillsMastered,
      skills_weak: weakSkills.length,
      skills_untested: untestedSkills.length,
      vocab_total: vocabRows.length,
      vocab_reviewed: vocabReviewed,
      vocab_mastered: vocabMastered,
      miss_total: missRows.length,
      miss_open: missOpen,
      miss_resolved: missResolved,
      predicted_total: analytics.total,
      predicted_rw: analytics.rw,
      predicted_math: analytics.math,
      bluebook_buffered_total: analytics.bluebook_buffered_total,
    },
    by_day: dailyRows,
    by_difficulty: {
      easy: formatDiff(byDifficultyAcc.easy),
      medium: formatDiff(byDifficultyAcc.medium),
      hard: formatDiff(byDifficultyAcc.hard),
    },
    untested_skills: untestedSkills,
    weak_skills: weakSkills,
    open_misses_by_domain: openMissesByDomain,
    vocab_due_count: vocabDueCount,
    recent_misses: recentMisses,
    all_skills: allSkills,
    pacing_archetypes: {
      ...pacingCounts,
      avg_changed_answers:
        attemptRows.length > 0 ? Number((changedSum / attemptRows.length).toFixed(3)) : 0,
      slowest_skills: slowestSkills,
    },
    root_cause_breakdown: rootCauseBreakdown,
    error_category_breakdown: errorCategoryBreakdown,
    recurring_error_categories: recurringErrorCategories,
    post_attempt_report: postAttemptReport,
    readiness: {
      overall_pct: overallPct,
      skill_coverage_pct: skillCoveragePct,
      medium_mastery_pct: mediumMasteryPct,
      hard_conversion_pct: hardConversionPct,
      pacing_and_resolution_pct: pacingAndResolutionPct,
      label: readinessLabel(overallPct),
      decay_model: decayModel,
    },
    fsrs_miss_due_count: fsrsMissDueCount,
    domain_difficulty_matrix: domainDifficultyMatrix,
    cold_resolve_transfer: coldResolveTransfer,
    pacing_distribution: pacingDistribution,
    answer_change_stats: answerChangeStats,
    stamina_split: staminaSplit,
    unlogged_triage: unloggedTriage,
    fatigue_guardrail: fatigueGuardrail,
    benchmarks,
    mock_progression: mockProgression,
    time_accuracy_quadrants: timeAccuracyQuadrants,
    fsrs6_calibration: fsrs6Calibration,
    dec5_forecast: dec5Forecast,
    schema_version: SYNC_SCHEMA_VERSION,
    elapsed_ms: totalSyncElapsedMs,
    cache_hit: false,
    db_integrity: dbIntegrity,
  };

  const tmpSnapPath = `${snapshotPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpSnapPath, JSON.stringify(snapshot, null, 2) + "\n", "utf-8");
  renameSync(tmpSnapPath, snapshotPath);

  return snapshot;
}

if (import.meta.main) {
  const t0 = performance.now();
  const snapshot = syncStudyCoachDb();
  const elapsedMs = Math.round(performance.now() - t0);
  console.log(
    JSON.stringify({
      ok: true,
      elapsed_ms: elapsedMs,
      cache_hit: snapshot.cache_hit,
      schema_version: snapshot.schema_version,
      generated_at: snapshot.generated_at,
      totals: snapshot.totals,
      benchmarks: snapshot.benchmarks,
      fsrs6_w20: snapshot.fsrs6_calibration.w20,
      fsrs6_calibrated: snapshot.fsrs6_calibration.calibrated,
      dec5_mean_retrievability_pct: snapshot.dec5_forecast.meanRetrievabilityPct,
      parity_ok: snapshot.db_integrity.parity_ok,
      by_difficulty: snapshot.by_difficulty,
      vocab_due_count: snapshot.vocab_due_count,
      weak_skills_count: snapshot.weak_skills.length,
      untested_skills_count: snapshot.untested_skills.length,
    })
  );
}
