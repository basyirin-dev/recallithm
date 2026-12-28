import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  DEFAULT_MAX_DUE_DATE,
  clampRetention,
  initFsrsCard,
  migrateLegacySm2ToFsrs,
  reviewFsrsCardWithLog,
  sm2QualityToFsrsRating,
  type FsrsCardState,
  type FsrsRating,
  type FsrsReviewLogEntry,
} from "../scripts/fsrs";
import { summarizeFacetCoverage } from "../scripts/facets";
import {
  ALL_DOMAINS,
  DEFAULT_BASELINE_STATE,
  computeMeaningfulStreak,
  computeStudyDay,
  generateIcsFromPlan,
  getColdResolveQueue,
  inferRootCause,
  isSprEquivalent,
  normalizeErrorCategory,
  predictSectionScore,
  predictTotalFromDomainStats,
  rebalanceSchedule,
  routeModule2,
  type AttemptRecord,
  type BaselineState,
  type Difficulty,
  type ErrorCategory,
  type MissJournalEntry,
  type MissRootCause,
  type Section,
  type Sm2CardState,
} from "../scripts/scoring";
import {
  queryFacetedAccuracy,
  syncStudyCoachDb,
  type CoachSnapshot,
  type FacetedAccuracyFilter,
} from "../scripts/sync_study_db";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const ENV_DATA_DIR = process.env.RECALLITHM_DATA_DIR?.trim();
const DATA_DIR = ENV_DATA_DIR ? path.resolve(ENV_DATA_DIR) : path.join(ROOT_DIR, "data");
const PAPERS_DIR = ENV_DATA_DIR ? path.join(DATA_DIR, "papers") : path.join(ROOT_DIR, "papers");
const SYNC_ROOT_DIR = ENV_DATA_DIR
  ? path.basename(DATA_DIR) === "data"
    ? path.dirname(DATA_DIR)
    : null
  : ROOT_DIR;
const PUBLIC_DIR = path.join(import.meta.dir, "public");
const INGEST_SCRIPT = path.join(ROOT_DIR, "scripts", "ingest_pdf.py");
const RENDER_SCRIPT = path.join(ROOT_DIR, "scripts", "render_cb_question.py");

const MAX_JSON_BODY_BYTES = 1 * 1024 * 1024; // 1 MB
const MAX_PDF_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_WRITE_MAX = (() => {
  const n = Number(process.env.RECALLITHM_RATE_LIMIT_WRITE);
  return Number.isInteger(n) && n > 0 ? n : 120;
})();
const RATE_LIMIT_IMPORT_MAX = (() => {
  const n = Number(process.env.RECALLITHM_RATE_LIMIT_IMPORT);
  return Number.isInteger(n) && n > 0 ? n : 15;
})();
const ALLOWED_ORIGINS: ReadonlySet<string> = new Set(
  (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);
const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const rateLimitBuckets = new Map<string, number[]>();

function applySecurityHeaders(res: Response, req: Request): Response {
  const headers = new Headers(res.headers);
  headers.set("Content-Security-Policy", CSP_HEADER);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  );
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");

  const fwdProto = (req.headers.get("x-forwarded-proto") ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  let isHttps = fwdProto === "https";
  if (!isHttps) {
    try {
      isHttps = new URL(req.url).protocol === "https:";
    } catch {
      isHttps = false;
    }
  }
  if (isHttps) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function validateSameOrigin(req: Request): boolean {
  const originHeader = req.headers.get("origin");
  if (!originHeader) return true;
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return false;

  let originUrl: URL;
  try {
    originUrl = new URL(trimmed);
  } catch {
    return false;
  }
  if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
    return false;
  }

  const originFull = originUrl.origin.toLowerCase();
  const originHost = originUrl.host.toLowerCase();
  const originHostname = originUrl.hostname.toLowerCase();

  if (ALLOWED_ORIGINS.has(originFull) || ALLOWED_ORIGINS.has(originHost)) {
    return true;
  }
  if (originHostname === "localhost" || originHostname === "127.0.0.1") {
    return true;
  }

  try {
    const reqUrl = new URL(req.url);
    if (originHost === reqUrl.host.toLowerCase()) return true;
  } catch {
    // ignore malformed req.url
  }

  const fwdHost = (req.headers.get("x-forwarded-host") ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (fwdHost && originHost === fwdHost) return true;

  return false;
}

function getClientIp(req: Request, reqIp?: string | null): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return reqIp || "127.0.0.1";
}

function checkRateLimit(
  bucketKey: string,
  limit: number,
  windowMs: number = RATE_LIMIT_WINDOW_MS
): { allowed: boolean; remaining: number; retryAfterSec: number; limit: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  if (rateLimitBuckets.size > 1024) {
    for (const [k, list] of rateLimitBuckets.entries()) {
      const pruned = list.filter((ts) => ts > cutoff);
      if (pruned.length === 0) rateLimitBuckets.delete(k);
      else rateLimitBuckets.set(k, pruned);
    }
  }

  const existing = rateLimitBuckets.get(bucketKey) ?? [];
  const active = existing.filter((ts) => ts > cutoff);
  if (active.length >= limit) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(bucketKey, active);
    return { allowed: false, remaining: 0, retryAfterSec, limit };
  }

  active.push(now);
  rateLimitBuckets.set(bucketKey, active);
  return {
    allowed: true,
    remaining: Math.max(0, limit - active.length),
    retryAfterSec: 0,
    limit,
  };
}

class PayloadTooLargeError extends Error {
  constructor(message = "Payload too large") {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

class InvalidJsonError extends Error {
  constructor(message = "Invalid JSON payload") {
    super(message);
    this.name = "InvalidJsonError";
  }
}

async function readJsonWithLimit(
  req: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES
): Promise<Record<string, unknown>> {
  const clRaw = req.headers.get("content-length");
  if (clRaw !== null) {
    const cl = Number(clRaw);
    if (Number.isFinite(cl) && cl > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  if (!req.body) {
    return {};
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel error
        }
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) return {};
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder("utf-8").decode(merged).trim();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new InvalidJsonError();
  }
}

function sanitizeClientError(err: unknown, fallback = "Internal server error"): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (!raw) return fallback;
  if (raw.includes("\n") || /(?:\/home\/|\/tmp\/|\/usr\/|\/var\/|\/etc\/|[A-Za-z]:\\)/.test(raw)) {
    return fallback;
  }
  return raw.slice(0, 240);
}

function runSyncStudyCoachDb(): CoachSnapshot {
  if (SYNC_ROOT_DIR !== null) {
    return syncStudyCoachDb({ rootDir: SYNC_ROOT_DIR });
  }
  const existing = safeReadJson<CoachSnapshot | null>(COACH_SNAPSHOT_PATH, null);
  if (existing && existing.readiness && Array.isArray(existing.all_skills)) {
    return existing;
  }
  return {
    schema_version: "fsrs6-v2",
    generated_at: new Date().toISOString(),
    readiness: {
      score: 0,
      band: "isolated",
      predicted_total: 1190,
      projected_dec5_total: 1190,
    },
    all_skills: [],
    db_integrity: {
      quick_check_ok: true,
      parity_ok: true,
      json_attempts: 0,
      db_attempts: 0,
    },
  } as unknown as CoachSnapshot;
}

const STARTER_BANK_PATH = path.join(DATA_DIR, "starter_bank.json");
const OFFICIAL_CB_BANK_PATH = path.join(DATA_DIR, "official_cb_bank.json");
const CALIBRATED_CLONES_PATH = path.join(DATA_DIR, "calibrated_clones.json");
const PRACTICE4_MISSED_BANK_PATH = path.join(DATA_DIR, "practice4_missed_bank.json");
const PRACTICE5_MISSED_BANK_PATH = path.join(DATA_DIR, "practice5_missed_bank.json");
const PRACTICE6_MISSED_BANK_PATH = path.join(DATA_DIR, "practice6_missed_bank.json");
const RICH_MEDIA_FIXTURE_PATH = path.join(DATA_DIR, "rich_media_fixture.json");
const PT4_MEDIA_DIR = path.join(DATA_DIR, "pt4_media");
const RENDER_CACHE_DIR = path.join(DATA_DIR, "render_cache");
const VOCAB_BANK_PATH = path.join(DATA_DIR, "vocab_bank.json");
const BASELINE_STATE_PATH = path.join(DATA_DIR, "baseline_state.json");
const EXAM_DAY_TIPS_PATH = path.join(DATA_DIR, "exam_day_tips.json");
const USER_PROGRESS_PATH = path.join(DATA_DIR, "user_progress.json");
const BACKUPS_DIR = path.join(DATA_DIR, "backups");
const DB_PATH = path.join(DATA_DIR, "study_coach.db");
const COACH_SNAPSHOT_PATH = path.join(DATA_DIR, "coach_snapshot.json");
const MAX_DAILY_BACKUPS = 14;
const MAX_PROCESSED_EVENT_IDS = 500;
const VALID_ROOT_CAUSES: ReadonlySet<MissRootCause> = new Set([
  "conceptual",
  "careless",
  "misread_trap",
  "pacing_panic",
  "desmos_missed",
]);

export interface QuestionItem {
  id: string;
  cb_qid?: string;
  section: Section;
  domain: string;
  skill: string;
  difficulty: "easy" | "medium" | "hard";
  challenge: boolean;
  module_eligible: number[];
  passage: string;
  prompt: string;
  type: "mcq" | "spr";
  choices: string[];
  answer: string;
  accepted_answers?: string[];
  explanation: string;
  desmos_recipe: string | null;
  trap_note: string;
  target_sec: number;
  source: string;
  pdf_file?: string;
  page_start?: number;
  page_end?: number;
  has_graphics?: boolean;
  render_mode?: "pdf_image" | "text_with_pdf_toggle" | "text" | string;
  quarantined_tests?: string[];
  spoiler_safe?: boolean;
  template_cb_qid?: string;
}

export interface VocabItem {
  id: string;
  word: string;
  pos: string;
  definition: string;
  sat_context: string;
  synonyms: string[];
  trap_contrast: string;
  tier: string;
}

export interface MockHistoryEntry {
  id: string;
  timestamp: string;
  mode: string;
  total: number;
  rw: number;
  math: number;
  rwM1Correct: number;
  rwM1Total: number;
  rwM2Correct: number;
  rwM2Total: number;
  rwTrack: "hard" | "easy";
  mathM1Correct: number;
  mathM1Total: number;
  mathM2Correct: number;
  mathM2Total: number;
  mathTrack: "hard" | "easy";
  durationSec: number;
}

export interface DailyLogEntry {
  date: string;
  fatigue?: number;
  sleepHours?: number;
  focusScore?: number;
  notes?: string;
  caffeineTiming?: string;
  morningDone?: boolean;
  afternoonDone?: boolean;
  updatedAt: string;
}

export interface StudentProfile {
  displayName?: string;
  examDate?: string;
  targetScore?: number;
  baselineScore?: number;
  timezone?: string;
  showCaseStudy?: boolean;
}

export interface UserSettings {
  fsrsRetention: number;
  autoFsrsOnNext: boolean;
  studentProfile?: StudentProfile;
  analyticsConsent?: boolean;
}

export interface QuestionToolState {
  highlightsHtml?: string;
  strikeouts?: string[];
  flagged?: boolean;
  uncertain?: boolean;
  note?: string;
  updatedAt?: string;
}

export interface UserProgress {
  attempts: Array<
    AttemptRecord & {
      id: string;
      questionId: string;
      firstAnswer?: string;
      userAnswer?: string;
      difficulty?: "easy" | "medium" | "hard" | string;
      skill?: string;
      changedAnswerCount?: number;
      timestamp: string;
    }
  >;
  markedIds: string[];
  vocabProgress: Record<string, Sm2CardState & Partial<FsrsCardState>>;
  mockHistory: MockHistoryEntry[];
  dailyLog: Record<string, DailyLogEntry>;
  streak: {
    current: number;
    longest: number;
    lastDate: string | null;
  };
  importedQuestions: QuestionItem[];
  missJournal: MissJournalEntry[];
  reviewLogs: FsrsReviewLogEntry[];
  processedEventIds: string[];
  questionToolsState: Record<string, QuestionToolState>;
  settings: UserSettings;
  [key: string]: unknown;
}

function defaultUserSettings(): UserSettings {
  return {
    fsrsRetention: 0.9,
    autoFsrsOnNext: true,
    analyticsConsent: false,
  };
}

function isValidYmdDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [yStr, mStr, dStr] = value.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function clampSatScore(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(1600, Math.max(400, Math.round(num)));
}

function sanitizeStudentProfile(
  raw: unknown,
  base?: StudentProfile
): StudentProfile | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  const next: StudentProfile = { ...(base ?? {}) };

  if (obj.displayName !== undefined) {
    const cleaned = String(obj.displayName ?? "")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .trim()
      .slice(0, 80);
    if (cleaned) next.displayName = cleaned;
    else delete next.displayName;
  }

  if (obj.examDate !== undefined) {
    const cleaned = String(obj.examDate ?? "").trim();
    if (!cleaned) {
      delete next.examDate;
    } else if (isValidYmdDate(cleaned)) {
      next.examDate = cleaned;
    }
  }

  if (obj.targetScore !== undefined) {
    const score = clampSatScore(obj.targetScore);
    if (score !== undefined) next.targetScore = score;
    else delete next.targetScore;
  }

  if (obj.baselineScore !== undefined) {
    const score = clampSatScore(obj.baselineScore);
    if (score !== undefined) next.baselineScore = score;
    else delete next.baselineScore;
  }

  if (obj.timezone !== undefined) {
    const cleaned = String(obj.timezone ?? "")
      .trim()
      .replace(/[^A-Za-z0-9_/+:-]/g, "")
      .slice(0, 64);
    if (cleaned) next.timezone = cleaned;
    else delete next.timezone;
  }

