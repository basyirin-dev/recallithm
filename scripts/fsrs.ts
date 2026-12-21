export type FsrsState = "new" | "learning" | "review" | "relearning";
export type FsrsRating = 1 | 2 | 3 | 4;
export type FsrsSchedulerVersion = "fsrs-6" | "fsrs-5";

export interface FsrsCardState {
  id?: string;
  schedulerVersion?: FsrsSchedulerVersion;
  difficulty: number;
  stability: number;
  retrievability: number;
  reps: number;
  lapses: number;
  state: FsrsState;
  lastReview: string | null;
  dueDate: string;
  // Backward-compatible SM-2 display/storage fields
  interval?: number;
  intervalDays?: number;
  repetitions?: number;
  easeFactor?: number;
  dueAt?: string;
  lastReviewedAt?: string | null;
}

export interface LegacySm2Like {
  id?: string;
  schedulerVersion?: FsrsSchedulerVersion;
  repetitions?: number;
  intervalDays?: number;
  easeFactor?: number;
  dueAt?: string;
  lastReviewedAt?: string | null;
  lapses?: number;
  difficulty?: number;
  stability?: number;
  retrievability?: number;
  reps?: number;
  state?: FsrsState;
  lastReview?: string | null;
  dueDate?: string;
  interval?: number;
}

/** Official FSRS-6 default weights w[0..20]. */
export const FSRS6_DEFAULT_WEIGHTS: readonly number[] = [
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
  0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
];

/** Official FSRS-5 default weights w[0..18] preserved for backward compatibility. */
export const FSRS5_DEFAULT_WEIGHTS: readonly number[] = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

export const DEFAULT_FSRS6_W20 = 0.1542;
export const MIN_FSRS6_W20 = 0.05;
export const MAX_FSRS6_W20 = 0.85;

export const DEFAULT_REQUEST_RETENTION = 0.9;
export const MIN_REQUEST_RETENTION = 0.85;
export const MAX_REQUEST_RETENTION = 0.95;
export const DEFAULT_MAX_DUE_DATE = "2026-12-04";

/** Clamps desired FSRS retention to [0.85, 0.95], falling back to 0.90 if NaN/undefined. */
export function clampRetention(r: number): number {
  const n = r === null || r === ("" as unknown as number) ? NaN : Number(r);
  if (!Number.isFinite(n)) {
    return DEFAULT_REQUEST_RETENTION;
  }
  return Number(clamp(n, MIN_REQUEST_RETENTION, MAX_REQUEST_RETENTION).toFixed(4));
}

const KL_OFFSET_MS = 8 * 3600_000;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function round4(val: number): number {
  return Number(val.toFixed(4));
}

/** Extracts and clamps FSRS-6 decay parameter w20 to [0.05, 0.85]. */
export function getFsrs6DecayW20(weightsOrW20?: readonly number[] | number): number {
  const raw =
    typeof weightsOrW20 === "number"
      ? weightsOrW20
      : Array.isArray(weightsOrW20)
        ? weightsOrW20[20]
        : FSRS6_DEFAULT_WEIGHTS[20];
  const n = raw === null || raw === undefined ? NaN : Number(raw);
  return clamp(Number.isFinite(n) ? n : DEFAULT_FSRS6_W20, MIN_FSRS6_W20, MAX_FSRS6_W20);
}

/** Computes FSRS-6 forgetting-curve factor ensuring R(t = S) = 0.9. */
export function computeFsrs6Factor(w20: number = DEFAULT_FSRS6_W20): number {
  const clampedW20 = getFsrs6DecayW20(w20);
  return Math.pow(0.9, -1 / clampedW20) - 1;
}

