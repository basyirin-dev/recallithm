export interface StudyGuideSpec {
  slug: string;
  sourceFile: string;
  title: string;
  description: string;
  readingMinutes: number;
  category: string;
}

export const DEFAULT_SITE_ORIGIN = "https://recallithm.amsyar-basy.workers.dev";

export function getSiteOrigin(): string {
  const g = globalThis as { __RECALLITHM_SITE_ORIGIN__?: string };
  if (typeof g.__RECALLITHM_SITE_ORIGIN__ === "string" && g.__RECALLITHM_SITE_ORIGIN__.trim()) {
    return g.__RECALLITHM_SITE_ORIGIN__.trim().replace(/\/+$/, "");
  }
  return DEFAULT_SITE_ORIGIN;
}

export const SAT_RW_DOMAINS = [
  "Information and Ideas",
  "Expression of Ideas",
  "Craft and Structure",
  "Standard English Conventions",
] as const;

export const SAT_MATH_DOMAINS = [
  "Algebra",
  "Advanced Math",
  "Problem-Solving and Data Analysis",
  "Geometry and Trigonometry",
] as const;

export const SAT_ALL_DOMAINS = [...SAT_RW_DOMAINS, ...SAT_MATH_DOMAINS] as const;

export const SAT_PACING_TARGETS_SEC = {
  RW: 71,
  Math: 95,
} as const;

export const SAT_ADAPTIVE_M2_THRESHOLD = 0.65;
export const SAT_BLUEBOOK_BUFFER = 50;
export const BACKUP_REMINDER_DAYS = 14;
export const ACTIVE_BLUEBOOK_TESTS = ["PT4", "PT5", "PT6", "PT7", "PT8", "PT9", "PT10", "PT11"] as const;

export const STUDY_GUIDES: readonly StudyGuideSpec[] = [
  {
    slug: "desmos-speed-playbook",
    sourceFile: "docs/01_DESMOS_MAXIMAL_SPEED_PLAYBOOK.md",
    title: "Desmos Maximal Speed Playbook",
    description: "Graphing shortcuts, regression patterns, sliders, and verification recipes for Digital SAT Math.",
    readingMinutes: 8,
    category: "Math Execution",
  },
  {
    slug: "sec-10-rule-tree",
    sourceFile: "docs/02_SEC_10_RULE_DECISION_TREE.md",
    title: "Standard English Conventions 10-Rule Tree",
    description: "Deterministic punctuation, clause boundary, modifier, and verb agreement decision rules for Digital SAT Reading & Writing.",
    readingMinutes: 9,
    category: "Reading & Writing",
  },
  {
    slug: "math-psda-geometry",
    sourceFile: "docs/03_MATH_PSDA_GEOMETRY_PLAYBOOK.md",
    title: "Math PSDA & Geometry Playbook",
    description: "High-yield probability, percentage multiplier, linear/exponential statistics, and circle/triangle theorems for Module 2 Hard.",
    readingMinutes: 7,
    category: "Math Execution",
  },
  {
    slug: "exam-day-checklist",
    sourceFile: "docs/06_EXAM_DAY_TIPS_AND_SHORTCUTS.md",
    title: "Exam-Day Tips, Pacing & Checklist",
    description: "Bluebook pacing splits, module transition checkpoints, mental resets, and test-morning logistics.",
    readingMinutes: 10,
    category: "Exam Strategy",
  },
] as const;
