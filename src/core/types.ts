import type { FsrsCardState, FsrsReviewLogEntry } from "../../scripts/fsrs.ts";
import type { AttemptRecord, Difficulty, MissJournalEntry, MockHistoryScoreRecord, Section } from "../../scripts/scoring.ts";

export interface QuestionItem {
  id: string;
  cb_qid?: string;
  section: Section;
  domain: string;
  skill: string;
  difficulty: Difficulty;
  difficulty_1_5?: number;
  cognitive_level?: string;
  prerequisite_concepts?: string[];
  challenge?: boolean;
  module_eligible?: number[];
  passage?: string | null;
  prompt: string;
  type: "mcq" | "spr";
  choices?: string[];
  answer: string;
  accepted_answers?: string[];
  explanation?: string;
  desmos_recipe?: string | null;
  trap_note?: string | null;
  target_sec?: number;
  source?: string;
  spoiler_safe?: boolean;
  activeBluebookTest?: string;
  has_graphics?: boolean;
  render_mode?: string;
  [key: string]: unknown;
}

export interface VocabItem {
  id: string;
  word: string;
  part_of_speech?: string;
  definition: string;
  context_sentence?: string;
  trap_contrast?: string;
  synonyms?: string[];
  tier?: string;
  [key: string]: unknown;
}

export interface VocabCardProgress {
  vocabId: string;
  reps: number;
  intervalDays?: number;
  easeFactor?: number;
  dueDate?: string;
  lastQuality?: number;
  fsrs: FsrsCardState;
}

export interface StudentProfile {
  displayName?: string;
  examDate?: string;
  targetScore?: number;
  baselineScore?: number;
}

export interface UserSettings {
  fsrsRetention: number;
  autoFsrsOnNext: boolean;
  analyticsConsent: boolean;
  spoilerShieldEnabled: boolean;
  completedBluebookTests: string[];
  studentProfile: StudentProfile;
}

export interface QuestionToolState {
  questionId: string;
  highlightsHtml?: string;
  strikeouts?: string[];
  uncertain?: boolean;
  flagged?: boolean;
  note?: string;
  updatedAt: number;
}

export interface DailyLogEntry {
  date: string;
  fatigue?: number;
  sleepHours?: number;
  note?: string;
}

export type StoredAttemptRecord = AttemptRecord & {
  questionId: string;
  userAnswer?: string;
};

export interface UserProgressState {
  schemaVersion: number;
  attempts: StoredAttemptRecord[];
  missJournal: MissJournalEntry[];
  vocabProgress: Record<string, VocabCardProgress>;
  mockHistory: MockHistoryScoreRecord[];
  markedIds: string[];
  importedQuestions: QuestionItem[];
  questionToolsState: Record<string, QuestionToolState>;
  reviewLogs: FsrsReviewLogEntry[];
  dailyLogs: DailyLogEntry[];
  settings: UserSettings;
  lastBackupAt: string | null;
  updatedAt: string;
}

export interface BackupArchiveV2 {
  schemaVersion: 2;
  app: "recallithm";
  exportedAt: string;
  progress: UserProgressState;
}

export interface BackupMergeSummary {
  attemptsAdded: number;
  missesMerged: number;
  vocabMerged: number;
  mocksAdded: number;
  importedQuestionsAdded: number;
  markedAdded: number;
  toolStatesMerged: number;
  reviewLogsAdded: number;
}

export interface BackupFreshnessStatus {
  lastBackupAt: string | null;
  daysSinceBackup: number | null;
  overdue: boolean;
  attemptsCount: number;
  storagePersisted: boolean | null;
}

export function createEmptyUserProgress(nowIso: string = new Date().toISOString()): UserProgressState {
  return {
    schemaVersion: 2,
    attempts: [],
    missJournal: [],
    vocabProgress: {},
    mockHistory: [],
    markedIds: [],
    importedQuestions: [],
    questionToolsState: {},
    reviewLogs: [],
    dailyLogs: [],
    settings: {
      fsrsRetention: 0.9,
      autoFsrsOnNext: true,
      analyticsConsent: false,
      spoilerShieldEnabled: true,
      completedBluebookTests: [],
      studentProfile: {},
    },
    lastBackupAt: null,
    updatedAt: nowIso,
  };
}
