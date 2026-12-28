import {
  clampRetention,
  initFsrsCard,
  reviewFsrsCardWithLog,
  type FsrsRating,
} from "../../scripts/fsrs.ts";
import {
  inferRootCause,
  isSprEquivalent,
  normalizeErrorCategory,
  predictSectionScore,
  routeModule2,
  type MissJournalEntry,
  type MissRootCause,
  type MockHistoryScoreRecord,
} from "../../scripts/scoring.ts";
import { createBackupArchive, mergeUserProgress, parseBackupArchive } from "./backup.ts";
import {
  buildNeutralBaseline,
  buildSkillsByDomainMap,
  computeDynamicMaxDueDate,
  computeLocalDerivedState,
  getTodayLocalYmd,
} from "./coach_snapshot.ts";
import {
  isQuestionSpoilerBlocked,
  normalizeCompletedTests,
  summarizeSpoilerShield,
} from "./spoiler_shield.ts";
import { computeBackupFreshness, type StorageAdapter } from "./storage.ts";
import type {
  BackupFreshnessStatus,
  BackupMergeSummary,
  QuestionItem,
  StoredAttemptRecord,
  UserProgressState,
  VocabItem,
} from "./types.ts";

export interface LocalEngineDeps {
  storage: StorageAdapter;
  loadStarterBank: () => Promise<QuestionItem[]>;
  loadVocabBank: () => Promise<VocabItem[]>;
}

export interface LocalEngine {
  init(): Promise<void>;
  handleRequest(url: string, init?: RequestInit): Promise<Response>;
  exportBackup(): Promise<{ filename: string; json: string; exportedAt: string }>;
  importMergeBackup(rawJson: string): Promise<{ summary: BackupMergeSummary; progress: UserProgressState }>;
  getBackupFreshness(): Promise<BackupFreshnessStatus>;
  getProgress(): Promise<UserProgressState>;
}

function jsonResp(body: unknown, status: number = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...(extraHeaders || {}),
    },
  });
}

function textResp(body: string, contentType: string, extraHeaders?: Record<string, string>): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      ...(extraHeaders || {}),
    },
  });
}