  if (obj.showCaseStudy !== undefined) {
    next.showCaseStudy = Boolean(obj.showCaseStudy);
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

function normalizeUserSettings(raw: unknown): UserSettings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const studentProfile = sanitizeStudentProfile(obj.studentProfile);
  return {
    fsrsRetention: clampRetention(Number(obj.fsrsRetention ?? 0.9)),
    autoFsrsOnNext: typeof obj.autoFsrsOnNext === "boolean" ? obj.autoFsrsOnNext : true,
    ...(studentProfile ? { studentProfile } : {}),
    analyticsConsent: typeof obj.analyticsConsent === "boolean" ? obj.analyticsConsent : false,
  };
}

function defaultUserProgress(): UserProgress {
  return {
    attempts: [],
    markedIds: [],
    vocabProgress: {},
    mockHistory: [],
    dailyLog: {},
    streak: {
      current: 0,
      longest: 0,
      lastDate: null,
    },
    importedQuestions: [],
    missJournal: [],
    reviewLogs: [],
    processedEventIds: [],
    questionToolsState: {},
    settings: defaultUserSettings(),
  };
}

function safeReadJson<T>(filePath: string, fallback: T): T {
  try {
    if (!existsSync(filePath)) return fallback;
    const raw = readFileSync(filePath, "utf-8").trim();
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed as T;
  } catch {
    return fallback;
  }
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function writeRollingDailyBackup(serializedJson: string): void {
  try {
    ensureDir(BACKUPS_DIR);
    const ymd = todayLocalYmd();
    const backupPath = path.join(BACKUPS_DIR, `user_progress_${ymd}.json`);
    const tmpBackupPath = `${backupPath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpBackupPath, serializedJson, "utf-8");
    renameSync(tmpBackupPath, backupPath);

    const files = readdirSync(BACKUPS_DIR)
      .filter((name) => /^user_progress_\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort((a, b) => b.localeCompare(a));
    for (const oldFile of files.slice(MAX_DAILY_BACKUPS)) {
      try {
        unlinkSync(path.join(BACKUPS_DIR, oldFile));
      } catch {
        // ignore prune race
      }
    }
  } catch (e) {
    console.error("rolling backup warn:", e);
  }
}

function saveUserProgress(progress: UserProgress, options?: { skipBackup?: boolean }): void {
  ensureDir(DATA_DIR);
  const serialized = JSON.stringify(progress, null, 2) + "\n";
  const tmpPath = `${USER_PROGRESS_PATH}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, serialized, "utf-8");
  renameSync(tmpPath, USER_PROGRESS_PATH);
  invalidateServerReadCaches();
  if (!options?.skipBackup) {
    writeRollingDailyBackup(serialized);
  }
  try {
    runSyncStudyCoachDb();
  } catch (e) {
    console.error("syncStudyCoachDb warn:", e);
  }
  invalidateServerReadCaches();
}

function normalizeUserProgress(raw: Record<string, unknown>): UserProgress {
  const def = defaultUserProgress();
  const rawStreak =
    raw.streak && typeof raw.streak === "object"
      ? (raw.streak as Record<string, unknown>)
      : null;
  return {
    ...raw,
    attempts: Array.isArray(raw.attempts) ? (raw.attempts as UserProgress["attempts"]) : def.attempts,
    markedIds: Array.isArray(raw.markedIds) ? (raw.markedIds as string[]) : def.markedIds,
    vocabProgress:
      raw.vocabProgress && typeof raw.vocabProgress === "object"
        ? (raw.vocabProgress as UserProgress["vocabProgress"])
        : def.vocabProgress,
    mockHistory: Array.isArray(raw.mockHistory)
      ? (raw.mockHistory as MockHistoryEntry[])
      : def.mockHistory,
    dailyLog:
      raw.dailyLog && typeof raw.dailyLog === "object"
        ? (raw.dailyLog as Record<string, DailyLogEntry>)
        : def.dailyLog,
    streak: rawStreak
      ? {
          current: Number(rawStreak.current) || 0,
          longest: Number(rawStreak.longest) || 0,
          lastDate: typeof rawStreak.lastDate === "string" ? rawStreak.lastDate : null,
        }
      : def.streak,
    importedQuestions: Array.isArray(raw.importedQuestions)
      ? (raw.importedQuestions as QuestionItem[])
      : def.importedQuestions,
    missJournal: Array.isArray(raw.missJournal)
      ? (raw.missJournal as MissJournalEntry[])
      : def.missJournal,
    reviewLogs: Array.isArray(raw.reviewLogs)
      ? (raw.reviewLogs as FsrsReviewLogEntry[])
      : def.reviewLogs,
    processedEventIds: Array.isArray(raw.processedEventIds)
      ? (raw.processedEventIds as unknown[])
          .map((id) => String(id ?? "").trim())
          .filter(Boolean)
          .slice(-MAX_PROCESSED_EVENT_IDS)
      : def.processedEventIds,
    questionToolsState:
      raw.questionToolsState && typeof raw.questionToolsState === "object"
        ? (raw.questionToolsState as Record<string, QuestionToolState>)
        : def.questionToolsState,
    settings: normalizeUserSettings(raw.settings),
  };
}

function loadUserProgress(): UserProgress {
  const raw = safeReadJson<Record<string, unknown>>(USER_PROGRESS_PATH, {});
  return normalizeUserProgress(raw && typeof raw === "object" ? raw : {});
}

function loadExamDayTips() {
  const fallback = {
    categories: [],
    youtube_resources: [],
    exam_day_packlist: [],
  };
  const raw = safeReadJson<Record<string, unknown> | null>(EXAM_DAY_TIPS_PATH, null);
  if (!raw || typeof raw !== "object") {
    return fallback;
  }
  return {
    ...raw,
    categories: Array.isArray(raw.categories) ? raw.categories : [],
    youtube_resources: Array.isArray(raw.youtube_resources) ? raw.youtube_resources : [],
    exam_day_packlist: Array.isArray(raw.exam_day_packlist) ? raw.exam_day_packlist : [],
  };
}

function loadBaselineState(): BaselineState {
  const raw = safeReadJson<Partial<BaselineState>>(BASELINE_STATE_PATH, {});
  if (!raw || !raw.candidate_baseline || !Array.isArray(raw.daily_plan) || raw.daily_plan.length === 0) {
    return DEFAULT_BASELINE_STATE;
  }
  return {
    candidate_baseline: raw.candidate_baseline,
    target_score: Number(raw.target_score) || DEFAULT_BASELINE_STATE.target_score,
    exam_date: raw.exam_date || DEFAULT_BASELINE_STATE.exam_date,
    daily_plan: raw.daily_plan,
  };
}

const jsonArrayCache = new Map<string, { mtimeMs: number; size: number; items: unknown[] }>();

function loadCachedJsonArray<T>(filePath: string): { exists: boolean; items: T[] } {
  try {
    if (!existsSync(filePath)) {
      jsonArrayCache.delete(filePath);
      return { exists: false, items: [] };
    }
    const stat = statSync(filePath);
    const cached = jsonArrayCache.get(filePath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return { exists: true, items: cached.items as T[] };
    }
    const raw = readFileSync(filePath, "utf-8").trim();
    if (!raw) {
      jsonArrayCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, items: [] });
      return { exists: true, items: [] };
    }
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : [];
    jsonArrayCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, items });
    return { exists: true, items: items as T[] };
  } catch {
    return { exists: false, items: [] };
  }
}

function loadStarterBank(): QuestionItem[] {
  return loadCachedJsonArray<QuestionItem>(STARTER_BANK_PATH).items;
}

function loadOfficialCbBankStats(): {
  hasOfficialBank: boolean;
  safeItems: QuestionItem[];
  quarantinedSpoilerCount: number;
} {
  const { exists, items } = loadCachedJsonArray<QuestionItem>(OFFICIAL_CB_BANK_PATH);
  if (!exists || items.length === 0) {
    return { hasOfficialBank: false, safeItems: [], quarantinedSpoilerCount: 0 };
  }
  const safeItems: QuestionItem[] = [];
  let quarantinedSpoilerCount = 0;
  for (const q of items) {
    if (!q || !q.id) continue;
    if (q.spoiler_safe === false) {
      quarantinedSpoilerCount += 1;
      continue;
    }
    safeItems.push(q);
  }
  return { hasOfficialBank: true, safeItems, quarantinedSpoilerCount };
}

function loadCalibratedClones(): QuestionItem[] {
  const { exists, items } = loadCachedJsonArray<QuestionItem>(CALIBRATED_CLONES_PATH);
  if (!exists || items.length === 0) return [];
  return items.filter((q) => q && q.id && q.spoiler_safe !== false);
}

function loadVocabBank(): VocabItem[] {
  const raw = safeReadJson<unknown>(VOCAB_BANK_PATH, []);
  return Array.isArray(raw) ? (raw as VocabItem[]) : [];
}

function buildSkillsByDomain(questions: QuestionItem[]): Record<string, string[]> {
  const map = new Map<string, Set<string>>();
  for (const d of ALL_DOMAINS) {
    map.set(d, new Set());
  }
  for (const q of questions) {
    if (!q || !q.domain || !q.skill) continue;
    const skill = String(q.skill).trim();
    if (!skill) continue;
    if (!map.has(q.domain)) map.set(q.domain, new Set());
    map.get(q.domain)!.add(skill);
  }
  const out: Record<string, string[]> = {};
  for (const [domain, set] of map.entries()) {
    out[domain] = Array.from(set).sort((a, b) => a.localeCompare(b));
  }
  return out;
}

interface PoolSnapshot {
  questions: QuestionItem[];
  officialCbCount: number;
  quarantinedSpoilerCount: number;
  calibratedCloneCount: number;
  starterCount: number;
  skillsByDomain: Record<string, string[]>;
}

function getPoolSnapshot(progress: UserProgress): PoolSnapshot {
  const officialStats = loadOfficialCbBankStats();
  const clones = loadCalibratedClones();
  const starter = officialStats.hasOfficialBank ? [] : loadStarterBank();
  const richFixtures = loadRichMediaFixtures();

  const byId = new Map<string, QuestionItem>();
  const primary = officialStats.hasOfficialBank ? officialStats.safeItems : starter;
  for (const q of primary) {
    if (q && q.id && q.spoiler_safe !== false) {
      byId.set(q.id, q);
    }
  }
  for (const q of clones) {
    if (q && q.id && q.spoiler_safe !== false) {
      byId.set(q.id, q);
    }
  }
  for (const q of richFixtures) {
    if (q && q.id && q.spoiler_safe !== false) {
      byId.set(q.id, q);
    }
  }
  for (const q of progress.importedQuestions) {
    if (q && q.id && q.spoiler_safe !== false) {
      byId.set(q.id, q);
    }
  }

  const questions = Array.from(byId.values());
  return {
    questions,
    officialCbCount: officialStats.safeItems.length,
    quarantinedSpoilerCount: officialStats.quarantinedSpoilerCount,
    calibratedCloneCount: clones.length,
    starterCount: starter.length,
    skillsByDomain: buildSkillsByDomain(questions),
  };
}

function getMergedQuestions(progress: UserProgress): QuestionItem[] {
  return getPoolSnapshot(progress).questions;
}

function computeAdaptiveAnalytics(
  progress: UserProgress,
  baseline: BaselineState,
  extraQuestions?: ReadonlyArray<QuestionItem>
) {
  const diffByQid = new Map<string, Difficulty>();
  const addItems = (list: ReadonlyArray<QuestionItem> | undefined) => {
    for (const q of list ?? []) {
      if (q?.id && (q.difficulty === "easy" || q.difficulty === "medium" || q.difficulty === "hard")) {
        diffByQid.set(q.id, q.difficulty);
      }
    }
  };
  addItems(loadPractice4MissedBank());
  addItems(loadPractice5MissedBank());
  addItems(loadPractice6MissedBank());
  addItems(extraQuestions ?? getMergedQuestions(progress));

  const enrichedAttempts: AttemptRecord[] = (progress.attempts ?? []).map((att) => {
    const rawDiff = (att as AttemptRecord).difficulty ?? diffByQid.get(String(att.questionId ?? ""));
    const difficulty: Difficulty | undefined =
      rawDiff === "easy" || rawDiff === "medium" || rawDiff === "hard" ? rawDiff : undefined;
    return {
      ...att,
      ...(difficulty ? { difficulty } : {}),
    };
  });

  return predictTotalFromDomainStats(enrichedAttempts, baseline, progress.mockHistory);
}

function todayLocalYmd(): string {
  // Use Asia/Kuala_Lumpur (+08:00) date to match candidate study schedule
  const now = new Date(Date.now() + 8 * 3600_000);
  return now.toISOString().slice(0, 10);
}

function refreshMeaningfulStreak(progress: UserProgress, today: string = todayLocalYmd()): void {
  const m = computeMeaningfulStreak(progress.attempts, progress.reviewLogs, today);
  progress.streak = {
    current: m.current,
    longest: m.longest,
    lastDate: m.lastDate,
  };
}

function extractIdempotencyKey(req: Request | null, body: Record<string, unknown>): string {
  const headerKey = req ? req.headers.get("X-Idempotency-Key") : null;
  const raw = headerKey ?? body.clientEventId ?? body.idempotencyKey ?? "";
  return String(raw).trim();
}

function hasProcessedEvent(progress: UserProgress, key: string): boolean {
  if (!key) return false;
  return progress.processedEventIds.includes(key);
}

function recordProcessedEvent(progress: UserProgress, key: string): void {
  if (!key) return;
  if (!progress.processedEventIds.includes(key)) {
    progress.processedEventIds.push(key);
    if (progress.processedEventIds.length > MAX_PROCESSED_EVENT_IDS) {
      progress.processedEventIds = progress.processedEventIds.slice(-MAX_PROCESSED_EVENT_IDS);
    }
  }
}

function normalizeImportedQuestion(raw: Record<string, unknown>, idx: number): QuestionItem | null {
  const prompt = String(raw.prompt ?? "").trim();
  const answer = String(raw.answer ?? "").trim();
  if (!prompt || !answer) return null;

  const section: Section = raw.section === "Math" ? "Math" : "RW";
  const fallbackDomain = section === "RW" ? "Standard English Conventions" : "Algebra";
  const domainRaw = String(raw.domain ?? fallbackDomain).trim();
  const domain = (ALL_DOMAINS as readonly string[]).includes(domainRaw) ? domainRaw : fallbackDomain;

  const choices = Array.isArray(raw.choices) ? raw.choices.map((c) => String(c)) : [];
  const type: "mcq" | "spr" =
    raw.type === "spr" || (section === "Math" && choices.length === 0) ? "spr" : "mcq";

  const diffRaw = String(raw.difficulty ?? "medium").toLowerCase();
  const difficulty: "easy" | "medium" | "hard" =
    diffRaw === "easy" || diffRaw === "hard" ? diffRaw : "medium";

  const id =
    String(raw.id ?? "").trim() ||
    `IMP-${section}-${Date.now().toString(36).toUpperCase()}-${String(idx + 1).padStart(3, "0")}`;

  return {
    id,
    section,
    domain,
    skill: String(raw.skill ?? "Imported Practice"),
    difficulty,
    challenge: Boolean(raw.challenge),
    module_eligible: Array.isArray(raw.module_eligible)
      ? raw.module_eligible.map((n) => Number(n)).filter((n) => n === 1 || n === 2)
      : [1, 2],
    passage: String(raw.passage ?? ""),
    prompt,
    type,
    choices: type === "mcq" ? choices.slice(0, 4) : [],
    answer,
    accepted_answers: Array.isArray(raw.accepted_answers)
      ? raw.accepted_answers.map((a) => String(a))
      : undefined,
    explanation: String(raw.explanation ?? "Imported question — review solution step by step."),
    desmos_recipe: raw.desmos_recipe ? String(raw.desmos_recipe) : null,
    trap_note: String(raw.trap_note ?? "Check question stem carefully before selecting."),
    target_sec: Number(raw.target_sec) > 0 ? Number(raw.target_sec) : section === "RW" ? 71 : 95,
    source: String(raw.source ?? "imported"),
  };
}

function loadPractice4MissedBank(): QuestionItem[] {
  return loadCachedJsonArray<QuestionItem>(PRACTICE4_MISSED_BANK_PATH).items;
}

function loadPractice5MissedBank(): QuestionItem[] {
  return loadCachedJsonArray<QuestionItem>(PRACTICE5_MISSED_BANK_PATH).items;
}

function loadPractice6MissedBank(): QuestionItem[] {
  return loadCachedJsonArray<QuestionItem>(PRACTICE6_MISSED_BANK_PATH).items;
}

let richMediaFixtureCache: { mtimeMs: number; size: number; items: QuestionItem[] } | null = null;

function loadRichMediaFixtures(): QuestionItem[] {
  try {
    if (!existsSync(RICH_MEDIA_FIXTURE_PATH)) {
      richMediaFixtureCache = null;
      return [];
    }
    const stat = statSync(RICH_MEDIA_FIXTURE_PATH);
    if (
      richMediaFixtureCache &&
      richMediaFixtureCache.mtimeMs === stat.mtimeMs &&
      richMediaFixtureCache.size === stat.size
    ) {
      return richMediaFixtureCache.items;
    }
    const parsed = JSON.parse(readFileSync(RICH_MEDIA_FIXTURE_PATH, "utf8"));
    let items: QuestionItem[] = [];
    if (Array.isArray(parsed)) {
      items = parsed.filter((q) => q && q.id) as QuestionItem[];
    } else if (parsed && typeof parsed === "object" && (parsed as QuestionItem).id) {
      items = [parsed as QuestionItem];
    }
    richMediaFixtureCache = { mtimeMs: stat.mtimeMs, size: stat.size, items };
    return items;
  } catch {
    return [];
  }
}

function findQuestionAnywhere(progress: UserProgress, questionId: string): QuestionItem | undefined {
  const pool = getMergedQuestions(progress);
  const pt4 = loadPractice4MissedBank();
  const pt5 = loadPractice5MissedBank();
  const pt6 = loadPractice6MissedBank();
  const rich = loadRichMediaFixtures();
  return (
    pool.find((q) => q.id === questionId || (q.cb_qid && q.cb_qid === questionId)) ||
    pt4.find((q) => q.id === questionId || (q.cb_qid && q.cb_qid === questionId)) ||
    pt5.find((q) => q.id === questionId || (q.cb_qid && q.cb_qid === questionId)) ||
    pt6.find((q) => q.id === questionId || (q.cb_qid && q.cb_qid === questionId)) ||
    rich.find((q) => q.id === questionId || (q.cb_qid && q.cb_qid === questionId))
  );
}

function enrichMissEntriesNonDestructive(
  entries: MissJournalEntry[]
): Array<MissJournalEntry & { inferredRootCause?: MissRootCause }> {
  return entries.map((e) => (e.rootCause ? e : { ...e, inferredRootCause: inferRootCause(e) }));
}

function getLatestCoachSnapshot(): CoachSnapshot {
  const existing = safeReadJson<CoachSnapshot | null>(COACH_SNAPSHOT_PATH, null);
  if (existing && existing.readiness && Array.isArray(existing.all_skills)) {
    return existing;
  }
  return runSyncStudyCoachDb();
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  mtime: string;
}

function listBackups(): BackupFileInfo[] {
  if (!existsSync(BACKUPS_DIR)) return [];
  const entries: Array<BackupFileInfo & { _mtimeMs: number }> = [];
  for (const name of readdirSync(BACKUPS_DIR)) {
    if (!name.endsWith(".json")) continue;
    const full = path.join(BACKUPS_DIR, name);
    try {
      const st = statSync(full);
      if (!st.isFile()) continue;
      entries.push({
        filename: name,
        sizeBytes: st.size,
        mtime: st.mtime.toISOString(),
        _mtimeMs: st.mtimeMs,
      });
    } catch {
      // ignore stat race
    }
  }
  entries.sort((a, b) => b._mtimeMs - a._mtimeMs || b.filename.localeCompare(a.filename));
  return entries.map(({ filename, sizeBytes, mtime }) => ({ filename, sizeBytes, mtime }));
}

