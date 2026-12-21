export type CognitiveLevel = "remember" | "understand" | "apply" | "analyze" | "evaluate";

export type Difficulty1To5 = 1 | 2 | 3 | 4 | 5;

export interface QuestionFacets {
  subject: "RW" | "Math";
  topic: string;
  difficulty_1_5: Difficulty1To5;
  cognitive_level: CognitiveLevel;
  question_type: "mcq" | "spr";
  source: string;
  prerequisite_concepts: string[];
  facet_status: "complete" | "unresolved";
}

export interface FacetCoverageSummary {
  total: number;
  complete: number;
  unresolved: number;
  unresolvedIds: string[];
  facetsIndex: Record<string, QuestionFacets>;
}

interface SkillFacetSpec {
  canonicalSkill: string;
  subject: "RW" | "Math";
  cognitive_level: CognitiveLevel;
  prerequisite_concepts: string[];
}

const RW_DOMAINS_SET = new Set([
  "Information and Ideas",
  "Expression of Ideas",
  "Craft and Structure",
  "Standard English Conventions",
]);

const MATH_DOMAINS_SET = new Set([
  "Algebra",
  "Advanced Math",
  "Problem-Solving and Data Analysis",
  "Geometry and Trigonometry",
]);

/**
 * Deterministic mapping of all 29 canonical College Board Digital SAT skills
 * to cognitive level (Bloom's taxonomy) and prerequisite concepts.
 */
