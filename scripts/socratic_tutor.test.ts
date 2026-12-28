import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildAiProviderHandoff,
  buildSocraticPrompt,
  SOCRATIC_MAX_PREFILL_URL_CHARS,
} from "../src/core/socratic_tutor.ts";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Phase F — Tier 1 Socratic AI Tutor Bridge", () => {
  test("builds single-turn Socratic prompt for RW MCQ with escape hatch and fixing-rule format", () => {
    const prompt = buildSocraticPrompt({
      questionId: "RW-SEC-001",
      section: "RW",
      domain: "Standard English Conventions",
      skill: "Boundaries",
      difficulty: "Hard",
      type: "mcq",
      passage: "Although marine geologists mapped the ridge, ____ remained uncertain.",
      prompt: "Which choice completes the text so that it conforms to Standard English?",
      choices: ["A) its origin", "B) their origin", "C) they're origin", "D) it's origin"],
      userAnswer: "B",
      correctAnswer: "A",
      correct: false,
      timeSec: 84,
      targetSec: 71,
      trapNote: "Plural subject distractor after intervening noun.",
    });

    expect(prompt).toContain("Do NOT dump the full solution immediately");
    expect(prompt).toContain("Cap the Socratic hold at ONE turn");
    expect(prompt).toContain('reply "explain"');
    expect(prompt).toContain("Fixing rule: <one concise repeatable rule for their Mistake Journal>");
    expect(prompt).toContain("RW-SEC-001 · RW · Standard English Conventions · Boundaries · Hard");
    expect(prompt).toContain("Passage:\nAlthough marine geologists mapped the ridge");
    expect(prompt).toContain("Choices:\nA) its origin");
    expect(prompt).toContain("Status: Incorrect · Pace: 84s vs 71s target");
    expect(prompt).toContain("Student's Answer: B");
    expect(prompt).toContain("Official Answer: A");
    expect(prompt).toContain("Known Trap Note: Plural subject distractor");
  });

  test("builds Math SPR prompt with accepted answers, Desmos recipe, and zero choices block", () => {
    const prompt = buildSocraticPrompt({
      questionId: "M-ALG-012",
      section: "Math",
      domain: "Algebra",
      skill: "Systems of linear equations",
      difficulty: "Hard",
      type: "spr",
      prompt: "If 2x + 3y = 14 and 4x - y = 7, what is the value of x?",
      userAnswer: "2",
      correctAnswer: "5/2",
      acceptedAnswers: ["5/2", "2.5"],
      correct: false,
      timeSec: 112,
      desmosRecipe: "Graph 2x+3y=14 and 4x-y=7; click intersection x-coordinate.",
    });

    expect(prompt).not.toContain("Choices:\n");
    expect(prompt).toContain("Pace: 112s vs 95s target");
    expect(prompt).toContain("Official Answer: 5/2 (accepted: 5/2, 2.5)");
    expect(prompt).toContain("Desmos Recipe: Graph 2x+3y=14 and 4x-y=7");
  });

  test("supports Miss Journal standalone review with whyMissed and existingFixingRule", () => {
    const prompt = buildSocraticPrompt({
      questionId: "CB-991a2b",
      section: "Math",
      domain: "Advanced Math",
      skill: "Nonlinear functions",
      whyMissed: "Solved for x instead of 2x + 1.",
      trapNote: "Target expression shift at end of stem.",
      existingFixingRule: "Underline the exact requested expression before entering SPR.",
    });

    expect(prompt).toContain("Status: Mistake Journal review");
    expect(prompt).toContain("Student's Answer: (not recorded)");
    expect(prompt).toContain("Student's Note (Why Missed): Solved for x instead of 2x + 1.");
    expect(prompt).toContain("Current Fixing Rule: Underline the exact requested expression before entering SPR.");
  });

  test("generates safe HTTPS provider handoffs with URL length cap and Gemini clipboard fallback", () => {
    const shortPrompt = "Review SAT question M-ALG-001 with 1 Socratic nudge.";
    const gpt = buildAiProviderHandoff("chatgpt", shortPrompt);
    expect(gpt.url.startsWith("https://chatgpt.com/?q=")).toBe(true);
    expect(gpt.prefilledInUrl).toBe(true);

    const claude = buildAiProviderHandoff("claude", shortPrompt);
    expect(claude.url.startsWith("https://claude.ai/new?q=")).toBe(true);
    expect(claude.prefilledInUrl).toBe(true);

    const gemini = buildAiProviderHandoff("gemini", shortPrompt);
    expect(gemini.url).toBe("https://gemini.google.com/app");
    expect(gemini.prefilledInUrl).toBe(false);

    const longPrompt = "A".repeat(SOCRATIC_MAX_PREFILL_URL_CHARS + 200);
    const gptLong = buildAiProviderHandoff("chatgpt", longPrompt);
    expect(gptLong.url).toBe("https://chatgpt.com/");
    expect(gptLong.prefilledInUrl).toBe(false);

    const claudeLong = buildAiProviderHandoff("claude", longPrompt);
    expect(claudeLong.url).toBe("https://claude.ai/new");
    expect(claudeLong.prefilledInUrl).toBe(false);
  });

  test("enforces A1/A2/A3 invariants: zero BYOK keys, zero AI proxy, strictly post-answer & Miss Journal only", () => {
    const indexHtml = readFileSync(path.join(ROOT, "app/public/index.html"), "utf8");
    const appJs = readFileSync(path.join(ROOT, "app/public/app.js"), "utf8");
    const tutorTs = readFileSync(path.join(ROOT, "src/core/socratic_tutor.ts"), "utf8");
    const bridgeTs = readFileSync(path.join(ROOT, "src/ui/socratic_bridge.ts"), "utf8");

    const combined = `${indexHtml}\n${appJs}\n${tutorTs}\n${bridgeTs}`;
    expect(combined).not.toMatch(/api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com/i);
    expect(combined).not.toMatch(/openai[_-]?api[_-]?key|anthropic[_-]?api[_-]?key|openrouter[_-]?key/i);
    expect(combined).not.toMatch(/\/api\/(ai|tutor|chat)\b/i);

    // Zero Socratic markup inside active Mock or Rush runner HTML templates
    const mockRunnerIdx = indexHtml.indexOf('id="mock-runner-view"');
    const mockReportIdx = indexHtml.indexOf('id="mock-report-view"');
    expect(mockRunnerIdx).toBeGreaterThan(-1);
    expect(mockReportIdx).toBeGreaterThan(mockRunnerIdx);
    const mockRunnerHtml = indexHtml.slice(mockRunnerIdx, mockReportIdx);
    expect(mockRunnerHtml).not.toContain("socratic");
    expect(mockRunnerHtml).not.toContain("AI Tutor");

    // In app.js, renderDrillFeedback exits early when !sub before rendering Socratic bridge
    const fbStart = appJs.indexOf("function renderDrillFeedback(q, sub)");
    const guardIdx = appJs.indexOf("if (!sub)", fbStart);
    const bridgeIdx = appJs.indexOf("RecallithmSocratic.renderBridgeHtml", fbStart);
    expect(fbStart).toBeGreaterThan(-1);
    expect(guardIdx).toBeGreaterThan(fbStart);
    expect(bridgeIdx).toBeGreaterThan(guardIdx);
  });
});
