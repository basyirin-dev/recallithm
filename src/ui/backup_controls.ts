import type { LocalEngine } from "../core/local_engine.ts";

function triggerJsonDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function initBackupControls(engine: LocalEngine): void {
  const exportLink = document.getElementById("btn-export-backup-json");
  const importBtn = document.getElementById("btn-import-backup-merge");
  const fileInput = document.getElementById("backup-merge-file-input") as HTMLInputElement | null;
  const noteEl = document.getElementById("backup-freshness-note");

  async function refreshFreshnessNote(): Promise<void> {
    if (!noteEl) return;
    try {
      const status = await engine.getBackupFreshness();
      const persistLabel =
        status.storagePersisted === true
          ? "Persistent storage granted"
          : status.storagePersisted === false
          ? "Browser storage not yet persistent — export JSON regularly"
          : "Local IndexedDB storage active";

      if (status.lastBackupAt && status.daysSinceBackup !== null) {
        const dayText = status.daysSinceBackup === 0 ? "today" : `${status.daysSinceBackup}d ago`;
        noteEl.textContent = status.overdue
          ? `Last backup ${dayText} (14-day reminder: export a fresh JSON copy). ${persistLabel}.`
          : `Last backup ${dayText}. ${persistLabel}.`;
      } else if (status.overdue) {
        noteEl.textContent = `No JSON backup exported yet (${status.attemptsCount} attempts saved locally). Export a backup to protect against browser storage eviction.`;
      } else {
        noteEl.textContent = `${persistLabel}. Export anytime to carry progress between devices.`;
      }
    } catch {
      noteEl.textContent = "Local IndexedDB storage active.";
    }
  }

  exportLink?.addEventListener("click", async (e) => {
    e.preventDefault();
    try {
      const { filename, json } = await engine.exportBackup();
      triggerJsonDownload(filename, json);
      await refreshFreshnessNote();
      if (noteEl) noteEl.textContent = `Exported ${filename} — safe to import and merge on another device.`;
    } catch (err) {
      if (noteEl) noteEl.textContent = `Export failed: ${err instanceof Error ? err.message : "unknown error"}`;
    }
  });

  importBtn?.addEventListener("click", () => {
    fileInput?.click();
  });

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const rawText = await file.text();
      const { summary } = await engine.importMergeBackup(rawText);
      const parts = [
        summary.attemptsAdded ? `${summary.attemptsAdded} attempts` : "",
        summary.missesMerged ? `${summary.missesMerged} misses` : "",
        summary.mocksAdded ? `${summary.mocksAdded} mocks` : "",
        summary.vocabMerged ? `${summary.vocabMerged} vocab cards` : "",
        summary.importedQuestionsAdded ? `${summary.importedQuestionsAdded} imported Qs` : "",
      ].filter(Boolean);
      const msg = parts.length > 0 ? `Merged backup (${parts.join(", ")}). Reloading view...` : "Backup already up to date (0 new items).";
      if (noteEl) noteEl.textContent = msg;
      window.dispatchEvent(new CustomEvent("recallithm:progress-merged", { detail: summary }));
      if (parts.length > 0) {
        setTimeout(() => window.location.reload(), 450);
      }
    } catch (err) {
      if (noteEl) {
        noteEl.textContent = `Backup merge failed: ${err instanceof Error ? err.message : "invalid JSON"}`;
      }
    }
  });

  document.getElementById("btn-open-settings-modal")?.addEventListener("click", () => {
    void refreshFreshnessNote();
  });
  void refreshFreshnessNote();
}
