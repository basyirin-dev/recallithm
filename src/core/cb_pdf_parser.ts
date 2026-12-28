import type { Difficulty, Section } from "../../scripts/scoring.ts";
import { detectActiveBluebookTest } from "./spoiler_shield.ts";
import type { QuestionItem } from "./types.ts";

export interface ParsePdfOptions {
  sectionOverride?: "auto" | Section;
  domainOverride?: string;
  filename?: string;
}

export interface ParsePdfReport {
  format: "college_board_qb" | "generic_numbered";
  questions: QuestionItem[];
  mcqCount: number;
  sprCount: number;
  quarantinedCount: number;
  skippedDuplicates: number;
  warnings: string[];
}

const OFFICIAL_DOMAIN_MAP: Record<string, string> = {
  "standard english conventions": "Standard English Conventions",
  "information and ideas": "Information and Ideas",
  "craft and structure": "Craft and Structure",
  "expression of ideas": "Expression of Ideas",
  algebra: "Algebra",
  "advanced math": "Advanced Math",
  "problem-solving and data analysis": "Problem-Solving and Data Analysis",
  "problem solving and data analysis": "Problem-Solving and Data Analysis",
  "geometry and trigonometry": "Geometry and Trigonometry",
};

const RW_DOMAINS = new Set([
  "Standard English Conventions",
  "Information and Ideas",
  "Craft and Structure",
  "Expression of Ideas",
]);

const MATH_DOMAINS = new Set([
  "Algebra",
  "Advanced Math",
  "Problem-Solving and Data Analysis",
  "Geometry and Trigonometry",
]);

const RW_STEM_ANCHORS: readonly RegExp[] = [
  /Which choice completes the text so that it conforms to the conventions of Standard English\?/i,
  /Which choice completes the text with the most logical and precise word or phrase\?/i,
  /Which choice completes the text with the most logical transition\?/i,
  /Which choice most logically completes the text\?/i,
  /Which choice best states the main (?:idea|purpose) of the text\?/i,
  /Which choice best describes the (?:function|overall structure) of/i,
  /Which (?:finding|quotation|statement|choice)[^\n]{0,140}\?/i,
  /The student wants to [^\n]{10,200}\?/i,
  /Based on the (?:text|texts|table|graph),/i,
  /According to the (?:text|texts|table|graph),/i,
  /As used in the text, what does the word/i,
];

function fnv1aHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function normalizeDomain(rawDomain: string | undefined, sectionHint: Section, filename?: string): string {
  const tryMatch = (raw: string | undefined): string | null => {
    if (!raw) return null;
    const cleaned = raw.replace(/\s+/g, " ").trim().toLowerCase();
    if (OFFICIAL_DOMAIN_MAP[cleaned]) return OFFICIAL_DOMAIN_MAP[cleaned];
    for (const [k, canonical] of Object.entries(OFFICIAL_DOMAIN_MAP)) {
      if (cleaned.includes(k)) return canonical;
    }
    return null;
  };
  return (
    tryMatch(rawDomain) ||
    tryMatch(filename) ||
    (sectionHint === "Math" ? "Algebra" : "Information and Ideas")
  );
}

function inferSection(
  rawSection: string | undefined,
  domain: string,
  bodyText: string,
  override?: "auto" | Section
): Section {
  if (override === "RW" || override === "Math") return override;
  const low = String(rawSection || "").toLowerCase();
  if (low.includes("math")) return "Math";
  if (low.includes("reading") || low.includes("writing") || low === "rw") return "RW";
  if (MATH_DOMAINS.has(domain)) return "Math";
  if (RW_DOMAINS.has(domain)) return "RW";
  if (/\bWhich choice\b|\btext\b|\bStandard English\b/i.test(bodyText)) return "RW";
  return "Math";
}

function normalizeDifficulty(raw: string | undefined): Difficulty {
  const low = String(raw || "").toLowerCase();
  if (low.includes("hard")) return "hard";
  if (low.includes("easy")) return "easy";
  return "medium";
}

function extractChoicesAndStem(rawBody: string): { stemText: string; choices: string[] } {
  // Match A. / A) through D. / D) at line start
  const choiceRegex = /(?:^|\n)\s*([A-D])[.)]\s+([\s\S]*?)(?=(?:\n\s*[A-D][.)]\s+)|$)/g;
  const matches = Array.from(rawBody.matchAll(choiceRegex));
  if (matches.length >= 4) {
    const firstFour = matches.slice(0, 4);
    const letters = firstFour.map((m) => m[1]);
    if (letters.join("") === "ABCD") {
      const startIdx = firstFour[0].index ?? rawBody.length;
      const stemText = rawBody.slice(0, startIdx).trim();
      const choices = firstFour.map((m) => `${m[1]}) ${m[2].replace(/\s+/g, " ").trim()}`);
      return { stemText, choices };
    }
  }
  return { stemText: rawBody.trim(), choices: [] };
}