function getDbStats() {
  if (!existsSync(DB_PATH)) {
    runSyncStudyCoachDb();
  }
  const snapshot = getLatestCoachSnapshot();
  const progress = loadUserProgress();
  const dbSizeBytes = existsSync(DB_PATH) ? statSync(DB_PATH).size : 0;
  let journalMode = "unknown";
  let quickCheckOk = false;
  const tables = {
    attempts_enriched: 0,
    daily_summaries: 0,
    skill_mastery: 0,
    vocab_status: 0,
    miss_journal_log: 0,
    fsrs_review_logs: 0,
  };

  if (existsSync(DB_PATH)) {
    const db = new Database(DB_PATH, { readonly: true });
    try {
      const jm = db.query("PRAGMA journal_mode").get() as { journal_mode?: string } | null;
      journalMode = String(jm?.journal_mode ?? "unknown");
      const qc = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
      quickCheckOk = String(qc?.quick_check ?? "").toLowerCase() === "ok";
      tables.attempts_enriched = (
        db.query("SELECT COUNT(*) AS c FROM attempts_enriched").get() as { c: number }
      ).c;
      tables.daily_summaries = (
        db.query("SELECT COUNT(*) AS c FROM daily_summaries").get() as { c: number }
      ).c;
      tables.skill_mastery = (
        db.query("SELECT COUNT(*) AS c FROM skill_mastery").get() as { c: number }
      ).c;
      tables.vocab_status = (
        db.query("SELECT COUNT(*) AS c FROM vocab_status").get() as { c: number }
      ).c;
      tables.miss_journal_log = (
        db.query("SELECT COUNT(*) AS c FROM miss_journal_log").get() as { c: number }
      ).c;
      try {
        tables.fsrs_review_logs = (
          db.query("SELECT COUNT(*) AS c FROM fsrs_review_logs").get() as { c: number }
        ).c;
      } catch {
        tables.fsrs_review_logs = 0;
      }
    } finally {
      db.close();
    }
  }

  const backups = listBackups();
  const parityOk = quickCheckOk && tables.attempts_enriched === progress.attempts.length;

  return {
    journalMode,
    dbSizeBytes,
    tables,
    quick_check_ok: quickCheckOk,
    parity_ok: parityOk,
    backups,
    backupCount: backups.length,
    latestBackup: backups[0]?.filename ?? null,
    lastSyncedAt: snapshot.generated_at,
    readiness: snapshot.readiness,
  };
}

function buildBootstrapPayload() {
  const progress = loadUserProgress();
  const baseline = loadBaselineState();
  const pool = getPoolSnapshot(progress);
  const vocab = loadVocabBank();
  const examDayTips = loadExamDayTips();
  const practice4Bank = loadPractice4MissedBank();
  const practice5Bank = loadPractice5MissedBank();
  const practice6Bank = loadPractice6MissedBank();
  const richMediaFixture = loadRichMediaFixtures();
  const analytics = computeAdaptiveAnalytics(progress, baseline, pool.questions);
  const dynamicSchedule = rebalanceSchedule(baseline.daily_plan, analytics.domain_mastery, baseline.exam_date);
  const enrichedMissJournal = enrichMissEntriesNonDestructive(progress.missJournal);
  const coldResolveQueue = getColdResolveQueue(enrichedMissJournal);
  const coachSnapshot = runSyncStudyCoachDb();
  return {
    questions: pool.questions,
    practice4Bank,
    practice5Bank,
    practice5MissedCount: practice5Bank.length,
    practice6Bank,
    practice6MissedCount: practice6Bank.length,
    richMediaFixture,
    vocab,
    baseline,
    userProgress: progress,
    questionToolsState: progress.questionToolsState,
    reviewLogs: progress.reviewLogs,
    analytics,
    coachSnapshot,
    dynamicSchedule,
    officialCbCount: pool.officialCbCount,
    quarantinedSpoilerCount: pool.quarantinedSpoilerCount,
    calibratedCloneCount: pool.calibratedCloneCount,
    skillsByDomain: pool.skillsByDomain,
    examDayTips,
    missJournal: enrichedMissJournal,
    coldResolveQueue,
  };
}

const inFlightRenders = new Map<string, Promise<{ ok: boolean; status?: number; error?: string }>>();

async function renderCbQuestionPng(qid: string, part: "question" | "rationale"): Promise<Response> {
  const cachePath = path.join(RENDER_CACHE_DIR, `${qid}_${part}.png`);
  if (existsSync(cachePath)) {
    try {
      if (statSync(cachePath).size > 0) {
        return new Response(Bun.file(cachePath), {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }
    } catch {
      // fall through and re-render
    }
  }

  const key = `${qid}_${part}`;
  let pending = inFlightRenders.get(key);
  if (!pending) {
    pending = (async () => {
      ensureDir(RENDER_CACHE_DIR);
      if (!existsSync(RENDER_SCRIPT)) {
        return { ok: false, status: 500, error: "scripts/render_cb_question.py not found on disk" };
      }
      const proc = Bun.spawn(
        ["python3", RENDER_SCRIPT, "--qid", qid, "--part", part, "--out", cachePath],
        { stdout: "pipe", stderr: "pipe" }
      );
      const stderr = await new Response(proc.stderr).text();
      const exitCode = await proc.exited;
      if (exitCode !== 0 || !existsSync(cachePath) || statSync(cachePath).size === 0) {
        console.error(`render_cb_question.py failed (${exitCode}): ${stderr.slice(0, 500)}`);
        return {
          ok: false,
          status: 404,
          error: "Question render unavailable",
        };
      }
      return { ok: true };
    })().finally(() => {
      inFlightRenders.delete(key);
    });
    inFlightRenders.set(key, pending);
  }

  const result = await pending;
  if (!result.ok) {
    return jsonResponse({ ok: false, error: result.error || "Render failed" }, result.status || 500);
  }

  return new Response(Bun.file(cachePath), {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400",
    },
  });
}

const textEncoder = new TextEncoder();

const COMPRESSIBLE_STATIC_EXTS = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".svg",
  ".txt",
  ".xml",
  ".csv",
  ".md",
]);

const BOOTSTRAP_FINGERPRINT_PATHS = [
  USER_PROGRESS_PATH,
  BASELINE_STATE_PATH,
  STARTER_BANK_PATH,
  OFFICIAL_CB_BANK_PATH,
  CALIBRATED_CLONES_PATH,
  PRACTICE4_MISSED_BANK_PATH,
  PRACTICE5_MISSED_BANK_PATH,
  PRACTICE6_MISSED_BANK_PATH,
  RICH_MEDIA_FIXTURE_PATH,
  VOCAB_BANK_PATH,
  EXAM_DAY_TIPS_PATH,
];

const FACETS_FINGERPRINT_PATHS = [
  USER_PROGRESS_PATH,
  STARTER_BANK_PATH,
  OFFICIAL_CB_BANK_PATH,
  CALIBRATED_CLONES_PATH,
  PRACTICE5_MISSED_BANK_PATH,
  PRACTICE6_MISSED_BANK_PATH,
  RICH_MEDIA_FIXTURE_PATH,
];

const COACH_SNAPSHOT_FINGERPRINT_PATHS = [
  USER_PROGRESS_PATH,
  BASELINE_STATE_PATH,
  DB_PATH,
  COACH_SNAPSHOT_PATH,
];

interface CachedPayloadEntry {
  fingerprint: string;
  rawJson: string;
  rawBytes: Uint8Array;
  gzipped: Uint8Array | null;
  etag: string;
}

interface CachedBootstrapEntry extends CachedPayloadEntry {
  payload: ReturnType<typeof buildBootstrapPayload>;
}

interface StaticAssetCacheEntry {
  mtimeMs: number;
  size: number;
  contentType: string;
  rawBytes: Uint8Array;
  gzippedBytes: Uint8Array | null;
  etag: string;
  compressible: boolean;
}

const perfMetrics = {
  bootstrapCacheHits: 0,
  bootstrapCacheMisses: 0,
  facetsCacheHits: 0,
  facetsCacheMisses: 0,
  lastBootstrapBuildMs: 0,
  rawBootstrapBytes: 0,
  gzipBootstrapBytes: 0,
  staticEtag304Hits: 0,
  apiEtag304Hits: 0,
};

let readCacheEpoch = 0;
let bootstrapCache: CachedBootstrapEntry | null = null;
const facetsCache = new Map<string, CachedPayloadEntry>();
let coachSnapshotCache: CachedPayloadEntry | null = null;
const staticAssetCache = new Map<string, StaticAssetCacheEntry>();

function invalidateServerReadCaches(): void {
  readCacheEpoch += 1;
  bootstrapCache = null;
  facetsCache.clear();
  coachSnapshotCache = null;
  richMediaFixtureCache = null;
}

function getFilesFingerprint(filePaths: string[]): string {
  const parts: string[] = [];
  for (const filePath of filePaths) {
    try {
      if (!existsSync(filePath)) {
        parts.push("missing");
        continue;
      }
      const st = statSync(filePath);
      parts.push(`${st.mtimeMs}:${st.size}`);
    } catch {
      parts.push("err");
    }
  }
  return `${readCacheEpoch}|${parts.join("|")}`;
}

function computeStrongEtag(data: string | Uint8Array): string {
  const hasher = new Bun.CryptoHasher("sha1");
  hasher.update(data);
  return `"${hasher.digest("hex")}"`;
}

function isIfNoneMatchHit(req: Request, etag: string): boolean {
  const raw = req.headers.get("if-none-match");
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed === "*") return true;
  const normalizedTarget = etag.replace(/^W\//i, "").trim();
  for (const part of trimmed.split(",")) {
    const tag = part.trim().replace(/^W\//i, "").trim();
    if (!tag) continue;
    if (tag === "*" || tag === normalizedTarget) {
      return true;
    }
  }
  return false;
}

function clientAcceptsGzip(req: Request): boolean {
  const ae = req.headers.get("accept-encoding");
  if (!ae) return false;
  const lower = ae.toLowerCase();
  if (!lower.includes("gzip")) return false;
  return !/\bgzip\s*;\s*q=0(?:\.0+)?\b/i.test(lower);
}

interface OptimizedResponseOptions {
  etagSeed?: string | Uint8Array;
  precompressedGzip?: Uint8Array | null;
  precomputedEtag?: string;
  allowGzip?: boolean;
  metricKind?: "api" | "static";
}

function sendOptimizedResponse(
  req: Request,
  bodyData: string | Uint8Array,
  contentType: string,
  cacheControl: string,
  etagSeedOrOptions?: string | Uint8Array | OptimizedResponseOptions
): Response {
  const opts: OptimizedResponseOptions =
    etagSeedOrOptions !== undefined &&
    typeof etagSeedOrOptions === "object" &&
    !(etagSeedOrOptions instanceof Uint8Array)
      ? etagSeedOrOptions
      : { etagSeed: etagSeedOrOptions as string | Uint8Array | undefined };

  const etag =
    opts.precomputedEtag ?? computeStrongEtag(opts.etagSeed ?? bodyData);

  if (isIfNoneMatchHit(req, etag)) {
    if (opts.metricKind === "static") {
      perfMetrics.staticEtag304Hits += 1;
    } else if (opts.metricKind === "api") {
      perfMetrics.apiEtag304Hits += 1;
    }
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": cacheControl,
        Vary: "Accept-Encoding",
      },
    });
  }

  const allowGzip = opts.allowGzip !== false;
  const bodyBytes = typeof bodyData === "string" ? textEncoder.encode(bodyData) : bodyData;
  if (allowGzip && bodyBytes.byteLength >= 1024 && clientAcceptsGzip(req)) {
    const gzipped = opts.precompressedGzip ?? Bun.gzipSync(bodyBytes);
    return new Response(gzipped as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Encoding": "gzip",
        Vary: "Accept-Encoding",
        ETag: etag,
        "Cache-Control": cacheControl,
      },
    });
  }

  return new Response(bodyBytes as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      Vary: "Accept-Encoding",
      ETag: etag,
      "Cache-Control": cacheControl,
    },
  });
}

function cachedJsonResponse(
  req: Request,
  rawJsonStr: string,
  gzippedBytes: Uint8Array | null,
  etag: string,
  cacheControl = "private, max-age=0, must-revalidate"
): Response {
  if (isIfNoneMatchHit(req, etag)) {
    perfMetrics.apiEtag304Hits += 1;
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": cacheControl,
        Vary: "Accept-Encoding",
      },
    });
  }

  if (gzippedBytes && clientAcceptsGzip(req)) {
    return new Response(gzippedBytes as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Encoding": "gzip",
        Vary: "Accept-Encoding",
        ETag: etag,
        "Cache-Control": cacheControl,
      },
    });
  }

  return new Response(rawJsonStr, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Vary: "Accept-Encoding",
      ETag: etag,
      "Cache-Control": cacheControl,
    },
  });
}

function getCachedBootstrapEntry(): CachedBootstrapEntry {
  const fingerprint = getFilesFingerprint(BOOTSTRAP_FINGERPRINT_PATHS);
  if (bootstrapCache && bootstrapCache.fingerprint === fingerprint) {
    perfMetrics.bootstrapCacheHits += 1;
    return bootstrapCache;
  }

  perfMetrics.bootstrapCacheMisses += 1;
  const t0 = performance.now();
  const payload = buildBootstrapPayload();
  const rawJson = JSON.stringify(payload);
  const rawBytes = textEncoder.encode(rawJson);
  const gzipped = rawBytes.byteLength >= 1024 ? new Uint8Array(Bun.gzipSync(rawBytes)) : null;
  const etag = computeStrongEtag(rawBytes);
  const buildMs = Number((performance.now() - t0).toFixed(2));

  perfMetrics.lastBootstrapBuildMs = buildMs;
  perfMetrics.rawBootstrapBytes = rawBytes.byteLength;
  perfMetrics.gzipBootstrapBytes = gzipped ? gzipped.byteLength : rawBytes.byteLength;

  bootstrapCache = {
    fingerprint,
    payload,
    rawJson,
    rawBytes,
    gzipped,
    etag,
  };
  return bootstrapCache;
}

function buildFacetsPayload(includePt5: boolean, includePt6: boolean) {
  const progress = loadUserProgress();
  const pool = getPoolSnapshot(progress);
  const pt5 = includePt5 ? loadPractice5MissedBank() : [];
  const pt6 = includePt6 ? loadPractice6MissedBank() : [];
  const bank = [...pool.questions, ...pt5, ...pt6];
  const summary = summarizeFacetCoverage(bank);

  const subjects = new Set<string>();
  const topics = new Set<string>();
  const cognitiveLevels = new Set<string>();
  const questionTypes = new Set<string>();
  const difficulties = new Set<number>();
  const sources = new Set<string>();
  const prerequisites = new Set<string>();
  for (const f of Object.values(summary.facetsIndex)) {
    subjects.add(f.subject);
    if (f.topic) topics.add(f.topic);
    cognitiveLevels.add(f.cognitive_level);
    questionTypes.add(f.question_type);
    difficulties.add(f.difficulty_1_5);
    if (f.source) sources.add(f.source);
    for (const pc of f.prerequisite_concepts || []) {
      if (pc) prerequisites.add(pc);
    }
  }

  return {
    ok: true,
    ...summary,
    options: {
      subjects: Array.from(subjects).sort(),
      topics: Array.from(topics).sort((a, b) => a.localeCompare(b)),
      cognitiveLevels: ["remember", "understand", "apply", "analyze", "evaluate"].filter((c) =>
        cognitiveLevels.has(c)
      ),
      questionTypes: Array.from(questionTypes).sort(),
      difficulties: Array.from(difficulties).sort((a, b) => a - b),
      sources: Array.from(sources).sort(),
      prerequisites: Array.from(prerequisites).sort((a, b) => a.localeCompare(b)),
      timeBuckets: ["fast_<30s", "normal_30_60s", "slow_60_95s", "sink_>95s"],
    },
  };
}

function getCachedFacetsEntry(includePt5: boolean, includePt6: boolean): CachedPayloadEntry {
  const cacheKey = `${includePt5 ? "1" : "0"}:${includePt6 ? "1" : "0"}`;
  const fingerprint = getFilesFingerprint(FACETS_FINGERPRINT_PATHS);
  const existing = facetsCache.get(cacheKey);
  if (existing && existing.fingerprint === fingerprint) {
    perfMetrics.facetsCacheHits += 1;
    return existing;
  }

  perfMetrics.facetsCacheMisses += 1;
  const payload = buildFacetsPayload(includePt5, includePt6);
  const rawJson = JSON.stringify(payload);
  const rawBytes = textEncoder.encode(rawJson);
  const gzipped = rawBytes.byteLength >= 1024 ? new Uint8Array(Bun.gzipSync(rawBytes)) : null;
  const etag = computeStrongEtag(rawBytes);
  const entry: CachedPayloadEntry = {
    fingerprint,
    rawJson,
    rawBytes,
    gzipped,
    etag,
  };
  facetsCache.set(cacheKey, entry);
  return entry;
}

