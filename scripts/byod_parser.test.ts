import { describe, expect, test } from "bun:test";
import { parseCollegeBoardPdfPages } from "../src/core/cb_pdf_parser.ts";
import { createLocalEngine } from "../src/core/local_engine.ts";
import {
  detectActiveBluebookTest,
  isQuestionSpoilerBlocked,
  summarizeSpoilerShield,
} from "../src/core/spoiler_shield.ts";
import { createMemoryStorageAdapter } from "../src/core/storage.ts";

describe("Aspect C: Client-Side BYOD PDF Parser & Per-Test PT4-PT11 Spoiler Shield", () => {
  test("parses College Board Educator QB RW MCQ + Math SPR blocks and deduplicates repeats", () => {
    const page1 = [
      "Question ID 7a8b9c10",
      "Assessment: SAT",
      "Test: Reading and Writing",
      "Domain: Standard English Conventions",
      "Skill: Boundaries",
      "Difficulty: Hard",
      "ID: 7a8b9c10",
      "Botanists surveyed alpine meadows across three mountain ranges ______ the northern ridge retained twice as many perennial species.",
      "Which choice completes the text so that it conforms to the conventions of Standard English?",
      "A. however, the survey showed",
      "B. ; however, the survey showed",
      "C. , and however",
      "D. however the survey showed",
      "Correct Answer: B",
      "Rationale: Two independent clauses require a semicolon before the conjunctive adverb however.",
    ].join("\n");

    const page2DuplicateAndSpr = [
      "Question ID 7a8b9c10",
      "Test: Reading and Writing",
      "Domain: Standard English Conventions",
      "Difficulty: Hard",
      "ID: 7a8b9c10",
      "Duplicate block should be skipped cleanly.",
      "Correct Answer: B",
      "",
      "Question ID 4f2e1d09",
      "Assessment: SAT (Practice Test 6)",
      "Test: Math",
      "Domain: Geometry and Trigonometry",
      "Skill: Circles",
      "Difficulty: Medium",
      "ID: 4f2e1d09",
      "A circle in the xy-plane has equation (x - 3)^2 + (y + 4)^2 = 36. What is the radius of the circle?",
      "Correct Answer: 6",
      "Rationale: The standard form (x - h)^2 + (y - k)^2 = r^2 gives r^2 = 36, so r = 6.",
    ].join("\n");

    const report = parseCollegeBoardPdfPages([page1, page2DuplicateAndSpr]);
    expect(report.format).toBe("college_board_qb");
    expect(report.questions.length).toBe(2);
    expect(report.mcqCount).toBe(1);
    expect(report.sprCount).toBe(1);
    expect(report.skippedDuplicates).toBe(1);
    expect(report.quarantinedCount).toBe(1);

    const rw = report.questions[0];
    expect(rw.id).toBe("CB-7a8b9c10");
    expect(rw.section).toBe("RW");
    expect(rw.domain).toBe("Standard English Conventions");
    expect(rw.difficulty).toBe("hard");
    expect(rw.type).toBe("mcq");
    expect(rw.choices?.length).toBe(4);
    expect(rw.answer).toBe("B");
    expect(rw.passage).toContain("Botanists surveyed alpine meadows");
    expect(rw.spoiler_safe).toBe(true);

    const math = report.questions[1];
    expect(math.id).toBe("CB-4f2e1d09");
    expect(math.section).toBe("Math");
    expect(math.type).toBe("spr");
    expect(math.answer).toBe("6");
    expect(math.activeBluebookTest).toBe("PT6");
    expect(math.spoiler_safe).toBe(false);
  });

  test("falls back cleanly to generic numbered SAT practice sheet parsing", () => {
    const report = parseCollegeBoardPdfPages([
      [
        "1. If 5x + 10 = 35, what is the value of 2x?",
        "A) 5",
        "B) 10",
        "C) 15",
        "D) 20",
        "Answer: B",
        "Explanation: 5x = 25, so x = 5 and 2x = 10.",
      ].join("\n"),
    ], { sectionOverride: "Math", domainOverride: "Algebra" });

    expect(report.format).toBe("generic_numbered");
    expect(report.questions.length).toBe(1);
    expect(report.questions[0].answer).toBe("B");
    expect(report.questions[0].domain).toBe("Algebra");
  });

  test("quarantines PT4-PT11 active Bluebook items by default and unlocks selectively per completed test", async () => {
    expect(detectActiveBluebookTest({ rawHeaderText: "Bluebook Practice Test 11 Math" })).toBe("PT11");
    expect(detectActiveBluebookTest({ rawHeaderText: "Practice Test 4 RW" })).toBe("PT4");

    const storage = createMemoryStorageAdapter();
    const engine = createLocalEngine({
      storage,
      loadStarterBank: async () => [],
      loadVocabBank: async () => [],
    });

    await engine.handleRequest("/api/import-json", {
      method: "POST",
      body: JSON.stringify({
        jsonText: JSON.stringify([
          {
            id: "CB-PT6-TEST",
            section: "Math",
            domain: "Algebra",
            skill: "Linear Equations",
            difficulty: "hard",
            prompt: "Solve 3x = 21",
            type: "spr",
            answer: "7",
            source: "official_cb",
            spoiler_safe: false,
            activeBluebookTest: "PT6",
          },
          {
            id: "CB-PT7-TEST",
            section: "Math",
            domain: "Algebra",
            skill: "Linear Equations",
            difficulty: "hard",
            prompt: "Solve 4x = 28",
            type: "spr",
            answer: "7",
            source: "official_cb",
            spoiler_safe: false,
            activeBluebookTest: "PT7",
          },
        ]),
      }),
    });

    // Default: both PT6 and PT7 quarantined
    const boot1 = (await (await engine.handleRequest("/api/bootstrap")).json()) as {
      questions: unknown[];
      quarantinedSpoilerCount: number;
    };
    expect(boot1.questions.length).toBe(0);
    expect(boot1.quarantinedSpoilerCount).toBe(2);

    // Unlock only PT6 (completed by student) -> PT6 visible, PT7 still quarantined
    await engine.handleRequest("/api/settings", {
      method: "POST",
      body: JSON.stringify({ spoilerShieldEnabled: true, completedBluebookTests: ["PT6"] }),
    });
    const boot2 = (await (await engine.handleRequest("/api/bootstrap")).json()) as {
      questions: Array<{ id: string }>;
      quarantinedSpoilerCount: number;
    };
    expect(boot2.questions.length).toBe(1);
    expect(boot2.questions[0].id).toBe("CB-PT6-TEST");
    expect(boot2.quarantinedSpoilerCount).toBe(1);

    // Master switch OFF -> both visible
    await engine.handleRequest("/api/settings", {
      method: "POST",
      body: JSON.stringify({ spoilerShieldEnabled: false }),
    });
    const boot3 = (await (await engine.handleRequest("/api/bootstrap")).json()) as {
      questions: unknown[];
      quarantinedSpoilerCount: number;
    };
    expect(boot3.questions.length).toBe(2);
    expect(boot3.quarantinedSpoilerCount).toBe(0);

    // Direct helper check
    const progress = await engine.getProgress();
    expect(isQuestionSpoilerBlocked(progress.importedQuestions[0], { spoilerShieldEnabled: true, completedBluebookTests: [] })).toBe(true);
    const sum = summarizeSpoilerShield(progress.importedQuestions, { spoilerShieldEnabled: true, completedBluebookTests: ["PT6"] });
    expect(sum.totalBlocked).toBe(1);
    expect(sum.byTest.PT7).toBe(1);
  });
});
