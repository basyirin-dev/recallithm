import { ACTIVE_BLUEBOOK_TESTS } from "../config/sat_config.ts";
import { parseCollegeBoardPdfPages, type ParsePdfReport } from "../core/cb_pdf_parser.ts";
import type { LocalEngine } from "../core/local_engine.ts";
import { normalizeCompletedTests } from "../core/spoiler_shield.ts";

interface PdfJsTextItem {
  str?: string;
  transform?: number[];
  hasEOL?: boolean;
}

interface PdfJsPage {
  getTextContent(): Promise<{ items: PdfJsTextItem[] }>;
}

interface PdfJsDocument {
  numPages: number;
  getPage(pageNum: number): Promise<PdfJsPage>;
  destroy(): Promise<void>;
}

interface PdfJsModule {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: { data: Uint8Array; useWorkerFetch?: boolean; isEvalSupported?: boolean }): {
    promise: Promise<PdfJsDocument>;
  };
}

let pdfjsPromise: Promise<PdfJsModule> | null = null;

async function loadVendorPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    const modulePath = "/vendor/pdfjs/pdf.min.mjs";
    pdfjsPromise = (import(/* @vite-ignore */ modulePath) as Promise<PdfJsModule>).then((mod) => {
      if (mod?.GlobalWorkerOptions) {
        mod.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
      }
      return mod;
    });
  }
  return pdfjsPromise;
}

function reconstructPageLines(items: PdfJsTextItem[]): string {
  const lines: string[] = [];
  let currentLine: string[] = [];
  let lastY: number | null = null;

  for (const item of items) {
    const txt = typeof item.str === "string" ? item.str : "";
    const y = Array.isArray(item.transform) && item.transform.length >= 6 ? Math.round(item.transform[5]) : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
      if (currentLine.length > 0) {
        lines.push(currentLine.join(" ").replace(/\s+/g, " ").trim());
        currentLine = [];
      }
    }
    if (txt) currentLine.push(txt);
    if (item.hasEOL && currentLine.length > 0) {
      lines.push(currentLine.join(" ").replace(/\s+/g, " ").trim());
      currentLine = [];
      lastY = null;
      continue;
    }
    if (y !== null) lastY = y;
  }
  if (currentLine.length > 0) {
    lines.push(currentLine.join(" ").replace(/\s+/g, " ").trim());
  }
  return lines.join("\n");
}

export async function extractPdfPagesInBrowser(
  file: File,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<string[]> {
  const pdfjs = await loadVendorPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
  }).promise;

  const pages: string[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p += 1) {
      onProgress?.(p, doc.numPages);
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(reconstructPageLines(content.items || []));
    }
  } finally {
    await doc.destroy().catch(() => {});
  }
  return pages;
}