function splitRwPassageAndPrompt(section: Section, stemText: string): { passage: string | null; prompt: string } {
  const clean = stemText.replace(/\n{3,}/g, "\n\n").trim();
  if (section !== "RW") {
    return { passage: null, prompt: clean };
  }
  for (const rx of RW_STEM_ANCHORS) {
    const m = clean.match(rx);
    if (m && typeof m.index === "number" && m.index > 24) {
      const passage = clean.slice(0, m.index).trim();
      const prompt = clean.slice(m.index).trim();
      if (passage && prompt) {
        return { passage, prompt };
      }
    }
  }
  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length >= 2) {
    return {
      passage: paragraphs.slice(0, -1).join("\n\n"),
      prompt: paragraphs[paragraphs.length - 1],
    };
  }
  return { passage: null, prompt: clean };
}

function parseCollegeBoardBlocks(fullText: string, opts: ParsePdfOptions): ParsePdfReport {
  const blocks = fullText.split(/(?=^Question ID\s*:?\s*[A-Za-z0-9_-]+)/m).filter((b) =>
    /^Question ID\s*:?\s*[A-Za-z0-9_-]+/m.test(b.trim())
  );

  const questions: QuestionItem[] = [];
  const seenKeys = new Set<string>();
  const warnings: string[] = [];
  let mcqCount = 0;
  let sprCount = 0;
  let quarantinedCount = 0;
  let skippedDuplicates = 0;

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    const idMatch = block.match(/^Question ID\s*:?\s*([A-Za-z0-9_-]+)/m);
    const cbQid = idMatch ? idMatch[1].trim() : "";

    const testMatch = block.match(/Test\s*[:\t ]+\s*([^\n]+)/i);
    const domainMatch = block.match(/Domain\s*[:\t ]+\s*([^\n]+)/i);
    const skillMatch = block.match(/Skill\s*[:\t ]+\s*([^\n]+)/i);
    const diffMatch = block.match(/(?:Question\s+)?Difficulty\s*[:\t ]+\s*([^\n]+)/i);

    const ansMatch = block.match(/(?:Correct Answer|Answer)\s*:\s*([A-D]|[-+]?\d+(?:[./]\d+)?(?:,\s*[-+]?\d+(?:[./]\d+)?)*)/i);
    const rationaleMatch = block.match(/Rationale\s*[:\n]\s*([\s\S]+?)(?=\n(?:Question Difficulty|Question ID)\s*:|$)/i);

    // Strip header metadata lines and trailing Answer/Rationale to isolate question stem + choices
    let body = block;
    const innerIdMarker = body.match(/(?:^|\n)ID:\s*[A-Za-z0-9_-]+\s*\n/i);
    if (innerIdMarker && typeof innerIdMarker.index === "number") {
      body = body.slice(innerIdMarker.index + innerIdMarker[0].length);
    } else if (diffMatch && typeof diffMatch.index === "number") {
      body = body.slice(diffMatch.index + diffMatch[0].length);
    } else {
      body = body.replace(/^Question ID[^\n]*\n?/m, "");
    }

    const answerCut = body.search(/(?:^|\n)(?:ID:\s*[A-Za-z0-9_-]+\s+Answer|Correct Answer\s*:|Rationale\s*:)/i);
    if (answerCut >= 0) {
      body = body.slice(0, answerCut);
    }
    body = body
      .replace(/^(?:Assessment|Test|Domain|Skill|Difficulty)\s*:?[^\n]*\n?/gim, "")
      .trim();

    if (!body) {
      warnings.push(`Skipped empty question block (${cbQid || "unknown"}).`);
      continue;
    }

    const { stemText, choices } = extractChoicesAndStem(body);
    const rawSection = testMatch?.[1]?.trim();
    const initialSectionHint: Section =
      opts.sectionOverride === "Math"
        ? "Math"
        : opts.sectionOverride === "RW"
        ? "RW"
        : rawSection && /math/i.test(rawSection)
        ? "Math"
        : "RW";
    const domain = normalizeDomain(
      opts.domainOverride && opts.domainOverride !== "auto" ? opts.domainOverride : domainMatch?.[1],
      initialSectionHint,
      opts.filename
    );
    const section = inferSection(rawSection, domain, stemText, opts.sectionOverride);
    const difficulty = normalizeDifficulty(diffMatch?.[1]);
    const skill = skillMatch?.[1]?.trim() || domain;
    const { passage, prompt } = splitRwPassageAndPrompt(section, stemText);
    const isMcq = choices.length === 4;
    const rawAns = ansMatch?.[1]?.trim() || "";
    const answer = isMcq ? rawAns.slice(0, 1).toUpperCase() || "A" : rawAns || "0";
    const acceptedAnswers =
      !isMcq && rawAns.includes(",")
        ? rawAns.split(",").map((s) => s.trim()).filter(Boolean)
        : undefined;

    const dedupeKey = cbQid ? `cb:${cbQid.toLowerCase()}` : `hash:${fnv1aHash(`${passage || ""}|${prompt}`)}`;
    if (seenKeys.has(dedupeKey)) {
      skippedDuplicates += 1;
      continue;
    }
    seenKeys.add(dedupeKey);

    const headerChunk = block.slice(0, Math.min(block.length, 420));
    const activeBluebookTest = detectActiveBluebookTest({
      cbQid,
      rawHeaderText: `${opts.filename || ""} ${headerChunk}`,
    });
    if (activeBluebookTest) quarantinedCount += 1;

    if (isMcq) mcqCount += 1;
    else sprCount += 1;

    questions.push({
      id: cbQid ? `CB-${cbQid}` : `BYOD-${fnv1aHash(prompt).slice(0, 8)}`,
      cb_qid: cbQid || undefined,
      section,
      domain,
      skill,
      difficulty,
      passage,
      prompt: prompt || stemText,
      type: isMcq ? "mcq" : "spr",
      choices,
      answer,
      accepted_answers: acceptedAnswers,
      explanation: rationaleMatch?.[1]?.replace(/\s+/g, " ").trim() || "",
      source: "official_cb",
      spoiler_safe: !activeBluebookTest,
      activeBluebookTest,
      target_sec: section === "RW" ? 71 : 95,
    });
  }

  return {
    format: "college_board_qb",
    questions,
    mcqCount,
    sprCount,
    quarantinedCount,
    skippedDuplicates,
    warnings,
  };
}

