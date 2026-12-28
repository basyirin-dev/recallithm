import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DESMOS_COMPANION_FEATURES,
  DESMOS_SAT_URL,
  isEditableTag,
  LOCKED_PRACTICE_SHORTCUTS,
  resolveChoiceShortcut,
} from "../src/core/practice_shortcuts.ts";

const ROOT = path.resolve(import.meta.dir, "..");

describe("Aspect B: Bluebook-Grade Practice Canvas, Shortcuts & Desmos Companion", () => {
  test("resolves A-D / 1-4 selection and Shift+A-D / Shift+1-4 distractor elimination accurately", () => {
    expect(resolveChoiceShortcut("a", "KeyA", false)).toEqual({ action: "select", letter: "A" });
    expect(resolveChoiceShortcut("3", "Digit3", false)).toEqual({ action: "select", letter: "C" });
    expect(resolveChoiceShortcut("B", "KeyB", true)).toEqual({ action: "eliminate", letter: "B" });
    expect(resolveChoiceShortcut("!", "Digit1", true)).toEqual({ action: "eliminate", letter: "A" });
    expect(resolveChoiceShortcut("$", "Digit4", true)).toEqual({ action: "eliminate", letter: "D" });
    expect(resolveChoiceShortcut("x", "KeyX", false)).toBe(null);
  });

  test("suppresses single-key shortcuts on editable inputs (SPR, textareas, selects)", () => {
    expect(isEditableTag("INPUT", false)).toBe(true);
    expect(isEditableTag("TEXTAREA", false)).toBe(true);
    expect(isEditableTag("SELECT", false)).toBe(true);
    expect(isEditableTag("DIV", true)).toBe(true);
    expect(isEditableTag("BUTTON", false)).toBe(false);
    expect(isEditableTag("BODY", false)).toBe(false);
  });

  test("removes all commercial Desmos inline iframes and keeps companion launcher + offline recipes", () => {
    const html = readFileSync(path.join(ROOT, "app/public/index.html"), "utf8");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("desmos-iframe");
    expect(html).toContain('data-launch-desmos="1"');
    expect(html).toContain("Open Official SAT Desmos");

    const appJs = readFileSync(path.join(ROOT, "app/public/app.js"), "utf8");
    expect(appJs).not.toContain("iframe.src = DESMOS_URL");
    expect(appJs).toContain("launchDesmosCompanionWindow");
    expect(DESMOS_SAT_URL).toBe("https://www.desmos.com/testing/cb-digital-sat/graphing");
    expect(DESMOS_COMPANION_FEATURES).toContain("noopener,noreferrer");
  });

  test("keeps F in-app Focus Mode chrome-hiding without jarring OS requestFullscreen", () => {
    const toolsJs = readFileSync(path.join(ROOT, "app/public/tools.js"), "utf8");
    expect(toolsJs).not.toContain("el.requestFullscreen()");
    expect(LOCKED_PRACTICE_SHORTCUTS.some((s) => s.keys === "Shift+A–D")).toBe(true);
    expect(LOCKED_PRACTICE_SHORTCUTS.some((s) => s.keys === "J")).toBe(true);
    expect(LOCKED_PRACTICE_SHORTCUTS.some((s) => s.keys === "?")).toBe(true);
  });
});
