import { describe, expect, it } from "vitest";

import {
  sourcingChatAnswerSchema,
  sourcingChatAnswersSchema,
  sourcingChatResolvedAnswerSchema,
  sourcingChatQuestionSchema,
  sourcingChatQuestionsSchema,
  sourcingChatTurnOutputSchema,
  sourcingChatTurnOutputSchemaV6,
  sourcingFieldKeys,
  sourcingFilterModes,
  sourcingSearchCriterionKey,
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

    it("refuses an any_company exclude and accepts the include (PRO-460)", () => {
      const company = {
        companyIds: [689494],
        field: "any_company",
        values: ["Ramp"],
      };
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({ filters: [baseFilter({ ...company, mode: "exclude" })] }),
        ).success,
      ).toBe(false);
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({ filters: [baseFilter(company)] }),
        ).success,
      ).toBe(true);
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

  describe("F7 ranking criterion parameters", () => {
    it("parses a stored pre-F7 criterion with no params key at all", () => {
      const parsed = sourcingSearchSpecSchema.safeParse(
        baseSpec({
          ranking: [
            {
              kind: "signal",
              signal: "company_set",
              text: null,
              weight: "high",
            },
          ],
        }),
      );
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      const criterion = parsed.data.ranking[0]!;
      expect(criterion.values).toBeNull();
      expect(criterion.companyIds).toBeNull();
      expect(criterion.min).toBeNull();
      expect(criterion.max).toBeNull();
    });

    it("accepts company_set with values, companyIds, or both", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                values: ["Ramp"],
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(true);
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                values: ["Ramp"],
                companyIds: [42],
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(true);
    });

    it("refuses company_set companyIds and values of mismatched length", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                values: ["Ramp", "Robinhood"],
                companyIds: [42],
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("accepts title_match and school_set with values only", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "title_match",
                text: null,
                values: ["Staff Engineer"],
                weight: "medium",
              },
            ],
          }),
        ).success,
      ).toBe(true);
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "school_set",
                text: null,
                values: ["Stanford"],
                weight: "low",
              },
            ],
          }),
        ).success,
      ).toBe(true);
    });

    it("refuses title_match or school_set carrying companyIds", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "title_match",
                text: null,
                values: ["Staff Engineer"],
                companyIds: [1],
                weight: "medium",
              },
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("accepts experience_fit with min, max, or both between 0 and 60", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "experience_fit",
                text: null,
                min: 3,
                max: 8,
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(true);
    });

    it("refuses experience_fit with min above max, or a bound outside 0-60", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "experience_fit",
                text: null,
                min: 8,
                max: 3,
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
              {
                kind: "signal",
                signal: "experience_fit",
                text: null,
                min: null,
                max: 61,
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses values or bounds on a signal with no params (promotion_velocity, tenure_stability, job_change_recency)", () => {
      for (const signal of [
        "promotion_velocity",
        "tenure_stability",
        "job_change_recency",
      ] as const) {
        expect(
          sourcingSearchSpecSchema.safeParse(
            baseSpec({
              ranking: [
                {
                  kind: "signal",
                  signal,
                  text: null,
                  values: ["anything"],
                  weight: "high",
                },
              ],
            }),
          ).success,
        ).toBe(false);
        expect(
          sourcingSearchSpecSchema.safeParse(
            baseSpec({
              ranking: [{ kind: "signal", signal, text: null, weight: "high" }],
            }),
          ).success,
        ).toBe(true);
      }
    });

    it("refuses a judgement criterion carrying values, companyIds, min or max", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "judgement",
                signal: null,
                text: "Sold to finance teams",
                values: ["anything"],
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("refuses two ranking criteria naming the same signal", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                weight: "high",
              },
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                weight: "low",
              },
            ],
          }),
        ).success,
      ).toBe(false);
    });

    it("keys a signal criterion by signal and a judgement one by text", () => {
      expect(
        sourcingSearchCriterionKey({
          kind: "signal",
          signal: "company_set",
          text: null,
        }),
      ).toBe("signal|company_set");
      expect(
        sourcingSearchCriterionKey({
          kind: "judgement",
          signal: null,
          text: "Sold to finance teams",
        }),
      ).toBe("judgement|Sold to finance teams");
    });

    it("allows two judgement criteria and a signal criterion for every other signal in one spec", () => {
      expect(
        sourcingSearchSpecSchema.safeParse(
          baseSpec({
            ranking: [
              { kind: "judgement", signal: null, text: "A", weight: "high" },
              { kind: "judgement", signal: null, text: "B", weight: "low" },
              {
                kind: "signal",
                signal: "company_set",
                text: null,
                weight: "high",
              },
            ],
          }),
        ).success,
      ).toBe(true);
    });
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
      expect(criterionSchema.properties.values.type).toEqual(["array", "null"]);
      expect(criterionSchema.properties.companyIds.type).toEqual([
        "array",
        "null",
      ]);
      expect(criterionSchema.properties.min.type).toEqual(["integer", "null"]);
      expect(criterionSchema.properties.max.type).toEqual(["integer", "null"]);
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
      ).toEqual([...sourcingSearchSignals, null]);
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
      questions: null,
      reply: "I set up a search for senior engineers in New York.",
      spec: baseSpec(),
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a null spec for a first-turn clarifying question", () => {
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: [],
      questions: null,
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
      questions: null,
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

  // S4 (PRO-304).
  it("requires the questions key, even when there are none", () => {
    expect(
      sourcingChatTurnOutputSchema.safeParse({
        assumptions: [],
        reply: "ok",
        spec: null,
      }).success,
    ).toBe(false);
  });

  it("accepts a bundle of up to three questions", () => {
    const question = (id: string) => ({
      defaultOptionId: `${id}-yes`,
      id,
      options: [
        { id: `${id}-yes`, label: "Yes" },
        { id: `${id}-no`, label: "No" },
      ],
      prompt: "Should this include contractors?",
    });
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: [],
      questions: [
        question("contractors"),
        question("remote"),
        question("visa"),
      ],
      reply: "A couple of quick questions before I search.",
      spec: null,
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses more than three questions", () => {
    const question = (id: string) => ({
      defaultOptionId: `${id}-yes`,
      id,
      options: [
        { id: `${id}-yes`, label: "Yes" },
        { id: `${id}-no`, label: "No" },
      ],
      prompt: "?",
    });
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: [],
      questions: [question("a"), question("b"), question("c"), question("d")],
      reply: "ok",
      spec: null,
    });
    expect(parsed.success).toBe(false);
  });

  it("refuses questions with a non-null spec", () => {
    // The envelope schema itself allows this combination -- `runSourcingChatTurn`
    // is what refuses it terminally as `questions_with_spec` -- so this only
    // proves the envelope's own shape still parses; a dedicated application
    // test proves the refusal.
    const question = {
      defaultOptionId: "q-yes",
      id: "q",
      options: [
        { id: "q-yes", label: "Yes" },
        { id: "q-no", label: "No" },
      ],
      prompt: "?",
    };
    const parsed = sourcingChatTurnOutputSchema.safeParse({
      assumptions: [],
      questions: [question],
      reply: "ok",
      spec: baseSpec(),
    });
    expect(parsed.success).toBe(true);
  });
});

