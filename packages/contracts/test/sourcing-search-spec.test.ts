import { describe, expect, it } from "vitest";

import {
  sourcingChatTurnOutputSchema,
  sourcingFieldKeys,
  sourcingFilterModes,
  sourcingSearchCriterionWeights,
  sourcingSearchSignals,
  sourcingSearchSorts,
  sourcingSearchSpecJsonSchema,
  sourcingSearchSpecSchema,
} from "../src/index.js";

function baseFilter(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    companyIds: null,
    field: "current_title",
    max: null,
    min: null,
    mode: "include",
    radiusKm: null,
    values: ["Founding Account Executive"],
    ...overrides,
  };
}

function baseSpec(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    filters: [baseFilter()],
    ranking: [],
    sort: "stable",
    ...overrides,
  };
}

describe("sourcing search spec contract", () => {
  it("accepts a minimal valid spec", () => {
    expect(sourcingSearchSpecSchema.safeParse(baseSpec()).success).toBe(true);
  });

  it("accepts an empty filters array (only compilation refuses it)", () => {
    expect(
      sourcingSearchSpecSchema.safeParse(baseSpec({ filters: [] })).success,
    ).toBe(true);
  });

  it("rejects an unregistered field, an unknown top-level key, and a malformed sort", () => {
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({ filters: [baseFilter({ field: "not_a_field" })] }),
      ).success,
    ).toBe(false);
    expect(
      sourcingSearchSpecSchema.safeParse({ ...baseSpec(), extra: true })
        .success,
    ).toBe(false);
    expect(
      sourcingSearchSpecSchema.safeParse(baseSpec({ sort: "newest" })).success,
    ).toBe(false);
  });

  describe("per-valueType null-shape rejections", () => {
    it("refuses a text filter without values", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({ filters: [baseFilter({ values: null })] }),
        ).success,
      ).toBe(false);
    });

    it("refuses a text filter carrying a range field", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({ filters: [baseFilter({ min: 1 })] }),
        ).success,
      ).toBe(false);
    });

    it("refuses a range filter with neither min nor max", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({ field: "years_of_experience", values: null }),
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses a range filter carrying values", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({
                field: "years_of_experience",
                min: 5,
                values: ["5"],
              }),
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses a radius filter missing radiusKm or with more than one location", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({
                field: "person_location_radius",
                values: ["NYC"],
                radiusKm: null,
              }),
            ],
          }),
        ).success,
      ).toBe(false);
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({
                field: "person_location_radius",
                values: ["NYC", "LA"],
                radiusKm: 50,
              }),
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses a flag filter carrying any value", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({
                field: "recently_changed_jobs",
                values: null,
                min: 1,
              }),
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses a company filter with mismatched id/name lengths", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({
                field: "current_company",
                values: ["Ramp", "Robinhood"],
                companyIds: [1],
              }),
            ],
          }),
        ).success,
      ).toBe(false);
    });
  });

  describe("vocabulary rejection", () => {
    it("refuses an enum value outside the closed vocabulary", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({ field: "current_seniority", values: ["Intern"] }),
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses a mode the row does not allow", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            filters: [
              baseFilter({
                field: "current_seniority",
                mode: "exclude",
                values: ["Senior"],
              }),
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses a non-canonical wire literal", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({ filters: [baseFilter({ values: ["a|b"] })] }),
        ).success,
      ).toBe(false);
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({ filters: [baseFilter({ values: [" padded "] })] }),
        ).success,
      ).toBe(false);
    });
  });

  it("refuses a duplicate (field, mode) pair and an overlapping include/exclude value", () => {
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({ filters: [baseFilter(), baseFilter()] }),
      ).success,
    ).toBe(false);
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({
          filters: [
            baseFilter({
              field: "current_company_industry",
              values: ["Fintech"],
            }),
            baseFilter({
              field: "current_company_industry",
              mode: "exclude",
              values: ["Fintech"],
            }),
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it("requires a signal criterion to carry a signal and no text, and vice versa for judgement", () => {
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({
          ranking: [
            { kind: "signal", signal: null, text: null, weight: "high" },
          ],
        }),
      ).success,
    ).toBe(false);
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({
          ranking: [
            {
              kind: "signal",
              signal: "company_set",
              text: "extra text",
              weight: "high",
            },
          ],
        }),
      ).success,
    ).toBe(false);
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({
          ranking: [
            { kind: "judgement", signal: null, text: null, weight: "high" },
          ],
        }),
      ).success,
    ).toBe(false);
    expect(
      sourcingSearchSpecSchema.safeParse(
        baseSpec({
          ranking: [
            {
              kind: "judgement",
              signal: null,
              text: "Sold to finance teams",
              weight: "high",
            },
          ],
        }),
      ).success,
    ).toBe(true);
  });

  describe("Zod and JSON Schema agreement", () => {
    it("declares the same top-level keys, all required, with no additional properties", () => {
      expect(sourcingSearchSpecJsonSchema.additionalProperties).toBe(false);
      expect(sourcingSearchSpecJsonSchema.required.slice().sort()).toEqual(
        ["filters", "ranking", "sort"].sort(),
      );
      expect(
        Object.keys(sourcingSearchSpecJsonSchema.properties).sort(),
      ).toEqual(sourcingSearchSpecJsonSchema.required.slice().sort());
    });

    it("derives the field enum from exactly the catalog keys", () => {
      expect(
        sourcingSearchSpecJsonSchema.$defs.filter.properties.field.enum
          .slice()
          .sort(),
      ).toEqual([...sourcingFieldKeys].sort());
    });

    it("declares every filter and ranking property required with nullable expressed as a type union", () => {
      const filterSchema = sourcingSearchSpecJsonSchema.$defs.filter;
      expect(filterSchema.additionalProperties).toBe(false);
      expect(filterSchema.required.slice().sort()).toEqual(
        Object.keys(filterSchema.properties).sort(),
      );
      expect(filterSchema.properties.min.type).toEqual(["integer", "null"]);
      expect(filterSchema.properties.max.type).toEqual(["integer", "null"]);
      expect(filterSchema.properties.radiusKm.type).toEqual(["number", "null"]);
      expect(filterSchema.properties.values.type).toEqual(["array", "null"]);
      expect(filterSchema.properties.companyIds.type).toEqual([
        "array",
        "null",
      ]);

      const criterionSchema =
        sourcingSearchSpecJsonSchema.$defs.rankingCriterion;
      expect(criterionSchema.additionalProperties).toBe(false);
      expect(criterionSchema.required.slice().sort()).toEqual(
        Object.keys(criterionSchema.properties).sort(),
      );
      expect(criterionSchema.properties.signal.type).toEqual([
        "string",
        "null",
      ]);
      expect(criterionSchema.properties.text.type).toEqual(["string", "null"]);
    });

    it("never declares uniqueItems, which OpenAI strict mode rejects", () => {
      expect(JSON.stringify(sourcingSearchSpecJsonSchema)).not.toContain(
        "uniqueItems",
      );
    });

    it("matches the enum vocabularies exposed for sort, weight and signal", () => {
      expect(
        sourcingSearchSpecJsonSchema.$defs.rankingCriterion.properties.weight
          .enum,
      ).toEqual([...sourcingSearchCriterionWeights]);
      expect(
        sourcingSearchSpecJsonSchema.$defs.rankingCriterion.properties.signal
          .enum,
      ).toEqual([...sourcingSearchSignals]);
      expect(sourcingSearchSpecJsonSchema.properties.sort.enum).toEqual([
        ...sourcingSearchSorts,
      ]);
      expect(
        sourcingSearchSpecJsonSchema.$defs.filter.properties.mode.enum,
      ).toEqual([...sourcingFilterModes]);
    });

    it("is frozen", () => {
      expect(Object.isFrozen(sourcingSearchSpecJsonSchema)).toBe(true);
    });
  });
});

describe("sourcing chat turn output schema", () => {
  it("accepts a reply, assumptions and a spec", () => {
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: ['Read "senior" as the Senior seniority level.'],
      reply: "I set up a search for senior engineers in New York.",
      spec: baseSpec(),
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a null spec for a first-turn clarifying question", () => {
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: [],
      reply: "Should this include contractors, or full-time only?",
      spec: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("does not itself validate the spec's own shape", () => {
    // A malformed spec is rejected downstream by sourcingSearchSpecSchema;
    // this envelope only proves the top-level shape the agent must return.
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: [],
      reply: "ok",
      spec: { not: "a valid spec" },
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses more than eight assumptions, a blank reply and extra keys", () => {
    expect(
      sourcingChatTurnOutputSchema.safeParse({
        assumptions: Array.from({ length: 9 }, (_, index) => `a${index}`),
        reply: "ok",
        spec: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputSchema.safeParse({
        assumptions: [],
        reply: "   ",
        spec: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputSchema.safeParse({
        assumptions: [],
        reply: "ok",
        spec: null,
        toolCalls: [],
      }).success,
    ).toBe(false);
  });
});
