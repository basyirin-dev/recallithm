import { ACTIVE_BLUEBOOK_TESTS } from "../config/sat_config.ts";
import type { QuestionItem, UserSettings } from "./types.ts";

export type ActiveBluebookTestId = (typeof ACTIVE_BLUEBOOK_TESTS)[number] | "ACTIVE";

// Public 8-hex College Board Question ID -> active Bluebook Practice Test tag (zero copyrighted wording).
// Students who already completed a specific test can unlock its IDs via Settings -> Spoiler Shield.
export const KNOWN_ACTIVE_BLUEBOOK_QIDS: Readonly<Record<string, ActiveBluebookTestId>> = {
  // Extensible public ID map; PDF metadata ("Practice Test 4..11" / "Bluebook Practice 4..11") is also detected automatically.
};

const VALID_TEST_SET: ReadonlySet<string> = new Set(ACTIVE_BLUEBOOK_TESTS);

export function normalizeCompletedTests(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = String(item || "").trim().toUpperCase();
    if (VALID_TEST_SET.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function detectActiveBluebookTest(opts: {
  cbQid?: string | null;
  rawHeaderText?: string;
  explicitTest?: string | null;
}): ActiveBluebookTestId | undefined {
  if (opts.explicitTest) {
    const upper = opts.explicitTest.trim().toUpperCase();
    if (VALID_TEST_SET.has(upper)) return upper as ActiveBluebookTestId;
    if (upper === "ACTIVE") return "ACTIVE";
  }

  const cleanQid = String(opts.cbQid || "").trim().toLowerCase();
  if (cleanQid && KNOWN_ACTIVE_BLUEBOOK_QIDS[cleanQid]) {
    return KNOWN_ACTIVE_BLUEBOOK_QIDS[cleanQid];
  }

  const hay = String(opts.rawHeaderText || "");
  if (!hay) return undefined;

  const ptMatch = hay.match(/\b(?:bluebook\s+)?(?:practice\s+test|pt)\s*#?\s*(4|5|6|7|8|9|10|11)\b/i);
  if (ptMatch) {
    return `PT${ptMatch[1]}` as ActiveBluebookTestId;
  }

  if (/\bactive\s+(?:bluebook\s+)?(?:test|question)\b/i.test(hay)) {
    return "ACTIVE";
  }

  return undefined;
}

export function isQuestionSpoilerBlocked(
  q: QuestionItem | null | undefined,
  settings?: Partial<UserSettings> | null
): boolean {
  if (!q) return false;
  const shieldEnabled = settings?.spoilerShieldEnabled !== false;
  if (!shieldEnabled) return false;

  const completed = new Set(normalizeCompletedTests(settings?.completedBluebookTests));
  const tag =
    typeof q.activeBluebookTest === "string" && q.activeBluebookTest.trim()
      ? q.activeBluebookTest.trim().toUpperCase()
      : undefined;

  if (tag) {
    if (tag === "ACTIVE") return true;
    if (VALID_TEST_SET.has(tag)) {
      return !completed.has(tag);
    }
  }

  return q.spoiler_safe === false;
}

export function summarizeSpoilerShield(
  questions: readonly QuestionItem[],
  settings?: Partial<UserSettings> | null
): { totalBlocked: number; byTest: Record<string, number> } {
  const byTest: Record<string, number> = {};
  let totalBlocked = 0;
  for (const q of questions) {
    if (!isQuestionSpoilerBlocked(q, settings)) continue;
    totalBlocked += 1;
    const key =
      typeof q.activeBluebookTest === "string" && q.activeBluebookTest.trim()
        ? q.activeBluebookTest.trim().toUpperCase()
        : "ACTIVE";
    byTest[key] = (byTest[key] || 0) + 1;
  }
  return { totalBlocked, byTest };
}