async function parseJsonBody(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init || init.body === undefined || init.body === null) return {};
  if (typeof init.body === "string") {
    try {
      const parsed = JSON.parse(init.body);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

function gradeAnswer(q: QuestionItem | undefined, userAnswer: string): boolean {
  if (!q) return false;
  const cleanUser = String(userAnswer || "").trim();
  if (!cleanUser) return false;
  if (q.type === "spr") {
    const candidates = Array.isArray(q.accepted_answers) && q.accepted_answers.length > 0
      ? q.accepted_answers
      : [q.answer];
    return isSprEquivalent(cleanUser, candidates.join(", "));
  }
  return cleanUser.toUpperCase() === String(q.answer || "").trim().toUpperCase();
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? "");
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function createLocalEngine(deps: LocalEngineDeps): LocalEngine {
  let starterQuestions: QuestionItem[] = [];
  let vocabBank: VocabItem[] = [];
  let initialized = false;

  async function ensureLoaded(): Promise<void> {
    if (initialized) return;
    const [starter, vocab] = await Promise.all([
      deps.loadStarterBank().catch(() => [] as QuestionItem[]),
      deps.loadVocabBank().catch(() => [] as VocabItem[]),
    ]);
    starterQuestions = Array.isArray(starter) ? starter : [];
    vocabBank = Array.isArray(vocab) ? vocab : [];
    await deps.storage.requestPersistence().catch(() => null);
    initialized = true;
  }

  function allUnfilteredQuestions(progress: UserProgressState): QuestionItem[] {
    const byId = new Map<string, QuestionItem>();
    for (const q of starterQuestions) {
      if (q && q.id) byId.set(q.id, q);
    }
    for (const q of progress.importedQuestions || []) {
      if (q && q.id) byId.set(q.id, q);
    }
    return Array.from(byId.values());
  }

  function combinedQuestions(progress: UserProgressState): QuestionItem[] {
    return allUnfilteredQuestions(progress)
      .filter((q) => !isQuestionSpoilerBlocked(q, progress.settings))
      .map((q) => ({ ...q, spoiler_safe: true }));
  }

  function buildFullBootstrap(progress: UserProgressState) {
    const unfiltered = allUnfilteredQuestions(progress);
    const spoilerStats = summarizeSpoilerShield(unfiltered, progress.settings);
    const allQ = combinedQuestions(progress);
    const derived = computeLocalDerivedState(progress, allQ);
    const skillsByDomain = buildSkillsByDomainMap(derived.enrichedQuestions);
    const examDate = derived.coachSnapshot.exam_date;
    const targetScore = derived.coachSnapshot.target_score;

    return {
      ok: true,
      mode: "static-local",
      serverTime: derived.coachSnapshot.serverTime,
      questions: derived.enrichedQuestions,
      practice4Bank: [],
      practice5Bank: [],
      practice5MissedCount: 0,
      practice6Bank: [],
      practice6MissedCount: 0,
      richMediaFixture: [],
      vocab: vocabBank,
      baseline: buildNeutralBaseline(examDate, targetScore),
      userProgress: progress,
      questionToolsState: progress.questionToolsState,
      reviewLogs: progress.reviewLogs,
      analytics: derived.analytics,
      coachSnapshot: derived.coachSnapshot,
      dynamicSchedule: [],
      officialCbCount: derived.enrichedQuestions.filter((q) => q.source === "official_cb").length,
      quarantinedSpoilerCount: spoilerStats.totalBlocked,
      quarantinedByTest: spoilerStats.byTest,
      calibratedCloneCount: derived.enrichedQuestions.filter((q) => q.source === "arif_calibrated_clone").length,
      skillsByDomain,
      examDayTips: { updated_at: "", exam_date: examDate, bluebook_buffer_points: 50, categories: [] },
      missJournal: progress.missJournal,
      coldResolveQueue: derived.coldResolveQueue,
    };
  }

  async function exportBackup(): Promise<{ filename: string; json: string; exportedAt: string }> {
    await ensureLoaded();
    const progress = await deps.storage.loadProgress();
    const exportedAt = new Date().toISOString();
    progress.lastBackupAt = exportedAt;
    await deps.storage.saveProgress(progress);
    const archive = createBackupArchive(progress, exportedAt);
    const ymd = getTodayLocalYmd();
    return {
      filename: `recallithm-backup-${ymd}.json`,
      json: JSON.stringify(archive, null, 2),
      exportedAt,
    };
  }

  async function importMergeBackup(rawJson: string): Promise<{ summary: BackupMergeSummary; progress: UserProgressState }> {
    await ensureLoaded();
    const incoming = parseBackupArchive(rawJson);
    const local = await deps.storage.loadProgress();
    const { merged, summary } = mergeUserProgress(local, incoming);
    await deps.storage.saveProgress(merged);
    return { summary, progress: merged };
  }

  async function getBackupFreshness(): Promise<BackupFreshnessStatus> {
    await ensureLoaded();
    const [progress, persisted] = await Promise.all([
      deps.storage.loadProgress(),
      deps.storage.getPersistenceStatus(),
    ]);
    return computeBackupFreshness(progress, persisted);
  }

  async function handleRequest(rawUrl: string, init?: RequestInit): Promise<Response> {
    await ensureLoaded();
    const method = String(init?.method || "GET").toUpperCase();
    const parsedUrl = new URL(rawUrl, "https://recallithm.local");
    const pathname = parsedUrl.pathname;

    if (method === "GET" && pathname === "/api/health") {
      const progress = await deps.storage.loadProgress();
      const allQ = combinedQuestions(progress);
      return jsonResp({
        ok: true,
        service: "recallithm-static-idb",
        mode: "static",
        storageMode: deps.storage.mode,
        starterCount: starterQuestions.length,
        totalActiveQuestions: allQ.length,
        vocabCount: vocabBank.length,
        importedCount: progress.importedQuestions.length,
        attemptsCount: progress.attempts.length,
        missJournalCount: progress.missJournal.length,
        schemaVersion: 2,
        lastBackupAt: progress.lastBackupAt,
      });
    }

    if (method === "GET" && pathname === "/api/bootstrap") {
      const progress = await deps.storage.loadProgress();
      return jsonResp(buildFullBootstrap(progress));
    }

    if (method === "GET" && pathname === "/api/coach-snapshot") {
      const progress = await deps.storage.loadProgress();
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp(derived.coachSnapshot);
    }

    if (method === "GET" && pathname === "/api/facets") {
      const progress = await deps.storage.loadProgress();
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp({
        ok: true,
        summary: derived.facetSummary,
        skillsByDomain: buildSkillsByDomainMap(derived.enrichedQuestions),
      });
    }

    if (method === "GET" && pathname === "/api/analytics/faceted") {
      const progress = await deps.storage.loadProgress();
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp({
        ok: true,
        attempts: progress.attempts.length,
        domain_stats: derived.analytics.domain_stats,
        skills: derived.coachSnapshot.all_skills,
      });
    }

    if (method === "GET" && pathname === "/api/db-stats") {
      const progress = await deps.storage.loadProgress();
      const freshness = await getBackupFreshness();
      return jsonResp({
        ok: true,
        engine: "IndexedDB (Static Browser Mode)",
        attempts: progress.attempts.length,
        missJournal: progress.missJournal.length,
        importedQuestions: progress.importedQuestions.length,
        storagePersisted: freshness.storagePersisted,
        lastBackupAt: freshness.lastBackupAt,
      });
    }

    if (method === "POST" && pathname === "/api/score-calc") {
      const body = await parseJsonBody(init);
      const rwM1 = Math.max(0, Math.min(27, Number(body.rwM1 ?? body.rw_m1 ?? 18)));
      const rwM2 = Math.max(0, Math.min(27, Number(body.rwM2 ?? body.rw_m2 ?? 18)));
      const mathM1 = Math.max(0, Math.min(22, Number(body.mathM1 ?? body.math_m1 ?? 15)));
      const mathM2 = Math.max(0, Math.min(22, Number(body.mathM2 ?? body.math_m2 ?? 14)));

      const rwTrack = routeModule2("RW", rwM1, 27);
      const mathTrack = routeModule2("Math", mathM1, 22);
      const rw = predictSectionScore("RW", rwM1, 27, rwM2, 27, rwTrack);
      const math = predictSectionScore("Math", mathM1, 22, mathM2, 22, mathTrack);
      const total = rw + math;
      return jsonResp({
        ok: true,
        rw,
        math,
        total,
        rwTrack,
        mathTrack,
        rw_track: rwTrack,
        math_track: mathTrack,
        bluebookBufferedTotal: Math.max(400, total - 50),
      });
    }

    if (method === "POST" && pathname === "/api/attempt") {
      const body = await parseJsonBody(init);
      const progress = await deps.storage.loadProgress();
      const allQ = combinedQuestions(progress);
      const q = allQ.find((item) => item.id === String(body.questionId || ""));
      const userAnswer = String(body.userAnswer ?? "");
      const correct = gradeAnswer(q, userAnswer);
      const record: StoredAttemptRecord = {
        questionId: String(body.questionId || q?.id || ""),
        section: ((body.section || q?.section || "RW") === "Math" ? "Math" : "RW"),
        domain: String(body.domain || q?.domain || "Standard English Conventions"),
        firstAnswer: body.firstAnswer !== undefined ? String(body.firstAnswer) : userAnswer,
        userAnswer,
        correct,
        timeSec: Math.max(1, Math.round(Number(body.timeSec || 1))),
        changedAnswerCount: Math.max(0, Math.round(Number(body.changedAnswerCount || 0))),
        mode: (body.mode === "mock" || body.mode === "cold_resolve" || body.mode === "rush"
          ? body.mode
          : "drill"),
        timestamp: new Date().toISOString(),
      };
      progress.attempts.push(record);
      await deps.storage.saveProgress(progress);
      const derived = computeLocalDerivedState(progress, allQ);
      return jsonResp({
        ok: true,
        correct,
        attempt: record,
        userProgress: progress,
        analytics: derived.analytics,
        coachSnapshot: derived.coachSnapshot,
        dynamicSchedule: [],
      });
    }

    if (method === "POST" && pathname === "/api/miss-journal") {
      const body = await parseJsonBody(init);
      const progress = await deps.storage.loadProgress();
      const todayYmd = getTodayLocalYmd();
      const incomingId = typeof body.id === "string" && body.id.trim() ? body.id.trim() : "";
      const qid = String(body.questionId || "").trim();
      const existingIdx = progress.missJournal.findIndex(
        (m) => (incomingId && m.id === incomingId) || (!incomingId && qid && m.questionId === qid && !m.coldResolved)
      );

      const errorCategory = normalizeErrorCategory(
        typeof body.errorCategory === "string"
          ? body.errorCategory
          : typeof body.error_category === "string"
          ? body.error_category
          : typeof body.rootCause === "string"
          ? body.rootCause
          : undefined
      );
      const section: "RW" | "Math" = body.section === "Math" ? "Math" : "RW";
      const entryBase: MissJournalEntry = {
        id: existingIdx >= 0 ? progress.missJournal[existingIdx].id : incomingId || `mj-${Date.now().toString(36)}`,
        questionId: qid || (existingIdx >= 0 ? progress.missJournal[existingIdx].questionId : ""),
        cb_qid: typeof body.cb_qid === "string" ? body.cb_qid : existingIdx >= 0 ? progress.missJournal[existingIdx].cb_qid : undefined,
        section,
        domain: String(body.domain || (existingIdx >= 0 ? progress.missJournal[existingIdx].domain : "General")),
        skill: String(body.skill || (existingIdx >= 0 ? progress.missJournal[existingIdx].skill : "")),
        dayLogged: Number(body.dayLogged || 1),
        whyMissed: String(body.whyMissed ?? (existingIdx >= 0 ? progress.missJournal[existingIdx].whyMissed : "")),
        trapTemptation: String(body.trapTemptation ?? (existingIdx >= 0 ? progress.missJournal[existingIdx].trapTemptation : "")),
        fixingRule: String(body.fixingRule ?? (existingIdx >= 0 ? progress.missJournal[existingIdx].fixingRule : "")),
        rootCause: inferRootCause({
          rootCause: (typeof body.rootCause === "string" ? body.rootCause : undefined) as MissRootCause | undefined,
          section,
          whyMissed: typeof body.whyMissed === "string" ? body.whyMissed : "",
          trapTemptation: typeof body.trapTemptation === "string" ? body.trapTemptation : "",
          fixingRule: typeof body.fixingRule === "string" ? body.fixingRule : "",
        }),
        errorCategory,
        tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t)) : existingIdx >= 0 ? progress.missJournal[existingIdx].tags : [],
        coldResolved: existingIdx >= 0 ? Boolean(progress.missJournal[existingIdx].coldResolved) : false,
        coldAttempts: existingIdx >= 0 ? Number(progress.missJournal[existingIdx].coldAttempts || 0) : 0,
        createdAt: existingIdx >= 0 ? progress.missJournal[existingIdx].createdAt : new Date().toISOString(),
        fsrs: existingIdx >= 0 && progress.missJournal[existingIdx].fsrs ? progress.missJournal[existingIdx].fsrs : initFsrsCard(todayYmd),
      };

      if (existingIdx >= 0) {
        progress.missJournal[existingIdx] = entryBase;
      } else {
        progress.missJournal.push(entryBase);
      }
      await deps.storage.saveProgress(progress);
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp({
        ok: true,
        entry: entryBase,
        missJournal: progress.missJournal,
        coldResolveQueue: derived.coldResolveQueue,
        coachSnapshot: derived.coachSnapshot,
      });
    }

    const fsrsReviewMatch = pathname.match(/^\/api\/miss-journal\/([^/]+)\/fsrs-review$/);
    if (method === "POST" && fsrsReviewMatch) {
      const missId = decodeURIComponent(fsrsReviewMatch[1]);
      const body = await parseJsonBody(init);
      const progress = await deps.storage.loadProgress();
      const entry = progress.missJournal.find((m) => m.id === missId);
      if (!entry) return jsonResp({ ok: false, error: "Miss journal entry not found" }, 404);

      const ratingNum = Number(body.rating || 3);
      const rating: FsrsRating = ratingNum === 1 ? 1 : ratingNum === 2 ? 2 : ratingNum === 4 ? 4 : 3;
      const todayYmd = getTodayLocalYmd();
      const retention = clampRetention(progress.settings?.fsrsRetention ?? 0.9);
      const maxDueDate = computeDynamicMaxDueDate(progress, todayYmd);

      const { card, revlog } = reviewFsrsCardWithLog(entry.fsrs || initFsrsCard(todayYmd), rating, todayYmd, {
        requestRetention: retention,
        maxDueDate,
        itemId: entry.id,
        target: "question",
      });

      entry.fsrs = card;
      entry.coldAttempts = Number(entry.coldAttempts || 0) + 1;
      if (rating >= 3) {
        entry.coldResolved = true;
        entry.coldResolvedAt = new Date().toISOString();
      } else {
        entry.coldResolved = false;
      }
      progress.reviewLogs.push(revlog);
      await deps.storage.saveProgress(progress);
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp({
        ok: true,
        entry,
        missJournal: progress.missJournal,
        coldResolveQueue: derived.coldResolveQueue,
        coachSnapshot: derived.coachSnapshot,
      });
    }

    if (method === "POST" && pathname === "/api/miss-journal/resolve") {
      const body = await parseJsonBody(init);
      const progress = await deps.storage.loadProgress();
      const id = String(body.id || "");
      const entry = progress.missJournal.find((m) => m.id === id);
      if (!entry) return jsonResp({ ok: false, error: "Entry not found" }, 404);
      entry.coldResolved = body.resolved !== false;
      entry.coldAttempts = Number(entry.coldAttempts || 0) + 1;
      if (entry.coldResolved) entry.coldResolvedAt = new Date().toISOString();
      await deps.storage.saveProgress(progress);
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp({
        ok: true,
        entry,
        missJournal: progress.missJournal,
        coldResolveQueue: derived.coldResolveQueue,
        coachSnapshot: derived.coachSnapshot,
      });
    }

    const deleteMissMatch = pathname.match(/^\/api\/miss-journal\/([^/]+)$/);
    if (method === "DELETE" && deleteMissMatch) {
      const missId = decodeURIComponent(deleteMissMatch[1]);
      const progress = await deps.storage.loadProgress();
      progress.missJournal = progress.missJournal.filter((m) => m.id !== missId);
      await deps.storage.saveProgress(progress);
      const derived = computeLocalDerivedState(progress, combinedQuestions(progress));
      return jsonResp({
        ok: true,
        missJournal: progress.missJournal,
        coldResolveQueue: derived.coldResolveQueue,
        coachSnapshot: derived.coachSnapshot,
      });
    }

    if (method === "GET" && pathname === "/api/miss-journal/export") {
      const format = parsedUrl.searchParams.get("format") || "md";
      const progress = await deps.storage.loadProgress();
      if (format === "csv") {
        const header = "ID,QuestionID,Section,Domain,Skill,RootCause,WhyMissed,FixingRule,Resolved,DueDate";
        const rows = progress.missJournal.map((m) =>
          [
            m.id,
            m.questionId,
            m.section,
            m.domain,
            m.skill || "",
            m.rootCause || "",
            m.whyMissed || "",
            m.fixingRule || "",
            m.coldResolved ? "yes" : "no",
            m.fsrs?.dueDate || "",
          ]
            .map(escapeCsvCell)
            .join(",")
        );
        return textResp([header, ...rows].join("\n"), "text/csv; charset=utf-8");
      }
      const lines = ["# RECALLITHM Miss Journal", ""];
      for (const m of progress.missJournal) {
        lines.push(`## ${m.questionId} (${m.section} · ${m.domain})`);
        lines.push(`- **Root Cause:** ${m.rootCause || "Unclassified"}`);
        lines.push(`- **Why Missed:** ${m.whyMissed || "—"}`);
        lines.push(`- **Fixing Rule:** ${m.fixingRule || "—"}`);
        lines.push(`- **Status:** ${m.coldResolved ? "Resolved" : `Open (Due ${m.fsrs?.dueDate || "today"})`}`);
        lines.push("");
      }
      return textResp(lines.join("\n"), "text/markdown; charset=utf-8");
    }

    if (method === "POST" && pathname === "/api/mock-submit") {
      const body = await parseJsonBody(init);
      const progress = await deps.storage.loadProgress();
      const allQ = combinedQuestions(progress);
      const submittedAttempts = Array.isArray(body.attempts) ? (body.attempts as StoredAttemptRecord[]) : [];
      for (const att of submittedAttempts) {
        progress.attempts.push({
          ...att,
          questionId: String(att.questionId || att.id || ""),
          mode: "mock",
          timestamp: att.timestamp || new Date().toISOString(),
        });
      }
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
      const math = predictSectionScore("Math", mathM1Correct, mathM1Total, mathM2Correct, mathM2Total, mathTrack);
      const total = rw + math;
      const mockRec: MockHistoryScoreRecord = {
        id: `mock-${Date.now().toString(36)}`,
        label: `Mock ${progress.mockHistory.length + 1}`,
        timestamp: new Date().toISOString(),
        mode: "adaptive_mock",
        rw,
        math,
        total,
      };
      progress.mockHistory.push(mockRec);
      await deps.storage.saveProgress(progress);
      const derived = computeLocalDerivedState(progress, allQ);
      return jsonResp({
        ok: true,
        result: { ...mockRec, rwTrack, mathTrack },
        userProgress: progress,
        analytics: derived.analytics,
        coachSnapshot: derived.coachSnapshot,
      });
    }

    if (method === "POST" && (pathname === "/api/vocab-review" || pathname === "/api/vocab/review")) {
      const body = await parseJsonBody(init);
      const vocabId = String(body.vocabId || body.id || "");
      if (!vocabId) return jsonResp({ ok: false, error: "Missing vocabId" }, 400);
      const progress = await deps.storage.loadProgress();
      const todayYmd = getTodayLocalYmd();
      const ratingRaw = Number(body.rating ?? body.quality ?? 3);
      const rating: FsrsRating = ratingRaw === 1 ? 1 : ratingRaw === 2 ? 2 : ratingRaw === 4 ? 4 : 3;
      const prev = progress.vocabProgress[vocabId];
      const maxDueDate = computeDynamicMaxDueDate(progress, todayYmd);
      const retention = clampRetention(progress.settings?.fsrsRetention ?? 0.9);
      const { card, revlog } = reviewFsrsCardWithLog(prev?.fsrs || initFsrsCard(todayYmd), rating, todayYmd, {
        requestRetention: retention,
        maxDueDate,
        itemId: vocabId,
        target: "vocab",
      });
      progress.vocabProgress[vocabId] = {
        vocabId,
        reps: Number(prev?.reps || 0) + 1,
        intervalDays: card.intervalDays ?? card.interval ?? 0,
        dueDate: card.dueDate,
        lastQuality: rating,
        fsrs: card,
      };
      progress.reviewLogs.push(revlog);
      await deps.storage.saveProgress(progress);
      return jsonResp({
        ok: true,
        card: progress.vocabProgress[vocabId],
        userProgress: progress,
      });
    }

    if (method === "POST" && pathname === "/api/toggle-mark") {
      const body = await parseJsonBody(init);
      const qid = String(body.questionId || "");
      if (!qid) return jsonResp({ ok: false, error: "Missing questionId" }, 400);
      const progress = await deps.storage.loadProgress();
      const set = new Set(progress.markedIds || []);
      let marked: boolean;
      if (typeof body.marked === "boolean") {
        marked = body.marked;
        if (marked) set.add(qid);
        else set.delete(qid);
      } else if (set.has(qid)) {
        set.delete(qid);
        marked = false;
      } else {
        set.add(qid);
        marked = true;
      }
      progress.markedIds = Array.from(set);
      await deps.storage.saveProgress(progress);
      return jsonResp({ ok: true, marked, markedIds: progress.markedIds, userProgress: progress });
    }

    if (method === "POST" && pathname === "/api/tools-state") {
      const body = await parseJsonBody(init);
      const qid = String(body.questionId || "");
      if (!qid) return jsonResp({ ok: false, error: "Missing questionId" }, 400);
      const progress = await deps.storage.loadProgress();
      const prev = progress.questionToolsState[qid] || { questionId: qid, updatedAt: Date.now() };
      progress.questionToolsState[qid] = {
        ...prev,
        ...(body.state && typeof body.state === "object" ? (body.state as Record<string, unknown>) : body),
        questionId: qid,
        updatedAt: Date.now(),
      };
      await deps.storage.saveProgress(progress);
      return jsonResp({ ok: true, toolState: progress.questionToolsState[qid] });
    }

    if (method === "POST" && pathname === "/api/settings") {
      const body = await parseJsonBody(init);
      const progress = await deps.storage.loadProgress();
      if (body.fsrsRetention !== undefined) {
        progress.settings.fsrsRetention = clampRetention(Number(body.fsrsRetention));
      }
      if (typeof body.autoFsrsOnNext === "boolean") {
        progress.settings.autoFsrsOnNext = body.autoFsrsOnNext;
      }
      if (typeof body.analyticsConsent === "boolean") {
        progress.settings.analyticsConsent = body.analyticsConsent;
      }
      if (typeof body.spoilerShieldEnabled === "boolean") {
        progress.settings.spoilerShieldEnabled = body.spoilerShieldEnabled;
      }
      if (Array.isArray(body.completedBluebookTests)) {
        progress.settings.completedBluebookTests = normalizeCompletedTests(body.completedBluebookTests);
      }
      if (body.studentProfile && typeof body.studentProfile === "object") {
        const sp = body.studentProfile as Record<string, unknown>;
        const targetRaw = Number(sp.targetScore);
        const baseRaw = Number(sp.baselineScore);
        progress.settings.studentProfile = {
          displayName: typeof sp.displayName === "string" ? sp.displayName.trim().slice(0, 60) : undefined,
          examDate: typeof sp.examDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.examDate) ? sp.examDate : undefined,
          targetScore: Number.isFinite(targetRaw) && targetRaw > 0
            ? Math.min(1600, Math.max(400, Math.round(targetRaw / 10) * 10))
            : undefined,
          baselineScore: Number.isFinite(baseRaw) && baseRaw > 0
            ? Math.min(1600, Math.max(400, Math.round(baseRaw / 10) * 10))
            : undefined,
        };
      }
      await deps.storage.saveProgress(progress);
      return jsonResp({ ok: true, settings: progress.settings, userProgress: progress });
    }

    if (method === "POST" && pathname === "/api/import-json") {
      const body = await parseJsonBody(init);
      const raw = typeof body.jsonText === "string" ? body.jsonText : "";
      if (!raw.trim()) return jsonResp({ ok: false, error: "Empty JSON payload" }, 400);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return jsonResp({ ok: false, error: "Invalid JSON syntax" }, 400);
      }
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { questions?: unknown }).questions)
        ? ((parsed as { questions: unknown[] }).questions)
        : [];
      if (list.length === 0) {
        return jsonResp({ ok: false, error: "JSON must be an array of question objects" }, 400);
      }
      const progress = await deps.storage.loadProgress();
      const existingIds = new Set(progress.importedQuestions.map((q) => q.id));
      let addedCount = 0;
      for (let i = 0; i < list.length; i += 1) {
        const rawItem = list[i];
        if (!rawItem || typeof rawItem !== "object") continue;
        const item = rawItem as Record<string, unknown>;
        const prompt = String(item.prompt || "").trim();
        const answer = String(item.answer || "").trim();
        if (!prompt || !answer) continue;
        const id = String(item.id || `IMP-${Date.now().toString(36)}-${i + 1}`);
        if (existingIds.has(id)) continue;
        existingIds.add(id);
        progress.importedQuestions.push({
          id,
          cb_qid: typeof item.cb_qid === "string" ? item.cb_qid : undefined,
          section: item.section === "Math" ? "Math" : "RW",
          domain: String(item.domain || (item.section === "Math" ? "Algebra" : "Standard English Conventions")),
          skill: String(item.skill || "Imported Practice"),
          difficulty: item.difficulty === "easy" ? "easy" : item.difficulty === "hard" ? "hard" : "medium",
          passage: typeof item.passage === "string" ? item.passage : null,
          prompt,
          type: item.type === "spr" ? "spr" : "mcq",
          choices: Array.isArray(item.choices) ? item.choices.map((c) => String(c)) : [],
          answer,
          accepted_answers: Array.isArray(item.accepted_answers)
            ? item.accepted_answers.map((a) => String(a))
            : undefined,
          explanation: typeof item.explanation === "string" ? item.explanation : "",
          source: item.source === "official_cb" ? "official_cb" : "imported",
          spoiler_safe: item.spoiler_safe !== false,
          activeBluebookTest:
            typeof item.activeBluebookTest === "string" ? item.activeBluebookTest : undefined,
          target_sec: item.section === "Math" ? 95 : 71,
        });
        addedCount += 1;
      }
      await deps.storage.saveProgress(progress);
      return jsonResp({ ok: true, addedCount, totalImported: progress.importedQuestions.length });
    }

    if (method === "POST" && pathname === "/api/import-pdf") {
      return jsonResp(
        {
          ok: false,
          error:
            "In-browser PDF parsing arrives in Aspect C (Apache-2.0 pdf.js Web Worker). Import a JSON question pack today, or run the local Bun bridge if ingesting PDFs via Python.",
        },
        501
      );
    }

    if (method === "GET" && pathname === "/api/backup/export") {
      const { filename, json } = await exportBackup();
      return textResp(json, "application/json; charset=utf-8", {
        "Content-Disposition": `attachment; filename="${filename}"`,
      });
    }

    if (method === "POST" && pathname === "/api/backup/import-merge") {
      const body = await parseJsonBody(init);
      const rawText = typeof body.jsonText === "string" ? body.jsonText : JSON.stringify(body.archive ?? body);
      try {
        const { summary, progress } = await importMergeBackup(rawText);
        return jsonResp({ ok: true, summary, userProgress: progress });
      } catch (err) {
        return jsonResp({ ok: false, error: err instanceof Error ? err.message : "Merge import failed" }, 400);
      }
    }

    if (method === "POST" && pathname === "/api/data/reset") {
      await deps.storage.clearProgress();
      return jsonResp({ ok: true, cleared: true });
    }

    if (method === "POST" && pathname === "/api/daily-log") {
      return jsonResp({ ok: true });
    }

    if (method === "POST" && pathname === "/api/db-sync") {
      return jsonResp({ ok: true, mode: "static-idb" });
    }

    return jsonResp({ ok: false, error: `Unsupported static endpoint: ${method} ${pathname}` }, 404);
  }

  return {
    init: ensureLoaded,
    handleRequest,
    exportBackup,
    importMergeBackup,
    getBackupFreshness,
    getProgress: async () => {
      await ensureLoaded();
      return deps.storage.loadProgress();
    },
  };
}