/** Computes FSRS-6 retrievability R(t, S, w20) in [0, 1]. */
export function computeFsrs6Retrievability(
  elapsedDays: number,
  stability: number,
  w20: number = DEFAULT_FSRS6_W20
): number {
  if (!(stability > 0) || !Number.isFinite(stability)) return 0;
  const t = Math.max(0, Number(elapsedDays) || 0);
  const clampedW20 = getFsrs6DecayW20(w20);
  const factor = computeFsrs6Factor(clampedW20);
  const r = Math.pow(1 + factor * (t / stability), -clampedW20);
  return round4(clamp(r, 0, 1));
}

/** Normalizes a YYYY-MM-DD or ISO timestamp to Asia/Kuala_Lumpur (+08:00) YYYY-MM-DD. */
export function toYmd(dateOrIso?: string | null): string {
  if (dateOrIso) {
    const trimmed = String(dateOrIso).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return new Date(ms + KL_OFFSET_MS).toISOString().slice(0, 10);
    }
  }
  return new Date(Date.now() + KL_OFFSET_MS).toISOString().slice(0, 10);
}

/** Returns YYYY-MM-DD + deltaDays. */
export function addDaysYmd(ymd: string, deltaDays: number): string {
  const baseMs = Date.parse(`${toYmd(ymd)}T00:00:00Z`);
  const nextMs = baseMs + Math.round(deltaDays) * 86_400_000;
  return new Date(nextMs).toISOString().slice(0, 10);
}

