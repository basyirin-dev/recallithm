import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  CANONICAL_SKILL_FACETS,
  enrichBankFacets,
  enrichQuestionFacets,
  summarizeFacetCoverage,
} from "./facets";

const ROOT_DIR = path.resolve(import.meta.dir, "..");

describe("Pillar 2: Question Facets", () => {
  test("maps all 29 canonical CB skills deterministically with cognitive_level and >= 1 prerequisite_concept", () => {
    const entries = Object.entries(CANONICAL_SKILL_FACETS);
    expect(entries).toHaveLength(29);
    for (const [skill, spec] of entries) {
      expect(spec.canonicalSkill).toBe(skill);
      expect(["RW", "Math"]).toContain(spec.subject);
      expect(["remember", "understand", "apply", "analyze", "evaluate"]).toContain(
        spec.cognitive_level
      );
      expect(spec.prerequisite_concepts.length).toBeGreaterThanOrEqual(1);
    }
  });

  test("derives difficulty_1_5 accurately and honors explicit 1..5 overrides", () => {
    const base = {
      id: "Q-TEST",
      section: "Math",
      domain: "Algebra",
      skill: "Linear equations in one variable",
      type: "mcq",
      source: "official_cb",
    };

    expect(enrichQuestionFacets({ ...base, difficulty: "easy", challenge: false }).difficulty_1_5).toBe(1);
    expect(enrichQuestionFacets({ ...base, difficulty: "easy", challenge: true }).difficulty_1_5).toBe(2);
    expect(enrichQuestionFacets({ ...base, difficulty: "medium", challenge: false }).difficulty_1_5).toBe(3);
    expect(enrichQuestionFacets({ ...base, difficulty: "medium", challenge: true }).difficulty_1_5).toBe(3);
    expect(enrichQuestionFacets({ ...base, difficulty: "hard", challenge: false }).difficulty_1_5).toBe(4);
    expect(enrichQuestionFacets({ ...base, difficulty: "hard", challenge: true }).difficulty_1_5).toBe(5);
    expect(
      enrichQuestionFacets({ ...base, difficulty: "easy", challenge: false, difficulty_1_5: 5 }).difficulty_1_5
    ).toBe(5);
  });

  test("marks missing subject, topic, difficulty, question_type, or source as unresolved", () => {
    const valid = {
      id: "OK-1",
      section: "RW",
      domain: "Craft and Structure",
      skill: "Words in Context",
      difficulty: "medium",
      type: "mcq",
      source: "official_cb",
    };
    expect(enrichQuestionFacets(valid).facet_status).toBe("complete");

    expect(enrichQuestionFacets({ ...valid, section: undefined, domain: "" }).facet_status).toBe(
      "unresolved"
    );
    expect(enrichQuestionFacets({ ...valid, skill: "" }).facet_status).toBe("unresolved");
    expect(enrichQuestionFacets({ ...valid, difficulty: "" }).facet_status).toBe("unresolved");
    expect(enrichQuestionFacets({ ...valid, type: "" }).facet_status).toBe("unresolved");
    expect(enrichQuestionFacets({ ...valid, source: "" }).facet_status).toBe("unresolved");
  });

  test("enrichBankFacets & summarizeFacetCoverage achieve 100% coverage across real SAT-Prep banks", () => {
    const files = ["official_cb_bank.json", "starter_bank.json", "practice4_missed_bank.json"];
    const allQuestions: Array<Record<string, unknown>> = [];

    for (const file of files) {
      const fullPath = path.join(ROOT_DIR, "data", file);
      if (!existsSync(fullPath)) continue;
      const items = JSON.parse(readFileSync(fullPath, "utf8")) as Array<Record<string, unknown>>;
      allQuestions.push(...items);
    }

    expect(allQuestions.length).toBeGreaterThan(0);
    const enriched = enrichBankFacets(allQuestions);
    expect(enriched).toHaveLength(allQuestions.length);

    const summary = summarizeFacetCoverage(allQuestions);
    expect(summary.total).toBe(allQuestions.length);
    expect(summary.unresolved).toBe(0);
    expect(summary.unresolvedIds).toEqual([]);
    expect(summary.complete).toBe(allQuestions.length);
    expect(Object.keys(summary.facetsIndex).length).toBeGreaterThan(0);
  });
});
