import type { FsrsReviewLogEntry } from "../../scripts/fsrs.ts";
import type { MissJournalEntry, MockHistoryScoreRecord } from "../../scripts/scoring.ts";
import {
  createEmptyUserProgress,
  type BackupArchiveV2,
  type BackupMergeSummary,
  type QuestionItem,
  type QuestionToolState,
  type StoredAttemptRecord,
  type UserProgressState,
  type VocabCardProgress,
} from "./types.ts";

const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB client safety bound

export function createBackupArchive(
  progress: UserProgressState,
  exportedAt: string = new Date().toISOString()
): BackupArchiveV2 {
  return {
    schemaVersion: 2,
    app: "recallithm",
    exportedAt,
    progress: structuredClone(progress),
  };
}

export function parseBackupArchive(rawText: string): UserProgressState {
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new Error("Backup file is empty.");
  }
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new Error("Backup file exceeds the 10 MB limit.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Backup JSON must be an object.");
  }
  const obj = parsed as Record<string, unknown>;
  // Supports both v2 wrapped archive ({ schemaVersion: 2, progress: {...} }) and legacy raw progress JSON
  const candidate =
    obj.progress && typeof obj.progress === "object" && !Array.isArray(obj.progress)
      ? (obj.progress as Partial<UserProgressState>)
      : (obj as Partial<UserProgressState>);

  const looksValid =
    Array.isArray(candidate.attempts) ||
    Array.isArray(candidate.missJournal) ||
    Array.isArray(candidate.mockHistory) ||
    Array.isArray(candidate.importedQuestions) ||
    (candidate.vocabProgress && typeof candidate.vocabProgress === "object") ||
    (candidate.settings && typeof candidate.settings === "object");

  if (!looksValid) {
    throw new Error("JSON does not look like a RECALLITHM progress backup.");
  }

  const base = createEmptyUserProgress();
  return {
    ...base,
    attempts: Array.isArray(candidate.attempts) ? (candidate.attempts as StoredAttemptRecord[]) : [],
    missJournal: Array.isArray(candidate.missJournal) ? (candidate.missJournal as MissJournalEntry[]) : [],
    vocabProgress:
      candidate.vocabProgress && typeof candidate.vocabProgress === "object"
        ? (candidate.vocabProgress as Record<string, VocabCardProgress>)
        : {},
    mockHistory: Array.isArray(candidate.mockHistory) ? (candidate.mockHistory as MockHistoryScoreRecord[]) : [],
    markedIds: Array.isArray(candidate.markedIds)
      ? candidate.markedIds.filter((x): x is string => typeof x === "string")
      : [],
    importedQuestions: Array.isArray(candidate.importedQuestions)
      ? (candidate.importedQuestions as QuestionItem[])
      : [],
    questionToolsState:
      candidate.questionToolsState && typeof candidate.questionToolsState === "object"
        ? (candidate.questionToolsState as Record<string, QuestionToolState>)
        : {},
    reviewLogs: Array.isArray(candidate.reviewLogs) ? (candidate.reviewLogs as FsrsReviewLogEntry[]) : [],
    dailyLogs: Array.isArray(candidate.dailyLogs) ? candidate.dailyLogs : [],
    settings: {
      ...base.settings,
      ...(candidate.settings && typeof candidate.settings === "object" ? candidate.settings : {}),
      studentProfile: {
        ...(candidate.settings?.studentProfile && typeof candidate.settings.studentProfile === "object"
          ? candidate.settings.studentProfile
          : {}),
      },
    },
    lastBackupAt: typeof candidate.lastBackupAt === "string" ? candidate.lastBackupAt : null,
    updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : base.updatedAt,
  };
}

function attemptKey(a: StoredAttemptRecord): string {
  return `${a.timestamp || ""}|${a.questionId}|${a.userAnswer ?? ""}|${a.mode || "drill"}`;
}

