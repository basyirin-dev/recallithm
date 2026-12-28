export type SocraticProviderId = "chatgpt" | "claude" | "gemini";

export interface SocraticPromptContext {
  questionId: string;
  section: string;
  domain?: string;
  skill?: string;
  difficulty?: string;
  type?: string;
  passage?: string;
  prompt?: string;
  choices?: string[];
  userAnswer?: string;
  correctAnswer?: string;
  acceptedAnswers?: string[];
  correct?: boolean | null;
  timeSec?: number;
  targetSec?: number;
  trapNote?: string;
  desmosRecipe?: string;
  whyMissed?: string;
  existingFixingRule?: string;
}

export interface SocraticHandoffResult {
  provider: SocraticProviderId;
  label: string;
  url: string;
  prefilledInUrl: boolean;
  prompt: string;
}

export const SOCRATIC_MAX_PREFILL_URL_CHARS = 1800;

const PROVIDER_META: Record<
  SocraticProviderId,
  { label: string; baseUrl: string; queryParam: string | null }
> = {
  chatgpt: {
    label: "ChatGPT",
    baseUrl: "https://chatgpt.com/",
    queryParam: "q",
  },
  claude: {
    label: "Claude",
    baseUrl: "https://claude.ai/new",
    queryParam: "q",
  },
  gemini: {
    label: "Gemini",
    baseUrl: "https://gemini.google.com/app",
    queryParam: null,
  },
};

function cleanBlock(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim();
}

export function buildSocraticPrompt(ctx: SocraticPromptContext): string {
  const section = cleanBlock(ctx.section) || "SAT";
  const domain = cleanBlock(ctx.domain);
  const skill = cleanBlock(ctx.skill);
  const difficulty = cleanBlock(ctx.difficulty);
  const qid = cleanBlock(ctx.questionId) || "SAT-ITEM";
  const passage = cleanBlock(ctx.passage);
  const promptText = cleanBlock(ctx.prompt);
  const trapNote = cleanBlock(ctx.trapNote);
  const desmosRecipe = cleanBlock(ctx.desmosRecipe);
  const whyMissed = cleanBlock(ctx.whyMissed);
  const existingRule = cleanBlock(ctx.existingFixingRule);

  const metaParts = [qid, section, domain, skill, difficulty].filter(Boolean);
  const targetSec =
    typeof ctx.targetSec === "number" && Number.isFinite(ctx.targetSec) && ctx.targetSec > 0
      ? Math.round(ctx.targetSec)
      : section === "RW"
      ? 71
      : 95;

  const choicesList = Array.isArray(ctx.choices)
    ? ctx.choices.map((c) => cleanBlock(c)).filter(Boolean)
    : [];

  const answerDisplay = (() => {
    const base = cleanBlock(ctx.correctAnswer);
    const accepted = Array.isArray(ctx.acceptedAnswers)
      ? ctx.acceptedAnswers.map((a) => cleanBlock(a)).filter(Boolean)
      : [];
    if (ctx.type === "spr" && accepted.length > 1) {
      return `${base || accepted[0]} (accepted: ${accepted.join(", ")})`;
    }
    return base || "(see official key)";
  })();

  const userAnswerText = cleanBlock(ctx.userAnswer);
  const attemptStatus =
    ctx.correct === true
      ? "Correct (reviewing for speed / certainty)"
      : ctx.correct === false
      ? "Incorrect"
      : "Mistake Journal review";

  const pacingLine =
    typeof ctx.timeSec === "number" && Number.isFinite(ctx.timeSec) && ctx.timeSec >= 0
      ? ` · Pace: ${Math.round(ctx.timeSec)}s vs ${targetSec}s target`
      : "";

  const sections: string[] = [
    [
      "You are a concise Digital SAT tutor helping a 1200–1550+ student review a question they have ALREADY attempted.",
      "Follow these rules strictly:",
      "1. Do NOT dump the full solution immediately. In your FIRST reply, pinpoint the exact premise, step, or trap where the student's chosen answer broke down (or slowed them down if correct) and ask ONE focused Socratic question so they catch the flaw themselves.",
      "2. Cap the Socratic hold at ONE turn — never drag the student into a multi-turn riddle loop.",
      '3. Escape hatch: on the student\'s next reply — or immediately if they reply "explain" — give a crisp derivation (with a Desmos shortcut if Math) and end with one copy-ready line formatted exactly as:',
      "Fixing rule: <one concise repeatable rule for their Mistake Journal>",
    ].join("\n"),
    `Question Context: ${metaParts.join(" · ")}`,
  ];

  if (passage) {
    sections.push(`Passage:\n${passage}`);
  }
  if (promptText) {
    sections.push(`Question:\n${promptText}`);
  }
  if (choicesList.length > 0) {
    sections.push(`Choices:\n${choicesList.join("\n")}`);
  }

  const attemptLines = [
    `Status: ${attemptStatus}${pacingLine}`,
    userAnswerText ? `Student's Answer: ${userAnswerText}` : "Student's Answer: (not recorded)",
    `Official Answer: ${answerDisplay}`,
  ];
  if (trapNote) attemptLines.push(`Known Trap Note: ${trapNote}`);
  if (desmosRecipe) attemptLines.push(`Desmos Recipe: ${desmosRecipe}`);
  if (whyMissed) attemptLines.push(`Student's Note (Why Missed): ${whyMissed}`);
  if (existingRule) attemptLines.push(`Current Fixing Rule: ${existingRule}`);

  sections.push(attemptLines.join("\n"));
  sections.push(
    'Start now with your single focused Socratic nudge (remind the student briefly that they can reply "explain" for the full derivation and Fixing rule).'
  );

  return sections.join("\n\n");
}

export function buildAiProviderHandoff(
  provider: SocraticProviderId,
  prompt: string
): SocraticHandoffResult {
  const meta = PROVIDER_META[provider];
  const cleanPrompt = cleanBlock(prompt);
  if (!meta) {
    throw new Error(`Unsupported Socratic AI provider: ${String(provider)}`);
  }

  if (meta.queryParam) {
    const candidate = `${meta.baseUrl}?${meta.queryParam}=${encodeURIComponent(cleanPrompt)}`;
    if (candidate.length <= SOCRATIC_MAX_PREFILL_URL_CHARS) {
      return {
        provider,
        label: meta.label,
        url: candidate,
        prefilledInUrl: true,
        prompt: cleanPrompt,
      };
    }
  }

  return {
    provider,
    label: meta.label,
    url: meta.baseUrl,
    prefilledInUrl: false,
    prompt: cleanPrompt,
  };
}