function getCachedCoachSnapshotEntry(): CachedPayloadEntry {
  const fingerprint = getFilesFingerprint(COACH_SNAPSHOT_FINGERPRINT_PATHS);
  if (coachSnapshotCache && coachSnapshotCache.fingerprint === fingerprint) {
    return coachSnapshotCache;
  }

  const snapshot = runSyncStudyCoachDb();
  const postSyncFingerprint = getFilesFingerprint(COACH_SNAPSHOT_FINGERPRINT_PATHS);
  const rawJson = JSON.stringify(snapshot);
  const rawBytes = textEncoder.encode(rawJson);
  const gzipped = rawBytes.byteLength >= 1024 ? new Uint8Array(Bun.gzipSync(rawBytes)) : null;
  const etag = computeStrongEtag(rawBytes);
  coachSnapshotCache = {
    fingerprint: postSyncFingerprint,
    rawJson,
    rawBytes,
    gzipped,
    etag,
  };
  return coachSnapshotCache;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function contentTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
    case ".mjs":
      return "application/javascript; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    case ".woff2":
      return "font/woff2";
    case ".woff":
      return "font/woff";
    case ".ttf":
      return "font/ttf";
    case ".txt":
      return "text/plain; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function renderLegalPageShell(title: string, lead: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — RECALLITHM</title>
  <meta name="description" content="${lead}" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <script src="/theme-init.js"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" />
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <a href="#main-content" class="skip-link">Skip to content</a>
  <header class="app-header" role="banner" style="max-width:780px;margin:20px auto 0;padding:12px 24px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1.25px solid var(--border-strong,#18181B);background:transparent;">
    <div class="brand-lockup" style="display:flex;flex-direction:column;gap:2px;">
      <a href="/" class="brand-title" style="text-decoration:none;color:var(--ink,#18181B);font-weight:700;letter-spacing:-0.01em;">RECALLITHM</a>
      <span class="brand-sub" style="color:var(--ink-muted,#52525B);font-size:0.82rem;">Adaptive SAT prep, free for students</span>
    </div>
    <nav aria-label="Legal navigation" style="display:flex;gap:12px;align-items:center;flex-shrink:0;">
      <a href="/" class="btn btn-outline btn-xs">Back to app</a>
    </nav>
  </header>
  <main id="main-content" class="legal-doc-shell" tabindex="-1" style="max-width:780px;margin:32px auto;padding:24px 28px;background:var(--surface,#FFFDF9);border:1.25px solid var(--border-strong,#18181B);border-radius:2px;line-height:1.65;">
    <h1 style="margin:0 0 8px 0;font-size:1.75rem;line-height:1.2;color:var(--ink,#18181B);">${title}</h1>
    <p style="margin:0 0 24px 0;color:var(--ink-muted,#52525B);font-size:0.95rem;">${lead}</p>
    ${bodyHtml}
  </main>
  <footer class="site-footer" style="max-width:780px;margin:0 auto 48px auto;padding:16px 4px;border-top:1px solid var(--border,rgba(24,24,27,0.22));color:var(--ink-muted,#52525B);font-size:0.85rem;display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;">
    <nav aria-label="Footer links" style="display:flex;gap:16px;flex-wrap:wrap;">
      <a href="/">Workspace</a>
      <a href="/privacy">Privacy Policy</a>
      <a href="/terms">Terms of Use</a>
      <a href="/accessibility">Accessibility</a>
    </nav>
    <span>Independent open-source software. Not affiliated with College Board.</span>
  </footer>
</body>
</html>
`;
}

function renderPrivacyPage(): string {
  return renderLegalPageShell(
    "Privacy Policy",
    "Local-first Digital SAT practice with zero third-party trackers, zero ads, and full student data control.",
    `
    <p><strong>Status note:</strong> This document is a technical privacy architecture summary prepared prior to public launch. It is not formal legal advice and should be reviewed by licensed counsel before commercial or institutional deployment.</p>
    <p><strong>Last updated:</strong> December 27, 2026</p>

    <h2>1. Local-first data storage</h2>
    <p>RECALLITHM stores your study progress, attempts, FSRS-6 review schedules, mistake journal entries, and preferences locally on your device (in browser storage and IndexedDB, or inside your local self-hosted <code>data/user_progress.json</code> and SQLite WAL database). By default, no study records are transmitted to external servers.</p>

    <h2>2. Zero trackers, ads, or data resale</h2>
    <p>We do not run third-party advertising networks, behavioral tracking pixels, cross-site cookies, or session-replay scripts. Student data is never sold, rented, or brokered.</p>

    <h2>3. Consent-gated local diagnostics</h2>
    <p>Optional Core Web Vitals and funnel diagnostics are disabled by default (<code>analyticsConsent: false</code>). If you enable diagnostics in your study profile, events remain strictly in your browser storage (<code>localStorage</code>) and make zero network requests.</p>

    <h2>4. Optional patronage processors</h2>
    <p>RECALLITHM is free forever for students. When optional patronage opens at public launch, voluntary donations will be handled by a third-party hosted checkout processor (such as Open Collective, Stripe, or Ko-fi). RECALLITHM will not collect, process, or store raw payment card numbers.</p>

    <h2>5. Minor safety (COPPA, GDPR-K, and Malaysia PDPA)</h2>
    <p>Because default operation collects no personal information on remote servers, students can practice without creating an account. If optional cloud sync is introduced later, age-appropriate consent gates will apply for users under 13 (US COPPA), ages 13 to 16 (EU/UK GDPR-K, varying by member state), and minors under the Malaysia Personal Data Protection Act 2010 (as amended in 2024).</p>

    <h2>6. Your data rights (export and erasure)</h2>
    <ul>
      <li><strong>Export:</strong> Download a complete JSON archive anytime via <a href="/api/backup/export"><code>/api/backup/export</code></a> or the footer Export button.</li>
      <li><strong>Erasure:</strong> Delete local study history via the footer "Erase local data" control or <code>POST /api/data/reset</code>.</li>
      <li><strong>Correction:</strong> Edit your optional study profile or mistake journal entries directly in the app.</li>
    </ul>

    <h2>7. Contact</h2>
    <p>Privacy questions or data-rights requests: <code>[CONTACT_EMAIL_PLACEHOLDER — replace before public launch]</code>.</p>
    `
  );
}

function renderTermsPage(): string {
  return renderLegalPageShell(
    "Terms of Use",
    "Free-forever access for students, optional voluntary patronage, and open-source software terms.",
    `
    <p><strong>Status note:</strong> This summary reflects open-source project terms before formal entity formation. It is not formal legal advice and should be reviewed by qualified counsel before public launch.</p>
    <p><strong>Last updated:</strong> December 27, 2026</p>

    <h2>1. Free forever for students</h2>
    <p>Core RECALLITHM functionality—practice drills, FSRS-6 scheduling, mistake journaling, adaptive mock routing, and score analytics—is free for students without paywalls, locked tiers, or required accounts.</p>

    <h2>2. Optional patronage guarantee</h2>
    <p>Voluntary donations support hosting and maintenance costs only. Donating does not unlock gated study features, and non-donating students receive the exact same learning tools. Donations are not tax-deductible unless a qualifying nonprofit entity is formally registered and disclosed.</p>

    <h2>3. Open-source license</h2>
    <p>Source code is distributed under the MIT License (see <code>LICENSE</code> in the project repository). Third-party vendored libraries (such as KaTeX) retain their respective open-source licenses.</p>

    <h2>4. Acceptable use</h2>
    <p>Do not attempt to disrupt public hosting, bypass rate limits, upload malicious files, or misrepresent unofficial practice items as official exam materials.</p>

    <h2>5. Bring-your-own-data (BYOD) copyright responsibility</h2>
    <p>Users who import local PDFs or JSON question banks are solely responsible for ensuring they have the legal right to use those materials for personal study. Imported files remain on your local machine and are not redistributed by RECALLITHM.</p>

    <h2>6. College Board non-affiliation notice</h2>
    <p>RECALLITHM is independent open-source software. It is not affiliated with, endorsed by, or sponsored by College Board. SAT and Bluebook are registered trademarks of College Board.</p>

    <h2>7. Disclaimer and liability cap</h2>
    <p>The software is provided "as is" without warranty of any kind, express or implied, including score guarantees. To the maximum extent permitted by applicable law, the maintainers are not liable for indirect, incidental, or consequential damages arising from use of this project. No formal corporate entity is claimed prior to incorporation.</p>

    <h2>8. Contact</h2>
    <p>Terms or copyright notices: <code>[CONTACT_EMAIL_PLACEHOLDER — replace before public launch]</code>.</p>
    `
  );
}

function renderAccessibilityPage(): string {
  return renderLegalPageShell(
    "Accessibility Statement",
    "WCAG 2.1 AA commitment, contrast floor verification, keyboard navigation, and honest gap tracking.",
    `
    <p><strong>Last updated:</strong> December 27, 2026</p>

    <h2>1. Conformance goal</h2>
    <p>RECALLITHM targets WCAG 2.1 Level AA conformance across both light and dark themes. Automated contrast checks and keyboard tests run as part of our benchmark suite.</p>

    <h2>2. Visual contrast and color discipline</h2>
    <p>The Warm Cream Light theme (ground <code>#F5F0E6</code> / card <code>#FFFDF9</code> / ink <code>#18181B</code> / accent <code>#C2410C</code>) and Deep Espresso Dark theme (ground <code>#12100E</code> / card <code>#1D1A17</code> / ink <code>#F5F0E6</code> / accent text <code>#E07A52</code>) are verified for at least 4.5:1 text contrast on primary reading surfaces.</p>

    <h2>3. Keyboard navigation and motion</h2>
    <ul>
      <li>A skip link at the top of each page jumps directly to the main content landmark.</li>
      <li>Visible 2px focus outlines appear on keyboard-focused controls.</li>
      <li>Main workspace tabs use ARIA tablist semantics with Left and Right arrow-key navigation.</li>
      <li>Dialogs support closing via the Escape key and return focus safely.</li>
      <li><code>prefers-reduced-motion: reduce</code> disables transitions and animations.</li>
    </ul>

    <h2>4. Screen-reader structure</h2>
    <p>Pages use semantic landmarks (<code>header</code>, <code>nav</code>, <code>main</code>, <code>footer</code>), labeled form controls, and tabular monospace figures for timers and scores.</p>

    <h2>5. Known gaps</h2>
    <ul>
      <li>Rendered PDF question snapshots and complex math diagrams rely on image-level alt text rather than full MathML DOM descriptions.</li>
      <li>Manual screen-reader verification across NVDA, VoiceOver, and TalkBack is scheduled prior to public v1.0 launch.</li>
    </ul>

    <h2>6. Feedback channel</h2>
    <p>Report accessibility barriers or request alternate formats via <code>[CONTACT_EMAIL_PLACEHOLDER — replace before public launch]</code>.</p>
    `
  );
}

function renderNotFoundPage(): string {
  return renderLegalPageShell(
    "Page not found",
    "The route you requested does not exist on this RECALLITHM instance.",
    `
    <p>Check the address or return to the study workspace.</p>
    <p style="margin-top:20px;display:flex;gap:12px;flex-wrap:wrap;">
      <a href="/" class="btn btn-primary">Return to workspace</a>
      <a href="/privacy" class="btn btn-outline">Privacy Policy</a>
      <a href="/terms" class="btn btn-outline">Terms of Use</a>
    </p>
    `
  );
}

function serveStatic(req: Request, pathname: string): Response {
  const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolved = path.resolve(PUBLIC_DIR, relPath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, "index.html")) {
    return new Response("Forbidden", { status: 403 });
  }
  if (!existsSync(resolved)) {
    return new Response(renderNotFoundPage(), {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  let st;
  try {
    st = statSync(resolved);
    if (!st.isFile()) {
      return new Response(renderNotFoundPage(), {
        status: 404,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
  } catch {
    return new Response(renderNotFoundPage(), {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  let entry = staticAssetCache.get(resolved);
  if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
    const rawBytes = new Uint8Array(readFileSync(resolved));
    const ext = path.extname(resolved).toLowerCase();
    const compressible = COMPRESSIBLE_STATIC_EXTS.has(ext);
    const etag = computeStrongEtag(rawBytes);
    const gzippedBytes =
      compressible && rawBytes.byteLength >= 1024 ? new Uint8Array(Bun.gzipSync(rawBytes)) : null;
    entry = {
      mtimeMs: st.mtimeMs,
      size: st.size,
      contentType: contentTypeForPath(resolved),
      rawBytes,
      gzippedBytes,
      etag,
      compressible,
    };
    staticAssetCache.set(resolved, entry);
  }

  const cacheControl = pathname.startsWith("/vendor/katex/")
    ? "public, max-age=31536000, immutable"
    : "public, max-age=0, must-revalidate";

  return sendOptimizedResponse(
    req,
    entry.rawBytes,
    entry.contentType,
    cacheControl,
    {
      precompressedGzip: entry.gzippedBytes,
      precomputedEtag: entry.etag,
      allowGzip: entry.compressible,
      metricKind: "static",
    }
  );
}

function renderRegressionSvg(): string {
  const width = 640;
  const height = 360;
  const padLeft = 68;
  const padRight = 32;
  const padTop = 48;
  const padBottom = 52;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const xMax = 10;
  const yMax = 120;

  const px = (x: number) => Number((padLeft + (x / xMax) * plotW).toFixed(2));
  const py = (y: number) => Number((padTop + plotH - (y / yMax) * plotH).toFixed(2));

  const xTicks = [0, 2, 4, 6, 8, 10];
  const yTicks = [0, 20, 40, 60, 80, 100, 120];

  const gridLines = [
    ...xTicks.map(
      (x) =>
        `<line x1="${px(x)}" y1="${padTop}" x2="${px(x)}" y2="${padTop + plotH}" stroke="#e2e8f0" stroke-width="1" />` +
        `<text x="${px(x)}" y="${padTop + plotH + 18}" text-anchor="middle" font-size="11" fill="#475569">${x}</text>`
    ),
    ...yTicks.map(
      (y) =>
        `<line x1="${padLeft}" y1="${py(y)}" x2="${padLeft + plotW}" y2="${py(y)}" stroke="#e2e8f0" stroke-width="1" />` +
        `<text x="${padLeft - 10}" y="${py(y) + 4}" text-anchor="end" font-size="11" fill="#475569">${y}</text>`
    ),
  ].join("\n  ");

  const setEPoints = xTicks.map((x) => ({ x, y: 12 + 1.5 * x }));
  const setFPoints = xTicks.map((x) => ({ x, y: 46.8 + 5.85 * x }));

  const dotsE = setEPoints
    .map((pt) => `<circle cx="${px(pt.x)}" cy="${py(pt.y)}" r="4" fill="#C2410C" stroke="#FFFDF9" stroke-width="1.5" />`)
    .join("\n  ");
  const dotsF = setFPoints
    .map((pt) => `<circle cx="${px(pt.x)}" cy="${py(pt.y)}" r="4" fill="#1F6F54" stroke="#FFFDF9" stroke-width="1.5" />`)
    .join("\n  ");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Linear Regression Comparison: Set E vs Set F">
  <rect x="0" y="0" width="${width}" height="${height}" rx="2" fill="#FFFDF9" stroke="#18181B" stroke-width="1" />
  <text x="${padLeft}" y="26" font-family="Plus Jakarta Sans, Helvetica Neue, sans-serif" font-size="15" font-weight="700" fill="#18181B">Linear Regression Comparison: Set E vs Set F</text>
  ${gridLines}
  <line x1="${padLeft}" y1="${padTop}" x2="${padLeft}" y2="${padTop + plotH}" stroke="#334155" stroke-width="1.5" />
  <line x1="${padLeft}" y1="${padTop + plotH}" x2="${padLeft + plotW}" y2="${padTop + plotH}" stroke="#334155" stroke-width="1.5" />
  <line x1="${px(0)}" y1="${py(12)}" x2="${px(10)}" y2="${py(27)}" stroke="#C2410C" stroke-width="2.75" />
  <line x1="${px(0)}" y1="${py(46.8)}" x2="${px(10)}" y2="${py(105.3)}" stroke="#1F6F54" stroke-width="2.75" stroke-dasharray="6 3" />
  ${dotsE}
  ${dotsF}
  <g transform="translate(${padLeft + 14}, ${padTop + 10})">
    <rect x="0" y="0" width="232" height="52" rx="2" fill="#F5F0E6" stroke="#18181B" stroke-width="1" />
    <line x1="12" y1="18" x2="36" y2="18" stroke="#C2410C" stroke-width="2.75" />
    <circle cx="24" cy="18" r="3.5" fill="#C2410C" />
    <text x="44" y="22" font-family="JetBrains Mono, monospace" font-size="12" font-weight="600" fill="#18181B">Set E: y = 12 + 1.5x</text>
    <line x1="12" y1="38" x2="36" y2="38" stroke="#1F6F54" stroke-width="2.75" stroke-dasharray="6 3" />
    <circle cx="24" cy="38" r="3.5" fill="#1F6F54" />
    <text x="44" y="42" font-family="JetBrains Mono, monospace" font-size="12" font-weight="600" fill="#18181B">Set F: y = 46.8 + 5.85x</text>
  </g>
  <text x="${padLeft + plotW / 2}" y="${height - 12}" text-anchor="middle" font-family="Plus Jakarta Sans, Helvetica Neue, sans-serif" font-size="12" font-weight="600" fill="#334155">x</text>
  <text x="20" y="${padTop + plotH / 2}" text-anchor="middle" transform="rotate(-90 20 ${padTop + plotH / 2})" font-family="Plus Jakarta Sans, Helvetica Neue, sans-serif" font-size="12" font-weight="600" fill="#334155">y</text>
</svg>
`;
}

function normalizeTags(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const t = String(item ?? "").trim().toLowerCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeToolStatePatch(
  prev: QuestionToolState | undefined,
  raw: Record<string, unknown>
): QuestionToolState {
  const next: QuestionToolState = { ...(prev ?? {}) };
  if (raw.highlightsHtml !== undefined || raw.highlights !== undefined) {
    next.highlightsHtml = String(raw.highlightsHtml ?? raw.highlights ?? "");
  }
  if (Array.isArray(raw.strikeouts)) {
    next.strikeouts = raw.strikeouts.map((s) => String(s));
  }
  if (raw.flagged !== undefined) next.flagged = Boolean(raw.flagged);
  if (raw.uncertain !== undefined) next.uncertain = Boolean(raw.uncertain);
  if (raw.note !== undefined || raw.notes !== undefined) {
    next.note = String(raw.note ?? raw.notes ?? "");
  }
  next.updatedAt =
    typeof raw.updatedAt === "string" && raw.updatedAt.trim()
      ? raw.updatedAt.trim()
      : new Date().toISOString();
  return next;
}

function applyAttemptMutation(
  progress: UserProgress,
  body: Record<string, unknown>
): { ok: true; attempt: UserProgress["attempts"][number]; correct: boolean } | { ok: false; status: number; error: string } {
  const questionId = String(body.questionId ?? "").trim();
  if (!questionId) return { ok: false, status: 400, error: "questionId is required" };

  const found = findQuestionAnywhere(progress, questionId);
  const section: Section =
    found?.section ?? (body.section === "Math" ? "Math" : "RW");
  const domain = found?.domain ?? String(body.domain ?? "Standard English Conventions");
  const userAnswer = String(body.userAnswer ?? "").trim();

  let correct: boolean;
  if (found) {
    correct =
      found.type === "spr"
        ? isSprEquivalent(userAnswer, found.answer, found.accepted_answers)
        : userAnswer.toUpperCase() === found.answer.toUpperCase();
  } else {
    correct = Boolean(body.correct);
  }

  const timeSec = Math.max(1, Math.round(Number(body.timeSec ?? body.elapsedSec ?? 0) || 0));
  const changedAnswerCount = Math.max(0, Math.round(Number(body.changedAnswerCount ?? 0) || 0));
  const firstAnswer =
    body.firstAnswer !== undefined && body.firstAnswer !== null
      ? String(body.firstAnswer).trim()
      : "";
  const timestamp =
    typeof body.timestamp === "string" && body.timestamp.trim()
      ? body.timestamp.trim()
      : new Date().toISOString();

  const attempt = {
    id: `ATT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    questionId,
    section,
    domain,
    ...(found?.difficulty ? { difficulty: found.difficulty } : {}),
    ...(found?.skill ? { skill: found.skill } : {}),
    ...(firstAnswer ? { firstAnswer } : {}),
    userAnswer,
    correct,
    timeSec,
    changedAnswerCount,
    mode: String(body.mode ?? "drill"),
    timestamp,
  };

  progress.attempts.push(attempt);
  refreshMeaningfulStreak(progress);
  return { ok: true, attempt, correct };
}

function applyVocabReviewMutation(
  progress: UserProgress,
  body: Record<string, unknown>
): {
  ok: true;
  cardState: UserProgress["vocabProgress"][string];
  revlog: FsrsReviewLogEntry;
} | { ok: false; status: number; error: string } {
  const cardId = String(body.id ?? body.cardId ?? "").trim();
  const hasRating = body.rating !== undefined && Number.isFinite(Number(body.rating));
  const hasQuality = body.quality !== undefined && Number.isFinite(Number(body.quality));
  if (!cardId || (!hasRating && !hasQuality)) {
    return {
      ok: false,
      status: 400,
      error: "id (or cardId) and numeric rating (1..4) or quality (0..5) required",
    };
  }

  const rating: FsrsRating = hasRating
    ? (Math.min(4, Math.max(1, Math.round(Number(body.rating)))) as FsrsRating)
    : sm2QualityToFsrsRating(Number(body.quality));

  const today = todayLocalYmd();
  const nowIso =
    typeof body.timestamp === "string" && body.timestamp.trim()
      ? body.timestamp.trim()
      : new Date().toISOString();
  const requestRetention =
    body.requestRetention !== undefined
      ? clampRetention(Number(body.requestRetention))
      : clampRetention(progress.settings?.fsrsRetention ?? 0.9);
  const prev = progress.vocabProgress[cardId];
  const prevFsrs = prev ? migrateLegacySm2ToFsrs({ ...prev, id: cardId }, today) : initFsrsCard(today);
  const { card: nextFsrs, revlog } = reviewFsrsCardWithLog(
    { ...prevFsrs, id: cardId },
    rating,
    today,
    {
      itemId: cardId,
      target: "vocab",
      maxDueDate: DEFAULT_MAX_DUE_DATE,
      requestRetention,
      timestamp: nowIso,
    }
  );

  progress.vocabProgress[cardId] = {
    ...nextFsrs,
    id: cardId,
    repetitions: nextFsrs.reps,
    intervalDays: nextFsrs.interval ?? 0,
    easeFactor: nextFsrs.easeFactor ?? 2.5,
    dueAt: nextFsrs.dueAt ?? `${nextFsrs.dueDate}T08:00:00.000Z`,
    lastReviewedAt: nextFsrs.lastReviewedAt ?? nowIso,
  };
  progress.reviewLogs.push(revlog);
  refreshMeaningfulStreak(progress, today);

  return { ok: true, cardState: progress.vocabProgress[cardId], revlog };
}

function applyMissJournalUpsertMutation(
  progress: UserProgress,
  body: Record<string, unknown>,
  forcedId?: string
): { ok: true; entry: MissJournalEntry; revlog?: FsrsReviewLogEntry } | { ok: false; status: number; error: string } {
  const bodyId = forcedId ?? String(body.id ?? "").trim();
  const rawQuestionId = String(body.questionId ?? "").trim();

  let existingIdx = bodyId
    ? progress.missJournal.findIndex((e) => e.id === bodyId)
    : -1;
  if (forcedId && existingIdx < 0) {
    return { ok: false, status: 404, error: "Miss journal entry not found" };
  }
  if (!forcedId && existingIdx < 0 && rawQuestionId) {
    existingIdx = progress.missJournal.findIndex(
      (e) => e.questionId === rawQuestionId && !e.coldResolved
    );
  }

  const existing = existingIdx >= 0 ? progress.missJournal[existingIdx] : null;
  const questionId = rawQuestionId || existing?.questionId || "";
  if (!questionId) {
    return { ok: false, status: 400, error: "questionId is required" };
  }

  const found = findQuestionAnywhere(progress, questionId);

  const section: Section =
    body.section === "Math"
      ? "Math"
      : body.section === "RW"
        ? "RW"
        : existing?.section ?? found?.section ?? "RW";
  const fallbackDomain = section === "Math" ? "Algebra" : "Standard English Conventions";
  const domain =
    String(body.domain ?? "").trim() ||
    existing?.domain ||
    found?.domain ||
    fallbackDomain;
  const skill =
    body.skill !== undefined
      ? String(body.skill).trim() || undefined
      : existing?.skill ?? found?.skill;
  const cb_qid =
    body.cb_qid !== undefined
      ? body.cb_qid
        ? String(body.cb_qid).trim()
        : null
      : existing?.cb_qid ?? found?.cb_qid ?? null;

  const dayLoggedRaw =
    body.dayLogged !== undefined && body.dayLogged !== null && body.dayLogged !== ""
      ? Number(body.dayLogged)
      : NaN;
  const dayLogged = Number.isFinite(dayLoggedRaw)
    ? Math.min(8, Math.max(1, Math.round(dayLoggedRaw)))
    : existing?.dayLogged ?? computeStudyDay();

  const whyMissed =
    body.whyMissed !== undefined
      ? String(body.whyMissed).trim()
      : existing?.whyMissed ?? "";
  const trapTemptation =
    body.trapTemptation !== undefined
      ? String(body.trapTemptation).trim()
      : existing?.trapTemptation ?? "";
  const fixingRule =
    body.fixingRule !== undefined
      ? String(body.fixingRule).trim()
      : existing?.fixingRule ?? "";

  const rawRootCause =
    body.rootCause !== undefined ? String(body.rootCause).trim() : undefined;
  const nextRootCause =
    rawRootCause && VALID_ROOT_CAUSES.has(rawRootCause as MissRootCause)
      ? (rawRootCause as MissRootCause)
      : body.rootCause === null || rawRootCause === ""
        ? undefined
        : existing?.rootCause;

  const hasErrorCategory = body.errorCategory !== undefined && body.errorCategory !== null && String(body.errorCategory).trim() !== "";
  const nextErrorCategory: ErrorCategory | undefined = hasErrorCategory
    ? normalizeErrorCategory(String(body.errorCategory), nextRootCause)
    : body.errorCategory === null
      ? undefined
      : existing?.errorCategory;

  const hasTagsInput = body.tags !== undefined;
  const nextTags = hasTagsInput
    ? normalizeTags(body.tags)
    : existing?.tags
      ? normalizeTags(existing.tags)
      : undefined;

  const nowIso =
    typeof body.timestamp === "string" && body.timestamp.trim()
      ? body.timestamp.trim()
      : new Date().toISOString();
  const today = todayLocalYmd();
  let entry: MissJournalEntry;
  let createdRevlog: FsrsReviewLogEntry | undefined;

  if (existing) {
    entry = {
      ...existing,
      questionId,
      cb_qid,
      section,
      domain,
      ...(skill ? { skill } : {}),
      dayLogged,
      whyMissed,
      trapTemptation,
      fixingRule,
      ...(nextRootCause ? { rootCause: nextRootCause } : {}),
      ...(nextErrorCategory ? { errorCategory: nextErrorCategory } : {}),
      ...(nextTags !== undefined ? { tags: nextTags } : {}),
    };
    if (body.rootCause === null || rawRootCause === "") {
      delete entry.rootCause;
    }
    if (body.errorCategory === null) {
      delete entry.errorCategory;
    }
    progress.missJournal[existingIdx] = entry;
  } else {
    const newId = `MJ-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const retention = clampRetention(progress.settings?.fsrsRetention ?? 0.9);
    const { card: scheduledFsrs, revlog } = reviewFsrsCardWithLog(
      { ...initFsrsCard(today), id: newId },
      1,
      today,
      {
        itemId: newId,
        target: "question",
        maxDueDate: DEFAULT_MAX_DUE_DATE,
        requestRetention: retention,
        timestamp: nowIso,
      }
    );
    createdRevlog = revlog;
    progress.reviewLogs.push(revlog);

    entry = {
      id: newId,
      questionId,
      cb_qid,
      section,
      domain,
      ...(skill ? { skill } : {}),
      dayLogged,
      createdAt: nowIso,
      whyMissed,
      trapTemptation,
      fixingRule,
      ...(nextRootCause ? { rootCause: nextRootCause } : {}),
      ...(nextErrorCategory ? { errorCategory: nextErrorCategory } : {}),
      ...(nextTags !== undefined ? { tags: nextTags } : {}),
      fsrs: scheduledFsrs,
      coldResolved: false,
      coldResolvedAt: null,
      coldAttempts: 0,
    };
    progress.missJournal.push(entry);
    refreshMeaningfulStreak(progress, today);
  }

  return { ok: true, entry, ...(createdRevlog ? { revlog: createdRevlog } : {}) };
}

function applyMissJournalFsrsMutation(
  progress: UserProgress,
  id: string,
  body: Record<string, unknown>
): { ok: true; entry: MissJournalEntry; revlog: FsrsReviewLogEntry } | { ok: false; status: number; error: string } {
  const ratingNum = Number(body.rating);
  if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 4) {
    return { ok: false, status: 400, error: "rating (1|2|3|4) is required" };
  }
  const rating = ratingNum as FsrsRating;
  const target = body.target === "rule" ? "rule" : "question";

  const idx = progress.missJournal.findIndex((e) => e.id === id);
  if (idx < 0) {
    return { ok: false, status: 404, error: "Miss journal entry not found" };
  }

  const today = todayLocalYmd();
  const nowIso =
    typeof body.timestamp === "string" && body.timestamp.trim()
      ? body.timestamp.trim()
      : new Date().toISOString();
  const requestRetention =
    body.requestRetention !== undefined
      ? clampRetention(Number(body.requestRetention))
      : clampRetention(progress.settings?.fsrsRetention ?? 0.9);
  const entry = { ...progress.missJournal[idx] };
  let revlog: FsrsReviewLogEntry;

  if (target === "rule") {
    const prevRule = entry.ruleFsrs ?? initFsrsCard(today);
    const res = reviewFsrsCardWithLog(prevRule, rating, today, {
      itemId: entry.id,
      target: "rule",
      maxDueDate: DEFAULT_MAX_DUE_DATE,
      requestRetention,
      timestamp: nowIso,
    });
    entry.ruleFsrs = res.card;
    revlog = res.revlog;
  } else {
    const prevQ = entry.fsrs ?? initFsrsCard(today);
    const res = reviewFsrsCardWithLog(prevQ, rating, today, {
      itemId: entry.id,
      target: "question",
      maxDueDate: DEFAULT_MAX_DUE_DATE,
      requestRetention,
      timestamp: nowIso,
    });
    entry.fsrs = res.card;
    revlog = res.revlog;
    entry.coldAttempts = (Number(entry.coldAttempts) || 0) + 1;
    if (rating >= 3) {
      entry.coldResolved = true;
      entry.coldResolvedAt = nowIso;
    }
  }

  progress.missJournal[idx] = entry;
  progress.reviewLogs.push(revlog);
  refreshMeaningfulStreak(progress, today);

  return { ok: true, entry, revlog };
}

const PORT = Number(process.env.PORT || 4173);

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: PORT,
  async fetch(req, srv) {
    const res = await handleRequest(req, srv);
    return applySecurityHeaders(res, req);
  },
});

