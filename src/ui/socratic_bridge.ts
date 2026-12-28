import {
  buildAiProviderHandoff,
  buildSocraticPrompt,
  type SocraticHandoffResult,
  type SocraticPromptContext,
  type SocraticProviderId,
} from "../core/socratic_tutor.ts";

export interface SocraticBridgeApi {
  buildSocraticPrompt: (ctx: SocraticPromptContext) => string;
  buildAiProviderHandoff: (provider: SocraticProviderId, prompt: string) => SocraticHandoffResult;
  copyPrompt: (prompt: string) => Promise<boolean>;
  openProvider: (
    provider: SocraticProviderId,
    prompt: string,
    onToast?: (msg: string, durationMs?: number) => void
  ) => Promise<SocraticHandoffResult>;
  renderBridgeHtml: (options: {
    idPrefix: string;
    copyButtonId?: string;
    compact?: boolean;
  }) => string;
  wireBridge: (
    container: HTMLElement,
    getContext: () => SocraticPromptContext,
    onToast?: (msg: string, durationMs?: number) => void
  ) => void;
}

function escapeAttr(raw: string): string {
  return String(raw)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function copyPrompt(prompt: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(prompt);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = prompt;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

async function openProvider(
  provider: SocraticProviderId,
  prompt: string,
  onToast?: (msg: string, durationMs?: number) => void
): Promise<SocraticHandoffResult> {
  const handoff = buildAiProviderHandoff(provider, prompt);
  const copied = await copyPrompt(handoff.prompt);

  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(handoff.url, "_blank", "noopener,noreferrer");
  }

  if (onToast) {
    if (handoff.prefilledInUrl) {
      onToast(
        copied
          ? `Opening ${handoff.label} with Socratic prompt (also copied to clipboard).`
          : `Opening ${handoff.label} with Socratic prompt.`
      );
    } else {
      onToast(
        copied
          ? `Socratic prompt copied — paste it into ${handoff.label}.`
          : `Opened ${handoff.label} — use Preview prompt to copy manually.`,
        3600
      );
    }
  }

  return handoff;
}

function renderBridgeHtml(options: {
  idPrefix: string;
  copyButtonId?: string;
  compact?: boolean;
}): string {
  const prefix = escapeAttr(options.idPrefix);
  const copyIdAttr = options.copyButtonId ? ` id="${escapeAttr(options.copyButtonId)}"` : "";
  const compactClass = options.compact ? " socratic-bridge-compact" : "";

  return `
    <div class="socratic-bridge${compactClass}" data-socratic-bridge="${prefix}">
      <div class="socratic-bridge-head">
        <div class="socratic-bridge-title-group">
          <span class="socratic-bridge-label">Socratic AI Tutor</span>
          <span class="socratic-bridge-hint">1-turn nudge · reply "explain" anytime for derivation + fixing rule</span>
        </div>
        <div class="socratic-bridge-actions">
          <button type="button" class="btn btn-outline btn-xs"${copyIdAttr} data-socratic-action="copy">Copy Socratic Prompt</button>
          <button type="button" class="btn btn-ghost btn-xs" data-socratic-provider="chatgpt">ChatGPT ↗</button>
          <button type="button" class="btn btn-ghost btn-xs" data-socratic-provider="claude">Claude ↗</button>
          <button type="button" class="btn btn-ghost btn-xs" data-socratic-provider="gemini">Gemini ↗</button>
          <button type="button" class="btn btn-ghost btn-xs" data-socratic-action="preview" aria-expanded="false" aria-controls="${prefix}-preview">Preview prompt</button>
        </div>
      </div>
      <div class="socratic-preview-wrap hidden" id="${prefix}-preview" data-socratic-preview>
        <pre class="socratic-preview-code"></pre>
      </div>
    </div>
  `;
}

function wireBridge(
  container: HTMLElement,
  getContext: () => SocraticPromptContext,
  onToast?: (msg: string, durationMs?: number) => void
): void {
  const root = container.querySelector<HTMLElement>("[data-socratic-bridge]");
  if (!root) return;

  const copyBtn = root.querySelector<HTMLButtonElement>('[data-socratic-action="copy"]');
  const previewBtn = root.querySelector<HTMLButtonElement>('[data-socratic-action="preview"]');
  const previewWrap = root.querySelector<HTMLElement>("[data-socratic-preview]");
  const previewCode = root.querySelector<HTMLElement>(".socratic-preview-code");

  const getPrompt = (): string => buildSocraticPrompt(getContext());

  copyBtn?.addEventListener("click", async () => {
    const prompt = getPrompt();
    const ok = await copyPrompt(prompt);
    if (onToast) {
      onToast(
        ok
          ? "Socratic prompt copied — paste into ChatGPT, Claude, or Gemini."
          : "Clipboard unavailable — open Preview prompt to select manually.",
        3200
      );
    }
  });

  root.querySelectorAll<HTMLButtonElement>("[data-socratic-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const provider = btn.dataset.socraticProvider as SocraticProviderId | undefined;
      if (provider !== "chatgpt" && provider !== "claude" && provider !== "gemini") return;
      await openProvider(provider, getPrompt(), onToast);
    });
  });

  previewBtn?.addEventListener("click", () => {
    if (!previewWrap || !previewCode) return;
    const willShow = previewWrap.classList.contains("hidden");
    if (willShow) {
      previewCode.textContent = getPrompt();
    }
    previewWrap.classList.toggle("hidden", !willShow);
    previewBtn.setAttribute("aria-expanded", String(willShow));
    previewBtn.textContent = willShow ? "Hide prompt" : "Preview prompt";
  });
}

export function createSocraticBridgeApi(): SocraticBridgeApi {
  return {
    buildSocraticPrompt,
    buildAiProviderHandoff,
    copyPrompt,
    openProvider,
    renderBridgeHtml,
    wireBridge,
  };
}
