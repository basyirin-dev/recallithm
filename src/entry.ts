import { createLocalEngine, type LocalEngine } from "./core/local_engine.ts";
import { createBrowserStorageAdapter } from "./core/storage.ts";
import type { QuestionItem, VocabItem } from "./core/types.ts";
import { initBackupControls } from "./ui/backup_controls.ts";
import { initByodPdfAndSpoilerControls } from "./ui/byod_pdf_importer.ts";
import { createSocraticBridgeApi, type SocraticBridgeApi } from "./ui/socratic_bridge.ts";

// Core synchronous UI modules (bundled and minified into the primary ESM entry)
import "../app/public/telemetry.js";
import "../app/public/offline_db.js";
import "../app/public/bank_filters.js";
import "../app/public/rich_media.js";
import "../app/public/tools.js";
import "../app/public/fsrs_ui.js";

declare global {
  interface Window {
    RecallithmStaticEngine?: LocalEngine;
    RecallithmSocratic?: SocraticBridgeApi;
    RecallithmChunks?: {
      loadAnalytics: () => Promise<void>;
      loadDemo: () => Promise<void>;
    };
  }
}

function isStaticBuildMode(): boolean {
  const meta = document.querySelector('meta[name="recallithm-mode"]');
  return meta?.getAttribute("content") === "static";
}

function installStaticApiBridge(engine: LocalEngine): void {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.href
        : input.url;

    try {
      const parsed = new URL(rawUrl, window.location.origin);
      if (parsed.origin === window.location.origin && parsed.pathname.startsWith("/api/")) {
        return await engine.handleRequest(parsed.pathname + parsed.search, init);
      }
    } catch {
      // fall through to native fetch
    }
    return nativeFetch(input, init);
  };
}

let analyticsChunkPromise: Promise<void> | null = null;
let demoChunkPromise: Promise<void> | null = null;

window.RecallithmSocratic = createSocraticBridgeApi();

window.RecallithmChunks = {
  loadAnalytics() {
    if (!analyticsChunkPromise) {
      analyticsChunkPromise = import("./chunks/analytics_chunk.ts").then(() => undefined);
    }
    return analyticsChunkPromise;
  },
  loadDemo() {
    if (!demoChunkPromise) {
      demoChunkPromise = import("./chunks/demo_chunk.ts").then(() => undefined);
    }
    return demoChunkPromise;
  },
};

async function bootStaticApp(): Promise<void> {
  if (isStaticBuildMode()) {
    const nativeFetch = window.fetch.bind(window);
    const storage = createBrowserStorageAdapter();
    const engine = createLocalEngine({
      storage,
      async loadStarterBank(): Promise<QuestionItem[]> {
        const res = await nativeFetch("/data/starter_bank.json");
        if (!res.ok) return [];
        const data = (await res.json()) as unknown;
        return Array.isArray(data) ? (data as QuestionItem[]) : [];
      },
      async loadVocabBank(): Promise<VocabItem[]> {
        const res = await nativeFetch("/data/vocab_bank.json");
        if (!res.ok) return [];
        const data = (await res.json()) as unknown;
        return Array.isArray(data) ? (data as VocabItem[]) : [];
      },
    });
    window.RecallithmStaticEngine = engine;
    installStaticApiBridge(engine);
    await engine.init();
    initBackupControls(engine);
    initByodPdfAndSpoilerControls(engine);
  }

  // Load main application controller after static bridge is installed
  await import("../app/public/app.js");
}

void bootStaticApp();
