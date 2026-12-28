import { BACKUP_REMINDER_DAYS } from "../config/sat_config.ts";
import { normalizeCompletedTests } from "./spoiler_shield.ts";
import { createEmptyUserProgress, type BackupFreshnessStatus, type UserProgressState } from "./types.ts";

const DB_NAME = "recallithm_local_v1";
const DB_VERSION = 3;
const STORE_USER_STATE = "user_state";
const PROGRESS_KEY = "primary_progress";

export interface StorageAdapter {
  mode: "idb" | "memory";
  loadProgress(): Promise<UserProgressState>;
  saveProgress(progress: UserProgressState): Promise<void>;
  clearProgress(): Promise<UserProgressState>;
  requestPersistence(): Promise<boolean | null>;
  getPersistenceStatus(): Promise<boolean | null>;
}

function normalizeUserProgress(raw: unknown): UserProgressState {
  const base = createEmptyUserProgress();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Partial<UserProgressState>;
  const rawSettings = (obj.settings && typeof obj.settings === "object" ? obj.settings : {}) as Partial<
    UserProgressState["settings"]
  >;
  const rawProfile = (rawSettings.studentProfile && typeof rawSettings.studentProfile === "object"
    ? rawSettings.studentProfile
    : {}) as UserProgressState["settings"]["studentProfile"];

  return {
    schemaVersion: 2,
    attempts: Array.isArray(obj.attempts) ? obj.attempts : [],
    missJournal: Array.isArray(obj.missJournal) ? obj.missJournal : [],
    vocabProgress: obj.vocabProgress && typeof obj.vocabProgress === "object" ? obj.vocabProgress : {},
    mockHistory: Array.isArray(obj.mockHistory) ? obj.mockHistory : [],
    markedIds: Array.isArray(obj.markedIds) ? obj.markedIds.filter((x): x is string => typeof x === "string") : [],
    importedQuestions: Array.isArray(obj.importedQuestions) ? obj.importedQuestions : [],
    questionToolsState:
      obj.questionToolsState && typeof obj.questionToolsState === "object" ? obj.questionToolsState : {},
    reviewLogs: Array.isArray(obj.reviewLogs) ? obj.reviewLogs : [],
    dailyLogs: Array.isArray(obj.dailyLogs) ? obj.dailyLogs : [],
    settings: {
      fsrsRetention:
        typeof rawSettings.fsrsRetention === "number" && Number.isFinite(rawSettings.fsrsRetention)
          ? Math.min(0.95, Math.max(0.85, rawSettings.fsrsRetention))
          : 0.9,
      autoFsrsOnNext: rawSettings.autoFsrsOnNext !== false,
      analyticsConsent: Boolean(rawSettings.analyticsConsent),
      spoilerShieldEnabled: rawSettings.spoilerShieldEnabled !== false,
      completedBluebookTests: normalizeCompletedTests(rawSettings.completedBluebookTests),
      studentProfile: {
        displayName: typeof rawProfile.displayName === "string" ? rawProfile.displayName.slice(0, 60) : undefined,
        examDate: typeof rawProfile.examDate === "string" ? rawProfile.examDate : undefined,
        targetScore:
          typeof rawProfile.targetScore === "number" && Number.isFinite(rawProfile.targetScore)
            ? rawProfile.targetScore
            : undefined,
        baselineScore:
          typeof rawProfile.baselineScore === "number" && Number.isFinite(rawProfile.baselineScore)
            ? rawProfile.baselineScore
            : undefined,
      },
    },
    lastBackupAt: typeof obj.lastBackupAt === "string" ? obj.lastBackupAt : null,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : base.updatedAt,
  };
}

export function createMemoryStorageAdapter(initial?: Partial<UserProgressState>): StorageAdapter {
  let current = normalizeUserProgress(initial);
  return {
    mode: "memory",
    async loadProgress() {
      return structuredClone(current);
    },
    async saveProgress(progress) {
      current = normalizeUserProgress({ ...progress, updatedAt: new Date().toISOString() });
    },
    async clearProgress() {
      current = createEmptyUserProgress();
      return structuredClone(current);
    },
    async requestPersistence() {
      return null;
    },
    async getPersistenceStatus() {
      return null;
    },
  };
}

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