export const CANONICAL_SKILL_FACETS: Record<string, SkillFacetSpec> = {
  // RW — Craft and Structure (3)
  "Cross-Text Connections": {
    canonicalSkill: "Cross-Text Connections",
    subject: "RW",
    cognitive_level: "evaluate",
    prerequisite_concepts: ["reading_comprehension", "argument_comparison", "author_perspective"],
  },
  "Text Structure and Purpose": {
    canonicalSkill: "Text Structure and Purpose",
    subject: "RW",
    cognitive_level: "analyze",
    prerequisite_concepts: ["rhetorical_structure", "paragraph_function", "main_idea"],
  },
  "Words in Context": {
    canonicalSkill: "Words in Context",
    subject: "RW",
    cognitive_level: "understand",
    prerequisite_concepts: ["contextual_clues", "tone_and_register", "precision_vocabulary"],
  },

  // RW — Expression of Ideas (2)
  "Rhetorical Synthesis": {
    canonicalSkill: "Rhetorical Synthesis",
    subject: "RW",
    cognitive_level: "evaluate",
    prerequisite_concepts: ["goal_alignment", "note_synthesis", "concision"],
  },
  Transitions: {
    canonicalSkill: "Transitions",
    subject: "RW",
    cognitive_level: "analyze",
    prerequisite_concepts: ["logical_relationships", "cause_contrast_sequence", "clause_cohesion"],
  },

  // RW — Information and Ideas (3)
  "Central Ideas and Details": {
    canonicalSkill: "Central Ideas and Details",
    subject: "RW",
    cognitive_level: "understand",
    prerequisite_concepts: ["main_idea", "supporting_detail_recall"],
  },
  "Command of Evidence": {
    canonicalSkill: "Command of Evidence",
    subject: "RW",
    cognitive_level: "evaluate",
    prerequisite_concepts: [
      "claim_evidence_matching",
      "quantitative_graph_reading",
      "scientific_reasoning",
    ],
  },
  Inferences: {
    canonicalSkill: "Inferences",
    subject: "RW",
    cognitive_level: "analyze",
    prerequisite_concepts: ["logical_deduction", "premise_conclusion_linking"],
  },

  // RW — Standard English Conventions (2)
  Boundaries: {
    canonicalSkill: "Boundaries",
    subject: "RW",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "independent_vs_dependent_clauses",
      "punctuation_rules",
      "comma_splice_avoidance",
    ],
  },
  "Form, Structure, and Sense": {
    canonicalSkill: "Form, Structure, and Sense",
    subject: "RW",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "subject_verb_agreement",
      "pronoun_antecedent_clarity",
      "verb_tense_and_modifiers",
    ],
  },

  // Math — Advanced Math (3)
  "Equivalent expressions": {
    canonicalSkill: "Equivalent expressions",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "polynomial_factoring",
      "exponent_laws",
      "rational_expression_manipulation",
    ],
  },
  "Nonlinear equations in one variable and systems of equations in two variables": {
    canonicalSkill: "Nonlinear equations in one variable and systems of equations in two variables",
    subject: "Math",
    cognitive_level: "analyze",
    prerequisite_concepts: [
      "quadratic_solving",
      "discriminant_analysis",
      "substitution_elimination",
    ],
  },
  "Nonlinear functions": {
    canonicalSkill: "Nonlinear functions",
    subject: "Math",
    cognitive_level: "analyze",
    prerequisite_concepts: [
      "quadratic_vertex_form",
      "exponential_growth_decay",
      "function_transformations",
    ],
  },

  // Math — Algebra (5)
  "Linear equations in one variable": {
    canonicalSkill: "Linear equations in one variable",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "inverse_operations",
      "isolating_variables",
      "no_solution_infinite_solutions",
    ],
  },
  "Linear equations in two variables": {
    canonicalSkill: "Linear equations in two variables",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "slope_intercept_form",
      "standard_form",
      "parallel_perpendicular_slopes",
    ],
  },
  "Linear functions": {
    canonicalSkill: "Linear functions",
    subject: "Math",
    cognitive_level: "understand",
    prerequisite_concepts: [
      "rate_of_change_interpretation",
      "y_intercept_meaning",
      "function_notation",
    ],
  },
  "Linear inequalities in one or two variables": {
    canonicalSkill: "Linear inequalities in one or two variables",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "inequality_sign_reversal",
      "half_plane_shading",
      "constraint_translation",
    ],
  },
  "Systems of two linear equations in two variables": {
    canonicalSkill: "Systems of two linear equations in two variables",
    subject: "Math",
    cognitive_level: "analyze",
    prerequisite_concepts: [
      "elimination_and_substitution",
      "parallel_vs_coincident_lines",
    ],
  },

  // Math — Geometry and Trigonometry (4)
  "Area and volume": {
    canonicalSkill: "Area and volume",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: ["2d_3d_formulas", "unit_scaling_similarity"],
  },
  Circles: {
    canonicalSkill: "Circles",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: [
      "circle_standard_equation",
      "completing_the_square",
      "arc_length_and_sectors",
    ],
  },
  "Lines, angles, and triangles": {
    canonicalSkill: "Lines, angles, and triangles",
    subject: "Math",
    cognitive_level: "understand",
    prerequisite_concepts: [
      "parallel_line_angles",
      "triangle_angle_sum",
      "similar_triangles",
    ],
  },
  "Right triangles and trigonometry": {
    canonicalSkill: "Right triangles and trigonometry",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: ["pythagorean_theorem", "soh_cah_toa", "cofunction_identities"],
  },

  // Math — Problem-Solving and Data Analysis (7)
  "Evaluating statistical claims: Observational studies and experiments": {
    canonicalSkill: "Evaluating statistical claims: Observational studies and experiments",
    subject: "Math",
    cognitive_level: "evaluate",
    prerequisite_concepts: [
      "random_sampling_generalizability",
      "random_assignment_causation",
    ],
  },
  "Inference from sample statistics and margin of error": {
    canonicalSkill: "Inference from sample statistics and margin of error",
    subject: "Math",
    cognitive_level: "evaluate",
    prerequisite_concepts: [
      "sample_proportion_estimation",
      "margin_of_error_bounds",
    ],
  },
  "One-variable data: Distributions and measures of center and spread": {
    canonicalSkill: "One-variable data: Distributions and measures of center and spread",
    subject: "Math",
    cognitive_level: "understand",
    prerequisite_concepts: [
      "mean_median_mode",
      "standard_deviation_spread",
      "outlier_sensitivity",
    ],
  },
  Percentages: {
    canonicalSkill: "Percentages",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: ["percent_change", "base_value_identification"],
  },
  "Probability and conditional probability": {
    canonicalSkill: "Probability and conditional probability",
    subject: "Math",
    cognitive_level: "analyze",
    prerequisite_concepts: ["two_way_tables", "conditional_denominator_selection"],
  },
  "Ratios, rates, proportional relationships, and units": {
    canonicalSkill: "Ratios, rates, proportional relationships, and units",
    subject: "Math",
    cognitive_level: "apply",
    prerequisite_concepts: ["unit_conversion_dimensional_analysis", "direct_proportion"],
  },
  "Two-variable data: Models and scatterplots": {
    canonicalSkill: "Two-variable data: Models and scatterplots",
    subject: "Math",
    cognitive_level: "analyze",
    prerequisite_concepts: ["line_of_best_fit", "residuals_and_regression"],
  },
};