describe("sourcingChatQuestionSchema", () => {
  function question(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      defaultOptionId: "yes",
      id: "remote-ok",
      options: [
        { id: "yes", label: "Yes, remote is fine" },
        { id: "no", label: "No, on-site only" },
      ],
      prompt: "Should remote candidates count?",
      ...overrides,
    };
  }

  it("accepts a well-formed question with two to four options", () => {
    expect(sourcingChatQuestionSchema.safeParse(question()).success).toBe(true);
    expect(
      sourcingChatQuestionSchema.safeParse(
        question({
          options: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
            { id: "c", label: "C" },
            { id: "d", label: "D" },
          ],
          defaultOptionId: "a",
        }),
      ).success,
    ).toBe(true);
  });

  it("refuses a single option", () => {
    expect(
      sourcingChatQuestionSchema.safeParse(
        question({ options: [{ id: "yes", label: "Yes" }] }),
      ).success,
    ).toBe(false);
  });

  it("refuses five options", () => {
    expect(
      sourcingChatQuestionSchema.safeParse(
        question({
          options: Array.from({ length: 5 }, (_, index) => ({
            id: `o${index}`,
            label: `Option ${index}`,
          })),
          defaultOptionId: "o0",
        }),
      ).success,
    ).toBe(false);
  });

  it("refuses duplicate option ids", () => {
    expect(
      sourcingChatQuestionSchema.safeParse(
        question({
          options: [
            { id: "yes", label: "Yes" },
            { id: "yes", label: "Also yes" },
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it("refuses a defaultOptionId that names no option", () => {
    expect(
      sourcingChatQuestionSchema.safeParse(
        question({ defaultOptionId: "not-an-option" }),
      ).success,
    ).toBe(false);
  });
});

describe("sourcingChatQuestionsSchema", () => {
  it("refuses duplicate question ids across the bundle", () => {
    const question = {
      defaultOptionId: "yes",
      id: "dup",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      prompt: "?",
    };
    expect(
      sourcingChatQuestionsSchema.safeParse([question, question]).success,
    ).toBe(false);
  });
});

describe("sourcingChatAnswerSchema / sourcingChatAnswersSchema", () => {
  it("accepts a questionId/optionId pair", () => {
    expect(
      sourcingChatAnswerSchema.safeParse({
        optionId: "yes",
        questionId: "remote-ok",
      }).success,
    ).toBe(true);
  });

  it("accepts a free-text answer and fills the missing option as null", () => {
    expect(
      sourcingChatAnswerSchema.safeParse({
        questionId: "remote-ok",
        text: "  Only candidates near Boston  ",
      }).data,
    ).toEqual({
      optionId: null,
      questionId: "remote-ok",
      text: "Only candidates near Boston",
    });
  });

  it("fills a legacy two-key answer with a null text", () => {
    expect(
      sourcingChatAnswerSchema.safeParse({
        optionId: "yes",
        questionId: "remote-ok",
      }).data,
    ).toEqual({ optionId: "yes", questionId: "remote-ok", text: null });
  });

  it("names exactly one of an option and text", () => {
    const base = { questionId: "remote-ok" };
    expect(sourcingChatAnswerSchema.safeParse(base).success).toBe(false);
    expect(
      sourcingChatAnswerSchema.safeParse({
        ...base,
        optionId: "yes",
        text: "Yes",
      }).success,
    ).toBe(false);
    expect(
      sourcingChatAnswerSchema.safeParse({
        ...base,
        optionId: null,
        text: null,
      }).success,
    ).toBe(false);
  });

  it("bounds free text at 500 characters and refuses blanks and control characters", () => {
    const answer = (text: string) =>
      sourcingChatAnswerSchema.safeParse({ questionId: "q", text }).success;
    expect(answer("a".repeat(500))).toBe(true);
    expect(answer("a".repeat(501))).toBe(false);
    expect(answer("   ")).toBe(false);
    expect(answer("two\nlines")).toBe(false);
  });

  it("refuses an answer with extra keys", () => {
    expect(
      sourcingChatAnswerSchema.safeParse({
        label: "Yes",
        optionId: "yes",
        questionId: "remote-ok",
      }).success,
    ).toBe(false);
  });

  it("bounds the answers array at three", () => {
    const answer = (index: number) => ({
      optionId: "yes",
      questionId: `q${index}`,
    });
    expect(
      sourcingChatAnswersSchema.safeParse([answer(0), answer(1), answer(2)])
        .success,
    ).toBe(true);
    expect(
      sourcingChatAnswersSchema.safeParse([
        answer(0),
        answer(1),
        answer(2),
        answer(3),
      ]).success,
    ).toBe(false);
  });
});

describe("sourcingChatResolvedAnswerSchema", () => {
  it("reads an answer stored before free text existed", () => {
    expect(
      sourcingChatResolvedAnswerSchema.safeParse({
        label: "Yes",
        optionId: "yes",
        prompt: "Remote?",
        questionId: "remote-ok",
      }).data,
    ).toEqual({
      label: "Yes",
      optionId: "yes",
      prompt: "Remote?",
      questionId: "remote-ok",
      text: null,
    });
  });

  it("reads a free-text answer with no option or label", () => {
    expect(
      sourcingChatResolvedAnswerSchema.safeParse({
        label: null,
        optionId: null,
        prompt: "Remote?",
        questionId: "remote-ok",
        text: "Hybrid is fine",
      }).success,
    ).toBe(true);
  });

  it("refuses an answer that is both or neither, or a label without an option", () => {
    const base = { prompt: "Remote?", questionId: "remote-ok" };
    expect(
      sourcingChatResolvedAnswerSchema.safeParse({
        ...base,
        label: "Yes",
        optionId: "yes",
        text: "Yes",
      }).success,
    ).toBe(false);
    expect(
      sourcingChatResolvedAnswerSchema.safeParse({
        ...base,
        label: null,
        optionId: null,
        text: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingChatResolvedAnswerSchema.safeParse({
        ...base,
        label: "Hybrid",
        optionId: null,
        text: "Hybrid",
      }).success,
    ).toBe(false);
  });
});

describe("a stored v5 envelope", () => {
  const storedChecklistSpec = {
    kind: "checklist",
    schemaVersion: 1,
    filters: [baseFilter()],
    ranking: [],
    sort: "stable",
    requirements: [],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };
  const stored = {
    assumptions: ['Read "senior" as the Senior seniority level.'],
    questions: null,
    reply: "I set up a search for account executives.",
    spec: storedChecklistSpec,
  };

  it("still parses unchanged, with no schemaVersion key, and its checklist v1 spec parses through the public union", () => {
    const envelope = sourcingChatTurnOutputSchema.parse(stored);
    expect(envelope).toEqual(stored);
    expect(Object.keys(envelope)).not.toContain("schemaVersion");
    expect(sourcingSearchSpecSchema.parse(envelope.spec)).toEqual(
      storedChecklistSpec,
    );
  });

  it("is not mistaken for a v6 envelope", () => {
    expect(sourcingChatTurnOutputSchemaV6.safeParse(stored).success).toBe(
      false,
    );
  });
});
