export const DESMOS_SAT_URL = "https://www.desmos.com/testing/cb-digital-sat/graphing";
export const DESMOS_COMPANION_NAME = "recallithm_sat_desmos";
export const DESMOS_COMPANION_FEATURES = "width=560,height=740,left=48,top=48,noopener,noreferrer";

export type ChoiceLetter = "A" | "B" | "C" | "D";

export interface ChoiceShortcutAction {
  action: "select" | "eliminate";
  letter: ChoiceLetter;
}

const DIGIT_CODE_TO_LETTER: Record<string, ChoiceLetter> = {
  Digit1: "A",
  Digit2: "B",
  Digit3: "C",
  Digit4: "D",
};

const KEY_CODE_TO_LETTER: Record<string, ChoiceLetter> = {
  KeyA: "A",
  KeyB: "B",
  KeyC: "C",
  KeyD: "D",
};

const SHIFTED_SYMBOL_TO_LETTER: Record<string, ChoiceLetter> = {
  "!": "A",
  "@": "B",
  "#": "C",
  $: "D",
};

const RAW_KEY_TO_LETTER: Record<string, ChoiceLetter> = {
  "1": "A",
  "2": "B",
  "3": "C",
  "4": "D",
  A: "A",
  B: "B",
  C: "C",
  D: "D",
};

export function resolveChoiceShortcut(
  key: string,
  code: string = "",
  shiftKey: boolean = false
): ChoiceShortcutAction | null {
  const upper = String(key || "").toUpperCase();
  if (shiftKey) {
    const letter =
      KEY_CODE_TO_LETTER[code] ||
      DIGIT_CODE_TO_LETTER[code] ||
      SHIFTED_SYMBOL_TO_LETTER[key] ||
      RAW_KEY_TO_LETTER[upper];
    if (!letter) return null;
    return { action: "eliminate", letter };
  }
  const letter = RAW_KEY_TO_LETTER[upper];
  if (!letter) return null;
  return { action: "select", letter };
}

export function isEditableTag(tagName: string | null | undefined, isContentEditable: boolean = false): boolean {
  if (isContentEditable) return true;
  const upper = String(tagName || "").toUpperCase();
  return upper === "INPUT" || upper === "TEXTAREA" || upper === "SELECT";
}

export const LOCKED_PRACTICE_SHORTCUTS: ReadonlyArray<{ keys: string; desc: string }> = [
  { keys: "A–D / 1–4", desc: "Select choice (or FSRS 1–4 in Review)" },
  { keys: "Shift+A–D", desc: "Cross out / restore distractor choice" },
  { keys: "Enter", desc: "Check answer, then press again for Next" },
  { keys: "← / →", desc: "Previous / Next question in stream" },
  { keys: "X", desc: "Toggle Clause X-Ray (Reading & Writing)" },
  { keys: "M", desc: "Mark / Flag question for review" },
  { keys: "D", desc: "Open SAT Desmos launcher & recipes" },
  { keys: "R", desc: "Open SAT Reference Sheet" },
  { keys: "F", desc: "Toggle in-app Focus Mode (hide chrome)" },
  { keys: "J", desc: "Post-answer: add Miss Journal fixing rule" },
  { keys: "G", desc: "Toggle Question Navigator grid" },
  { keys: "H", desc: "Hide / show question timer" },
  { keys: "Ctrl+K", desc: "Open Command Palette" },
  { keys: "Esc", desc: "Close drawer / popover / exit Focus Mode" },
  { keys: "?", desc: "Toggle Keyboard Shortcuts legend" },
];