/** Returns integer day difference (toYmd - fromYmd). */
export function diffDaysYmd(fromYmd: string, toDateYmd: string): number {
  const a = Date.parse(`${toYmd(fromYmd)}T00:00:00Z`);
  const b = Date.parse(`${toYmd(toDateYmd)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

function capDueDate(dueDate: string, maxDueDate?: string | null): string {
  if (!maxDueDate) return dueDate;
  const maxYmd = toYmd(maxDueDate);
  return dueDate > maxYmd ? maxYmd : dueDate;
}

function difficultyToDisplayEase(difficulty: number): number {
  // Maps D in [1..10] inversely onto SM-2 display EF in [1.4..2.8]
  const ef = 2.8 - ((clamp(difficulty, 1, 10) - 1) / 9) * 1.4;
  return Number(clamp(ef, 1.3, 3.0).toFixed(2));
}

/** Creates a fresh FSRS-6 card state due immediately on `today`. */
export function initFsrsCard(today?: string): FsrsCardState {
  const todayYmd = toYmd(today);
  return {
    schedulerVersion: "fsrs-6",
    difficulty: 0,
    stability: 0,
    retrievability: 1,
    reps: 0,
    lapses: 0,
    state: "new",
    lastReview: null,
    dueDate: todayYmd,
    interval: 0,
    intervalDays: 0,
    repetitions: 0,
    easeFactor: 2.5,
    dueAt: `${todayYmd}T08:00:00.000Z`,
    lastReviewedAt: null,
  };
}

/** Computes current FSRS-6 retrievability R in [0, 1] at `today`. */
export function computeRetrievability(
  card: FsrsCardState,
  today?: string,
  weightsOrW20?: readonly number[] | number
): number {
  if (!card || card.state === "new" || !card.lastReview || card.stability <= 0) {
    return card?.state === "new" ? 1 : 0;
  }
  const elapsed = Math.max(0, diffDaysYmd(card.lastReview, toYmd(today)));
  const w20 = getFsrs6DecayW20(weightsOrW20);
  return computeFsrs6Retrievability(elapsed, card.stability, w20);
}

function initialStability(rating: FsrsRating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
  return Math.max(0.1, w[rating - 1] ?? FSRS6_DEFAULT_WEIGHTS[rating - 1]);
}

function initialDifficulty(rating: FsrsRating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
  const w4 = w[4] ?? FSRS6_DEFAULT_WEIGHTS[4];
  const w5 = w[5] ?? FSRS6_DEFAULT_WEIGHTS[5];
  const d0 = w4 - Math.exp(w5 * (rating - 1)) + 1;
  return clamp(d0, 1, 10);
}

function nextDifficulty(d: number, rating: FsrsRating, w: readonly number[] = FSRS6_DEFAULT_WEIGHTS): number {
  const w6 = w[6] ?? FSRS6_DEFAULT_WEIGHTS[6];
  const w7 = w[7] ?? FSRS6_DEFAULT_WEIGHTS[7];
  const deltaD = -w6 * (rating - 3);
  const damped = d + deltaD * ((10 - d) / 9);
  const targetD0 = initialDifficulty(4, w);
  const meanReverted = w7 * targetD0 + (1 - w7) * damped;
  return clamp(meanReverted, 1, 10);
}

function nextIntervalDays(
  stability: number,
  requestRetention: number = DEFAULT_REQUEST_RETENTION,
  w20: number = DEFAULT_FSRS6_W20
): number {
  const req = clamp(requestRetention, 0.7, 0.99);
  const clampedW20 = getFsrs6DecayW20(w20);
  const factor = computeFsrs6Factor(clampedW20);
  const raw = (stability / factor) * (Math.pow(req, -1 / clampedW20) - 1);
  return Math.max(1, Math.round(raw));
}

/**
 * FSRS-6 dedicated short-term (same-day) stability update using w[17..19]:
 * S' = S * exp(w17 * (G - 3 + w18)) * S^(-w19), clamped cleanly to [0.1, 36500].
 */
function sameDayStability(
  stability: number,
  rating: FsrsRating,
  w: readonly number[] = FSRS6_DEFAULT_WEIGHTS
): number {
  const s = Math.max(0.1, Number(stability) || 0.1);
  const w17 = w[17] ?? FSRS6_DEFAULT_WEIGHTS[17];
  const w18 = w[18] ?? FSRS6_DEFAULT_WEIGHTS[18];
  const w19 = w[19] ?? FSRS6_DEFAULT_WEIGHTS[19];
  const next = s * Math.exp(w17 * (rating - 3 + w18)) * Math.pow(s, -w19);
  return clamp(Number.isFinite(next) ? next : s, 0.1, 36500);
}

function recallStability(
  d: number,
  s: number,
  r: number,
  rating: FsrsRating,
  w: readonly number[] = FSRS6_DEFAULT_WEIGHTS
): number {
  const hardPenalty = rating === 2 ? w[15] : 1;
  const easyBonus = rating === 4 ? w[16] : 1;
  const gain =
    Math.exp(w[8]) *
    (11 - d) *
    Math.pow(s, -w[9]) *
    (Math.exp(w[10] * (1 - r)) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (gain + 1));
}

function forgetStability(
  d: number,
  s: number,
  r: number,
  w: readonly number[] = FSRS6_DEFAULT_WEIGHTS
): number {
  const postLapse =
    w[11] *
    Math.pow(d, -w[12]) *
    (Math.pow(s + 1, w[13]) - 1) *
    Math.exp(w[14] * (1 - r));
  return Math.max(0.1, Math.min(s, postLapse));
}

/**
 * Schedules a card using FSRS-6 DSR math (personalizable forgetting curve w20 and
 * same-day stability w[17..19]) with an exam-horizon due-date cap.
 * Ratings: 1=Again, 2=Hard, 3=Good, 4=Easy.
 */
export function scheduleFsrsCard(
  card: FsrsCardState | null | undefined,
  rating: FsrsRating,
  today?: string,
  maxDueDate: string = DEFAULT_MAX_DUE_DATE,
  requestRetention: number = DEFAULT_REQUEST_RETENTION,
  weights: readonly number[] = FSRS6_DEFAULT_WEIGHTS
): FsrsCardState {
  const todayYmd = toYmd(today);
  const base = card && card.state ? card : initFsrsCard(todayYmd);
  const g = clamp(Math.round(rating), 1, 4) as FsrsRating;
  const w = weights.length >= 19 ? weights : FSRS6_DEFAULT_WEIGHTS;
  const w20 = getFsrs6DecayW20(w);

  let nextD: number;
  let nextS: number;
  let nextState: FsrsState;
  let lapses = Math.max(0, Number(base.lapses) || 0);
  const reps = Math.max(0, Number(base.reps) || 0) + 1;
  let rawInterval: number;

  if (base.state === "new" || base.stability <= 0 || !base.lastReview) {
    nextD = initialDifficulty(g, w);
    nextS = initialStability(g, w);
    if (g === 1) {
      nextState = "learning";
      lapses += 1;
      rawInterval = 1;
    } else if (g === 2) {
      nextState = "learning";
      rawInterval = Math.max(1, nextIntervalDays(nextS, requestRetention, w20));
    } else {
      nextState = "review";
      rawInterval = nextIntervalDays(nextS, requestRetention, w20);
    }
  } else {
    const elapsedDays = Math.max(0, diffDaysYmd(base.lastReview, todayYmd));
    const r = computeRetrievability(base, todayYmd, w20);
    nextD = nextDifficulty(base.difficulty || initialDifficulty(3, w), g, w);

    if (elapsedDays === 0) {
      nextS = sameDayStability(base.stability, g, w);
    } else if (g === 1) {
      nextS = forgetStability(base.difficulty || initialDifficulty(3, w), base.stability, r, w);
    } else {
      nextS = recallStability(base.difficulty || initialDifficulty(3, w), base.stability, r, g, w);
    }

    if (g === 1) {
      lapses += 1;
      nextState = "relearning";
      rawInterval = 1;
    } else {
      nextState = "review";
      rawInterval = nextIntervalDays(nextS, requestRetention, w20);
    }
  }

  const uncappedDue = addDaysYmd(todayYmd, rawInterval);
  const dueDate = capDueDate(uncappedDue, maxDueDate);
  const effectiveInterval = Math.max(0, diffDaysYmd(todayYmd, dueDate));
  const easeFactor = difficultyToDisplayEase(nextD);
  const reviewedIso =
    today && String(today).includes("T") ? new Date(today).toISOString() : `${todayYmd}T08:00:00.000Z`;
  const dueIso = `${dueDate}T08:00:00.000Z`;

  return {
    ...(base.id ? { id: base.id } : {}),
    schedulerVersion: "fsrs-6",
    difficulty: round4(nextD),
    stability: round4(nextS),
    retrievability: 1,
    reps,
    lapses,
    state: nextState,
    lastReview: todayYmd,
    dueDate,
    interval: effectiveInterval,
    intervalDays: effectiveInterval,
    repetitions: reps,
    easeFactor,
    dueAt: dueIso,
    lastReviewedAt: reviewedIso,
  };
}

export const computeNextReview = scheduleFsrsCard;

export type FsrsReviewTarget = "vocab" | "question" | "rule";

export interface FsrsReviewLogEntry {
  id: string;
  itemId: string;
  target: FsrsReviewTarget;
  grade: FsrsRating;
  timestamp: string;
  elapsedDays: number;
  scheduledDays: number;
  priorState: FsrsState;
  newState: FsrsState;
  priorD: number;
  priorS: number;
  newD: number;
  newS: number;
  retrievability: number;
  schedulerVersion?: FsrsSchedulerVersion;
}

export interface ReviewFsrsOptions {
  itemId?: string;
  target?: FsrsReviewTarget;
  maxDueDate?: string;
  requestRetention?: number;
  timestamp?: string;
  logId?: string;
  weights?: readonly number[];
}

export interface ReviewFsrsResult {
  card: FsrsCardState;
  revlog: FsrsReviewLogEntry;
}

/**
 * Reviews a card via FSRS-6 DSR scheduling and emits an immutable ts-fsrs-style
 * review log entry without mutating the input card.
 */
export function reviewFsrsCardWithLog(
  card: FsrsCardState | null | undefined,
  rating: FsrsRating,
  todayStr?: string,
  options: ReviewFsrsOptions = {}
): ReviewFsrsResult {
  const todayYmd = toYmd(todayStr);
  const priorCard: FsrsCardState = card && card.state ? { ...card } : initFsrsCard(todayYmd);
  const grade = clamp(Math.round(rating), 1, 4) as FsrsRating;
  const maxDueDate = options.maxDueDate ?? DEFAULT_MAX_DUE_DATE;
  const retention = clampRetention(options.requestRetention ?? DEFAULT_REQUEST_RETENTION);
  const weights = options.weights ?? FSRS6_DEFAULT_WEIGHTS;
  const w20 = getFsrs6DecayW20(weights);

  const elapsedDays =
    priorCard.state === "new" || !priorCard.lastReview
      ? 0
      : Math.max(0, diffDaysYmd(priorCard.lastReview, todayYmd));
  const retrievability = computeRetrievability(priorCard, todayYmd, w20);

  const nextCard = scheduleFsrsCard(
    priorCard,
    grade,
    todayStr ?? todayYmd,
    maxDueDate,
    retention,
    weights
  );
  const scheduledDays =
    nextCard.intervalDays ?? nextCard.interval ?? Math.max(0, diffDaysYmd(todayYmd, nextCard.dueDate));
  const timestamp =
    options.timestamp ??
    (todayStr && String(todayStr).includes("T")
      ? new Date(todayStr).toISOString()
      : nextCard.lastReviewedAt ?? `${todayYmd}T08:00:00.000Z`);
  const itemId = String(options.itemId ?? priorCard.id ?? "");
  const target: FsrsReviewTarget =
    options.target === "question" || options.target === "rule" ? options.target : "vocab";
  const logId =
    options.logId ??
    `REV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const revlog: FsrsReviewLogEntry = {
    id: logId,
    itemId,
    target,
    grade,
    timestamp,
    elapsedDays,
    scheduledDays,
    priorState: priorCard.state,
    newState: nextCard.state,
    priorD: priorCard.difficulty,
    priorS: priorCard.stability,
    newD: nextCard.difficulty,
    newS: nextCard.stability,
    retrievability,
    schedulerVersion: nextCard.schedulerVersion ?? "fsrs-6",
  };

  return { card: nextCard, revlog };
}

export interface IntervalPreviewItem {
  dueDate: string;
  intervalDays: number;
}

/**
 * Previews next due dates and interval days for all 4 FSRS-6 ratings (1..4)
 * without mutating the input card.
 */
export function previewNextIntervals(
  card: FsrsCardState | null | undefined,
  todayStr?: string,
  maxDueDate: string = DEFAULT_MAX_DUE_DATE,
  requestRetention: number = DEFAULT_REQUEST_RETENTION,
  weights: readonly number[] = FSRS6_DEFAULT_WEIGHTS
): Record<FsrsRating, IntervalPreviewItem> {
  const retention = clampRetention(requestRetention);
  const snapshot = card ? { ...card } : null;
  const previews = {} as Record<FsrsRating, IntervalPreviewItem>;

  for (const rating of [1, 2, 3, 4] as const) {
    const next = computeNextReview(snapshot, rating, todayStr, maxDueDate, retention, weights);
    previews[rating] = {
      dueDate: next.dueDate,
      intervalDays: next.intervalDays ?? next.interval ?? 0,
    };
  }

  return previews;
}

export interface Fsrs6CurvePoint {
  day: number;
  tOverS: number;
  predictedR: number;
  defaultR: number;
}

export interface Fsrs6CalibrationResult {
  w20: number;
  defaultW20: number;
  calibrated: boolean;
  sampleCount: number;
  eligibleCount: number;
  logLoss: number;
  defaultLogLoss: number;
  weights: number[];
  curvePoints: Fsrs6CurvePoint[];
}

/**
 * Calibrates personal FSRS-6 forgetting-curve decay w20 via deterministic grid search
 * over [0.10, 0.80] (step 0.02) by minimizing binary log-loss on non-same-day logs
 * (elapsedDays > 0, recall = grade >= 2 ? 1 : 0). Falls back to default w20 (0.1542)
 * with `calibrated: false` if fewer than 20 eligible logs exist.
 */
export function calibrateFsrs6FromLogs(
  reviewLogs: ReadonlyArray<Partial<FsrsReviewLogEntry>> | null | undefined,
  defaultWeights: readonly number[] = FSRS6_DEFAULT_WEIGHTS
): Fsrs6CalibrationResult {
  const baseWeights =
    Array.isArray(defaultWeights) && defaultWeights.length >= 21
      ? [...defaultWeights]
      : [...FSRS6_DEFAULT_WEIGHTS];
  const defaultW20 = getFsrs6DecayW20(baseWeights);
  const logs = Array.isArray(reviewLogs) ? reviewLogs : [];
  const sampleCount = logs.length;

  const eligible = logs
    .map((log) => ({
      elapsedDays: Number(log?.elapsedDays ?? 0),
      priorS: Number(log?.priorS ?? 0),
      grade: Number(log?.grade ?? 0),
    }))
    .filter(
      (l) =>
        Number.isFinite(l.elapsedDays) &&
        l.elapsedDays > 0 &&
        Number.isFinite(l.priorS) &&
        l.priorS > 0 &&
        Number.isFinite(l.grade) &&
        l.grade >= 1 &&
        l.grade <= 4
    );

  const eligibleCount = eligible.length;

  const evalLogLoss = (candidateW20: number): number => {
    if (eligibleCount === 0) return 0;
    let sum = 0;
    for (const item of eligible) {
      const y = item.grade >= 2 ? 1 : 0;
      const rawP = computeFsrs6Retrievability(item.elapsedDays, item.priorS, candidateW20);
      const p = clamp(rawP, 1e-6, 1 - 1e-6);
      sum += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
    }
    return sum / eligibleCount;
  };

  const defaultLoss = evalLogLoss(defaultW20);
  let chosenW20 = defaultW20;
  let chosenLoss = defaultLoss;
  let calibrated = false;

  if (eligibleCount >= 20) {
    calibrated = true;
    let bestW20 = 0.1;
    let bestLoss = Infinity;
    for (let k = 10; k <= 80; k += 2) {
      const candidate = Number((k / 100).toFixed(2));
      const loss = evalLogLoss(candidate);
      if (loss < bestLoss - 1e-12) {
        bestLoss = loss;
        bestW20 = candidate;
      }
    }
    chosenW20 = bestW20;
    chosenLoss = bestLoss;
  }

  const curveDays = [0, 1, 2, 3, 5, 7];
  const curvePoints: Fsrs6CurvePoint[] = curveDays.map((day) => ({
    day,
    tOverS: day,
    predictedR: computeFsrs6Retrievability(day, 1, chosenW20),
    defaultR: computeFsrs6Retrievability(day, 1, defaultW20),
  }));

  const calibratedWeights = [...baseWeights.slice(0, 20), chosenW20];

  return {
    w20: chosenW20,
    defaultW20,
    calibrated,
    sampleCount,
    eligibleCount,
    logLoss: round4(chosenLoss),
    defaultLogLoss: round4(defaultLoss),
    weights: calibratedWeights,
    curvePoints,
  };
}

/** Returns true if a card is due on or before `today`. */
export function isCardDue(card: FsrsCardState | null | undefined, today?: string): boolean {
  if (!card || card.state === "new" || !card.dueDate) return true;
  return toYmd(card.dueDate) <= toYmd(today);
}

/** Maps legacy SM-2 quality (0..5) to FSRS rating (1..4). */
export function sm2QualityToFsrsRating(q: number): FsrsRating {
  const rounded = Math.round(Number(q));
  if (!Number.isFinite(rounded) || rounded <= 1) return 1;
  if (rounded <= 3) return 2;
  if (rounded === 4) return 3;
  return 4;
}

/**
 * Migrates a legacy SM-2 vocab progress entry to an FSRS-6 card state,
 * avoiding SM-2 ease-hell while preserving review history and due date.
 */
export function migrateLegacySm2ToFsrs(
  legacy: LegacySm2Like | null | undefined,
  today?: string,
  maxDueDate: string = DEFAULT_MAX_DUE_DATE
): FsrsCardState {
  const todayYmd = toYmd(today);
  if (!legacy) return initFsrsCard(todayYmd);

  // Already migrated FSRS card
  if (
    typeof legacy.stability === "number" &&
    typeof legacy.difficulty === "number" &&
    legacy.state &&
    legacy.dueDate
  ) {
    const dueDate = capDueDate(toYmd(legacy.dueDate), maxDueDate);
    const card: FsrsCardState = {
      ...(legacy.id ? { id: legacy.id } : {}),
      schedulerVersion: legacy.schedulerVersion ?? "fsrs-6",
      difficulty: round4(clamp(legacy.difficulty, 0, 10)),
      stability: round4(Math.max(0, legacy.stability)),
      retrievability: 1,
      reps: Math.max(0, Number(legacy.reps ?? legacy.repetitions ?? 0)),
      lapses: Math.max(0, Number(legacy.lapses ?? 0)),
      state: legacy.state,
      lastReview: legacy.lastReview ? toYmd(legacy.lastReview) : null,
      dueDate,
      interval: legacy.interval ?? legacy.intervalDays ?? 0,
      intervalDays: legacy.intervalDays ?? legacy.interval ?? 0,
      repetitions: legacy.repetitions ?? legacy.reps ?? 0,
      easeFactor: legacy.easeFactor ?? difficultyToDisplayEase(legacy.difficulty || 5),
      dueAt: legacy.dueAt ?? `${dueDate}T08:00:00.000Z`,
      lastReviewedAt: legacy.lastReviewedAt ?? null,
    };
    card.retrievability = computeRetrievability(card, todayYmd);
    return card;
  }

  const reps = Math.max(0, Number(legacy.repetitions ?? 0));
  const lapses = Math.max(0, Number(legacy.lapses ?? 0));
  const lastReviewedAt = legacy.lastReviewedAt ?? null;
  if (reps === 0 && lapses === 0 && !lastReviewedAt) {
    const fresh = initFsrsCard(todayYmd);
    return legacy.id ? { ...fresh, id: legacy.id } : fresh;
  }

  const ef = clamp(Number(legacy.easeFactor ?? 2.5), 1.3, 3.0);
  // Map SM-2 easeFactor [1.3..2.8] to FSRS difficulty [8.5..3.5] (avoids permanent ease-hell)
  const difficulty = round4(clamp(8.5 - ((ef - 1.3) / 1.5) * 5.0, 1, 10));
  const intervalDays = Math.max(1, Number(legacy.intervalDays ?? 1));
  const stability = round4(Math.max(0.4, intervalDays));
  const state: FsrsState = reps === 0 ? "relearning" : "review";
  const lastReview = lastReviewedAt ? toYmd(lastReviewedAt) : todayYmd;
  const rawDue = legacy.dueAt ? toYmd(legacy.dueAt) : addDaysYmd(lastReview, intervalDays);
  const dueDate = capDueDate(rawDue, maxDueDate);

  const migrated: FsrsCardState = {
    ...(legacy.id ? { id: legacy.id } : {}),
    schedulerVersion: legacy.schedulerVersion ?? "fsrs-6",
    difficulty,
    stability,
    retrievability: 1,
    reps: Math.max(reps, lapses > 0 ? 1 : 0),
    lapses,
    state,
    lastReview,
    dueDate,
    interval: intervalDays,
    intervalDays,
    repetitions: reps,
    easeFactor: Number(ef.toFixed(2)),
    dueAt: legacy.dueAt ?? `${dueDate}T08:00:00.000Z`,
    lastReviewedAt,
  };
  migrated.retrievability = computeRetrievability(migrated, todayYmd);
  return migrated;
}