function missTimestampScore(m: MissJournalEntry): number {
  const candidates = [m.fsrs?.lastReview, m.coldResolvedAt, m.createdAt].filter(Boolean) as string[];
  let maxMs = 0;
  for (const iso of candidates) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

function mergeMissPair(existing: MissJournalEntry, incoming: MissJournalEntry): MissJournalEntry {
  const inNewer =
    (incoming.coldAttempts || 0) > (existing.coldAttempts || 0) ||
    (Boolean(incoming.coldResolved) && !existing.coldResolved) ||
    missTimestampScore(incoming) > missTimestampScore(existing);
  const primary = inNewer ? incoming : existing;
  const secondary = inNewer ? existing : incoming;
  return {
    ...secondary,
    ...primary,
    fixingRule: primary.fixingRule || secondary.fixingRule || "",
    whyMissed: primary.whyMissed || secondary.whyMissed || "",
    trapTemptation: primary.trapTemptation || secondary.trapTemptation || "",
    tags: Array.from(new Set([...(secondary.tags || []), ...(primary.tags || [])])),
  };
}

export function mergeUserProgress(
  local: UserProgressState,
  incoming: UserProgressState
): { merged: UserProgressState; summary: BackupMergeSummary } {
  const summary: BackupMergeSummary = {
    attemptsAdded: 0,
    missesMerged: 0,
    vocabMerged: 0,
    mocksAdded: 0,
    importedQuestionsAdded: 0,
    markedAdded: 0,
    toolStatesMerged: 0,
    reviewLogsAdded: 0,
  };

  // 1. Attempts (dedupe by composite key, preserve chronological order)
  const attemptMap = new Map<string, StoredAttemptRecord>();
  for (const a of local.attempts || []) attemptMap.set(attemptKey(a), a);
  for (const a of incoming.attempts || []) {
    const k = attemptKey(a);
    if (!attemptMap.has(k)) {
      attemptMap.set(k, a);
      summary.attemptsAdded += 1;
    }
  }
  const mergedAttempts = Array.from(attemptMap.values()).sort((a, b) =>
    String(a.timestamp || "").localeCompare(String(b.timestamp || ""))
  );

  // 2. Miss Journal (merge by id or questionId)
  const missById = new Map<string, MissJournalEntry>();
  const qidToId = new Map<string, string>();
  for (const m of local.missJournal || []) {
    missById.set(m.id, m);
    if (m.questionId) qidToId.set(m.questionId, m.id);
  }
  for (const m of incoming.missJournal || []) {
    const existingId = missById.has(m.id) ? m.id : m.questionId ? qidToId.get(m.questionId) : undefined;
    if (existingId && missById.has(existingId)) {
      const mergedEntry = mergeMissPair(missById.get(existingId)!, m);
      missById.set(existingId, mergedEntry);
      summary.missesMerged += 1;
    } else {
      missById.set(m.id, m);
      if (m.questionId) qidToId.set(m.questionId, m.id);
      summary.missesMerged += 1;
    }
  }

  // 3. Vocab FSRS progress (keep higher reps or newer lastReview)
  const mergedVocab: Record<string, VocabCardProgress> = { ...(local.vocabProgress || {}) };
  for (const [vid, card] of Object.entries(incoming.vocabProgress || {})) {
    const cur = mergedVocab[vid];
    if (!cur) {
      mergedVocab[vid] = card;
      summary.vocabMerged += 1;
      continue;
    }
    const curMs = Date.parse(cur.fsrs?.lastReview || "") || 0;
    const inMs = Date.parse(card.fsrs?.lastReview || "") || 0;
    if ((card.reps || 0) > (cur.reps || 0) || inMs > curMs) {
      mergedVocab[vid] = card;
      summary.vocabMerged += 1;
    }
  }

  // 4. Mock history (dedupe by id or timestamp+total)
  const mockMap = new Map<string, MockHistoryScoreRecord>();
  const mockKey = (m: MockHistoryScoreRecord) => m.id || `${m.timestamp || ""}|${m.total}|${m.rw}|${m.math}`;
  for (const m of local.mockHistory || []) mockMap.set(mockKey(m), m);
  for (const m of incoming.mockHistory || []) {
    const k = mockKey(m);
    if (!mockMap.has(k)) {
      mockMap.set(k, m);
      summary.mocksAdded += 1;
    }
  }
  const mergedMocks = Array.from(mockMap.values()).sort((a, b) =>
    String(a.timestamp || "").localeCompare(String(b.timestamp || ""))
  );

  // 5. Marked IDs (union)
  const markedSet = new Set(local.markedIds || []);
  for (const id of incoming.markedIds || []) {
    if (!markedSet.has(id)) {
      markedSet.add(id);
      summary.markedAdded += 1;
    }
  }

  // 6. Imported Questions (dedupe by id)
  const impMap = new Map<string, QuestionItem>();
  for (const q of local.importedQuestions || []) impMap.set(q.id, q);
  for (const q of incoming.importedQuestions || []) {
    if (!impMap.has(q.id)) {
      impMap.set(q.id, q);
      summary.importedQuestionsAdded += 1;
    }
  }

  // 7. Question Tool States (newer updatedAt wins)
  const mergedTools: Record<string, QuestionToolState> = { ...(local.questionToolsState || {}) };
  for (const [qid, ts] of Object.entries(incoming.questionToolsState || {})) {
    const cur = mergedTools[qid];
    if (!cur || Number(ts?.updatedAt || 0) > Number(cur.updatedAt || 0)) {
      mergedTools[qid] = ts;
      summary.toolStatesMerged += 1;
    }
  }

  // 8. Review Logs (dedupe by id or itemId+timestamp+grade)
  const logMap = new Map<string, FsrsReviewLogEntry>();
  const logKey = (l: FsrsReviewLogEntry) => l.id || `${l.itemId}|${l.timestamp}|${l.grade}`;
  for (const l of local.reviewLogs || []) logMap.set(logKey(l), l);
  for (const l of incoming.reviewLogs || []) {
    const k = logKey(l);
    if (!logMap.has(k)) {
      logMap.set(k, l);
      summary.reviewLogsAdded += 1;
    }
  }
  const mergedLogs = Array.from(logMap.values())
    .sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")))
    .slice(-5000);

  // 9. Settings (local non-empty values take precedence; fill missing from incoming)
  const lp = local.settings?.studentProfile || {};
  const ip = incoming.settings?.studentProfile || {};
  const mergedSettings = {
    fsrsRetention: local.settings?.fsrsRetention ?? incoming.settings?.fsrsRetention ?? 0.9,
    autoFsrsOnNext: local.settings?.autoFsrsOnNext ?? incoming.settings?.autoFsrsOnNext ?? true,
    analyticsConsent: Boolean(local.settings?.analyticsConsent || incoming.settings?.analyticsConsent),
    spoilerShieldEnabled: local.settings?.spoilerShieldEnabled ?? incoming.settings?.spoilerShieldEnabled ?? true,
    completedBluebookTests: Array.from(
      new Set([
        ...(local.settings?.completedBluebookTests || []),
        ...(incoming.settings?.completedBluebookTests || []),
      ])
    ),
    studentProfile: {
      displayName: lp.displayName || ip.displayName,
      examDate: lp.examDate || ip.examDate,
      targetScore: lp.targetScore ?? ip.targetScore,
      baselineScore: lp.baselineScore ?? ip.baselineScore,
    },
  };

  const merged: UserProgressState = {
    schemaVersion: 2,
    attempts: mergedAttempts,
    missJournal: Array.from(missById.values()),
    vocabProgress: mergedVocab,
    mockHistory: mergedMocks,
    markedIds: Array.from(markedSet),
    importedQuestions: Array.from(impMap.values()),
    questionToolsState: mergedTools,
    reviewLogs: mergedLogs,
    dailyLogs: local.dailyLogs?.length ? local.dailyLogs : incoming.dailyLogs || [],
    settings: mergedSettings,
    lastBackupAt: local.lastBackupAt || incoming.lastBackupAt || null,
    updatedAt: new Date().toISOString(),
  };

  return { merged, summary };
}