async function handleRequest(req: Request, srv: ReturnType<typeof Bun.serve>): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;
    const isApiRoute = pathname.startsWith("/api/");
    const isWriteMethod = req.method === "POST" || req.method === "PUT" || req.method === "DELETE";
    let rateLimitHeaders: Record<string, string> | null = null;

    const withRateHeaders = (res: Response): Response => {
      if (!rateLimitHeaders) return res;
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(rateLimitHeaders)) {
        headers.set(k, v);
      }
      return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    };

    try {
      if (isApiRoute && isWriteMethod) {
        if (!validateSameOrigin(req)) {
          return jsonResponse(
            { ok: false, error: "Cross-origin state-changing request blocked" },
            403
          );
        }

        const clientIp = getClientIp(req, srv.requestIP(req)?.address);
        const isImportEndpoint =
          pathname === "/api/import-pdf" || pathname === "/api/import-json";
        const rl = isImportEndpoint
          ? checkRateLimit(`import:${clientIp}`, RATE_LIMIT_IMPORT_MAX)
          : checkRateLimit(`write:${clientIp}`, RATE_LIMIT_WRITE_MAX);
        rateLimitHeaders = {
          "X-RateLimit-Limit": String(rl.limit),
          "X-RateLimit-Remaining": String(rl.remaining),
        };
        if (!rl.allowed) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Rate limit exceeded. Please wait before retrying.",
            }),
            {
              status: 429,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                "Retry-After": String(rl.retryAfterSec),
                ...rateLimitHeaders,
              },
            }
          );
        }

        const clRaw = req.headers.get("content-length");
        if (clRaw !== null) {
          const cl = Number(clRaw);
          const maxBytes =
            pathname === "/api/import-pdf" ? MAX_PDF_UPLOAD_BYTES : MAX_JSON_BODY_BYTES;
          if (Number.isFinite(cl) && cl > maxBytes) {
            return withRateHeaders(jsonResponse({ ok: false, error: "Payload too large" }, 413));
          }
        }
      }

      if (req.method === "GET" && pathname === "/robots.txt") {
        return new Response(
          "User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: https://recallithm.amsyar-basy.workers.dev/sitemap.xml\n",
          {
            status: 200,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
              "Cache-Control": "public, max-age=3600",
            },
          }
        );
      }

      if (req.method === "GET" && pathname === "/sitemap.xml") {
        const lastmod = "2026-12-27";
        const urls = [
          { loc: "https://recallithm.amsyar-basy.workers.dev/", priority: "1.0", changefreq: "weekly" },
          { loc: "https://recallithm.amsyar-basy.workers.dev/privacy", priority: "0.4", changefreq: "monthly" },
          { loc: "https://recallithm.amsyar-basy.workers.dev/terms", priority: "0.4", changefreq: "monthly" },
          { loc: "https://recallithm.amsyar-basy.workers.dev/accessibility", priority: "0.4", changefreq: "monthly" },
        ];
        const xml =
          `<?xml version="1.0" encoding="UTF-8"?>\n` +
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
          urls
            .map(
              (u) =>
                `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
            )
            .join("\n") +
          `\n</urlset>\n`;
        return new Response(xml, {
          status: 200,
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      if (req.method === "GET" && pathname === "/privacy") {
        return sendOptimizedResponse(
          req,
          renderPrivacyPage(),
          "text/html; charset=utf-8",
          "public, max-age=300",
          { metricKind: "static" }
        );
      }

      if (req.method === "GET" && pathname === "/terms") {
        return sendOptimizedResponse(
          req,
          renderTermsPage(),
          "text/html; charset=utf-8",
          "public, max-age=300",
          { metricKind: "static" }
        );
      }

      if (req.method === "GET" && pathname === "/accessibility") {
        return sendOptimizedResponse(
          req,
          renderAccessibilityPage(),
          "text/html; charset=utf-8",
          "public, max-age=300",
          { metricKind: "static" }
        );
      }

      if (req.method === "GET" && pathname === "/api/health") {
        const progress = loadUserProgress();
        const pool = getPoolSnapshot(progress);
        const backups = listBackups();
        return jsonResponse({
          ok: true,
          service: "recallithm-lite",
          host: "127.0.0.1",
          port: srv.port,
          starterCount: pool.starterCount,
          officialCbCount: pool.officialCbCount,
          quarantinedSpoilerCount: pool.quarantinedSpoilerCount,
          calibratedCloneCount: pool.calibratedCloneCount,
          skillsByDomain: pool.skillsByDomain,
          totalActiveQuestions: pool.questions.length,
          vocabCount: loadVocabBank().length,
          importedCount: progress.importedQuestions.length,
          attemptsCount: progress.attempts.length,
          missJournalCount: progress.missJournal.length,
          uptimeSec: Math.round(process.uptime()),
          securityHeadersEnabled: true,
          csrfProtection: true,
          rateLimitEnabled: true,
          schemaVersion: 2,
          lastBackupAt: backups[0]?.mtime ?? null,
        });
      }

      if (req.method === "GET" && pathname === "/api/perf") {
        let dbSizeBytes = 0;
        try {
          if (existsSync(DB_PATH)) {
            dbSizeBytes = statSync(DB_PATH).size;
          }
        } catch {
          dbSizeBytes = 0;
        }
        const mem = process.memoryUsage();
        const rssMb = Number((mem.rss / (1024 * 1024)).toFixed(2));
        const heapUsedMb = Number((mem.heapUsed / (1024 * 1024)).toFixed(2));
        const rawBytes = perfMetrics.rawBootstrapBytes;
        const gzipBytes = perfMetrics.gzipBootstrapBytes;
        const gzipSavingsPct =
          rawBytes > 0 ? Number((((rawBytes - gzipBytes) / rawBytes) * 100).toFixed(1)) : 0;

        return jsonResponse({
          ok: true,
          serverUptimeSec: Math.round(process.uptime()),
          bootstrapCacheHits: perfMetrics.bootstrapCacheHits,
          bootstrapCacheMisses: perfMetrics.bootstrapCacheMisses,
          facetsCacheHits: perfMetrics.facetsCacheHits,
          facetsCacheMisses: perfMetrics.facetsCacheMisses,
          lastBootstrapBuildMs: perfMetrics.lastBootstrapBuildMs,
          rawBootstrapBytes: rawBytes,
          gzipBootstrapBytes: gzipBytes,
          gzipSavingsPct,
          staticEtag304Hits: perfMetrics.staticEtag304Hits,
          apiEtag304Hits: perfMetrics.apiEtag304Hits,
          dbSizeBytes,
          rssMb,
          heapUsedMb,
        });
      }

      if (req.method === "GET" && pathname === "/api/bootstrap") {
        const entry = getCachedBootstrapEntry();
        return cachedJsonResponse(
          req,
          entry.rawJson,
          entry.gzipped,
          entry.etag,
          "private, max-age=0, must-revalidate"
        );
      }

      if (req.method === "GET" && pathname === "/api/facets") {
        const includePt5 = url.searchParams.get("includePt5") === "1";
        const includePt6 = url.searchParams.get("includePt6") === "1";
        const entry = getCachedFacetsEntry(includePt5, includePt6);
        return cachedJsonResponse(
          req,
          entry.rawJson,
          entry.gzipped,
          entry.etag,
          "private, max-age=0, must-revalidate"
        );
      }

      if (req.method === "GET" && pathname === "/api/analytics/faceted") {
        if (!existsSync(DB_PATH)) {
          runSyncStudyCoachDb();
        }
        const filters: FacetedAccuracyFilter = {
          subject: url.searchParams.get("subject") ?? "all",
          topic: url.searchParams.get("topic") ?? "",
          minDifficulty: url.searchParams.has("minDifficulty")
            ? Number(url.searchParams.get("minDifficulty"))
            : undefined,
          maxDifficulty: url.searchParams.has("maxDifficulty")
            ? Number(url.searchParams.get("maxDifficulty"))
            : undefined,
          cognitiveLevel: url.searchParams.get("cognitiveLevel") ?? "all",
          questionType: url.searchParams.get("questionType") ?? "all",
          timeBucket: url.searchParams.get("timeBucket") ?? "all",
          exposure: url.searchParams.get("exposure") ?? "all",
        };
        const db = new Database(DB_PATH, { readonly: true });
        let rows: Array<Record<string, unknown>> = [];
        try {
          rows = db.query("SELECT * FROM attempts_enriched").all() as Array<Record<string, unknown>>;
        } finally {
          db.close();
        }
        const result = queryFacetedAccuracy(rows, filters);
        return sendOptimizedResponse(
          req,
          JSON.stringify({ ok: true, filters, ...result }),
          "application/json; charset=utf-8",
          "private, max-age=0, must-revalidate",
          { metricKind: "api" }
        );
      }

      if (req.method === "GET" && pathname === "/api/questions") {
        const progress = loadUserProgress();
        const pool = getPoolSnapshot(progress);
        const pt4 = loadPractice4MissedBank();
        const pt5 = loadPractice5MissedBank();
        const pt6 = loadPractice6MissedBank();
        const rich = loadRichMediaFixtures();

        const idParam = url.searchParams.get("id")?.trim();
        if (idParam) {
          const allMap = new Map<string, QuestionItem>();
          for (const q of [...pool.questions, ...pt4, ...pt5, ...pt6, ...rich]) {
            if (q && q.id) allMap.set(q.id, q);
          }
          const found = allMap.get(idParam);
          return found
            ? sendOptimizedResponse(
                req,
                JSON.stringify({ ok: true, question: found, questions: [found] }),
                "application/json; charset=utf-8",
                "private, max-age=0, must-revalidate",
                { metricKind: "api" }
              )
            : jsonResponse({ ok: false, error: "Question not found" }, 404);
        }

        const sourceParam = url.searchParams.get("source")?.trim() ?? "";
        const includePt5 = url.searchParams.get("includePt5") === "1";
        const includePt6 = url.searchParams.get("includePt6") === "1";
        let list: QuestionItem[];
        if (sourceParam === "practice6_missed") {
          list = pt6;
        } else if (sourceParam === "practice5_missed") {
          list = pt5;
        } else if (sourceParam === "practice4_missed") {
          list = pt4;
        } else if (sourceParam === "rich_media_fixture") {
          list = rich;
        } else {
          list = [
            ...pool.questions,
            ...(includePt5 ? pt5 : []),
            ...(includePt6 ? pt6 : []),
          ];
          if (sourceParam) {
            list = list.filter((q) => q.source === sourceParam);
          }
        }

        const sectionParam = url.searchParams.get("section")?.trim();
        const domainParam = url.searchParams.get("domain")?.trim();
        const skillParam = url.searchParams.get("skill")?.trim();
        if (sectionParam) list = list.filter((q) => q.section === sectionParam);
        if (domainParam) list = list.filter((q) => q.domain === domainParam);
        if (skillParam) list = list.filter((q) => q.skill === skillParam);

        const limit = Number(url.searchParams.get("limit") ?? 0);
        if (Number.isFinite(limit) && limit > 0) {
          list = list.slice(0, Math.round(limit));
        }
        return sendOptimizedResponse(
          req,
          JSON.stringify({ ok: true, count: list.length, questions: list }),
          "application/json; charset=utf-8",
          "private, max-age=0, must-revalidate",
          { metricKind: "api" }
        );
      }

      if (req.method === "GET" && pathname === "/api/fixture-media/regression-svg") {
        return sendOptimizedResponse(
          req,
          renderRegressionSvg(),
          "image/svg+xml; charset=utf-8",
          "public, max-age=86400",
          { metricKind: "static" }
        );
      }

      if (req.method === "GET" && pathname === "/api/coach-snapshot") {
        const entry = getCachedCoachSnapshotEntry();
        return cachedJsonResponse(
          req,
          entry.rawJson,
          entry.gzipped,
          entry.etag,
          "private, max-age=0, must-revalidate"
        );
      }

      if (req.method === "GET" && pathname === "/api/db-stats") {
        return sendOptimizedResponse(
          req,
          JSON.stringify({ ok: true, ...getDbStats() }),
          "application/json; charset=utf-8",
          "private, max-age=0, must-revalidate",
          { metricKind: "api" }
        );
      }

      if (req.method === "POST" && pathname === "/api/db-sync") {
        const coachSnapshot = runSyncStudyCoachDb();
        invalidateServerReadCaches();
        let quickCheckOk = coachSnapshot.db_integrity?.quick_check_ok ?? false;
        if (existsSync(DB_PATH)) {
          const db = new Database(DB_PATH, { readonly: true });
          try {
            const qc = db.query("PRAGMA quick_check").get() as { quick_check?: string } | null;
            quickCheckOk = String(qc?.quick_check ?? "").toLowerCase() === "ok";
          } finally {
            db.close();
          }
        }
        const integrity = {
          ...coachSnapshot.db_integrity,
          quick_check_ok: quickCheckOk,
          parity_ok:
            quickCheckOk &&
            coachSnapshot.db_integrity.json_attempts === coachSnapshot.db_integrity.db_attempts,
        };
        return jsonResponse({ ok: true, integrity, coachSnapshot });
      }

      if (req.method === "GET" && pathname === "/api/settings") {
        const progress = loadUserProgress();
        return jsonResponse({ ok: true, settings: progress.settings });
      }

      if (req.method === "POST" && pathname === "/api/settings") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const progress = loadUserProgress();
        const current = progress.settings ?? defaultUserSettings();
        const nextRetention =
          body.fsrsRetention !== undefined
            ? clampRetention(Number(body.fsrsRetention))
            : current.fsrsRetention;
        const nextAutoFsrs =
          typeof body.autoFsrsOnNext === "boolean"
            ? body.autoFsrsOnNext
            : current.autoFsrsOnNext;
        const nextProfile =
          body.studentProfile !== undefined
            ? body.studentProfile === null
              ? undefined
              : sanitizeStudentProfile(body.studentProfile, current.studentProfile)
            : current.studentProfile;
        const nextConsent =
          typeof body.analyticsConsent === "boolean"
            ? body.analyticsConsent
            : current.analyticsConsent ?? false;

        progress.settings = {
          fsrsRetention: nextRetention,
          autoFsrsOnNext: nextAutoFsrs,
          ...(nextProfile ? { studentProfile: nextProfile } : {}),
          analyticsConsent: nextConsent,
        };
        saveUserProgress(progress);
        return withRateHeaders(jsonResponse({ ok: true, settings: progress.settings }));
      }

      if (req.method === "POST" && pathname === "/api/data/reset") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const skipBackup = body.skipBackup === true;
        let backupCreated = false;

        if (!skipBackup && existsSync(USER_PROGRESS_PATH)) {
          try {
            ensureDir(BACKUPS_DIR);
            const preTs = new Date().toISOString().replace(/[:.]/g, "-");
            const backupPath = path.join(BACKUPS_DIR, `pre_reset_${preTs}.json`);
            const currentRaw = readFileSync(USER_PROGRESS_PATH, "utf-8");
            const tmpBackup = `${backupPath}.${process.pid}.${Date.now()}.tmp`;
            writeFileSync(tmpBackup, currentRaw, "utf-8");
            renameSync(tmpBackup, backupPath);
            backupCreated = true;
          } catch (backupErr) {
            console.error("pre-reset backup error:", backupErr);
          }
        }

        const fresh = defaultUserProgress();
        saveUserProgress(fresh, { skipBackup });
        invalidateServerReadCaches();
        return withRateHeaders(
          jsonResponse({ ok: true, cleared: true, backupCreated })
        );
      }

      if (req.method === "GET" && pathname === "/api/backups") {
        return jsonResponse({ ok: true, backups: listBackups() });
      }

      if (req.method === "POST" && pathname === "/api/backup/restore") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        let parsedRaw: unknown;

        if (
          body.filename !== undefined &&
          body.filename !== null &&
          String(body.filename).trim() !== ""
        ) {
          const rawFilename = String(body.filename).trim();
          if (
            !rawFilename ||
            rawFilename.includes("/") ||
            rawFilename.includes("\\") ||
            rawFilename.includes("..") ||
            rawFilename.includes("\0") ||
            path.basename(rawFilename) !== rawFilename ||
            !rawFilename.endsWith(".json")
          ) {
            return jsonResponse(
              { ok: false, error: "Invalid backup filename (path traversal rejected)" },
              400
            );
          }
          const resolvedBackupsDir = path.resolve(BACKUPS_DIR);
          const targetPath = path.resolve(resolvedBackupsDir, rawFilename);
          if (!targetPath.startsWith(resolvedBackupsDir + path.sep)) {
            return jsonResponse({ ok: false, error: "Invalid backup filename" }, 400);
          }
          if (!existsSync(targetPath)) {
            return jsonResponse({ ok: false, error: "Backup file not found" }, 404);
          }
          try {
            parsedRaw = JSON.parse(readFileSync(targetPath, "utf-8"));
          } catch {
            return jsonResponse({ ok: false, error: "Selected backup file is not valid JSON" }, 400);
          }
        } else if (body.payload !== undefined) {
          if (typeof body.payload === "string") {
            try {
              parsedRaw = JSON.parse(body.payload);
            } catch {
              return jsonResponse({ ok: false, error: "Backup payload string is not valid JSON" }, 400);
            }
          } else if (body.payload && typeof body.payload === "object") {
            parsedRaw = body.payload;
          } else {
            return jsonResponse({ ok: false, error: "Invalid backup payload" }, 400);
          }
        } else {
          return jsonResponse({ ok: false, error: "Provide filename or payload to restore" }, 400);
        }

        const obj =
          parsedRaw && typeof parsedRaw === "object"
            ? (parsedRaw as Record<string, unknown>)
            : null;
        const candidate =
          obj &&
          !Array.isArray(obj.attempts) &&
          obj.userProgress &&
          typeof obj.userProgress === "object"
            ? (obj.userProgress as Record<string, unknown>)
            : obj;

        if (
          !candidate ||
          !Array.isArray(candidate.attempts) ||
          !Array.isArray(candidate.missJournal)
        ) {
          return jsonResponse(
            { ok: false, error: "Backup must contain attempts and missJournal arrays" },
            400
          );
        }

        // 1. Write pre-restore snapshot of current user_progress.json first
        ensureDir(BACKUPS_DIR);
        const preTs = new Date().toISOString().replace(/[:.]/g, "-");
        const preRestoreFilename = `pre_restore_${preTs}.json`;
        const preRestorePath = path.join(BACKUPS_DIR, preRestoreFilename);
        const currentRaw = existsSync(USER_PROGRESS_PATH)
          ? readFileSync(USER_PROGRESS_PATH, "utf-8")
          : JSON.stringify(defaultUserProgress(), null, 2) + "\n";
        const tmpPrePath = `${preRestorePath}.${process.pid}.${Date.now()}.tmp`;
        writeFileSync(tmpPrePath, currentRaw, "utf-8");
        renameSync(tmpPrePath, preRestorePath);

        // 2. Atomically write restored user_progress.json and sync SQLite
        const normalized = normalizeUserProgress(candidate);
        const serialized = JSON.stringify(normalized, null, 2) + "\n";
        const tmpRestorePath = `${USER_PROGRESS_PATH}.${process.pid}.${Date.now()}.tmp`;
        ensureDir(DATA_DIR);
        writeFileSync(tmpRestorePath, serialized, "utf-8");
        renameSync(tmpRestorePath, USER_PROGRESS_PATH);

        const coachSnapshot = runSyncStudyCoachDb();
        invalidateServerReadCaches();
        return jsonResponse({
          ok: true,
          preRestoreFilename,
          userProgress: normalized,
          coachSnapshot,
          backups: listBackups(),
        });
      }

      if (req.method === "GET" && pathname === "/api/backup/export") {
        const userProgress = loadUserProgress();
        const coachSnapshot = runSyncStudyCoachDb();
        const dbStats = getDbStats();
        const ymd = todayLocalYmd();
        return new Response(
          JSON.stringify(
            {
              exportedAt: new Date().toISOString(),
              userProgress,
              coachSnapshot,
              dbStats,
            },
            null,
            2
          ) + "\n",
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Disposition": `attachment; filename="sat_prep_backup_${ymd}.json"`,
              "Cache-Control": "no-store",
            },
          }
        );
      }

      if (req.method === "GET" && pathname === "/api/miss-journal/export") {
        const format = url.searchParams.get("format") === "csv" ? "csv" : "md";
        const progress = loadUserProgress();
        const entries = progress.missJournal.map((e) => ({
          ...e,
          resolvedRootCause: e.rootCause ?? inferRootCause(e),
        }));

        if (format === "csv") {
          const csvCell = (val: unknown) => {
            const s = String(val ?? "");
            return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          };
          const header = [
            "id",
            "questionId",
            "cb_qid",
            "section",
            "domain",
            "skill",
            "dayLogged",
            "rootCause",
            "coldResolved",
            "coldAttempts",
            "whyMissed",
            "trapTemptation",
            "fixingRule",
            "createdAt",
          ].join(",");
          const rows = entries.map((e) =>
            [
              e.id,
              e.questionId,
              e.cb_qid ?? "",
              e.section,
              e.domain,
              e.skill ?? "",
              e.dayLogged,
              e.resolvedRootCause,
              e.coldResolved,
              e.coldAttempts,
              e.whyMissed,
              e.trapTemptation,
              e.fixingRule,
              e.createdAt,
            ]
              .map(csvCell)
              .join(",")
          );
          return new Response([header, ...rows].join("\r\n") + "\r\n", {
            status: 200,
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": 'attachment; filename="sat_miss_journal.csv"',
              "Cache-Control": "no-store",
            },
          });
        }

        const openCount = entries.filter((e) => !e.coldResolved).length;
        const resolvedCount = entries.length - openCount;
        const mdLines: string[] = [
          "# SAT Prep Mistake Journal",
          "",
          `- Exported: ${new Date().toISOString()}`,
          `- Total Entries: ${entries.length} (Open: ${openCount}, Resolved: ${resolvedCount})`,
          "",
        ];
        for (const e of entries) {
          mdLines.push(
            `## ${e.questionId} (${e.section} · ${e.domain}${e.skill ? ` — ${e.skill}` : ""})`,
            `- **ID:** ${e.id} | **Day Logged:** ${e.dayLogged} | **Root Cause:** \`${e.resolvedRootCause}\` | **Cold Status:** ${e.coldResolved ? "Resolved" : "Open"} (${e.coldAttempts} attempts)`,
            `- **Why Missed:** ${e.whyMissed || "—"}`,
            `- **Trap Temptation:** ${e.trapTemptation || "—"}`,
            `- **Fixing Rule:** ${e.fixingRule || "—"}`,
            ""
          );
        }
        return new Response(mdLines.join("\n"), {
          status: 200,
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": 'attachment; filename="sat_miss_journal.md"',
            "Cache-Control": "no-store",
          },
        });
      }

      if (req.method === "GET" && pathname.startsWith("/api/cb-render/")) {
        const match = pathname.match(/^\/api\/cb-render\/([0-9a-fA-F]{4,16})\/(question|rationale)$/);
        if (!match) {
          return jsonResponse(
            { ok: false, error: "Invalid cb-render path; expected /api/cb-render/<hex-qid>/<question|rationale>" },
            400
          );
        }
        return await renderCbQuestionPng(match[1], match[2] as "question" | "rationale");
      }

      if (req.method === "GET" && pathname.startsWith("/api/pt4-media/")) {
        const match = pathname.match(/^\/api\/pt4-media\/([A-Za-z0-9_-]+\.png)$/);
        if (!match) {
          return jsonResponse({ ok: false, error: "Invalid pt4-media filename" }, 400);
        }
        const resolvedMediaDir = path.resolve(PT4_MEDIA_DIR);
        const imgPath = path.resolve(resolvedMediaDir, match[1]);
        if (!imgPath.startsWith(resolvedMediaDir + path.sep)) {
          return jsonResponse({ ok: false, error: "Invalid pt4-media path" }, 400);
        }
        if (!existsSync(imgPath)) {
          return jsonResponse({ ok: false, error: "Media file not found" }, 404);
        }
        return new Response(Bun.file(imgPath), {
          status: 200,
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "public, max-age=86400",
          },
        });
      }

      if (req.method === "GET" && pathname === "/api/export-ics") {
        const progress = loadUserProgress();
        const baseline = loadBaselineState();
        const analytics = computeAdaptiveAnalytics(progress, baseline);
        const dynamicSchedule = rebalanceSchedule(
          baseline.daily_plan,
          analytics.domain_mastery,
          baseline.exam_date
        );
        const ics = generateIcsFromPlan(dynamicSchedule, baseline.exam_date);
        return new Response(ics, {
          status: 200,
          headers: {
            "Content-Type": "text/calendar; charset=utf-8",
            "Content-Disposition": 'attachment; filename="SAT_8DAY_SCHEDULE.ics"',
            "Cache-Control": "no-store",
          },
        });
      }

      if (req.method === "POST" && pathname === "/api/score-calc") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const rwM1Correct = Number(body.rwM1Correct ?? 0);
        const rwM1Total = Math.max(1, Number(body.rwM1Total ?? 27));
        const rwM2Correct = Number(body.rwM2Correct ?? 0);
        const rwM2Total = Math.max(1, Number(body.rwM2Total ?? 27));
        const mathM1Correct = Number(body.mathM1Correct ?? 0);
        const mathM1Total = Math.max(1, Number(body.mathM1Total ?? 22));
        const mathM2Correct = Number(body.mathM2Correct ?? 0);
        const mathM2Total = Math.max(1, Number(body.mathM2Total ?? 22));

        const rwTrack = routeModule2("RW", rwM1Correct, rwM1Total);
        const mathTrack = routeModule2("Math", mathM1Correct, mathM1Total);
        const rw = predictSectionScore("RW", rwM1Correct, rwM1Total, rwM2Correct, rwM2Total, rwTrack);
        const math = predictSectionScore(
          "Math",
          mathM1Correct,
          mathM1Total,
          mathM2Correct,
          mathM2Total,
          mathTrack
        );
        return jsonResponse({
          ok: true,
          rw,
          math,
          total: rw + math,
          rwTrack,
          mathTrack,
        });
      }

      if (req.method === "POST" && pathname === "/api/attempt") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const progress = loadUserProgress();
        const idempotencyKey = extractIdempotencyKey(req, body);

        if (hasProcessedEvent(progress, idempotencyKey)) {
          const baseline = loadBaselineState();
          const analytics = computeAdaptiveAnalytics(progress, baseline);
          const dynamicSchedule = rebalanceSchedule(
            baseline.daily_plan,
            analytics.domain_mastery,
            baseline.exam_date
          );
          const lastAttempt = progress.attempts[progress.attempts.length - 1] ?? null;
          return jsonResponse({
            ok: true,
            deduplicated: true,
            attempt: lastAttempt,
            correct: Boolean(lastAttempt?.correct),
            analytics,
            dynamicSchedule,
            userProgress: progress,
          });
        }

        const res = applyAttemptMutation(progress, body);
        if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status);

        recordProcessedEvent(progress, idempotencyKey);
        saveUserProgress(progress);

        const baseline = loadBaselineState();
        const analytics = computeAdaptiveAnalytics(progress, baseline);
        const dynamicSchedule = rebalanceSchedule(
          baseline.daily_plan,
          analytics.domain_mastery,
          baseline.exam_date
        );

        return jsonResponse({
          ok: true,
          attempt: res.attempt,
          correct: res.correct,
          analytics,
          dynamicSchedule,
          userProgress: progress,
        });
      }

      if (req.method === "POST" && pathname === "/api/toggle-mark") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const questionId = String(body.questionId ?? "").trim();
        if (!questionId) return jsonResponse({ ok: false, error: "questionId is required" }, 400);

        const progress = loadUserProgress();
        const idx = progress.markedIds.indexOf(questionId);
        let marked: boolean;
        if (idx >= 0) {
          progress.markedIds.splice(idx, 1);
          marked = false;
        } else {
          progress.markedIds.push(questionId);
          marked = true;
        }
        saveUserProgress(progress);
        return jsonResponse({ ok: true, questionId, marked, markedIds: progress.markedIds });
      }

      if (req.method === "POST" && (pathname === "/api/mock-submit" || pathname === "/api/mock/submit")) {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const rwM1Correct = Number(body.rwM1Correct ?? 0);
        const rwM1Total = Math.max(1, Number(body.rwM1Total ?? 27));
        const rwM2Correct = Number(body.rwM2Correct ?? 0);
        const rwM2Total = Math.max(1, Number(body.rwM2Total ?? 27));
        const mathM1Correct = Number(body.mathM1Correct ?? 0);
        const mathM1Total = Math.max(1, Number(body.mathM1Total ?? 22));
        const mathM2Correct = Number(body.mathM2Correct ?? 0);
        const mathM2Total = Math.max(1, Number(body.mathM2Total ?? 22));

        const rwTrack =
          body.rwTrack === "hard" || body.rwTrack === "easy"
            ? body.rwTrack
            : routeModule2("RW", rwM1Correct, rwM1Total);
        const mathTrack =
          body.mathTrack === "hard" || body.mathTrack === "easy"
            ? body.mathTrack
            : routeModule2("Math", mathM1Correct, mathM1Total);

        const rw = predictSectionScore("RW", rwM1Correct, rwM1Total, rwM2Correct, rwM2Total, rwTrack);
        const math = predictSectionScore(
          "Math",
          mathM1Correct,
          mathM1Total,
          mathM2Correct,
          mathM2Total,
          mathTrack
        );
        const total = rw + math;

        const progress = loadUserProgress();
        if (Array.isArray(body.itemAttempts)) {
          for (const rawAtt of body.itemAttempts as Array<Record<string, unknown>>) {
            const qId = String(rawAtt.questionId ?? "").trim();
            if (!qId) continue;
            progress.attempts.push({
              id: `ATT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              questionId: qId,
              section: rawAtt.section === "Math" ? "Math" : "RW",
              domain: String(rawAtt.domain ?? "Standard English Conventions"),
              userAnswer: String(rawAtt.userAnswer ?? ""),
              correct: Boolean(rawAtt.correct),
              timeSec: Math.max(1, Math.round(Number(rawAtt.timeSec ?? 60) || 60)),
              mode: "mock",
              timestamp: new Date().toISOString(),
            });
          }
        }

        const mockResult: MockHistoryEntry = {
          id: `MOCK-${Date.now().toString(36)}`,
          timestamp: new Date().toISOString(),
          mode: String(body.mode ?? "adaptive"),
          total,
          rw,
          math,
          rwM1Correct,
          rwM1Total,
          rwM2Correct,
          rwM2Total,
          rwTrack,
          mathM1Correct,
          mathM1Total,
          mathM2Correct,
          mathM2Total,
          mathTrack,
          durationSec: Math.max(0, Math.round(Number(body.durationSec ?? 0) || 0)),
        };

        progress.mockHistory.push(mockResult);
        refreshMeaningfulStreak(progress);
        saveUserProgress(progress);

        const baseline = loadBaselineState();
        const analytics = computeAdaptiveAnalytics(progress, baseline);
        const dynamicSchedule = rebalanceSchedule(
          baseline.daily_plan,
          analytics.domain_mastery,
          baseline.exam_date
        );

        return jsonResponse({
          ok: true,
          mockResult,
          analytics,
          dynamicSchedule,
          userProgress: progress,
        });
      }

      if (req.method === "POST" && (pathname === "/api/vocab-review" || pathname === "/api/vocab/review")) {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const progress = loadUserProgress();
        const res = applyVocabReviewMutation(progress, body);
        if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status);

        saveUserProgress(progress);
        return jsonResponse({
          ok: true,
          cardState: res.cardState,
          revlog: res.revlog,
          vocabProgress: progress.vocabProgress,
          streak: progress.streak,
        });
      }

      if (req.method === "POST" && pathname === "/api/daily-log") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const date = String(body.date ?? todayLocalYmd()).slice(0, 10);
        const progress = loadUserProgress();
        const existing: DailyLogEntry = progress.dailyLog[date] ?? {
          date,
          updatedAt: new Date().toISOString(),
        };

        if (body.fatigue !== undefined) existing.fatigue = Math.min(5, Math.max(1, Number(body.fatigue)));
        if (body.sleepHours !== undefined) existing.sleepHours = Math.min(16, Math.max(0, Number(body.sleepHours)));
        if (body.focusScore !== undefined) existing.focusScore = Math.min(5, Math.max(1, Number(body.focusScore)));
        if (body.notes !== undefined) existing.notes = String(body.notes);
        if (body.caffeineTiming !== undefined) existing.caffeineTiming = String(body.caffeineTiming);
        if (body.morningDone !== undefined) existing.morningDone = Boolean(body.morningDone);
        if (body.afternoonDone !== undefined) existing.afternoonDone = Boolean(body.afternoonDone);
        existing.updatedAt = new Date().toISOString();

        progress.dailyLog[date] = existing;
        refreshMeaningfulStreak(progress);
        saveUserProgress(progress);

        return jsonResponse({
          ok: true,
          entry: existing,
          dailyLog: progress.dailyLog,
          streak: progress.streak,
        });
      }

      if (req.method === "POST" && pathname === "/api/tools-state") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const progress = loadUserProgress();

        if (body.questionToolsState && typeof body.questionToolsState === "object" && !Array.isArray(body.questionToolsState)) {
          const mapObj = body.questionToolsState as Record<string, unknown>;
          for (const [qId, rawPatch] of Object.entries(mapObj)) {
            const cleanId = String(qId ?? "").trim();
            if (!cleanId || !rawPatch || typeof rawPatch !== "object") continue;
            progress.questionToolsState[cleanId] = normalizeToolStatePatch(
              progress.questionToolsState[cleanId],
              rawPatch as Record<string, unknown>
            );
          }
          saveUserProgress(progress);
          return jsonResponse({
            ok: true,
            questionToolsState: progress.questionToolsState,
          });
        }

        const questionId = String(body.questionId ?? "").trim();
        if (!questionId) {
          return jsonResponse({ ok: false, error: "questionId is required" }, 400);
        }
        const patchSource =
          body.state && typeof body.state === "object"
            ? (body.state as Record<string, unknown>)
            : body;
        const nextState = normalizeToolStatePatch(progress.questionToolsState[questionId], patchSource);
        progress.questionToolsState[questionId] = nextState;
        saveUserProgress(progress);

        return jsonResponse({
          ok: true,
          questionId,
          state: nextState,
          questionToolsState: progress.questionToolsState,
        });
      }

      if (req.method === "POST" && pathname === "/api/sync-outbox") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const rawEvents = Array.isArray(body)
          ? body
          : Array.isArray(body.events)
            ? body.events
            : Array.isArray(body.outbox)
              ? body.outbox
              : [];

        const progress = loadUserProgress();
        let applied = 0;
        let deduplicated = 0;
        let skipped = 0;
        const errors: Array<{ index: number; eventId: string; error: string }> = [];

        rawEvents.forEach((rawEv, index) => {
          if (!rawEv || typeof rawEv !== "object") {
            skipped += 1;
            return;
          }
          const ev = rawEv as Record<string, unknown>;
          const evId = String(ev.id ?? ev.clientEventId ?? ev.idempotencyKey ?? "").trim();
          if (hasProcessedEvent(progress, evId)) {
            deduplicated += 1;
            return;
          }

          const rawType = String(ev.type ?? ev.action ?? ev.kind ?? "").trim().toLowerCase();
          const payload =
            ev.payload && typeof ev.payload === "object"
              ? (ev.payload as Record<string, unknown>)
              : ev.body && typeof ev.body === "object"
                ? (ev.body as Record<string, unknown>)
                : ev;

          let handled = true;
          let errMsg = "";

          if (rawType === "attempt" || rawType === "post_attempt" || rawType === "/api/attempt") {
            const r = applyAttemptMutation(progress, payload);
            if (!r.ok) {
              handled = false;
              errMsg = r.error;
            }
          } else if (
            rawType === "miss_journal" ||
            rawType === "miss-journal" ||
            rawType === "miss_journal_upsert" ||
            rawType === "/api/miss-journal"
          ) {
            const r = applyMissJournalUpsertMutation(progress, payload);
            if (!r.ok) {
              handled = false;
              errMsg = r.error;
            }
          } else if (
            rawType === "miss_journal_fsrs" ||
            rawType === "fsrs_review" ||
            rawType === "fsrs-review" ||
            rawType === "miss_fsrs_review"
          ) {
            const targetId = String(payload.id ?? ev.missId ?? ev.targetId ?? "").trim();
            const r = applyMissJournalFsrsMutation(progress, targetId, payload);
            if (!r.ok) {
              handled = false;
              errMsg = r.error;
            }
          } else if (
            rawType === "vocab_review" ||
            rawType === "vocab-review" ||
            rawType === "/api/vocab-review" ||
            rawType === "/api/vocab/review"
          ) {
            const r = applyVocabReviewMutation(progress, payload);
            if (!r.ok) {
              handled = false;
              errMsg = r.error;
            }
          } else if (
            rawType === "tools_state" ||
            rawType === "tools-state" ||
            rawType === "/api/tools-state"
          ) {
            const qId = String(payload.questionId ?? "").trim();
            if (!qId) {
              handled = false;
              errMsg = "questionId is required";
            } else {
              const patchSrc =
                payload.state && typeof payload.state === "object"
                  ? (payload.state as Record<string, unknown>)
                  : payload;
              progress.questionToolsState[qId] = normalizeToolStatePatch(
                progress.questionToolsState[qId],
                patchSrc
              );
            }
          } else if (rawType === "toggle_mark" || rawType === "toggle-mark") {
            const qId = String(payload.questionId ?? "").trim();
            if (!qId) {
              handled = false;
              errMsg = "questionId is required";
            } else {
              const idx = progress.markedIds.indexOf(qId);
              if (idx >= 0) progress.markedIds.splice(idx, 1);
              else progress.markedIds.push(qId);
            }
          } else if (rawType === "daily_log" || rawType === "daily-log") {
            const date = String(payload.date ?? todayLocalYmd()).slice(0, 10);
            const existing: DailyLogEntry = progress.dailyLog[date] ?? {
              date,
              updatedAt: new Date().toISOString(),
            };
            if (payload.fatigue !== undefined) existing.fatigue = Math.min(5, Math.max(1, Number(payload.fatigue)));
            if (payload.sleepHours !== undefined) existing.sleepHours = Math.min(16, Math.max(0, Number(payload.sleepHours)));
            if (payload.focusScore !== undefined) existing.focusScore = Math.min(5, Math.max(1, Number(payload.focusScore)));
            if (payload.notes !== undefined) existing.notes = String(payload.notes);
            if (payload.caffeineTiming !== undefined) existing.caffeineTiming = String(payload.caffeineTiming);
            if (payload.morningDone !== undefined) existing.morningDone = Boolean(payload.morningDone);
            if (payload.afternoonDone !== undefined) existing.afternoonDone = Boolean(payload.afternoonDone);
            existing.updatedAt = new Date().toISOString();
            progress.dailyLog[date] = existing;
          } else {
            handled = false;
            errMsg = `Unsupported outbox event type: ${rawType || "unknown"}`;
          }

          if (handled) {
            recordProcessedEvent(progress, evId);
            applied += 1;
          } else {
            errors.push({ index, eventId: evId, error: errMsg });
          }
        });

        if (
          body.questionToolsState &&
          typeof body.questionToolsState === "object" &&
          !Array.isArray(body.questionToolsState)
        ) {
          for (const [qId, rawPatch] of Object.entries(body.questionToolsState as Record<string, unknown>)) {
            const cleanId = String(qId ?? "").trim();
            if (!cleanId || !rawPatch || typeof rawPatch !== "object") continue;
            progress.questionToolsState[cleanId] = normalizeToolStatePatch(
              progress.questionToolsState[cleanId],
              rawPatch as Record<string, unknown>
            );
          }
        }

        saveUserProgress(progress);
        const coachSnapshot = getLatestCoachSnapshot();

        return jsonResponse({
          ok: true,
          applied,
          deduplicated,
          skipped,
          errors,
          processedEventIdsCount: progress.processedEventIds.length,
          questionToolsState: progress.questionToolsState,
          userProgress: progress,
          coachSnapshot,
        });
      }

      const handleMissJournalUpsert = (
        req: Request,
        body: Record<string, unknown>,
        forcedId?: string
      ): Response => {
        const progress = loadUserProgress();
        const idempotencyKey = !forcedId ? extractIdempotencyKey(req, body) : "";
        if (idempotencyKey && hasProcessedEvent(progress, idempotencyKey)) {
          const enriched = enrichMissEntriesNonDestructive(progress.missJournal);
          const lastEntry = enriched[enriched.length - 1] ?? null;
          return jsonResponse({
            ok: true,
            deduplicated: true,
            entry: lastEntry,
            missJournal: enriched,
            coldResolveQueue: getColdResolveQueue(enriched),
          });
        }

        const res = applyMissJournalUpsertMutation(progress, body, forcedId);
        if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status);

        recordProcessedEvent(progress, idempotencyKey);
        saveUserProgress(progress);
        const enriched = enrichMissEntriesNonDestructive(progress.missJournal);
        const enrichedEntry = res.entry.rootCause
          ? res.entry
          : { ...res.entry, inferredRootCause: inferRootCause(res.entry) };
        return jsonResponse({
          ok: true,
          entry: enrichedEntry,
          ...(res.revlog ? { revlog: res.revlog } : {}),
          missJournal: enriched,
          coldResolveQueue: getColdResolveQueue(enriched),
        });
      };

      if (req.method === "POST" && pathname === "/api/miss-journal") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        return handleMissJournalUpsert(req, body);
      }

      if (req.method === "PUT" && pathname.startsWith("/api/miss-journal/")) {
        const id = decodeURIComponent(pathname.slice("/api/miss-journal/".length)).trim();
        if (!id || id === "resolve" || id === "export" || id.includes("/")) {
          return jsonResponse({ ok: false, error: "Invalid miss journal entry id" }, 400);
        }
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        return handleMissJournalUpsert(req, body, id);
      }

      if (req.method === "POST" && pathname.startsWith("/api/miss-journal/") && pathname.endsWith("/fsrs-review")) {
        const match = pathname.match(/^\/api\/miss-journal\/([^/]+)\/fsrs-review$/);
        if (!match) {
          return jsonResponse({ ok: false, error: "Invalid miss journal fsrs-review path" }, 400);
        }
        const id = decodeURIComponent(match[1]).trim();
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const progress = loadUserProgress();
        const idempotencyKey = extractIdempotencyKey(req, body);

        if (hasProcessedEvent(progress, idempotencyKey)) {
          const existingEntry = progress.missJournal.find((e) => e.id === id) ?? null;
          return jsonResponse({
            ok: true,
            deduplicated: true,
            entry: existingEntry
              ? existingEntry.rootCause
                ? existingEntry
                : { ...existingEntry, inferredRootCause: inferRootCause(existingEntry) }
              : null,
            coachSnapshot: getLatestCoachSnapshot(),
            missJournal: enrichMissEntriesNonDestructive(progress.missJournal),
            coldResolveQueue: getColdResolveQueue(progress.missJournal),
          });
        }

        const res = applyMissJournalFsrsMutation(progress, id, body);
        if (!res.ok) return jsonResponse({ ok: false, error: res.error }, res.status);

        recordProcessedEvent(progress, idempotencyKey);
        saveUserProgress(progress);
        const coachSnapshot = getLatestCoachSnapshot();

        return jsonResponse({
          ok: true,
          entry: res.entry.rootCause ? res.entry : { ...res.entry, inferredRootCause: inferRootCause(res.entry) },
          revlog: res.revlog,
          coachSnapshot,
          missJournal: enrichMissEntriesNonDestructive(progress.missJournal),
          coldResolveQueue: getColdResolveQueue(progress.missJournal),
        });
      }

      if (req.method === "POST" && pathname === "/api/miss-journal/resolve") {
        const body = (await readJsonWithLimit(req)) as Record<string, unknown>;
        const id = String(body.id ?? "").trim();
        const questionId = String(body.questionId ?? "").trim();
        if (!id && !questionId) {
          return jsonResponse({ ok: false, error: "id or questionId is required" }, 400);
        }
        if (typeof body.passed !== "boolean") {
          return jsonResponse({ ok: false, error: "passed (boolean) is required" }, 400);
        }

        const progress = loadUserProgress();
        let idx = id ? progress.missJournal.findIndex((e) => e.id === id) : -1;
        if (idx < 0 && questionId) {
          idx = progress.missJournal.findIndex(
            (e) => e.questionId === questionId && !e.coldResolved
          );
          if (idx < 0) {
            for (let i = progress.missJournal.length - 1; i >= 0; i--) {
              if (progress.missJournal[i].questionId === questionId) {
                idx = i;
                break;
              }
            }
          }
        }

        if (idx < 0) {
          return jsonResponse({ ok: false, error: "Miss journal entry not found" }, 404);
        }

        const entry = progress.missJournal[idx];
        entry.coldAttempts = (Number(entry.coldAttempts) || 0) + 1;
        if (body.passed === true) {
          entry.coldResolved = true;
          entry.coldResolvedAt = new Date().toISOString();
        }
        progress.missJournal[idx] = entry;
        saveUserProgress(progress);

        return jsonResponse({
          ok: true,
          entry,
          missJournal: progress.missJournal,
          coldResolveQueue: getColdResolveQueue(progress.missJournal),
        });
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/miss-journal/")) {
        const id = decodeURIComponent(pathname.slice("/api/miss-journal/".length)).trim();
        if (!id || id === "resolve") {
          return jsonResponse({ ok: false, error: "Miss journal entry id is required" }, 400);
        }

        const progress = loadUserProgress();
        const idx = progress.missJournal.findIndex((e) => e.id === id);
        if (idx < 0) {
          return jsonResponse({ ok: false, error: "Miss journal entry not found" }, 404);
        }

        progress.missJournal.splice(idx, 1);
        saveUserProgress(progress);

        return jsonResponse({
          ok: true,
          missJournal: progress.missJournal,
          coldResolveQueue: getColdResolveQueue(progress.missJournal),
        });
      }

      if (req.method === "POST" && pathname === "/api/import-json") {
        const body = (await readJsonWithLimit(req)) as unknown;
        let itemsRaw: unknown[] = [];

        if (Array.isArray(body)) {
          itemsRaw = body;
        } else if (body && typeof body === "object") {
          const obj = body as Record<string, unknown>;
          if (Array.isArray(obj.questions)) {
            itemsRaw = obj.questions;
          } else if (typeof obj.jsonText === "string") {
            const parsed = JSON.parse(obj.jsonText);
            if (!Array.isArray(parsed)) {
              return jsonResponse({ ok: false, error: "JSON payload must be an array of questions" }, 400);
            }
            itemsRaw = parsed;
          }
        }

        if (itemsRaw.length === 0) {
          return jsonResponse({ ok: false, error: "No valid questions found in JSON payload" }, 400);
        }

        const progress = loadUserProgress();
        const existingIds = new Set(getMergedQuestions(progress).map((q) => q.id));
        const added: QuestionItem[] = [];

        itemsRaw.forEach((raw, idx) => {
          if (!raw || typeof raw !== "object") return;
          const norm = normalizeImportedQuestion(raw as Record<string, unknown>, idx);
          if (!norm) return;
          if (existingIds.has(norm.id)) {
            norm.id = `${norm.id}-${Date.now().toString(36).slice(-4)}-${idx}`;
          }
          existingIds.add(norm.id);
          progress.importedQuestions.push(norm);
          added.push(norm);
        });

        saveUserProgress(progress);
        return jsonResponse({
          ok: true,
          addedCount: added.length,
          totalImported: progress.importedQuestions.length,
          addedQuestions: added,
        });
      }

      if (req.method === "POST" && pathname === "/api/import-pdf") {
        const clRaw = req.headers.get("content-length");
        if (clRaw !== null && Number(clRaw) > MAX_PDF_UPLOAD_BYTES) {
          return withRateHeaders(jsonResponse({ ok: false, error: "Payload too large" }, 413));
        }

        const formData = await req.formData();
        const file = formData.get("file");
        if (!(file instanceof File)) {
          return withRateHeaders(
            jsonResponse({ ok: false, error: "PDF file field 'file' is required" }, 400)
          );
        }
        if (file.size > MAX_PDF_UPLOAD_BYTES) {
          return withRateHeaders(jsonResponse({ ok: false, error: "Payload too large" }, 413));
        }

        const section = String(formData.get("section") ?? "auto");
        const domain = String(formData.get("domain") ?? "auto")
          .replace(/[\u0000-\u001F\u007F]/g, "")
          .trim()
          .slice(0, 80) || "auto";
        const safeSection = section === "RW" || section === "Math" ? section : "auto";

        ensureDir(PAPERS_DIR);
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "uploaded.pdf";
        const baseName = `${Date.now()}_${safeName}`;
        const resolvedPapersDir = path.resolve(PAPERS_DIR);
        const pdfPath = path.resolve(resolvedPapersDir, baseName);
        const outJsonPath = path.resolve(resolvedPapersDir, `${baseName}.ingested.json`);
        if (
          !pdfPath.startsWith(resolvedPapersDir + path.sep) ||
          !outJsonPath.startsWith(resolvedPapersDir + path.sep)
        ) {
          return withRateHeaders(jsonResponse({ ok: false, error: "Invalid upload filename" }, 400));
        }

        const bytes = await file.arrayBuffer();
        if (bytes.byteLength > MAX_PDF_UPLOAD_BYTES) {
          return withRateHeaders(jsonResponse({ ok: false, error: "Payload too large" }, 413));
        }
        writeFileSync(pdfPath, new Uint8Array(bytes));

        if (!existsSync(INGEST_SCRIPT)) {
          console.error("scripts/ingest_pdf.py not found");
          return withRateHeaders(
            jsonResponse({ ok: false, error: "PDF ingestion service unavailable" }, 500)
          );
        }

        const proc = Bun.spawn(
          [
            "python3",
            INGEST_SCRIPT,
            pdfPath,
            "--out",
            outJsonPath,
            "--section",
            safeSection,
            "--domain",
            domain,
          ],
          { stdout: "pipe", stderr: "pipe" }
        );

        const stdout = await new Response(proc.stdout).text();
        const stderr = await new Response(proc.stderr).text();
        const exitCode = await proc.exited;

        if (exitCode !== 0) {
          console.error(`PDF ingestion failed (exit ${exitCode}): ${stderr.slice(0, 1000)}`);
          return withRateHeaders(
            jsonResponse({ ok: false, error: `PDF ingestion failed (exit ${exitCode})` }, 500)
          );
        }

        const parsedItems = safeReadJson<unknown[]>(outJsonPath, []);
        const progress = loadUserProgress();
        const existingIds = new Set(getMergedQuestions(progress).map((q) => q.id));
        const added: QuestionItem[] = [];

        parsedItems.forEach((raw, idx) => {
          if (!raw || typeof raw !== "object") return;
          const norm = normalizeImportedQuestion(raw as Record<string, unknown>, idx);
          if (!norm) return;
          if (existingIds.has(norm.id)) {
            norm.id = `${norm.id}-${Date.now().toString(36).slice(-3)}`;
          }
          existingIds.add(norm.id);
          progress.importedQuestions.push(norm);
          added.push(norm);
        });

        saveUserProgress(progress);

        let stats: unknown = null;
        try {
          stats = JSON.parse(stdout);
        } catch {
          stats = { rawStdout: stdout.slice(0, 500) };
        }

        return withRateHeaders(
          jsonResponse({
            ok: true,
            addedCount: added.length,
            totalImported: progress.importedQuestions.length,
            pdfFile: baseName,
            stats,
          })
        );
      }

      if (isApiRoute) {
        return jsonResponse({ ok: false, error: "Not found" }, 404);
      }

      if (req.method === "GET") {
        return serveStatic(req, pathname);
      }

      return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        return withRateHeaders(jsonResponse({ ok: false, error: "Payload too large" }, 413));
      }
      if (err instanceof InvalidJsonError) {
        return withRateHeaders(jsonResponse({ ok: false, error: "Invalid JSON payload" }, 400));
      }
      console.error("RECALLITHM server error:", err);
      return withRateHeaders(
        jsonResponse(
          {
            ok: false,
            error: sanitizeClientError(err, "Internal server error"),
          },
          500
        )
      );
    }
}

console.log(`RECALLITHM server listening on http://${server.hostname}:${server.port}`);