function parseGenericNumberedBlocks(fullText: string, opts: ParsePdfOptions): ParsePdfReport {
  const blocks = fullText.split(/(?=^\s*\d{1,3}[.)]\s+)/m).filter((b) => /^\s*\d{1,3}[.)]\s+/.test(b));
  const questions: QuestionItem[] = [];
  const seen = new Set<string>();
  const warnings: string[] = [];
  let mcqCount = 0;
  let sprCount = 0;
  let quarantinedCount = 0;
  let skippedDuplicates = 0;

  for (const rawBlock of blocks) {
    const cleaned = rawBlock.replace(/^\s*\d{1,3}[.)]\s+/, "").trim();
    const ansMatch = cleaned.match(/(?:^|\n)\s*(?:Correct\s+)?Answer\s*:\s*([A-D]|[-+]?\d+(?:[./]\d+)?)/i);
    const expMatch = cleaned.match(/(?:^|\n)\s*(?:Explanation|Rationale)\s*:\s*([\s\S]+)$/i);
    let body = cleaned;
    const cut = body.search(/(?:^|\n)\s*(?:(?:Correct\s+)?Answer|Explanation|Rationale)\s*:/i);
    if (cut >= 0) body = body.slice(0, cut).trim();
    if (body.length < 12) continue;

    const { stemText, choices } = extractChoicesAndStem(body);
    const sectionHint: Section = opts.sectionOverride === "Math" ? "Math" : "RW";
    const domain = normalizeDomain(
      opts.domainOverride && opts.domainOverride !== "auto" ? opts.domainOverride : undefined,
      sectionHint,
      opts.filename
    );
    const section = inferSection(undefined, domain, stemText, opts.sectionOverride);
    const { passage, prompt } = splitRwPassageAndPrompt(section, stemText);
    const isMcq = choices.length === 4;
    const answer = isMcq ? (ansMatch?.[1]?.trim().toUpperCase() || "A") : (ansMatch?.[1]?.trim() || "0");
    const hash = fnv1aHash(`${passage || ""}|${prompt}`);
    if (seen.has(hash)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(hash);

    const activeBluebookTest = detectActiveBluebookTest({
      rawHeaderText: `${opts.filename || ""} ${rawBlock.slice(0, 160)}`,
    });
    if (activeBluebookTest) quarantinedCount += 1;

    if (isMcq) mcqCount += 1;
    else sprCount += 1;

    questions.push({
      id: `PDF-${hash.slice(0, 8)}`,
      section,
      domain,
      skill: domain,
      difficulty: "medium",
      passage,
      prompt: prompt || stemText,
      type: isMcq ? "mcq" : "spr",
      choices,
      answer,
      explanation: expMatch?.[1]?.replace(/\s+/g, " ").trim() || "",
      source: "imported",
      spoiler_safe: !activeBluebookTest,
      activeBluebookTest,
      target_sec: section === "RW" ? 71 : 95,
    });
  }

  return {
    format: "generic_numbered",
    questions,
    mcqCount,
    sprCount,
    quarantinedCount,
    skippedDuplicates,
    warnings,
  };
}

export function parseCollegeBoardPdfPages(pagesText: readonly string[], opts: ParsePdfOptions = {}): ParsePdfReport {
  const fullText = pagesText
    .map((p) => String(p || "").replace(/\r\n/g, "\n").trim())
    .filter(Boolean)
    .join("\n\n");

  if (!fullText) {
    return {
      format: "college_board_qb",
      questions: [],
      mcqCount: 0,
      sprCount: 0,
      quarantinedCount: 0,
      skippedDuplicates: 0,
      warnings: ["No extractable text found in PDF."],
    };
  }

  if (/^Question ID\s*:?\s*[A-Za-z0-9_-]+/m.test(fullText)) {
    return parseCollegeBoardBlocks(fullText, opts);
  }
  return parseGenericNumberedBlocks(fullText, opts);
}
