import { describe, expect, it } from "vitest";

import {
  sourcingChecklistSpecJsonSchema,
  sourcingStrategyAnalysisOutputJsonSchema,
  sourcingStrategyAnalysisModelSuggestionSchema,
  sourcingStrategyAnalysisOutputSchema,
  sourcingStrategyAnalysisPoolFieldKeys,
  sourcingStrategyAnalysisRawOutputSchema,
  sourcingStrategyAnalysisRecordSchema,
  sourcingStrategyAnalysisStoredSuggestionSchema,
  sourcingStrategyAnalysisSuggestionKinds,
} from "../src/index.js";

const emptyChange = {
  addValues: null,
  definition: null,
  filterField: null,
  filterMode: null,
  preference: null,
  removePreferenceSignal: null,
  removePreferenceText: null,
  removeRequirementId: null,
  removeValues: null,
  requirement: null,
};

const jobFitRequirement = {
  allowance: { max: null, min: null },
  id: "sells-for-a-living",
  label: "Current work is selling",
  origin: "agent",
  rule: {
    kind: "judgement",
    text: "Current work is outbound selling or customer acquisition",
  },
};

const preference = {
  companyIds: null,
  kind: "judgement",
  max: null,
  min: null,
  signal: null,
  text: "Has run growth experiments",
  values: null,
  weight: "medium",
};

function suggestion(
  kind: string,
  change: Readonly<Record<string, unknown>>,
  overrides: Record<string, unknown> = {},
) {
  return {
    change: { ...emptyChange, ...change },
    impact: "narrows",
    kind,
    title: "A suggested change",
    why: "Because the strategy needs it.",
    ...overrides,
  };
}

function output(suggestions: readonly unknown[]) {
  return { suggestions, summary: "The search is broad.", verdict: "too_broad" };
}

describe("sourcingStrategyAnalysisOutputSchema", () => {
  it("accepts one valid suggestion of every kind", () => {
    const parsed = sourcingStrategyAnalysisOutputSchema.safeParse(
      output([
        suggestion("add_requirement", { requirement: jobFitRequirement }),
        suggestion("remove_requirement", { removeRequirementId: "old-one" }),
        suggestion("change_pool_filter", {
          addValues: ["Account Executive"],
          filterField: "current_title",
          filterMode: "include",
        }),
        suggestion("add_preference", { preference }),
        suggestion("remove_preference", {
          removePreferenceSignal: "title_match",
        }),
      ]),
    );
    expect(parsed.success).toBe(true);
    expect(sourcingStrategyAnalysisSuggestionKinds).toHaveLength(5);
  });

  it("accepts zero suggestions for a strategy that needs no change", () => {
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse({
        suggestions: [],
        summary: "The search is about right.",
        verdict: "about_right",
      }).success,
    ).toBe(true);
  });

  it("refuses more than five suggestions", () => {
    const six = Array.from({ length: 6 }, () =>
      suggestion("add_requirement", { requirement: jobFitRequirement }),
    );
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse(output(six)).success,
    ).toBe(false);
  });

  it.each([
    [
      "add_requirement without a requirement",
      suggestion("add_requirement", {}),
    ],
    [
      "add_requirement carrying a preference",
      suggestion("add_requirement", {
        preference,
        requirement: jobFitRequirement,
      }),
    ],
    ["remove_requirement without an id", suggestion("remove_requirement", {})],
    [
      "change_pool_filter without values to change",
      suggestion("change_pool_filter", {
        filterField: "current_title",
        filterMode: "include",
      }),
    ],
    [
      "change_pool_filter without a field",
      suggestion("change_pool_filter", {
        addValues: ["Account Executive"],
        filterMode: "include",
      }),
    ],
    ["add_preference without a preference", suggestion("add_preference", {})],
    ["remove_preference naming nothing", suggestion("remove_preference", {})],
    [
      "remove_preference naming both a text and a signal",
      suggestion("remove_preference", {
        removePreferenceSignal: "title_match",
        removePreferenceText: "Has run growth experiments",
      }),
    ],
  ])("refuses %s", (_name, bad) => {
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse(output([bad])).success,
    ).toBe(false);
  });

  it("refuses an unknown key, a spec-shaped envelope and an over-long title", () => {
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse({
        ...output([]),
        spec: { kind: "checklist" },
      }).success,
    ).toBe(false);
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse(
        output([
          suggestion(
            "add_requirement",
            { requirement: jobFitRequirement },
            { title: "x".repeat(121) },
          ),
        ]),
      ).success,
    ).toBe(false);
  });

  it("refuses a pool field that is not a values field", () => {
    expect(sourcingStrategyAnalysisPoolFieldKeys).not.toContain(
      "profile_updated_within",
    );
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse(
        output([
          suggestion("change_pool_filter", {
            addValues: ["x"],
            filterField: "profile_updated_within",
            filterMode: "include",
          }),
        ]),
      ).success,
    ).toBe(false);
  });
});