const SKILL_ALIASES: Record<string, string> = {
  "command of evidence (quantitative)": "Command of Evidence",
  "command of evidence (textual)": "Command of Evidence",
  "apostrophes and possessives": "Form, Structure, and Sense",
  modifiers: "Form, Structure, and Sense",
  "nonessential clauses": "Boundaries",
  "parallelism and comparisons": "Form, Structure, and Sense",
  "pronouns and apostrophes": "Form, Structure, and Sense",
  punctuation: "Boundaries",
  "subject-verb agreement": "Form, Structure, and Sense",
  "verb tense and aspect": "Form, Structure, and Sense",
  "exponential functions": "Nonlinear functions",
  "nonlinear systems": "Nonlinear equations in one variable and systems of equations in two variables",
  "polynomials and factor theorem": "Equivalent expressions",
  "quadratic equations and discriminant": "Nonlinear equations in one variable and systems of equations in two variables",
  "quadratic equations": "Nonlinear equations in one variable and systems of equations in two variables",
  "quadratic functions": "Nonlinear functions",
  "radical equations": "Nonlinear equations in one variable and systems of equations in two variables",
  "absolute value equations": "Linear equations in one variable",
  "linear inequalities": "Linear inequalities in one or two variables",
  "systems of linear equations": "Systems of two linear equations in two variables",
  "systems of linear inequalities": "Linear inequalities in one or two variables",
  "similarity and area/volume scaling": "Area and volume",
  "evaluating statistical claims": "Evaluating statistical claims: Observational studies and experiments",
  "inference from sample statistics": "Inference from sample statistics and margin of error",
  "linear vs exponential growth": "Two-variable data: Models and scatterplots",
  "one-variable data and statistics": "One-variable data: Distributions and measures of center and spread",
  "probability and two-way tables": "Probability and conditional probability",
  "ratios, rates, and unit conversions": "Ratios, rates, proportional relationships, and units",
  "two-variable data and scatterplots": "Two-variable data: Models and scatterplots",
};

const CANONICAL_BY_LOWER = new Map<string, SkillFacetSpec>(
  Object.values(CANONICAL_SKILL_FACETS).map((spec) => [spec.canonicalSkill.toLowerCase(), spec])
);

const DOMAIN_FALLBACK_COGNITIVE: Record<string, CognitiveLevel> = {
  "Craft and Structure": "analyze",
  "Expression of Ideas": "evaluate",
  "Information and Ideas": "analyze",
  "Standard English Conventions": "apply",
  Algebra: "apply",
  "Advanced Math": "analyze",
  "Geometry and Trigonometry": "apply",
  "Problem-Solving and Data Analysis": "analyze",
};

function cleanTopicString(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\s*\(PT[45]-[^)]+\)\s*$/i, "")
    .trim();
}

export function resolveSkillFacetSpec(rawTopic: unknown): SkillFacetSpec | null {
  const cleaned = cleanTopicString(rawTopic);
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  const direct = CANONICAL_BY_LOWER.get(lower);
  if (direct) return direct;
  const aliasCanonical = SKILL_ALIASES[lower];
  if (aliasCanonical) {
    return CANONICAL_SKILL_FACETS[aliasCanonical] ?? null;
  }
  return null;
}

export function deriveDifficulty1To5(q: Record<string, unknown>): {
  difficulty_1_5: Difficulty1To5;
  resolved: boolean;
} {
  if (q.difficulty_1_5 !== undefined && q.difficulty_1_5 !== null && q.difficulty_1_5 !== "") {
    const explicit = Number(q.difficulty_1_5);
    if (Number.isInteger(explicit) && explicit >= 1 && explicit <= 5) {
      return { difficulty_1_5: explicit as Difficulty1To5, resolved: true };
    }
  }

  const rawDiff = String(q.difficulty ?? "").toLowerCase().trim();
  const isChallenge = Boolean(q.challenge);

  if (rawDiff === "easy") {
    return { difficulty_1_5: isChallenge ? 2 : 1, resolved: true };
  }
  if (rawDiff === "medium") {
    return { difficulty_1_5: 3, resolved: true };
  }
  if (rawDiff === "hard") {
    return { difficulty_1_5: isChallenge ? 5 : 4, resolved: true };
  }

  return { difficulty_1_5: 2, resolved: false };
}

/**
 * Enriches a single question record with canonical Pillar 2 facets.
 * Marks `facet_status: "unresolved"` if subject, topic, difficulty, question_type, or source cannot be resolved.
 */
