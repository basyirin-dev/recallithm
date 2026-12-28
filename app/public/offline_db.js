(() => {
  "use strict";

  const DB_NAME = "recallithm_local_v1";
  const VERSION = 2;

  const STORES = {
    KV: "kv",
    OUTBOX: "outbox",
    DEAD_LETTER: "dead_letter",
    TOOL_STATE: "tool_state",
    REVIEW_LOGS: "review_logs",
  };

  const MAX_OUTBOX_RETRIES = 5;

  let dbInstance = null;
  let initPromise = null;
  let persistenceRequested = false;

  // Safe in-memory fallback when IndexedDB is unavailable (e.g. restricted private mode or headless test env)
  const memFallback = {
    kv: new Map(),
    outbox: new Map(),
    dead_letter: new Map(),
    tool_state: new Map(),
    review_logs: new Map(),
  };

  function generateId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    const rand = Math.random().toString(36).slice(2, 10);
    const rand2 = Math.random().toString(36).slice(2, 10);
    return `evt-${Date.now().toString(36)}-${rand}-${rand2}`;
  }

  function hasIndexedDb() {
    try {
      return typeof indexedDB !== "undefined" && indexedDB !== null;
    } catch {
      return false;
    }
  }

  function requestPersistentStorage() {
    if (persistenceRequested) return;
    persistenceRequested = true;
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.persist === "function") {
        Promise.resolve(navigator.storage.persist()).catch(() => {});
      }
    } catch (err) {
      console.warn("[RecallithmOfflineDb] Persistent storage request skipped:", err);
    }
  }

  function emitBlockedEvent(detail) {
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn("[RecallithmOfflineDb] IndexedDB upgrade blocked by another open tab/connection.", detail);
    }
    try {
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
        window.dispatchEvent(new CustomEvent("recallithm:idb-blocked", { detail }));
      }
    } catch (err) {
      console.warn("[RecallithmOfflineDb] Failed to dispatch blocked event:", err);
    }
  }

  function applySchemaUpgrade(db, tx, oldVersion) {
    if (oldVersion < 1) {
      if (!db.objectStoreNames.contains(STORES.KV)) {
        db.createObjectStore(STORES.KV, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORES.OUTBOX)) {
        db.createObjectStore(STORES.OUTBOX, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORES.DEAD_LETTER)) {
        db.createObjectStore(STORES.DEAD_LETTER, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORES.TOOL_STATE)) {
        db.createObjectStore(STORES.TOOL_STATE, { keyPath: "questionId" });
      }
    }

    if (oldVersion < 2) {
      let reviewStore = null;
      if (!db.objectStoreNames.contains(STORES.REVIEW_LOGS)) {
        reviewStore = db.createObjectStore(STORES.REVIEW_LOGS, { keyPath: "id" });
      } else if (tx) {
        reviewStore = tx.objectStore(STORES.REVIEW_LOGS);
      }
      if (reviewStore && !reviewStore.indexNames.contains("by_item")) {
        reviewStore.createIndex("by_item", "itemId", { unique: false });
      }

      if (tx && db.objectStoreNames.contains(STORES.OUTBOX)) {
        const outboxStore = tx.objectStore(STORES.OUTBOX);
        if (!outboxStore.indexNames.contains("by_status")) {
          outboxStore.createIndex("by_status", "status", { unique: false });
        }
      }
    }
  }

  function init() {
    if (dbInstance) {
      return Promise.resolve({ ok: true, mode: "idb", db: dbInstance });
    }
    if (initPromise) return initPromise;

    requestPersistentStorage();

    if (!hasIndexedDb()) {
      initPromise = Promise.resolve({ ok: true, mode: "memory", db: null });
      return initPromise;
    }

    initPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      try {
        const req = indexedDB.open(DB_NAME, VERSION);

        req.onupgradeneeded = (event) => {
          const db = req.result;
          const tx = req.transaction;
          const oldVersion = Number(event.oldVersion || 0);
          applySchemaUpgrade(db, tx, oldVersion);
        };

        req.onblocked = () => {
          emitBlockedEvent({ dbName: DB_NAME, version: VERSION });
        };

        req.onsuccess = () => {
          dbInstance = req.result;
          dbInstance.onversionchange = () => {
            try {
              dbInstance.close();
            } catch (err) {
              console.warn("[RecallithmOfflineDb] IndexedDB close failed:", err);
            }
            dbInstance = null;
            initPromise = null;
          };
          finish({ ok: true, mode: "idb", db: dbInstance });
        };

        req.onerror = () => {
          if (typeof console !== "undefined" && console.warn) {
            console.warn("[RecallithmOfflineDb] Falling back to in-memory store:", req.error);
          }
          initPromise = null;
          finish({ ok: true, mode: "memory", db: null, error: req.error || null });
        };
      } catch (err) {
        initPromise = null;
        finish({ ok: true, mode: "memory", db: null, error: err });
      }
    });

    return initPromise;
  }

  function idbRequest(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB request failed"));
    });
  }

  async function withStore(storeName, mode, fn, fallbackFn) {
    const res = await init();
    if (!res.db) {
      return fallbackFn(memFallback[storeName]);
    }
    return new Promise((resolve, reject) => {
      try {
        const tx = res.db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let opResult;
        tx.oncomplete = () => resolve(opResult);
        tx.onerror = () => reject(tx.error || new Error(`Transaction failed on ${storeName}`));
        tx.onabort = () => reject(tx.error || new Error(`Transaction aborted on ${storeName}`));
        Promise.resolve(fn(store, tx))
          .then((val) => {
            opResult = val;
          })
          .catch(reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  // ---------------- KV SNAPSHOT CACHE ----------------
  async function cacheSnapshot(key, value) {
    const k = String(key || "").trim();
    if (!k) return null;
    const record = {
      key: k,
      value,
      updatedAt: Date.now(),
    };
    await withStore(
      STORES.KV,
      "readwrite",
      (store) => idbRequest(store.put(record)),
      (map) => {
        map.set(k, record);
        return k;
      }
    );
    return record;
  }

  async function getCached(key) {
    const k = String(key || "").trim();
    if (!k) return null;
    const record = await withStore(
      STORES.KV,
      "readonly",
      (store) => idbRequest(store.get(k)),
      (map) => map.get(k) || null
    );
    return record ? record.value : null;
  }

  const BOOTSTRAP_KEY = "bootstrap";
  const BOOTSTRAP_ETAG_KEY = "bootstrap_etag";

  function nowMs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
    return Date.now();
  }

  async function saveBootstrapEtag(etag) {
    const clean = etag === null || etag === undefined ? "" : String(etag).trim();
    await cacheSnapshot(BOOTSTRAP_ETAG_KEY, clean);
    return clean;
  }

  async function getBootstrapEtag() {
    const val = await getCached(BOOTSTRAP_ETAG_KEY);
    if (val === null || val === undefined || val === "") return null;
    return String(val);
  }

  async function getFastBootstrapSnapshot() {
    const t0 = nowMs();
    const [snapshot, etag] = await Promise.all([
      getCached(BOOTSTRAP_KEY),
      getBootstrapEtag(),
    ]);
    const hydrationMs = Math.max(0, Math.round((nowMs() - t0) * 100) / 100);
    return {
      snapshot: snapshot || null,
      etag: etag || null,
      hit: Boolean(snapshot),
      hydrationMs,
      readAt: Date.now(),
    };
  }

  // ---------------- OUTBOX & DEAD-LETTER QUEUE ----------------
  async function enqueueMutation(endpoint, payload, method = "POST") {
    const entry = {
      id: generateId(),
      endpoint: String(endpoint || ""),
      method: String(method || "POST").toUpperCase(),
      payload: payload === undefined ? {} : payload,
      timestamp: Date.now(),
      retryCount: 0,
      status: "pending",
    };

    await withStore(
      STORES.OUTBOX,
      "readwrite",
      (store) => idbRequest(store.put(entry)),
      (map) => {
        map.set(entry.id, entry);
        return entry.id;
      }
    );
    return entry;
  }

  async function listPendingOutbox() {
    const rows = await withStore(
      STORES.OUTBOX,
      "readonly",
      (store) => {
        if (store.indexNames.contains("by_status")) {
          return idbRequest(store.index("by_status").getAll("pending"));
        }
        return idbRequest(store.getAll());
      },
      (map) => Array.from(map.values())
    );
    return (Array.isArray(rows) ? rows : [])
      .filter((r) => r && (r.status === "pending" || !r.status))
      .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));
  }

  async function getOutboxCount() {
    return withStore(
      STORES.OUTBOX,
      "readonly",
      (store) => {
        if (store.indexNames.contains("by_status")) {
          return idbRequest(store.index("by_status").count("pending"));
        }
        return idbRequest(store.count());
      },
      (map) => {
        let count = 0;
        for (const v of map.values()) {
          if (v && (v.status === "pending" || !v.status)) count += 1;
        }
        return count;
      }
    );
  }

  async function getDeadLetterCount() {
    return withStore(
      STORES.DEAD_LETTER,
      "readonly",
      (store) => idbRequest(store.count()),
      (map) => map.size
    );
  }

  async function deleteOutboxItem(id) {
    return withStore(
      STORES.OUTBOX,
      "readwrite",
      (store) => idbRequest(store.delete(id)),
      (map) => {
        map.delete(id);
      }
    );
  }

  async function updateOutboxItem(item) {
    return withStore(
      STORES.OUTBOX,
      "readwrite",
      (store) => idbRequest(store.put(item)),
      (map) => {
        map.set(item.id, item);
      }
    );
  }

  async function moveToDeadLetter(item, reason) {
    const res = await init();
    const deadRecord = {
      ...item,
      status: "dead_letter",
      deadLetterReason: String(reason || "HTTP 4xx poison pill"),
      deadLetteredAt: Date.now(),
    };

    if (!res.db) {
      memFallback.outbox.delete(item.id);
      memFallback.dead_letter.set(item.id, deadRecord);
      return deadRecord;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = res.db.transaction([STORES.OUTBOX, STORES.DEAD_LETTER], "readwrite");
        tx.objectStore(STORES.OUTBOX).delete(item.id);
        tx.objectStore(STORES.DEAD_LETTER).put(deadRecord);
        tx.oncomplete = () => resolve(deadRecord);
        tx.onerror = () => reject(tx.error || new Error("Failed to move item to dead_letter"));
        tx.onabort = () => reject(tx.error || new Error("Dead-letter transaction aborted"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function defaultFetchSender(item) {
    const payload =
      item.payload && typeof item.payload === "object" && !Array.isArray(item.payload)
        ? { ...item.payload, clientEventId: item.payload.clientEventId || item.id }
        : item.payload;
    const method = String(item.method || "POST").toUpperCase();
    const initOpts = {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Idempotency-Key": item.id,
      },
    };
    if (method !== "GET" && method !== "HEAD") {
      initOpts.body = JSON.stringify(payload);
    }
    return fetch(item.endpoint, initOpts);
  }

  function extractSendOutcome(result) {
    if (!result) return { ok: true, status: 200 };
    if (typeof result === "object") {
      if ("ok" in result) {
        const status = Number(result.status || (result.ok ? 200 : 500));
        return { ok: Boolean(result.ok), status, error: result.error || result.statusText || "" };
      }
      if ("status" in result) {
        const status = Number(result.status);
        return { ok: status >= 200 && status < 300, status, error: result.error || "" };
      }
    }
    return { ok: true, status: 200 };
  }

  async function flushOutbox(sendFn) {
    const sender = typeof sendFn === "function" ? sendFn : defaultFetchSender;
    const pending = await listPendingOutbox();

    let flushed = 0;
    let deadLettered = 0;

    for (const item of pending) {
      const enrichedPayload =
        item.payload && typeof item.payload === "object" && !Array.isArray(item.payload)
          ? { ...item.payload, clientEventId: item.payload.clientEventId || item.id }
          : item.payload;

      const dispatchItem = {
        ...item,
        payload: enrichedPayload,
        clientEventId: item.id,
        headers: { "X-Idempotency-Key": item.id },
      };

      let outcome;
      try {
        const rawRes = await sender(dispatchItem, {
          idempotencyKey: item.id,
          clientEventId: item.id,
          headers: { "X-Idempotency-Key": item.id },
        });
        outcome = extractSendOutcome(rawRes);
      } catch (err) {
        const errStatus = Number(err && (err.status || err.httpStatus) ? err.status || err.httpStatus : 0);
        if (errStatus >= 400 && errStatus < 500) {
          outcome = { ok: false, status: errStatus, error: err.message || `HTTP ${errStatus}` };
        } else {
          // Network / offline error: stop FIFO replay immediately and leave item pending cleanly
          break;
        }
      }

      if (outcome.ok) {
        await deleteOutboxItem(item.id);
        flushed += 1;
        continue;
      }

      const status = Number(outcome.status || 0);
      if (status >= 400 && status < 500) {
        const nextRetry = Number(item.retryCount || 0) + 1;
        const updated = {
          ...item,
          retryCount: nextRetry,
          lastStatus: status,
          lastError: String(outcome.error || `HTTP ${status}`),
          lastAttemptAt: Date.now(),
        };
        if (nextRetry >= MAX_OUTBOX_RETRIES) {
          await moveToDeadLetter(updated, updated.lastError);
          deadLettered += 1;
        } else {
          await updateOutboxItem(updated);
        }
        continue;
      }

      // 5xx or unknown transport status: stop FIFO replay cleanly and leave pending
      break;
    }

    const remaining = await getOutboxCount();
    return { flushed, remaining, deadLettered };
  }

  // ---------------- PER-QUESTION TOOL STATE ----------------
  async function getToolState(questionId) {
    const qid = String(questionId || "").trim();
    if (!qid) return null;
    const record = await withStore(
      STORES.TOOL_STATE,
      "readonly",
      (store) => idbRequest(store.get(qid)),
      (map) => map.get(qid) || null
    );
    return record || null;
  }

  async function saveToolState(questionId, partialState) {
    const qid = String(questionId || "").trim();
    if (!qid) return null;
    const existing = (await getToolState(qid)) || {};
    const patch = partialState && typeof partialState === "object" ? partialState : {};
    const next = {
      questionId: qid,
      highlightsHtml: patch.highlightsHtml !== undefined ? patch.highlightsHtml : existing.highlightsHtml || "",
      strikeouts: Array.isArray(patch.strikeouts)
        ? [...patch.strikeouts]
        : Array.isArray(existing.strikeouts)
          ? [...existing.strikeouts]
          : [],
      flagged: patch.flagged !== undefined ? Boolean(patch.flagged) : Boolean(existing.flagged),
      uncertain: patch.uncertain !== undefined ? Boolean(patch.uncertain) : Boolean(existing.uncertain),
      note: patch.note !== undefined ? String(patch.note ?? "") : String(existing.note ?? ""),
      updatedAt: Date.now(),
    };

    await withStore(
      STORES.TOOL_STATE,
      "readwrite",
      (store) => idbRequest(store.put(next)),
      (map) => {
        map.set(qid, next);
        return qid;
      }
    );
    return next;
  }

  async function getAllToolStates() {
    const rows = await withStore(
      STORES.TOOL_STATE,
      "readonly",
      (store) => idbRequest(store.getAll()),
      (map) => Array.from(map.values())
    );
    const out = {};
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row && row.questionId) {
        out[row.questionId] = row;
      }
    }
    return out;
  }

  // ---------------- LOCAL FSRS REVIEW LOGS ----------------
  async function appendLocalReviewLog(revlog) {
    if (!revlog || typeof revlog !== "object") return null;
    const entry = {
      ...revlog,
      id: String(revlog.id || generateId()),
      itemId: String(revlog.itemId || revlog.questionId || ""),
      timestamp: revlog.timestamp || new Date().toISOString(),
    };

    await withStore(
      STORES.REVIEW_LOGS,
      "readwrite",
      (store) => idbRequest(store.put(entry)),
      (map) => {
        map.set(entry.id, entry);
        return entry.id;
      }
    );
    return entry;
  }

  async function getLocalReviewLogs() {
    const rows = await withStore(
      STORES.REVIEW_LOGS,
      "readonly",
      (store) => idbRequest(store.getAll()),
      (map) => Array.from(map.values())
    );
    return (Array.isArray(rows) ? rows : []).sort((a, b) =>
      String(a.timestamp || "").localeCompare(String(b.timestamp || ""))
    );
  }

  // ---------------- SERVICE WORKER REGISTRATION ----------------
  async function registerServiceWorker() {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return null;
    }
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      return reg;
    } catch (err) {
      if (typeof console !== "undefined" && console.warn) {
        console.warn("[RecallithmOfflineDb] Service worker registration failed:", err);
      }
      return null;
    }
  }

  const api = {
    DB_NAME,
    VERSION,
    init,
    cacheSnapshot,
    getCached,
    saveBootstrapEtag,
    getBootstrapEtag,
    getFastBootstrapSnapshot,
    enqueueMutation,
    getOutboxCount,
    getDeadLetterCount,
    listPendingOutbox,
    flushOutbox,
    saveToolState,
    getToolState,
    getAllToolStates,
    appendLocalReviewLog,
    getLocalReviewLogs,
    registerServiceWorker,
  };

  if (typeof window !== "undefined") {
    window.RecallithmOfflineDb = api;
  } else if (typeof globalThis !== "undefined") {
    globalThis.RecallithmOfflineDb = api;
  }
})();