export function initByodPdfAndSpoilerControls(engine: LocalEngine): void {
  // 1. Intercept PDF ingest button in static mode to run Apache-2.0 pdf.js Web Worker strictly on-device
  const uploadBtn = document.getElementById("btn-upload-pdf");
  const pdfInput = document.getElementById("pdf-file-input") as HTMLInputElement | null;
  const dropzone = document.getElementById("pdf-dropzone");
  const statusEl = document.getElementById("pdf-upload-status");
  const progressWrap = document.getElementById("pdf-progress-wrap");
  const progressBar = document.getElementById("pdf-progress-fill");
  const practiceImportedBtn = document.getElementById("btn-practice-imported");

  let droppedPdfFile: File | null = null;
  dropzone?.addEventListener("drop", (e) => {
    const dt = (e as DragEvent).dataTransfer;
    if (dt?.files?.length) droppedPdfFile = dt.files[0];
  });
  pdfInput?.addEventListener("change", () => {
    if (pdfInput.files?.length) droppedPdfFile = pdfInput.files[0];
  });

  if (uploadBtn) {
    // Capture-phase listener handles PDFs 100% client-side before app.js tries POST /api/import-pdf
    uploadBtn.addEventListener(
      "click",
      async (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();

        const file = droppedPdfFile || pdfInput?.files?.[0] || null;
        if (!file) {
          if (statusEl) statusEl.textContent = "Select or drop a PDF file first.";
          return;
        }

        const sectionVal = (document.getElementById("pdf-section-select") as HTMLSelectElement | null)?.value || "auto";
        const domainVal = (document.getElementById("pdf-domain-select") as HTMLSelectElement | null)?.value || "auto";

        if (statusEl) statusEl.textContent = "Loading local pdf.js Web Worker (zero upload)...";
        progressWrap?.classList.remove("hidden");
        if (progressBar) progressBar.style.width = "8%";
        (uploadBtn as HTMLButtonElement).disabled = true;

        try {
          const pages = await extractPdfPagesInBrowser(file, (cur, total) => {
            if (statusEl) statusEl.textContent = `Parsing page ${cur} of ${total} locally in your browser...`;
            if (progressBar) progressBar.style.width = `${Math.max(12, Math.round((cur / Math.max(1, total)) * 85))}%`;
          });

          const report: ParsePdfReport = parseCollegeBoardPdfPages(pages, {
            sectionOverride: sectionVal === "RW" || sectionVal === "Math" ? sectionVal : "auto",
            domainOverride: domainVal,
            filename: file.name,
          });

          if (report.questions.length === 0) {
            if (statusEl) {
              statusEl.textContent =
                "No SAT questions detected in this PDF. Export from College Board Educator Question Bank with Answers & Explanations.";
            }
            if (progressBar) progressBar.style.width = "0%";
            return;
          }

          const res = await engine.handleRequest("/api/import-json", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonText: JSON.stringify(report.questions) }),
          });
          const payload = (await res.json()) as { ok?: boolean; addedCount?: number; error?: string };
          if (!payload.ok) {
            throw new Error(payload.error || "Failed to save parsed questions locally.");
          }

          if (progressBar) progressBar.style.width = "100%";
          const added = Number(payload.addedCount || 0);
          const shieldNote =
            report.quarantinedCount > 0
              ? ` · ${report.quarantinedCount} active Bluebook ${report.quarantinedCount === 1 ? "item" : "items"} quarantined by Spoiler Shield`
              : "";
          if (statusEl) {
            statusEl.textContent = `Imported ${added} questions locally (${report.mcqCount} MCQ, ${report.sprCount} SPR${shieldNote}). Zero files uploaded.`;
          }
          practiceImportedBtn?.classList.remove("hidden");
          window.dispatchEvent(new CustomEvent("recallithm:byod-imported", { detail: { added, report } }));
        } catch (err) {
          if (statusEl) {
            statusEl.textContent = `Local PDF parse error: ${err instanceof Error ? err.message : "unknown error"}`;
          }
        } finally {
          (uploadBtn as HTMLButtonElement).disabled = false;
        }
      },
      true
    );
  }

  practiceImportedBtn?.addEventListener("click", () => {
    window.location.reload();
  });

  // 2. Wire Settings -> Bluebook Spoiler Shield (PT4-PT11 per-test unlock checkboxes) & Practice master toggle
  const masterCheckbox = document.getElementById("settings-spoiler-shield-master") as HTMLInputElement | null;
  const practiceShieldCheckbox = document.getElementById("flt-spoiler-shield") as HTMLInputElement | null;
  const ptGrid = document.getElementById("settings-spoiler-pt-grid");
  const shieldStatusEl = document.getElementById("settings-spoiler-status");

  async function hydrateSpoilerControls(): Promise<void> {
    const progress = await engine.getProgress();
    const enabled = progress.settings.spoilerShieldEnabled !== false;
    const completed = new Set(normalizeCompletedTests(progress.settings.completedBluebookTests));

    if (masterCheckbox) masterCheckbox.checked = enabled;
    if (practiceShieldCheckbox) practiceShieldCheckbox.checked = enabled;

    if (ptGrid) {
      if (ptGrid.childElementCount === 0) {
        ptGrid.innerHTML = ACTIVE_BLUEBOOK_TESTS.map((pt) => {
          const checked = completed.has(pt) ? "checked" : "";
          return `<label class="spoiler-pt-chip"><input type="checkbox" data-spoiler-pt="${pt}" ${checked} /> ${pt}</label>`;
        }).join("");

        ptGrid.querySelectorAll<HTMLInputElement>("[data-spoiler-pt]").forEach((cb) => {
          cb.addEventListener("change", () => {
            void saveSpoilerSettings();
          });
        });
      } else {
        ptGrid.querySelectorAll<HTMLInputElement>("[data-spoiler-pt]").forEach((cb) => {
          cb.checked = Boolean(cb.dataset.spoilerPt && completed.has(cb.dataset.spoilerPt));
        });
      }
    }

    if (shieldStatusEl) {
      shieldStatusEl.textContent = !enabled
        ? "Spoiler Shield is OFF — all imported Bluebook test items are unlocked."
        : completed.size > 0
        ? `Shield ON · Unlocked completed tests: ${Array.from(completed).join(", ")}`
        : "Shield ON · Quarantining active PT4–PT11 items by default.";
    }
  }

  async function saveSpoilerSettings(overrideEnabled?: boolean): Promise<void> {
    const enabled =
      typeof overrideEnabled === "boolean"
        ? overrideEnabled
        : masterCheckbox
        ? masterCheckbox.checked
        : true;
    const completedTests: string[] = [];
    ptGrid?.querySelectorAll<HTMLInputElement>("[data-spoiler-pt]").forEach((cb) => {
      if (cb.checked && cb.dataset.spoilerPt) completedTests.push(cb.dataset.spoilerPt);
    });

    await engine.handleRequest("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        spoilerShieldEnabled: enabled,
        completedBluebookTests: completedTests,
      }),
    });
    if (masterCheckbox) masterCheckbox.checked = enabled;
    if (practiceShieldCheckbox) practiceShieldCheckbox.checked = enabled;
    await hydrateSpoilerControls();
    window.dispatchEvent(new CustomEvent("recallithm:spoiler-settings-updated", { detail: { enabled, completedTests } }));
  }

  masterCheckbox?.addEventListener("change", () => {
    void saveSpoilerSettings(masterCheckbox.checked);
  });

  practiceShieldCheckbox?.addEventListener("change", () => {
    void saveSpoilerSettings(practiceShieldCheckbox.checked);
  });

  document.getElementById("btn-open-settings-modal")?.addEventListener("click", () => {
    void hydrateSpoilerControls();
  });
  void hydrateSpoilerControls();
}