describe("sourcingStrategyAnalysisRawOutputSchema", () => {
  const flatRule = {
    companyIds: null,
    definitionId: null,
    kind: "judgement",
    max: null,
    min: null,
    minMonths: null,
    quantifier: null,
    scope: null,
    text: "Is their current job selling?",
    value: null,
    values: null,
  };

  it("accepts the model's flat requirement that the strict schema refuses", () => {
    const flat = suggestion("add_requirement", {
      requirement: { ...jobFitRequirement, rule: flatRule },
    });
    expect(
      sourcingStrategyAnalysisRawOutputSchema.safeParse(output([flat])).success,
    ).toBe(true);
    expect(
      sourcingStrategyAnalysisOutputSchema.safeParse(output([flat])).success,
    ).toBe(false);
  });

  it("lets a suggestion with the wrong members for its kind through, for the per-suggestion check to judge", () => {
    const wrongMembers = output([
      suggestion("add_requirement", {}),
      suggestion("remove_requirement", {
        removeRequirementId: "old-one",
        requirement: { ...jobFitRequirement, rule: flatRule },
      }),
    ]);

    expect(
      sourcingStrategyAnalysisRawOutputSchema.safeParse(wrongMembers).success,
    ).toBe(true);
    for (const wrong of wrongMembers.suggestions) {
      expect(
        sourcingStrategyAnalysisModelSuggestionSchema.safeParse(wrong).success,
      ).toBe(false);
    }
  });

  it("lets a suggestion with an out-of-range member or an over-long title through the envelope", () => {
    const loose = output([
      {
        ...suggestion("change_pool_filter", {
          addValues: ["x"],
          filterField: "not_a_field",
          filterMode: "include",
        }),
        title: "t".repeat(500),
      },
    ]);

    expect(
      sourcingStrategyAnalysisRawOutputSchema.safeParse(loose).success,
    ).toBe(true);
    expect(
      sourcingStrategyAnalysisModelSuggestionSchema.safeParse(
        loose.suggestions[0],
      ).success,
    ).toBe(false);
  });

  it("refuses an unknown key and more than five suggestions", () => {
    expect(
      sourcingStrategyAnalysisRawOutputSchema.safeParse({
        ...output([]),
        spec: {},
      }).success,
    ).toBe(false);
    const six = Array.from({ length: 6 }, () =>
      suggestion("remove_requirement", { removeRequirementId: "x" }),
    );
    expect(
      sourcingStrategyAnalysisRawOutputSchema.safeParse(output(six)).success,
    ).toBe(false);
  });
});

describe("sourcingStrategyAnalysisRecordSchema", () => {
  const facts = {
    droppedSuggestionCount: 0,
    poolSize: 18000,
    quantified: true,
    requirementCount: 0,
    sampleSize: 100,
    samplePassCount: 4,
    totalCountRelation: "exact",
  };
  const stored = {
    ...suggestion("add_requirement", { requirement: jobFitRequirement }),
    appliedVersionId: null,
    appliedVersionNumber: null,
    grounded: [],
    id: "b3a1b0a0-0000-4000-8000-000000000001",
    ordinal: 1,
    status: "pending",
  };

  it("accepts a stored analysis with its suggestions and statuses", () => {
    const parsed = sourcingStrategyAnalysisRecordSchema.safeParse({
      facts,
      suggestions: [
        stored,
        {
          ...stored,
          appliedVersionId: "b3a1b0a0-0000-4000-8000-000000000002",
          appliedVersionNumber: 2,
          id: "b3a1b0a0-0000-4000-8000-000000000003",
          ordinal: 2,
          status: "applied",
        },
      ],
      summary: "The search is broad.",
      verdict: "too_broad",
    });
    expect(parsed.success).toBe(true);
  });

  it.each([
    ["an unknown status", { ...stored, status: "ignored" }],
    ["an unknown kind", { ...stored, kind: "rewrite" }],
    [
      "a change that does not fit the kind",
      { ...stored, kind: "remove_requirement" },
    ],
  ])("refuses %s", (_name, bad) => {
    expect(
      sourcingStrategyAnalysisRecordSchema.safeParse({
        facts,
        suggestions: [bad],
        summary: "x",
        verdict: "too_broad",
      }).success,
    ).toBe(false);
  });
});

describe("sourcingStrategyAnalysisStoredSuggestionSchema", () => {
  it("adds a code-assigned ordinal and the companies the turn grounded", () => {
    const stored = sourcingStrategyAnalysisStoredSuggestionSchema.safeParse({
      ...suggestion("add_requirement", { requirement: jobFitRequirement }),
      grounded: [{ companyId: 4242, name: "Ramp" }],
      ordinal: 1,
    });
    expect(stored.success).toBe(true);
    expect(
      sourcingStrategyAnalysisStoredSuggestionSchema.safeParse({
        ...suggestion("add_requirement", { requirement: jobFitRequirement }),
        grounded: [],
        ordinal: 6,
      }).success,
    ).toBe(false);
  });
});

describe("sourcingStrategyAnalysisOutputJsonSchema", () => {
  const defs = sourcingStrategyAnalysisOutputJsonSchema.$defs as Record<
    string,
    unknown
  >;
  const checklistDefs = sourcingChecklistSpecJsonSchema.$defs as Record<
    string,
    unknown
  >;

  it("shares the checklist spec's definitions rather than copying them", () => {
    expect(Object.keys(defs).sort()).toEqual([
      "checklistDefinition",
      "checklistRankingCriterion",
      "checklistRequirement",
      "checklistRule",
      "checklistRuleGroup",
      "checklistRulePredicate",
    ]);
    for (const [name, definition] of Object.entries(defs)) {
      expect(definition).toBe(checklistDefs[name]);
    }
  });

  it("requires every property so OpenAI strict structured outputs accepts it", () => {
    const root = sourcingStrategyAnalysisOutputJsonSchema;
    expect(root.additionalProperties).toBe(false);
    expect([...root.required].sort()).toEqual([
      "suggestions",
      "summary",
      "verdict",
    ]);
    const change = root.properties.suggestions.items.properties.change;
    expect(change.additionalProperties).toBe(false);
    expect([...change.required].sort()).toEqual(
      Object.keys(change.properties).sort(),
    );
  });

  it("never offers the model a nullable type array", () => {
    expect(
      JSON.stringify(sourcingStrategyAnalysisOutputJsonSchema),
    ).not.toMatch(/"type":\["array","null"\]/u);
  });
});