export function enrichQuestionFacets(q: Record<string, unknown> | null | undefined): QuestionFacets {
  const obj = q && typeof q === "object" ? q : {};

  // 1. Subject
  const rawSubj = String(obj.subject ?? obj.section ?? "").trim();
  const rawDomain = String(obj.domain ?? "").trim();
  let subject: "RW" | "Math" = "RW";
  let subjectResolved = false;
  if (rawSubj === "RW" || rawSubj === "Math") {
    subject = rawSubj;
    subjectResolved = true;
  } else if (RW_DOMAINS_SET.has(rawDomain)) {
    subject = "RW";
    subjectResolved = true;
  } else if (MATH_DOMAINS_SET.has(rawDomain)) {
    subject = "Math";
    subjectResolved = true;
  }

  // 2. Topic & cognitive_level & prerequisite_concepts
  const rawTopic = cleanTopicString(obj.topic ?? obj.skill);
  const spec = resolveSkillFacetSpec(rawTopic);
  const topicResolved = rawTopic.length > 0;
  const topic = spec ? spec.canonicalSkill : rawTopic;

  let cognitive_level: CognitiveLevel;
  if (
    obj.cognitive_level === "remember" ||
    obj.cognitive_level === "understand" ||
    obj.cognitive_level === "apply" ||
    obj.cognitive_level === "analyze" ||
    obj.cognitive_level === "evaluate"
  ) {
    cognitive_level = obj.cognitive_level;
  } else if (spec) {
    cognitive_level = spec.cognitive_level;
  } else {
    cognitive_level = DOMAIN_FALLBACK_COGNITIVE[rawDomain] ?? "understand";
  }

  const explicitPrereqs = Array.isArray(obj.prerequisite_concepts)
    ? obj.prerequisite_concepts.map((p) => String(p).trim()).filter(Boolean)
    : [];
  const prerequisite_concepts =
    explicitPrereqs.length > 0
      ? explicitPrereqs
      : spec
        ? [...spec.prerequisite_concepts]
        : rawTopic
          ? [rawTopic.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "core_concept"]
          : ["core_concept"];

  // 3. Difficulty 1..5
  const { difficulty_1_5, resolved: difficultyResolved } = deriveDifficulty1To5(obj);

  // 4. Question type
  const rawType = String(obj.question_type ?? obj.type ?? "").toLowerCase().trim();
  const questionTypeResolved = rawType === "mcq" || rawType === "spr";
  const question_type: "mcq" | "spr" = rawType === "spr" ? "spr" : "mcq";

  // 5. Source
  const rawSource = String(obj.source ?? "").trim();
  const sourceResolved = rawSource.length > 0;
  const source = sourceResolved ? rawSource : "unknown";

  const complete =
    subjectResolved &&
    topicResolved &&
    difficultyResolved &&
    questionTypeResolved &&
    sourceResolved;

  return {
    subject,
    topic,
    difficulty_1_5,
    cognitive_level,
    question_type,
    source,
    prerequisite_concepts,
    facet_status: complete ? "complete" : "unresolved",
  };
}

export type EnrichedQuestion<T extends Record<string, unknown>> = T &
  QuestionFacets & {
    facets: QuestionFacets;
  };

/**
 * Enriches an array of question records with Pillar 2 facets.
 */
export function enrichBankFacets<T extends Record<string, unknown>>(
  questions: readonly T[]
): Array<EnrichedQuestion<T>> {
  return (questions ?? []).map((q) => {
    const facets = enrichQuestionFacets(q);
    return {
      ...q,
      ...facets,
      facets,
    };
  });
}

/**
 * Summarizes facet coverage across a question bank.
 */
export function summarizeFacetCoverage(
  questions: readonly Record<string, unknown>[]
): FacetCoverageSummary {
  const list = questions ?? [];
  const unresolvedIds: string[] = [];
  const facetsIndex: Record<string, QuestionFacets> = {};
  let complete = 0;
  let unresolved = 0;

  list.forEach((q, idx) => {
    const id = String(q?.id ?? `Q-${idx + 1}`);
    const facets = enrichQuestionFacets(q);
    facetsIndex[id] = facets;
    if (facets.facet_status === "complete") {
      complete += 1;
    } else {
      unresolved += 1;
      unresolvedIds.push(id);
    }
  });

  return {
    total: list.length,
    complete,
    unresolved,
    unresolvedIds,
    facetsIndex,
  };
}