export function createBrowserStorageAdapter(): StorageAdapter {
  if (!hasIndexedDb()) {
    return createMemoryStorageAdapter();
  }

  let dbPromise: Promise<IDBDatabase | null> | null = null;
  let memoryFallback: UserProgressState | null = null;
  let persistedState: boolean | null = null;

  function openDb(): Promise<IDBDatabase | null> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (event) => {
          const db = req.result;
          const oldVersion = Number(event.oldVersion || 0);
          if (oldVersion < 1) {
            if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "key" });
            if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "id" });
            if (!db.objectStoreNames.contains("dead_letter")) db.createObjectStore("dead_letter", { keyPath: "id" });
            if (!db.objectStoreNames.contains("tool_state")) db.createObjectStore("tool_state", { keyPath: "questionId" });
          }
          if (oldVersion < 2) {
            if (!db.objectStoreNames.contains("review_logs")) {
              const rs = db.createObjectStore("review_logs", { keyPath: "id" });
              rs.createIndex("by_item", "itemId", { unique: false });
            }
          }
          if (oldVersion < 3) {
            if (!db.objectStoreNames.contains(STORE_USER_STATE)) {
              db.createObjectStore(STORE_USER_STATE, { keyPath: "key" });
            }
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // ignore close errors on concurrent tab upgrade
            }
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          dbPromise = null;
          resolve(null);
        };
        req.onblocked = () => {
          resolve(null);
        };
      } catch {
        dbPromise = null;
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function requestPersistence(): Promise<boolean | null> {
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
        persistedState = await navigator.storage.persist();
        return persistedState;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function getPersistenceStatus(): Promise<boolean | null> {
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persisted === "function") {
        persistedState = await navigator.storage.persisted();
        return persistedState;
      }
    } catch {
      return persistedState;
    }
    return persistedState;
  }

  return {
    mode: "idb",
    requestPersistence,
    getPersistenceStatus,
    async loadProgress() {
      const db = await openDb();
      if (!db) {
        if (!memoryFallback) memoryFallback = createEmptyUserProgress();
        return structuredClone(memoryFallback);
      }
      return new Promise<UserProgressState>((resolve) => {
        try {
          const tx = db.transaction(STORE_USER_STATE, "readonly");
          const req = tx.objectStore(STORE_USER_STATE).get(PROGRESS_KEY);
          req.onsuccess = () => {
            const rec = req.result as { value?: unknown } | undefined;
            resolve(normalizeUserProgress(rec?.value));
          };
          req.onerror = () => resolve(createEmptyUserProgress());
        } catch {
          resolve(createEmptyUserProgress());
        }
      });
    },
    async saveProgress(progress) {
      const normalized = normalizeUserProgress({ ...progress, updatedAt: new Date().toISOString() });
      const db = await openDb();
      if (!db) {
        memoryFallback = normalized;
        return;
      }
      return new Promise<void>((resolve, reject) => {
        try {
          const tx = db.transaction(STORE_USER_STATE, "readwrite");
          tx.objectStore(STORE_USER_STATE).put({
            key: PROGRESS_KEY,
            value: normalized,
            updatedAt: Date.now(),
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IndexedDB save failed"));
        } catch (err) {
          reject(err);
        }
      });
    },
    async clearProgress() {
      const fresh = createEmptyUserProgress();
      await this.saveProgress(fresh);
      return fresh;
    },
  };
}

export function computeBackupFreshness(
  progress: UserProgressState,
  storagePersisted: boolean | null,
  nowMs: number = Date.now()
): BackupFreshnessStatus {
  const attemptsCount = Array.isArray(progress.attempts) ? progress.attempts.length : 0;
  const lastBackupAt = progress.lastBackupAt || null;
  if (!lastBackupAt) {
    return {
      lastBackupAt: null,
      daysSinceBackup: null,
      overdue: attemptsCount >= 5,
      attemptsCount,
      storagePersisted,
    };
  }
  const parsed = Date.parse(lastBackupAt);
  if (!Number.isFinite(parsed)) {
    return {
      lastBackupAt: null,
      daysSinceBackup: null,
      overdue: attemptsCount >= 5,
      attemptsCount,
      storagePersisted,
    };
  }
  const days = Math.max(0, Math.floor((nowMs - parsed) / 86_400_000));
  return {
    lastBackupAt,
    daysSinceBackup: days,
    overdue: attemptsCount > 0 && days >= BACKUP_REMINDER_DAYS,
    attemptsCount,
    storagePersisted,
  };
}
