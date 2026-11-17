import { describe, expect, it } from "vitest";

import {
  estimateChecklistToolJsonSchema,
  isSourcingChecklistSpec,
  isSourcingChecklistV2Spec,
  isSourcingCrustSearchSpec,
  queryPlanMentionsProtectedAttribute,
  sourcingChecklistV2ProtectedAttributeFindings,
  sourcingChecklistAllowanceUnit,
  sourcingChecklistDefaultAllowance,
  sourcingChecklistEvaluatorVersion,
  sourcingChecklistEvidenceSchema,
  sourcingChecklistEvidenceV4Schema,
  sourcingChecklistEvidenceV5Schema,
  sourcingChecklistEvidenceProviders,
  sourcingChecklistEvidenceV6Schema,
  sourcingChecklistEvidenceV7Schema,
  sourcingChecklistFundingStages,
  sourcingChecklistInferredGenders,
  sourcingChecklistDerivedPoolFieldKeys,
  sourcingChecklistJudgementCriteria,
  sourcingChecklistPoolFieldKeys,
  sourcingChecklistRuleDepth,
  sourcingChecklistRuleKinds,
  sourcingChecklistRuleKindsV2Only,
  sourcingChecklistSpecJsonSchema,
  sourcingChecklistSpecSchema,
  sourcingChecklistSpecV2JsonSchema,
  sourcingChecklistSpecV2Schema,
  sourcingChecklistV2Signals,
  sourcingCrustSearchSpecSchema,
  sourcingQueryPlanMaximumResultsPerVariant,
  sourcingQueryPlanMaximumVariants,
  sourcingQueryPlanProjectedCostMicroUsd,
  sourcingQueryPlanSchema,
  sourcingRunDefaultCostCapMicroUsd,
  sourcingSearchSignals,
  sourcingSearchSorts,
  sourcingSearchSpecSchema,
  type SourcingChecklistRequirement,
  type SourcingChecklistSpec,
} from "../src/index.js";
import {
  propertyKeys,
  strictJsonSchemaProblems,
} from "./strict-json-schema.js";

function baseRequirement(
  overrides: Partial<SourcingChecklistRequirement> = {},
): SourcingChecklistRequirement {
  return {
    id: "worked-at-ramp",
    label: "Worked at Ramp",
    rule: {
      kind: "employer",
      quantifier: "any",
      companyIds: [4242],
      values: ["Ramp"],
    },
    allowance: { min: null, max: null },
    origin: "agent",
    ...overrides,
  } as SourcingChecklistRequirement;
}

/** The ticket's own acceptance example: SDRs in NYC, worked at Ramp
 * (any employer), 12-24 months in the current role, promoted at least once. */
function sdrChecklistSpec() {
  return {
    kind: "checklist" as const,
    schemaVersion: 1 as const,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include" as const,
        radiusKm: null,
        values: ["SDR", "BDR"],
      },
      {
        companyIds: null,
        field: "person_city",
        max: null,
        min: null,
        mode: "include" as const,
        radiusKm: null,
        values: ["New York"],
      },
    ],
    ranking: [],
    sort: "stable" as const,
    requirements: [
      baseRequirement({
        id: "worked-at-ramp",
        label: "Worked at Ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [4242],
          values: ["Ramp"],
        },
      }),
      baseRequirement({
        id: "role-tenure",
        label: "12-24 months in current role",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
      baseRequirement({
        id: "promoted-once",
        label: "Promoted at least once",
        rule: { kind: "promotion_count", min: 1, max: null },
      }),
    ],
    definitions: [] as const,
    notes: { assumptions: [], answers: [] },
  };
}

describe("sourcingChecklistSpecSchema", () => {
  it("accepts the SDR checklist from the ticket's own acceptance example", () => {
    const result = sourcingChecklistSpecSchema.safeParse(sdrChecklistSpec());
    expect(result.success).toBe(true);
  });

  it("is reachable through the public union and detected by isSourcingChecklistSpec", () => {
    const parsed = sourcingSearchSpecSchema.parse(sdrChecklistSpec());
    expect(isSourcingChecklistSpec(parsed)).toBe(true);
  });

  it("refuses a company in the pool", () => {
    const spec = sdrChecklistSpec();
    spec.filters.push({
      companyIds: [4242],
      field: "current_company",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Ramp"],
    } as never);
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("refuses every pool field outside the closed recall-safe set", () => {
    for (const field of sourcingChecklistPoolFieldKeys) {
      expect(field).not.toBe("current_company");
      expect(field).not.toBe("past_company");
    }
  });

  it("accepts a judgement ranking preference in provider and runtime schemas", () => {
    const judgement = {
      companyIds: null,
      kind: "judgement",
      max: null,
      min: null,
      signal: null,
      text: "Seems ambitious",
      values: null,
      weight: "medium",
    };
    const spec = { ...sdrChecklistSpec(), ranking: [judgement] };
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(true);
    const providerSignal =
      sourcingChecklistSpecJsonSchema.$defs.checklistRankingCriterion.properties
        .signal;
    expect(providerSignal.type).toContain("null");
    expect(providerSignal.enum).toContain(judgement.signal);
    const invalid = {
      ...spec,
      ranking: [{ ...judgement, signal: "title_match" }],
    };
    expect(sourcingChecklistSpecSchema.safeParse(invalid).success).toBe(false);
  });

  it("refuses a numeric predicate with no bound", () => {
    const spec = sdrChecklistSpec();
    spec.requirements = [
      baseRequirement({
        id: "no-bound",
        label: "No bound",
        rule: { kind: "role_tenure_months", min: null, max: null },
      }),
    ];
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("refuses a rule nested deeper than three levels", () => {
    const spec = sdrChecklistSpec();
    spec.requirements = [
      baseRequirement({
        id: "too-deep",
        label: "Too deep",
        rule: {
          kind: "group",
          op: "and",
          rules: [
            {
              kind: "group",
              op: "and",
              rules: [
                {
                  kind: "group",
                  op: "not",
                  rules: [{ kind: "promotion_count", min: 1, max: null }],
                },
              ],
            },
          ],
        },
      }),
    ];
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("accepts a rule nested exactly three levels deep", () => {
    const spec = sdrChecklistSpec();
    spec.requirements = [
      baseRequirement({
        id: "exactly-deep",
        label: "Exactly three deep",
        rule: {
          kind: "group",
          op: "and",
          rules: [
            {
              kind: "group",
              op: "not",
              rules: [{ kind: "promotion_count", min: 1, max: null }],
            },
          ],
        },
      }),
    ];
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(true);
  });

  it("refuses a duplicate requirement id", () => {
    const spec = sdrChecklistSpec();
    spec.requirements = [
      baseRequirement({ id: "dup" }),
      baseRequirement({ id: "dup" }),
    ];
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("refuses a non-empty definitions array (reserved for S3)", () => {
    const spec: Record<string, unknown> = { ...sdrChecklistSpec() };
    spec.definitions = ["not yet"];
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("accepts an any-employer OR requirement", () => {
    const spec = sdrChecklistSpec();
    spec.requirements = [
      baseRequirement({
        id: "worked-at-ramp-or-brex",
        label: "Worked at Ramp or Brex",
        rule: {
          kind: "group",
          op: "or",
          rules: [
            {
              kind: "employer",
              quantifier: "any",
              companyIds: [4242],
              values: ["Ramp"],
            },
            {
              kind: "employer",
              quantifier: "any",
              companyIds: [9999],
              values: ["Brex"],
            },
          ],
        },
      }),
    ];
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(true);
  });

  it("refuses mismatched companyIds/values lengths on an employer rule", () => {
    const spec = sdrChecklistSpec();
    spec.requirements = [
      baseRequirement({
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1, 2],
          values: ["Ramp"],
        },
      }),
    ];
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(false);
  });
});

describe("S4 (PRO-304): derived pool filters", () => {
  function withDerivedFilter(overrides: Partial<Record<string, unknown>> = {}) {
    const spec = sdrChecklistSpec();
    spec.filters = [
      ...spec.filters,
      {
        companyIds: null,
        derived: { fromRequirementIds: ["role-tenure"] },
        field: "current_role_tenure_months",
        max: 36,
        min: 9,
        mode: "include",
        radiusKm: null,
        values: null,
        ...overrides,
      } as unknown as (typeof spec.filters)[number],
    ];
    return spec;
  }

  it("accepts a derived current_role_tenure_months filter naming a real requirement", () => {
    expect(
      sourcingChecklistSpecSchema.safeParse(withDerivedFilter()).success,
    ).toBe(true);
  });

  it("still parses a stored S1-S3 version carrying neither origin nor derived", () => {
    // sdrChecklistSpec()'s own filters carry neither field -- this is the
    // byte-for-byte backward-compatibility case S4's optional fields exist for.
    expect(
      sourcingChecklistSpecSchema.safeParse(sdrChecklistSpec()).success,
    ).toBe(true);
  });

  it("refuses a derived filter on a field outside the derived-only list", () => {
    const spec = sdrChecklistSpec();
    spec.filters = [
      ...spec.filters,
      {
        companyIds: null,
        derived: { fromRequirementIds: ["role-tenure"] },
        field: "current_company_tenure_years",
        max: 10,
        min: null,
        mode: "include",
        radiusKm: null,
        values: null,
      } as unknown as (typeof spec.filters)[number],
    ];
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(false);
  });

  describe("derived years_of_experience (T5, PRO-312)", () => {
    function withExperience(overrides: Partial<Record<string, unknown>> = {}) {
      const spec = sdrChecklistSpec();
      spec.filters = [
        ...spec.filters,
        {
          companyIds: null,
          derived: { fromRequirementIds: ["role-tenure"] },
          field: "years_of_experience",
          max: 9,
          min: null,
          mode: "include",
          radiusKm: null,
          values: null,
          ...overrides,
        } as unknown as (typeof spec.filters)[number],
      ];
      return spec;
    }

    it("accepts a derived years_of_experience filter naming a real requirement", () => {
      expect(
        sourcingChecklistSpecSchema.safeParse(withExperience()).success,
      ).toBe(true);
    });

    it("refuses the same filter without a derived stamp", () => {
      expect(
        sourcingChecklistSpecSchema.safeParse(
          withExperience({ derived: undefined }),
        ).success,
      ).toBe(false);
    });

    it("refuses a derived ceiling above the field's 60-year bound", () => {
      expect(
        sourcingChecklistSpecSchema.safeParse(withExperience({ max: 61 }))
          .success,
      ).toBe(false);
    });
  });

  describe("derived company filters (PRO-460)", () => {
    function withCompany(overrides: Partial<Record<string, unknown>> = {}) {
      const spec = sdrChecklistSpec();
      spec.filters = [
        ...spec.filters,
        {
          companyIds: [689494, 7],
          derived: { fromRequirementIds: ["role-tenure"] },
          field: "any_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Ramp"],
          ...overrides,
        } as unknown as (typeof spec.filters)[number],
      ];
      return spec;
    }

    it("lists the three company keys as derived-only and keeps them out of the model-facing pool fields", () => {
      for (const key of ["current_company", "past_company", "any_company"]) {
        expect(sourcingChecklistDerivedPoolFieldKeys).toContain(key);
        expect(sourcingChecklistPoolFieldKeys).not.toContain(key);
        expect(
          sourcingChecklistSpecJsonSchema.$defs.checklistFilter.properties.field
            .enum,
        ).not.toContain(key);
      }
    });

    it("accepts ids and names that are not one-to-one", () => {
      for (const field of ["current_company", "past_company", "any_company"]) {
        expect(
          sourcingChecklistSpecSchema.safeParse(withCompany({ field })).success,
        ).toBe(true);
      }
    });

    it("accepts up to 50 ids and 50 names", () => {
      const spec = withCompany({
        companyIds: Array.from({ length: 50 }, (_, index) => index + 1),
        values: Array.from({ length: 50 }, (_, index) => `Company ${index}`),
      });
      expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(true);
    });

    it.each([
      ["no ids", { companyIds: [] }],
      ["null ids", { companyIds: null }],
      ["duplicate ids", { companyIds: [5, 5] }],
      [
        "more than 50 ids",
        { companyIds: Array.from({ length: 51 }, (_, index) => index + 1) },
      ],
      ["no names", { values: [] }],
      ["null names", { values: null }],
      ["duplicate names", { values: ["Ramp", "Ramp"] }],
      [
        "more than 50 names",
        { values: Array.from({ length: 51 }, (_, index) => `C${index}`) },
      ],
      ["a pipe in a name", { values: ["Ra|mp"] }],
      ["a min", { min: 1 }],
      ["a max", { max: 1 }],
      ["a radius", { radiusKm: 5 }],
    ])("refuses a derived company filter with %s", (_name, overrides) => {
      expect(
        sourcingChecklistSpecSchema.safeParse(withCompany(overrides)).success,
      ).toBe(false);
    });

    it("refuses the same company filter without a derived stamp, with the pool-field message", () => {
      const result = sourcingChecklistSpecSchema.safeParse(
        withCompany({ derived: undefined, values: ["Ramp", "Other"] }),
      );
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain(
        "a company gates the pool only through a derived filter",
      );
    });

    it("refuses a derived company filter in exclude mode", () => {
      expect(
        sourcingChecklistSpecSchema.safeParse(withCompany({ mode: "exclude" }))
          .success,
      ).toBe(false);
    });

    it("keeps the 25-value limit on every other filter", () => {
      const spec = sdrChecklistSpec();
      spec.filters = [
        {
          ...spec.filters[0]!,
          values: Array.from({ length: 26 }, (_, index) => `Title ${index}`),
        },
      ];
      expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(false);
    });
  });

  it("refuses current_role_tenure_months as a non-derived (Member-authored) pool filter", () => {
    const spec = sdrChecklistSpec();
    spec.filters = [
      ...spec.filters,
      {
        companyIds: null,
        field: "current_role_tenure_months",
        max: 36,
        min: 9,
        mode: "include",
        radiusKm: null,
        values: null,
      } as unknown as (typeof spec.filters)[number],
    ];
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(false);
  });

  it("refuses a derived filter whose fromRequirementIds names no existing requirement", () => {
    expect(
      sourcingChecklistSpecSchema.safeParse(
        withDerivedFilter({
          derived: { fromRequirementIds: ["not-a-real-requirement"] },
        }),
      ).success,
    ).toBe(false);
  });

  it("refuses an empty fromRequirementIds array", () => {
    expect(
      sourcingChecklistSpecSchema.safeParse(
        withDerivedFilter({ derived: { fromRequirementIds: [] } }),
      ).success,
    ).toBe(false);
  });

  it("accepts a filter carrying an explicit origin", () => {
    const spec = sdrChecklistSpec();
    spec.filters = [
      {
        ...spec.filters[0]!,
        origin: "agent",
      } as unknown as (typeof spec.filters)[number],
      spec.filters[1]!,
    ];
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(true);
  });
});

describe("legacy specs", () => {
  it("still parse through the public union with no kind", () => {
    const legacy = {
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include" as const,
          radiusKm: null,
          values: ["Engineer"],
        },
      ],
      ranking: [],
      sort: "stable" as const,
    };
    const result = sourcingSearchSpecSchema.safeParse(legacy);
    expect(result.success).toBe(true);
    if (result.success)
      expect(isSourcingChecklistSpec(result.data)).toBe(false);
  });
});

describe("sourcingChecklistRuleDepth", () => {
  it("is 1 for a leaf predicate", () => {
    expect(
      sourcingChecklistRuleDepth({
        kind: "promotion_count",
        min: 1,
        max: null,
      }),
    ).toBe(1);
  });

  it("is 1 + the deepest child for a group", () => {
    expect(
      sourcingChecklistRuleDepth({
        kind: "group",
        op: "not",
        rules: [{ kind: "promotion_count", min: 1, max: null }],
      }),
    ).toBe(2);
  });
});

describe("sourcingChecklistDefaultAllowance", () => {
  it("defaults 3 months below a floor and 12 above a ceiling for role tenure", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "role_tenure_months",
        min: 12,
        max: 24,
      }),
    ).toEqual({ min: 3, max: 12 });
  });

  it("defaults to only the side a bound is actually present on", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "company_tenure_months",
        min: 12,
        max: null,
      }),
    ).toEqual({ min: 3, max: null });
  });

  it("defaults promotion count to exact (zero tolerance)", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "promotion_count",
        min: 1,
        max: null,
      }),
    ).toEqual({ min: 0, max: null });
  });

  it("has no default tolerance for a membership predicate", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "employer",
        quantifier: "any",
        companyIds: [1],
        values: ["Ramp"],
      }),
    ).toEqual({ min: null, max: null });
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "title_held",
        values: ["SDR"],
        scope: "current",
      }),
    ).toEqual({ min: null, max: null });
    expect(
      sourcingChecklistDefaultAllowance({ kind: "school", values: ["MIT"] }),
    ).toEqual({ min: null, max: null });
  });
});

describe("Zod and JSON Schema agreement (checklist)", () => {
  it("declares the same top-level keys, all required, with no additional properties", () => {
    expect(sourcingChecklistSpecJsonSchema.additionalProperties).toBe(false);
    expect(sourcingChecklistSpecJsonSchema.required.slice().sort()).toEqual(
      [
        "kind",
        "schemaVersion",
        "filters",
        "ranking",
        "sort",
        "requirements",
        "definitions",
        "notes",
      ].sort(),
    );
    expect(
      Object.keys(sourcingChecklistSpecJsonSchema.properties).sort(),
    ).toEqual(sourcingChecklistSpecJsonSchema.required.slice().sort());
  });

  it("derives the pool field enum from exactly the closed recall-safe set", () => {
    expect(
      sourcingChecklistSpecJsonSchema.$defs.checklistFilter.properties.field.enum
        .slice()
        .sort(),
    ).toEqual([...sourcingChecklistPoolFieldKeys].sort());
  });

  // S4 (PRO-304): the model-facing filter schema requires an `origin`
  // restricted to `agent`/`assumed`/`chosen` (`member` is reserved for a
  // human edit) and never declares `derived` at all -- only
  // `deriveSafeNarrowing` (`@provena/application`) may write that field.
  it("requires an origin restricted to agent, assumed, chosen -- never derived", () => {
    const filterDef = sourcingChecklistSpecJsonSchema.$defs.checklistFilter;
    expect(filterDef.required).toContain("origin");
    expect(filterDef.properties.origin.enum).toEqual([
      "agent",
      "assumed",
      "chosen",
    ]);
    expect(Object.keys(filterDef.properties)).not.toContain("derived");
    expect(JSON.stringify(filterDef)).not.toContain("derived");
  });

  it("matches the sort vocabulary", () => {
    expect(sourcingChecklistSpecJsonSchema.properties.sort.enum).toEqual([
      ...sourcingSearchSorts,
    ]);
  });

  it("never declares uniqueItems, which OpenAI strict mode rejects", () => {
    expect(JSON.stringify(sourcingChecklistSpecJsonSchema)).not.toContain(
      "uniqueItems",
    );
  });

  it("is frozen", () => {
    expect(Object.isFrozen(sourcingChecklistSpecJsonSchema)).toBe(true);
  });

  // 2026-09-29 live finding: OpenAI strict Structured Outputs answered
  // `400 invalid_json_schema` (chat envelope) and `invalid_function_parameters`
  // (estimate_checklist) to a nullable array written as
  // `type: ["array", "null"]` inside the recursive rule definition. Every
  // nullable array here must be `anyOf: [array, null]` instead.
  it.each([
    ["sourcingChecklistSpecJsonSchema", sourcingChecklistSpecJsonSchema],
    ["estimateChecklistToolJsonSchema", estimateChecklistToolJsonSchema],
  ])(
    "%s writes no nullable array as a type array (OpenAI strict mode rejects it)",
    (_name, schema) => {
      const offenders: string[] = [];
      let nullableArrays = 0;
      const walk = (node: unknown, path: string): void => {
        if (Array.isArray(node)) {
          node.forEach((entry, index) => walk(entry, `${path}[${index}]`));
          return;
        }
        if (node === null || typeof node !== "object") return;
        const record = node as Record<string, unknown>;
        if (Array.isArray(record.type) && record.type.includes("array")) {
          offenders.push(path);
        }
        if (
          Array.isArray(record.anyOf) &&
          record.anyOf.some(
            (branch) => (branch as { type?: unknown } | null)?.type === "array",
          ) &&
          record.anyOf.some(
            (branch) => (branch as { type?: unknown } | null)?.type === "null",
          )
        ) {
          nullableArrays += 1;
        }
        for (const [key, value] of Object.entries(record)) {
          walk(value, `${path}.${key}`);
        }
      };
      walk(schema, "$");
      expect(offenders).toEqual([]);
      // Guards the walk itself: filters, ranking criteria and predicates each
      // carry values and companyIds.
      expect(nullableArrays).toBeGreaterThanOrEqual(6);
    },
  );

  // 2026-09-29 live finding (canary attempt 3): the model answered "people who
  // used to work at Ramp" with a checklist whose pool was `[]`, which zod
  // refuses and strict mode's JSON Schema did not, so the whole answer was
  // lost. What JSON Schema can express, it now holds the model to.
  it("requires a non-empty search pool, as the zod schema does", () => {
    expect(sourcingChecklistSpecJsonSchema.properties.filters.minItems).toBe(1);
    const result = sourcingChecklistSpecSchema.safeParse({
      ...sdrChecklistSpec(),
      filters: [],
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ["sourcingChecklistSpecJsonSchema", sourcingChecklistSpecJsonSchema],
    ["estimateChecklistToolJsonSchema", estimateChecklistToolJsonSchema],
  ])(
    "%s never lets a nullable array be empty: the array branch requires one item",
    (_name, schema) => {
      const offenders: string[] = [];
      const walk = (node: unknown, path: string): void => {
        if (Array.isArray(node)) {
          node.forEach((entry, index) => walk(entry, `${path}[${index}]`));
          return;
        }
        if (node === null || typeof node !== "object") return;
        const record = node as Record<string, unknown>;
        if (
          Array.isArray(record.anyOf) &&
          record.anyOf.some(
            (branch) => (branch as { type?: unknown } | null)?.type === "null",
          )
        ) {
          for (const branch of record.anyOf) {
            const entry = branch as { minItems?: unknown; type?: unknown };
            if (entry.type === "array" && entry.minItems !== 1) {
              offenders.push(path);
            }
          }
        }
        for (const [key, value] of Object.entries(record)) {
          walk(value, `${path}.${key}`);
        }
      };
      walk(schema, "$");
      expect(offenders).toEqual([]);
    },
  );

  it("references only signals this file's own contract exposes", () => {
    const enumValues =
      sourcingChecklistSpecJsonSchema.$defs.checklistRankingCriterion.properties
        .signal.enum;
    for (const value of enumValues) {
      if (value === null) continue;
      expect((sourcingSearchSignals as readonly string[]).includes(value)).toBe(
        true,
      );
    }
  });
});

// S6 (PRO-305): AI-judged requirements and preferences.
describe("judgement requirements (S6, PRO-305)", () => {
  function judgementRequirement(
    overrides: Partial<SourcingChecklistRequirement> = {},
  ): SourcingChecklistRequirement {
    return baseRequirement({
      id: "payments-infra",
      label: "Worked on payments infrastructure",
      rule: {
        kind: "judgement",
        text: "has worked on payments infrastructure",
      },
      ...overrides,
    });
  }

  it("accepts a judgement requirement as a requirement's whole rule", () => {
    const spec = sdrChecklistSpec();
    spec.requirements.push(judgementRequirement());
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(true);
  });

  it("refuses a judgement predicate nested inside a group (D15)", () => {
    const spec = sdrChecklistSpec();
    spec.requirements.push(
      judgementRequirement({
        rule: {
          kind: "group",
          op: "or",
          rules: [
            {
              kind: "judgement",
              text: "has worked on payments infrastructure",
            },
            {
              kind: "employer",
              quantifier: "any",
              companyIds: [1],
              values: ["Ramp"],
            },
          ],
        },
      }) as never,
    );
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("refuses a non-null allowance on a judgement requirement", () => {
    const spec = sdrChecklistSpec();
    spec.requirements.push(
      judgementRequirement({ allowance: { min: 3, max: null } }),
    );
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("refuses a duplicate requirement judgement text", () => {
    const spec = sdrChecklistSpec();
    spec.requirements.push(
      judgementRequirement({ id: "payments-infra-1" }),
      judgementRequirement({ id: "payments-infra-2" }),
    );
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("refuses a duplicate ranking judgement text, independent of requirement text", () => {
    const spec = sdrChecklistSpec();
    spec.ranking = [
      {
        companyIds: null,
        kind: "judgement",
        max: null,
        min: null,
        signal: null,
        text: "Seems ambitious",
        values: null,
        weight: "medium",
      },
      {
        companyIds: null,
        kind: "judgement",
        max: null,
        min: null,
        signal: null,
        text: "Seems ambitious",
        values: null,
        weight: "high",
      },
    ] as never;
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("allows the same text as both a requirement and a preference (distinct namespaces)", () => {
    const spec = sdrChecklistSpec();
    spec.requirements.push(judgementRequirement({ id: "shared-text" }));
    spec.ranking = [
      {
        companyIds: null,
        kind: "judgement",
        max: null,
        min: null,
        signal: null,
        text: "has worked on payments infrastructure",
        values: null,
        weight: "medium",
      },
    ] as never;
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(true);
  });

  it("refuses more than twelve judgement criteria across requirements and preferences", () => {
    const spec = sdrChecklistSpec();
    for (let index = 0; index < 8; index += 1) {
      spec.requirements.push(
        judgementRequirement({
          id: `judgement-req-${String(index)}`,
          label: `Judged ${String(index)}`,
          rule: {
            kind: "judgement",
            text: `judged condition ${String(index)}`,
          },
        }),
      );
    }
    spec.ranking = Array.from({ length: 5 }, (_, index) => ({
      companyIds: null,
      kind: "judgement" as const,
      max: null,
      min: null,
      signal: null,
      text: `judged preference ${String(index)}`,
      values: null,
      weight: "medium" as const,
    })) as never;
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(false);
  });

  it("accepts exactly twelve judgement criteria across requirements and preferences", () => {
    const spec = sdrChecklistSpec();
    for (let index = 0; index < 8; index += 1) {
      spec.requirements.push(
        judgementRequirement({
          id: `judgement-req-${String(index)}`,
          label: `Judged ${String(index)}`,
          rule: {
            kind: "judgement",
            text: `judged condition ${String(index)}`,
          },
        }),
      );
    }
    spec.ranking = Array.from({ length: 4 }, (_, index) => ({
      companyIds: null,
      kind: "judgement" as const,
      max: null,
      min: null,
      signal: null,
      text: `judged preference ${String(index)}`,
      values: null,
      weight: "medium" as const,
    })) as never;
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(true);
  });

  it("mirrors the closed rule-kind set in the JSON Schema's predicate enum", () => {
    const kinds = sourcingChecklistSpecJsonSchema.$defs.checklistRulePredicate
      .properties.kind.enum as readonly string[];
    const nonGroupKinds = sourcingChecklistRuleKinds.filter(
      (kind) => kind !== "group",
    );
    expect(kinds.slice().sort()).toEqual([...nonGroupKinds].sort());
  });

  it("gives sourcingChecklistDefaultAllowance a null/null default for judgement", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "judgement",
        text: "anything",
      }),
    ).toEqual({ min: null, max: null });
  });
});

describe("sourcingChecklistJudgementCriteria", () => {
  it("lists both requirement and preference judgement criteria, in order", () => {
    const spec: SourcingChecklistSpec = {
      ...sdrChecklistSpec(),
      requirements: [
        baseRequirement({
          id: "payments-infra",
          rule: {
            kind: "judgement",
            text: "has worked on payments infrastructure",
          },
        }),
      ],
      ranking: [
        {
          companyIds: null,
          kind: "judgement",
          max: null,
          min: null,
          signal: null,
          text: "Seems ambitious",
          values: null,
          weight: "high",
        },
      ],
    } as never;

    const criteria = sourcingChecklistJudgementCriteria(spec);
    expect(criteria).toEqual([
      {
        key: "requirement|has worked on payments infrastructure",
        role: "requirement",
        text: "has worked on payments infrastructure",
        weight: null,
      },
      {
        key: "judgement|Seems ambitious",
        role: "preference",
        text: "Seems ambitious",
        weight: "high",
      },
    ]);
  });

  it("returns an empty list for a version with no judgement criteria", () => {
    const spec = sourcingChecklistSpecSchema.parse(sdrChecklistSpec());
    expect(sourcingChecklistJudgementCriteria(spec)).toEqual([]);
  });
});

describe("evidence v3 and the reader union (S6, PRO-305)", () => {
  it("accepts a v3 row with judgement fields", () => {
    const result = sourcingChecklistEvidenceSchema.safeParse({
      schemaVersion: 3,
      closeness: 1,
      judgement: { state: "complete" },
      requirements: [
        {
          id: "payments-infra",
          status: "pass",
          closeness: 1,
          evidence: {
            employer: null,
            months: null,
            promotions: null,
            truncated: null,
            growthPctPerYear: null,
            growthMeasured: null,
            definitionId: null,
          },
          judgement: { verdict: "met", explanation: "Led the payments team." },
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("still accepts a historical v1 row", () => {
    const result = sourcingChecklistEvidenceSchema.safeParse({
      schemaVersion: 1,
      closeness: 1,
      requirements: [
        {
          id: "worked-at-ramp",
          status: "pass",
          closeness: 1,
          evidence: {
            employer: "Ramp",
            months: null,
            promotions: null,
            truncated: null,
          },
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("still accepts a historical v2 row", () => {
    const result = sourcingChecklistEvidenceSchema.safeParse({
      schemaVersion: 2,
      closeness: 1,
      requirements: [
        {
          id: "worked-at-ramp",
          status: "pass",
          closeness: 1,
          evidence: {
            employer: "Ramp",
            months: null,
            promotions: null,
            truncated: null,
            growthPctPerYear: null,
            growthMeasured: null,
            definitionId: null,
          },
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("refuses a v3 row missing the top-level judgement field", () => {
    const result = sourcingChecklistEvidenceSchema.safeParse({
      schemaVersion: 3,
      closeness: 1,
      requirements: [],
    });
    expect(result.success).toBe(false);
  });
});

// PRO-308 (T1): age, graduation, gender and company stage/size contracts.
const evidenceDetailV4Nulls = {
  employer: null,
  months: null,
  promotions: null,
  truncated: null,
  growthPctPerYear: null,
  growthMeasured: null,
  definitionId: null,
  years: null,
  estimatedAge: null,
  graduationYear: null,
  companyHeadcount: null,
  ageBasis: null,
  inferredGender: null,
  companyStage: null,
  stageMeasured: null,
};

const v4OnlyDetailKeys = [
  "years",
  "estimatedAge",
  "graduationYear",
  "companyHeadcount",
  "ageBasis",
  "inferredGender",
  "companyStage",
  "stageMeasured",
];

function withoutKeys(
  detail: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(detail).filter(([key]) => !keys.includes(key)),
  );
}

function specWithRule(rule: unknown, allowance = { min: null, max: null }) {
  return {
    ...sdrChecklistSpec(),
    requirements: [
      baseRequirement({
        id: "new-kind",
        label: "A new kind",
        rule: rule as never,
        allowance,
      }),
    ],
  };
}

function definitionSpec(
  predicate: Record<string, unknown>,
  rule: Record<string, unknown> = {
    kind: "employer_definition",
    quantifier: "any",
    definitionId: "high-growth",
  },
) {
  return {
    ...sdrChecklistSpec(),
    requirements: [
      baseRequirement({
        id: "worked-at-class",
        label: "Worked at a company of the class",
        rule: rule as never,
      }),
    ],
    definitions: [
      {
        id: "high-growth",
        name: "High growth",
        kind: "company_class",
        predicate: {
          notAcquired: true,
          notPublic: false,
          foundedAfter: null,
          minTotalRaisedUsd: 0,
          minHeadcountGrowthPctPerYear: 20,
          measured: "while_there",
          ...predicate,
        },
      },
    ],
  };
}

describe("estimated age, graduation and inferred gender predicates (PRO-308)", () => {
  it.each(["estimated_age", "years_since_graduation"] as const)(
    "accepts %s with either or both bounds",
    (kind) => {
      for (const bounds of [
        { min: 25, max: 35 },
        { min: 25, max: null },
        { min: null, max: 35 },
      ]) {
        expect(
          sourcingChecklistSpecSchema.safeParse(
            specWithRule({ kind, ...bounds }),
          ).success,
        ).toBe(true);
      }
    },
  );

  it.each(["estimated_age", "years_since_graduation"] as const)(
    "refuses %s with no bound, an inverted range or an extra key",
    (kind) => {
      for (const rule of [
        { kind, min: null, max: null },
        { kind, min: 40, max: 30 },
        { kind, min: 30, max: null, value: "male" },
      ]) {
        expect(
          sourcingChecklistSpecSchema.safeParse(specWithRule(rule)).success,
        ).toBe(false);
      }
    },
  );

  it.each(sourcingChecklistInferredGenders)(
    "accepts inferred_gender %s",
    (value) => {
      expect(
        sourcingChecklistSpecSchema.safeParse(
          specWithRule({ kind: "inferred_gender", value }),
        ).success,
      ).toBe(true);
    },
  );

  it("refuses inferred_gender with a bad, null or missing value or an extra key", () => {
    for (const rule of [
      { kind: "inferred_gender", value: "other" },
      { kind: "inferred_gender", value: null },
      { kind: "inferred_gender" },
      { kind: "inferred_gender", value: "male", min: 1 },
    ]) {
      expect(
        sourcingChecklistSpecSchema.safeParse(specWithRule(rule)).success,
      ).toBe(false);
    }
  });

  it("accepts the new kinds nested in a group", () => {
    expect(
      sourcingChecklistSpecSchema.safeParse(
        specWithRule({
          kind: "group",
          op: "and",
          rules: [
            { kind: "estimated_age", min: 25, max: 35 },
            { kind: "inferred_gender", value: "female" },
          ],
        }),
      ).success,
    ).toBe(true);
  });
});

describe("employer_definition minMonths and company-class stage/size (PRO-308)", () => {
  function parsedRule(spec: unknown) {
    const result = sourcingChecklistSpecSchema.parse(spec);
    return result.requirements[0]?.rule;
  }

  it("reads a stored employer_definition without minMonths back as null", () => {
    expect(parsedRule(definitionSpec({}))).toMatchObject({ minMonths: null });
  });

  it("keeps a positive minMonths and refuses zero, negative or fractional", () => {
    const rule = {
      kind: "employer_definition",
      quantifier: "any",
      definitionId: "high-growth",
    };
    expect(
      parsedRule(definitionSpec({}, { ...rule, minMonths: 12 })),
    ).toMatchObject({
      minMonths: 12,
    });
    for (const minMonths of [0, -3, 1.5]) {
      expect(
        sourcingChecklistSpecSchema.safeParse(
          definitionSpec({}, { ...rule, minMonths }),
        ).success,
      ).toBe(false);
    }
  });

  it("reads an old six-key definition back with four null fields", () => {
    const parsed = sourcingChecklistSpecSchema.parse(definitionSpec({}));
    expect(parsed.definitions[0]?.predicate).toMatchObject({
      fundingStages: null,
      minHeadcount: null,
      maxHeadcount: null,
      raisedWithinMonths: null,
    });
  });

  it("accepts stages and headcount bounds", () => {
    const parsed = sourcingChecklistSpecSchema.parse(
      definitionSpec({
        fundingStages: ["seed", "series_a"],
        minHeadcount: 10,
        maxHeadcount: 200,
      }),
    );
    expect(parsed.definitions[0]?.predicate).toMatchObject({
      fundingStages: ["seed", "series_a"],
      minHeadcount: 10,
      maxHeadcount: 200,
    });
  });

  it("refuses empty, unknown and duplicate funding stages", () => {
    for (const fundingStages of [[], ["series_z"], ["seed", "seed"]]) {
      expect(
        sourcingChecklistSpecSchema.safeParse(definitionSpec({ fundingStages }))
          .success,
      ).toBe(false);
    }
  });

  it("refuses a headcount range whose minimum exceeds its maximum", () => {
    expect(
      sourcingChecklistSpecSchema.safeParse(
        definitionSpec({ minHeadcount: 500, maxHeadcount: 100 }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChecklistSpecSchema.safeParse(
        definitionSpec({ minHeadcount: 100, maxHeadcount: 100 }),
      ).success,
    ).toBe(true);
  });

  it("refuses a negative or fractional headcount", () => {
    for (const predicate of [{ minHeadcount: -1 }, { maxHeadcount: 1.5 }]) {
      expect(
        sourcingChecklistSpecSchema.safeParse(definitionSpec(predicate))
          .success,
      ).toBe(false);
    }
  });
});

describe("company-class raisedWithinMonths (PRO-316)", () => {
  const nineKeyPredicate = {
    fundingStages: ["series_c"],
    maxHeadcount: null,
    minHeadcount: null,
  };

  it("reads a nine-key stored predicate back with raisedWithinMonths null", () => {
    const parsed = sourcingChecklistSpecSchema.parse(
      definitionSpec(nineKeyPredicate),
    );
    expect(parsed.definitions[0]?.predicate).toMatchObject({
      fundingStages: ["series_c"],
      raisedWithinMonths: null,
    });
  });

  it.each([1, 12, 120])("keeps a window of %s months", (raisedWithinMonths) => {
    const parsed = sourcingChecklistSpecSchema.parse(
      definitionSpec({ ...nineKeyPredicate, raisedWithinMonths }),
    );
    expect(parsed.definitions[0]?.predicate.raisedWithinMonths).toBe(
      raisedWithinMonths,
    );
  });

  it.each([0, 121, -1, 1.5, "12"])(
    "refuses a window of %s",
    (raisedWithinMonths) => {
      expect(
        sourcingChecklistSpecSchema.safeParse(
          definitionSpec({ ...nineKeyPredicate, raisedWithinMonths }),
        ).success,
      ).toBe(false);
    },
  );

  it("accepts a window with no funding stages and with the ipo stage alone", () => {
    for (const fundingStages of [null, ["ipo"]]) {
      expect(
        sourcingChecklistSpecSchema.safeParse(
          definitionSpec({ fundingStages, raisedWithinMonths: 12 }),
        ).success,
      ).toBe(true);
    }
  });
});

describe("allowance unit and defaults for the new kinds (PRO-308)", () => {
  it("names the unit per kind and descends into a group", () => {
    expect(
      sourcingChecklistAllowanceUnit({
        kind: "years_of_experience",
        min: 5,
        max: null,
      }),
    ).toBe("years");
    expect(
      sourcingChecklistAllowanceUnit({
        kind: "estimated_age",
        min: 25,
        max: 35,
      }),
    ).toBe("years");
    expect(
      sourcingChecklistAllowanceUnit({
        kind: "years_since_graduation",
        min: 1,
        max: null,
      }),
    ).toBe("years");
    expect(
      sourcingChecklistAllowanceUnit({
        kind: "inferred_gender",
        value: "male",
      }),
    ).toBe("none");
    expect(
      sourcingChecklistAllowanceUnit({
        kind: "role_tenure_months",
        min: 1,
        max: null,
      }),
    ).toBe("months");
    expect(
      sourcingChecklistAllowanceUnit({
        kind: "group",
        op: "and",
        rules: [{ kind: "estimated_age", min: 25, max: null }],
      }),
    ).toBe("years");
  });

  it("defaults years of experience to 1 below a floor and 2 above a ceiling", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "years_of_experience",
        min: 5,
        max: 10,
      }),
    ).toEqual({ min: 1, max: 2 });
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "years_of_experience",
        min: null,
        max: 10,
      }),
    ).toEqual({ min: null, max: 2 });
  });

  it("defaults estimated age and graduation to 2 years on the bounds present", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "estimated_age",
        min: 25,
        max: 35,
      }),
    ).toEqual({ min: 2, max: 2 });
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "estimated_age",
        min: 25,
        max: null,
      }),
    ).toEqual({ min: 2, max: null });
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "years_since_graduation",
        min: null,
        max: 8,
      }),
    ).toEqual({ min: null, max: 2 });
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "years_since_graduation",
        min: 1,
        max: 6,
      }),
    ).toEqual({ min: 2, max: 2 });
  });

  it("gives inferred gender no default tolerance", () => {
    expect(
      sourcingChecklistDefaultAllowance({
        kind: "inferred_gender",
        value: "male",
      }),
    ).toEqual({ min: null, max: null });
  });
});

describe("Zod and JSON Schema agreement for the PRO-308 additions", () => {
  const predicateDef =
    sourcingChecklistSpecJsonSchema.$defs.checklistRulePredicate;
  const definitionDef =
    sourcingChecklistSpecJsonSchema.$defs.checklistDefinition;

  it("requires every predicate key, including the two new ones, and offers the new kinds", () => {
    expect(predicateDef.required).toEqual(
      expect.arrayContaining(["minMonths", "value"]),
    );
    expect(Object.keys(predicateDef.properties).sort()).toEqual(
      predicateDef.required.slice().sort(),
    );
    expect(predicateDef.properties.kind.enum).toEqual(
      expect.arrayContaining([
        "estimated_age",
        "years_since_graduation",
        "inferred_gender",
      ]),
    );
  });

  it("lets the value parameter be a gender or null", () => {
    expect(predicateDef.properties.value.enum).toEqual([
      ...sourcingChecklistInferredGenders,
      null,
    ]);
    expect(predicateDef.properties.value.type).toEqual(["string", "null"]);
  });

  it("requires exactly the keys the definition predicate zod schema knows", () => {
    const parsed = sourcingChecklistSpecSchema.parse(definitionSpec({}));
    const zodKeys = Object.keys(parsed.definitions[0]?.predicate ?? {}).sort();
    expect(definitionDef.properties.predicate.required.slice().sort()).toEqual(
      zodKeys,
    );
    expect(
      Object.keys(definitionDef.properties.predicate.properties).sort(),
    ).toEqual(zodKeys);
  });

  it("declares raisedWithinMonths as a nullable integer, last in the required keys", () => {
    const { properties, required } = definitionDef.properties.predicate;
    expect(properties.raisedWithinMonths).toEqual({
      type: ["integer", "null"],
    });
    expect(required.at(-1)).toBe("raisedWithinMonths");
  });

  it("enumerates the funding stages as a non-empty nullable array in anyOf", () => {
    const stages = definitionDef.properties.predicate.properties.fundingStages;
    expect(stages.anyOf[0]).toMatchObject({
      items: { enum: [...sourcingChecklistFundingStages], type: "string" },
      maxItems: sourcingChecklistFundingStages.length,
      minItems: 1,
      type: "array",
    });
    expect(stages.anyOf[1]).toEqual({ type: "null" });
  });
});

describe("evidence v4 and the reader union (PRO-308)", () => {
  const v4 = (detail: Record<string, unknown> = evidenceDetailV4Nulls) => ({
    schemaVersion: 4,
    closeness: 1,
    judgement: { state: "none" },
    requirements: [
      {
        id: "new-kind",
        status: "unverified",
        closeness: null,
        evidence: detail,
        judgement: null,
      },
    ],
  });

  it("accepts a v4 row with all eight new keys", () => {
    expect(sourcingChecklistEvidenceV4Schema.safeParse(v4()).success).toBe(
      true,
    );
    expect(sourcingChecklistEvidenceSchema.safeParse(v4()).success).toBe(true);
  });

  it("accepts populated v4 figures", () => {
    expect(
      sourcingChecklistEvidenceSchema.safeParse(
        v4({
          ...evidenceDetailV4Nulls,
          years: 7.5,
          estimatedAge: 31,
          graduationYear: 2016,
          companyHeadcount: 120,
          ageBasis: "degree_start",
          inferredGender: "female",
          companyStage: "series_b",
          stageMeasured: "while_there",
        }),
      ).success,
    ).toBe(true);
  });

  it("refuses a v4 row missing one of the new keys", () => {
    const missing = withoutKeys(evidenceDetailV4Nulls, ["estimatedAge"]);
    expect(sourcingChecklistEvidenceSchema.safeParse(v4(missing)).success).toBe(
      false,
    );
  });

  it("refuses a v3-shaped detail under schemaVersion 4", () => {
    const v3Detail = withoutKeys(evidenceDetailV4Nulls, v4OnlyDetailKeys);
    expect(
      sourcingChecklistEvidenceSchema.safeParse(v4(v3Detail)).success,
    ).toBe(false);
  });

  it("refuses an unknown age basis, gender or stage", () => {
    for (const patch of [
      { ageBasis: "birthday" },
      { inferredGender: "other" },
      { companyStage: "series_z" },
      { stageMeasured: "yesterday" },
    ]) {
      expect(
        sourcingChecklistEvidenceSchema.safeParse(
          v4({ ...evidenceDetailV4Nulls, ...patch }),
        ).success,
      ).toBe(false);
    }
  });

  it("still accepts a historical v3 row", () => {
    const v3Detail = withoutKeys(evidenceDetailV4Nulls, v4OnlyDetailKeys);
    expect(
      sourcingChecklistEvidenceSchema.safeParse({
        schemaVersion: 3,
        closeness: 1,
        judgement: { state: "complete" },
        requirements: [
          {
            id: "worked-at-ramp",
            status: "pass",
            closeness: 1,
            evidence: v3Detail,
            judgement: null,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("fits twelve fully populated requirements with the longest strings inside the byte limit", () => {
    const requirement = (index: number) => ({
      id: `${String(index).padStart(2, "0")}${"x".repeat(62)}`,
      status: "pass",
      closeness: 0.123456789012345,
      evidence: {
        employer: "e".repeat(300),
        months: 1234,
        promotions: 12,
        truncated: true,
        growthPctPerYear: -123.456789012345,
        growthMeasured: "while_there",
        definitionId: "d".repeat(64),
        years: -12.345678901234567,
        estimatedAge: 120,
        graduationYear: 2030,
        companyHeadcount: 1_000_000,
        ageBasis: "high_school",
        inferredGender: "female",
        companyStage: "series_h",
        stageMeasured: "while_there",
      },
      judgement: {
        verdict: "not_enough_evidence",
        explanation: "j".repeat(400),
      },
    });
    const evidence = {
      schemaVersion: 4,
      closeness: 0.123456789012345,
      judgement: { state: "complete" },
      requirements: Array.from({ length: 12 }, (_, index) =>
        requirement(index),
      ),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(evidence)).length;
    expect(bytes).toBeLessThanOrEqual(16_384);
    expect(sourcingChecklistEvidenceV4Schema.safeParse(evidence).success).toBe(
      true,
    );
  });
});

describe("evidence v5 and the reader union (PRO-316)", () => {
  const evidenceDetailV5Nulls = {
    ...evidenceDetailV4Nulls,
    companyRoundOn: null,
  };
  const v5 = (detail: Record<string, unknown> = evidenceDetailV5Nulls) => ({
    schemaVersion: 5,
    closeness: 1,
    judgement: { state: "none" },
    requirements: [
      {
        id: "new-kind",
        status: "unverified",
        closeness: null,
        evidence: detail,
        judgement: null,
      },
    ],
  });

  it("accepts a v5 row with all sixteen keys", () => {
    expect(Object.keys(evidenceDetailV5Nulls)).toHaveLength(16);
    expect(sourcingChecklistEvidenceV5Schema.safeParse(v5()).success).toBe(
      true,
    );
    expect(sourcingChecklistEvidenceSchema.safeParse(v5()).success).toBe(true);
  });

  it("accepts a real ISO day for companyRoundOn", () => {
    expect(
      sourcingChecklistEvidenceV5Schema.safeParse(
        v5({ ...evidenceDetailV5Nulls, companyRoundOn: "2026-03-15" }),
      ).success,
    ).toBe(true);
  });

  it("refuses a companyRoundOn that is not an ISO day", () => {
    for (const companyRoundOn of [
      "2026-02-30",
      "2026-3-5",
      "2026-03-15T00:00:00Z",
      "",
      20260315,
    ]) {
      expect(
        sourcingChecklistEvidenceV5Schema.safeParse(
          v5({ ...evidenceDetailV5Nulls, companyRoundOn }),
        ).success,
      ).toBe(false);
    }
  });

  it("refuses a v5 row missing companyRoundOn", () => {
    expect(
      sourcingChecklistEvidenceSchema.safeParse(
        v5(withoutKeys(evidenceDetailV5Nulls, ["companyRoundOn"])),
      ).success,
    ).toBe(false);
  });

  it("refuses a v4-shaped detail under schemaVersion 5 and the reverse", () => {
    expect(
      sourcingChecklistEvidenceSchema.safeParse(v5(evidenceDetailV4Nulls))
        .success,
    ).toBe(false);
    expect(
      sourcingChecklistEvidenceSchema.safeParse({
        ...v5(),
        schemaVersion: 4,
      }).success,
    ).toBe(false);
  });

  it("still accepts a historical v4 row, and the v5 schema refuses it", () => {
    const v4Row = {
      schemaVersion: 4,
      closeness: 1,
      judgement: { state: "none" },
      requirements: [
        {
          id: "new-kind",
          status: "unverified",
          closeness: null,
          evidence: evidenceDetailV4Nulls,
          judgement: null,
        },
      ],
    };
    expect(sourcingChecklistEvidenceSchema.safeParse(v4Row).success).toBe(true);
    expect(sourcingChecklistEvidenceV4Schema.safeParse(v4Row).success).toBe(
      true,
    );
    expect(sourcingChecklistEvidenceV5Schema.safeParse(v4Row).success).toBe(
      false,
    );
  });

  it("fits twelve fully populated v5 requirements inside the byte limit", () => {
    const requirement = (index: number) => ({
      id: `${String(index).padStart(2, "0")}${"x".repeat(62)}`,
      status: "pass",
      closeness: 0.123456789012345,
      evidence: {
        employer: "e".repeat(300),
        months: 1234,
        promotions: 12,
        truncated: true,
        growthPctPerYear: -123.456789012345,
        growthMeasured: "while_there",
        definitionId: "d".repeat(64),
        years: -12.345678901234567,
        estimatedAge: 120,
        graduationYear: 2030,
        companyHeadcount: 1_000_000,
        ageBasis: "high_school",
        inferredGender: "female",
        companyStage: "series_h",
        stageMeasured: "while_there",
        companyRoundOn: "2026-03-15",
      },
      judgement: {
        verdict: "not_enough_evidence",
        explanation: "j".repeat(400),
      },
    });
    const evidence = {
      schemaVersion: 5,
      closeness: 0.123456789012345,
      judgement: { state: "complete" },
      requirements: Array.from({ length: 12 }, (_, index) =>
        requirement(index),
      ),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(evidence)).length;
    expect(bytes).toBeLessThanOrEqual(16_384);
    expect(sourcingChecklistEvidenceV5Schema.safeParse(evidence).success).toBe(
      true,
    );
  });
});

describe("evidence v6 and the evaluator version (PRO-343)", () => {
  const v6 = (
    evaluatorVersion: unknown = sourcingChecklistEvaluatorVersion,
  ) => ({
    schemaVersion: 6,
    closeness: 1,
    evaluatorVersion,
    judgement: { state: "none" },
    requirements: [
      {
        id: "new-kind",
        status: "unverified",
        closeness: null,
        evidence: {
          ...evidenceDetailV4Nulls,
          companyRoundOn: null,
        },
        judgement: null,
      },
    ],
  });

  it("exports the evaluator version the database stores in evidence", () => {
    expect(sourcingChecklistEvaluatorVersion).toBe(4);
  });

  it("accepts a v6 row with a positive integer or null evaluator version", () => {
    for (const evaluatorVersion of [
      sourcingChecklistEvaluatorVersion,
      2,
      null,
    ]) {
      expect(
        sourcingChecklistEvidenceV6Schema.safeParse(v6(evaluatorVersion))
          .success,
      ).toBe(true);
      expect(
        sourcingChecklistEvidenceSchema.safeParse(v6(evaluatorVersion)).success,
      ).toBe(true);
    }
  });

  it("refuses a v6 row whose evaluator version is missing, zero or not an integer", () => {
    const missing: Record<string, unknown> = { ...v6() };
    delete missing.evaluatorVersion;
    expect(sourcingChecklistEvidenceV6Schema.safeParse(missing).success).toBe(
      false,
    );
    for (const evaluatorVersion of [0, -1, 1.5, "1"]) {
      expect(
        sourcingChecklistEvidenceV6Schema.safeParse(v6(evaluatorVersion))
          .success,
      ).toBe(false);
    }
  });

  it("refuses a v5 row under the v6 schema while the reader union still accepts it", () => {
    const v5Row = {
      schemaVersion: 5,
      closeness: 1,
      judgement: { state: "none" },
      requirements: v6().requirements,
    };
    expect(sourcingChecklistEvidenceV6Schema.safeParse(v5Row).success).toBe(
      false,
    );
    expect(sourcingChecklistEvidenceSchema.safeParse(v5Row).success).toBe(true);
  });

  it("refuses a v6 row relabelled v7, which lacks the provider fields", () => {
    expect(
      sourcingChecklistEvidenceSchema.safeParse({ ...v6(), schemaVersion: 7 })
        .success,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Checklist spec v2: query plan, string company ids, evidence v7
// ---------------------------------------------------------------------------

function v2Requirement(overrides: Record<string, unknown> = {}) {
  return {
    id: "worked-at-ramp",
    label: "Worked at Ramp",
    rule: {
      kind: "employer",
      quantifier: "any",
      companyIds: ["ramp-com"],
      values: ["Ramp"],
    },
    allowance: { min: null, max: null },
    origin: "agent",
    ...overrides,
  };
}

function v2Criterion(overrides: Record<string, unknown> = {}) {
  return {
    kind: "signal",
    signal: "title_match",
    text: null,
    weight: "medium",
    values: ["SDR"],
    companyIds: null,
    min: null,
    max: null,
    ...overrides,
  };
}

function v2Definition(predicate: Record<string, unknown> = {}) {
  return {
    id: "growth-startups",
    name: "Growth startups",
    kind: "company_class",
    predicate: {
      foundedAfter: 2015,
      minTotalRaisedUsd: 10_000_000,
      fundingStages: ["series_a", "series_b"],
      minHeadcount: 20,
      maxHeadcount: 500,
      raisedWithinMonths: 24,
      ...predicate,
    },
  };
}

function v2Spec(overrides: Record<string, unknown> = {}) {
  return {
    kind: "checklist",
    schemaVersion: 2,
    queryPlan: {
      schemaVersion: 1,
      variants: [
        { query: "SDRs in New York at fintech startups", numResults: 25 },
        { query: "sales development reps in NYC", numResults: 10 },
      ],
    },
    ranking: [v2Criterion()],
    requirements: [
      v2Requirement(),
      v2Requirement({
        id: "role-tenure",
        label: "12-24 months in current role",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
    ],
    definitions: [],
    notes: { assumptions: [], answers: [] },
    ...overrides,
  };
}

const queryPlanOf = (
  variants: readonly { numResults: number; query: string }[],
) => ({ schemaVersion: 1, variants });
const variantOf = (query: string, numResults = 10) => ({ query, numResults });

describe("sourcingChecklistSpecV2Schema", () => {
  it("accepts a spec with a query plan, string company ids and string-id preferences", () => {
    const spec = v2Spec({
      ranking: [
        v2Criterion(),
        v2Criterion({
          signal: "company_set",
          values: ["Ramp"],
          companyIds: ["ramp-com"],
          weight: "high",
        }),
      ],
    });
    const result = sourcingChecklistSpecV2Schema.safeParse(spec);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data).toEqual(spec);
  });

  it("is reached through the public union and detected by its own guard only", () => {
    const parsed = sourcingSearchSpecSchema.parse(v2Spec());
    expect(isSourcingChecklistV2Spec(parsed)).toBe(true);
    expect(isSourcingChecklistSpec(parsed)).toBe(false);
    expect(isSourcingCrustSearchSpec(parsed)).toBe(false);
    expect(sourcingCrustSearchSpecSchema.safeParse(v2Spec()).success).toBe(
      false,
    );
  });

  it("parses a stored v1 checklist spec and a legacy spec through the union unchanged", () => {
    const v1 = sdrChecklistSpec();
    const parsedV1 = sourcingSearchSpecSchema.parse(v1);
    expect(parsedV1).toEqual(sourcingChecklistSpecSchema.parse(v1));
    expect(isSourcingChecklistSpec(parsedV1)).toBe(true);
    expect(isSourcingChecklistV2Spec(parsedV1)).toBe(false);
    expect(isSourcingCrustSearchSpec(parsedV1)).toBe(true);
    expect(sourcingCrustSearchSpecSchema.parse(v1)).toEqual(parsedV1);

    const legacy = {
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Account Executive"],
        },
      ],
      ranking: [],
      sort: "stable",
    };
    const parsedLegacy = sourcingSearchSpecSchema.parse(legacy);
    expect(parsedLegacy).toEqual(legacy);
    expect(isSourcingChecklistSpec(parsedLegacy)).toBe(false);
    expect(isSourcingChecklistV2Spec(parsedLegacy)).toBe(false);
    expect(isSourcingCrustSearchSpec(parsedLegacy)).toBe(true);
  });

  it("keeps v1 refusing a v2 spec, and v2 refusing a v1 spec", () => {
    expect(sourcingChecklistSpecSchema.safeParse(v2Spec()).success).toBe(false);
    expect(
      sourcingChecklistSpecV2Schema.safeParse(sdrChecklistSpec()).success,
    ).toBe(false);
  });

  it("refuses the pool filters and sort that v2 dropped", () => {
    const { filters } = sdrChecklistSpec();
    expect(
      sourcingChecklistSpecV2Schema.safeParse({ ...v2Spec(), filters }).success,
    ).toBe(false);
    expect(
      sourcingChecklistSpecV2Schema.safeParse({ ...v2Spec(), sort: "stable" })
        .success,
    ).toBe(false);
    const withoutPlan: Record<string, unknown> = v2Spec();
    delete withoutPlan.queryPlan;
    expect(sourcingChecklistSpecV2Schema.safeParse(withoutPlan).success).toBe(
      false,
    );
  });

  it("takes company ids as strings of one to 64 characters", () => {
    const employer = (companyIds: unknown[]) =>
      v2Spec({
        requirements: [
          v2Requirement({
            rule: {
              kind: "employer",
              quantifier: "any",
              companyIds,
              values: companyIds.map(() => "Ramp"),
            },
          }),
        ],
      });
    const parse = (companyIds: unknown[]) =>
      sourcingChecklistSpecV2Schema.safeParse(employer(companyIds)).success;
    expect(parse(["a"])).toBe(true);
    expect(parse(["a".repeat(64)])).toBe(true);
    expect(parse([""])).toBe(false);
    expect(parse(["a".repeat(65)])).toBe(false);
    expect(parse([4242])).toBe(false);
    expect(parse(["ramp", "ramp"])).toBe(false);
  });

  it("refuses an employer rule whose ids and names differ in length", () => {
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          requirements: [
            v2Requirement({
              rule: {
                kind: "employer",
                quantifier: "any",
                companyIds: ["a", "b"],
                values: ["Ramp"],
              },
            }),
          ],
        }),
      ).success,
    ).toBe(false);
  });

  it("takes string ids in named_company_experience and company_set preferences", () => {
    const criterion = (companyIds: unknown) =>
      v2Criterion({
        signal: "named_company_experience",
        values: ["Ramp"],
        companyIds,
      });
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ ranking: [criterion(["ramp-com"])] }),
      ).success,
    ).toBe(true);
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ ranking: [criterion([4242])] }),
      ).success,
    ).toBe(false);
  });

  it("drops employer_growth from the ranking signals", () => {
    expect([...sourcingChecklistV2Signals]).toEqual(
      sourcingSearchSignals.filter((signal) => signal !== "employer_growth"),
    );
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          ranking: [v2Criterion({ signal: "employer_growth", values: null })],
        }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          ranking: [
            v2Criterion({
              signal: "current_company_tenure_sweet_spot",
              values: null,
            }),
          ],
        }),
      ).success,
    ).toBe(true);
  });

  it("applies the same ranking rules as v1: a signal needs a signal, a duplicate signal is refused", () => {
    const parse = (ranking: unknown[]) =>
      sourcingChecklistSpecV2Schema.safeParse(v2Spec({ ranking })).success;
    expect(parse([v2Criterion({ signal: null })])).toBe(false);
    expect(parse([v2Criterion(), v2Criterion()])).toBe(false);
    expect(
      parse([
        v2Criterion({
          kind: "judgement",
          signal: null,
          text: "Has built developer tools",
          values: null,
        }),
      ]),
    ).toBe(true);
    expect(
      parse([
        v2Criterion({ signal: "tenure_stability", values: ["not allowed"] }),
      ]),
    ).toBe(false);
  });

  it("keeps the duplicate-id, definition and judgement-count refinements", () => {
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ requirements: [v2Requirement(), v2Requirement()] }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          definitions: [v2Definition(), v2Definition()],
        }),
      ).success,
    ).toBe(false);
    const definitionRequirement = (
      allowance: unknown = { min: 10, max: null },
    ) =>
      v2Requirement({
        id: "growth-employer",
        rule: {
          kind: "employer_definition",
          quantifier: "any",
          definitionId: "growth-startups",
          minMonths: null,
        },
        allowance,
      });
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ requirements: [definitionRequirement()] }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          definitions: [v2Definition()],
          requirements: [definitionRequirement()],
        }),
      ).success,
    ).toBe(true);
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          definitions: [v2Definition()],
          requirements: [definitionRequirement({ min: 10, max: 5 })],
        }),
      ).success,
    ).toBe(false);

    const judgement = (index: number) =>
      v2Requirement({
        id: `judgement-${String(index)}`,
        rule: { kind: "judgement", text: `Question ${String(index)}?` },
      });
    const many = (count: number) =>
      v2Spec({
        requirements: Array.from({ length: count }, (_, index) =>
          judgement(index),
        ),
        ranking: [],
      });
    expect(sourcingChecklistSpecV2Schema.safeParse(many(12)).success).toBe(
      true,
    );
    const rankedJudgement = v2Criterion({
      kind: "judgement",
      signal: null,
      text: "Another question?",
      values: null,
    });
    expect(
      sourcingChecklistSpecV2Schema.safeParse({
        ...many(12),
        ranking: [rankedJudgement],
      }).success,
    ).toBe(false);
  });

  it("keeps the age and gender rule kinds, which only the query-plan guard polices", () => {
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({
          requirements: [
            v2Requirement({
              id: "age",
              rule: { kind: "estimated_age", min: null, max: 30 },
            }),
            v2Requirement({
              id: "gender",
              rule: { kind: "inferred_gender", value: "female" },
            }),
          ],
        }),
      ).success,
    ).toBe(true);
  });

  describe("definition predicate", () => {
    const parse = (predicate: Record<string, unknown>) =>
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ definitions: [v2Definition(predicate)] }),
      ).success;

    it("keeps stage, size, raise and founding conditions, each nullable", () => {
      expect(parse({})).toBe(true);
      expect(
        parse({
          foundedAfter: null,
          fundingStages: null,
          minHeadcount: null,
          maxHeadcount: null,
          raisedWithinMonths: null,
        }),
      ).toBe(true);
    });

    it("drops notAcquired, notPublic, headcount growth and measured", () => {
      for (const dropped of [
        { notAcquired: true },
        { notPublic: true },
        { minHeadcountGrowthPctPerYear: 20 },
        { measured: "today" },
      ]) {
        expect(parse(dropped), JSON.stringify(dropped)).toBe(false);
      }
    });

    it("keeps the stage, headcount and window rules", () => {
      expect(parse({ fundingStages: [] })).toBe(false);
      expect(parse({ fundingStages: ["series_a", "series_a"] })).toBe(false);
      expect(parse({ fundingStages: ["series_z"] })).toBe(false);
      expect(parse({ minHeadcount: 600, maxHeadcount: 500 })).toBe(false);
      expect(parse({ raisedWithinMonths: 0 })).toBe(false);
      expect(parse({ raisedWithinMonths: 121 })).toBe(false);
    });

    it("requires every predicate key: nothing is defaulted", () => {
      const definition = v2Definition();
      for (const key of Object.keys(definition.predicate)) {
        const predicate: Record<string, unknown> = {
          ...definition.predicate,
        };
        delete predicate[key];
        expect(
          sourcingChecklistSpecV2Schema.safeParse(
            v2Spec({ definitions: [{ ...definition, predicate }] }),
          ).success,
          key,
        ).toBe(false);
      }
    });
  });

  it("lists judgement criteria for v2 exactly as for v1", () => {
    expect(
      sourcingChecklistJudgementCriteria(
        sourcingChecklistSpecV2Schema.parse(
          v2Spec({
            requirements: [
              v2Requirement({
                id: "payments",
                rule: { kind: "judgement", text: "Worked on payments?" },
              }),
            ],
            ranking: [
              v2Criterion({
                kind: "judgement",
                signal: null,
                text: "Built developer tools",
                values: null,
                weight: "low",
              }),
            ],
          }),
        ),
      ),
    ).toEqual([
      {
        key: "requirement|Worked on payments?",
        role: "requirement",
        text: "Worked on payments?",
        weight: null,
      },
      {
        key: "judgement|Built developer tools",
        role: "preference",
        text: "Built developer tools",
        weight: "low",
      },
    ]);
  });
});

describe("checklist v2 predicates as the model emits them", () => {
  const padding = {
    quantifier: null,
    definitionId: null,
    companyIds: null,
    values: null,
    scope: null,
    min: null,
    max: null,
    text: null,
    minMonths: null,
    value: null,
  };
  const padded = (rule: Record<string, unknown>) => ({ ...padding, ...rule });
  const parseRule = (rule: Record<string, unknown>) =>
    sourcingChecklistSpecV2Schema.safeParse(
      v2Spec({ requirements: [v2Requirement({ rule })] }),
    );

  it.each([
    [
      "employer",
      { kind: "employer", quantifier: "any", companyIds: ["a"], values: ["A"] },
    ],
    ["role_tenure_months", { kind: "role_tenure_months", min: 12, max: null }],
    ["title_held", { kind: "title_held", values: ["SDR"], scope: "any" }],
    ["school", { kind: "school", values: ["MIT"] }],
    ["inferred_gender", { kind: "inferred_gender", value: "male" }],
    ["judgement", { kind: "judgement", text: "Has led a team?" }],
  ])(
    "reads a null-padded %s predicate as the shape it stores",
    (_kind, rule) => {
      const result = parseRule(padded(rule));
      expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
      expect(result.data?.requirements[0]?.rule).toEqual(rule);
    },
  );

  it("keeps a null minMonths on a padded employer_definition predicate", () => {
    const result = sourcingChecklistSpecV2Schema.safeParse(
      v2Spec({
        definitions: [v2Definition()],
        requirements: [
          v2Requirement({
            rule: padded({
              kind: "employer_definition",
              quantifier: "past",
              definitionId: "growth-startups",
            }),
          }),
        ],
      }),
    );
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data?.requirements[0]?.rule).toEqual({
      kind: "employer_definition",
      quantifier: "past",
      definitionId: "growth-startups",
      minMonths: null,
    });
  });

  it("keeps a null the kind uses, and refuses a non-null key the kind does not use", () => {
    expect(
      parseRule(padded({ kind: "role_tenure_months", min: null, max: null }))
        .success,
    ).toBe(false);
    expect(
      parseRule(padded({ kind: "school", values: ["MIT"], scope: "current" }))
        .success,
    ).toBe(false);
    expect(
      parseRule(
        padded({
          kind: "employer",
          quantifier: "any",
          companyIds: ["a"],
          values: ["A"],
          definitionId: "growth-startups",
        }),
      ).success,
    ).toBe(false);
  });

  it("pads nested predicates and leaves group rules alone", () => {
    const result = parseRule({
      kind: "group",
      op: "or",
      rules: [
        padded({ kind: "school", values: ["MIT"] }),
        padded({ kind: "title_held", values: ["SDR"], scope: "current" }),
      ],
    });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data?.requirements[0]?.rule).toEqual({
      kind: "group",
      op: "or",
      rules: [
        { kind: "school", values: ["MIT"] },
        { kind: "title_held", values: ["SDR"], scope: "current" },
      ],
    });
  });

  it("is only v2: the v1 rule schema still refuses a null-padded predicate", () => {
    expect(
      sourcingChecklistSpecSchema.safeParse({
        ...sdrChecklistSpec(),
        requirements: [
          {
            ...baseRequirement(),
            rule: padded({ kind: "school", values: ["MIT"] }),
          },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("query plan", () => {
  const variants = (count: number, numResults = 10) =>
    Array.from({ length: count }, (_, index) =>
      variantOf(`Query variant ${String(index)}`, numResults),
    );

  it("takes one to twenty-five variants", () => {
    expect(sourcingQueryPlanMaximumVariants).toBe(25);
    expect(
      sourcingQueryPlanSchema.safeParse(queryPlanOf(variants(1))).success,
    ).toBe(true);
    expect(
      sourcingQueryPlanSchema.safeParse(queryPlanOf(variants(25))).success,
    ).toBe(true);
    expect(sourcingQueryPlanSchema.safeParse(queryPlanOf([])).success).toBe(
      false,
    );
    expect(
      sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ queryPlan: queryPlanOf(variants(26)) }),
      ).success,
    ).toBe(false);
  });

  it("takes one to a hundred results per variant", () => {
    const parse = (numResults: unknown) =>
      sourcingQueryPlanSchema.safeParse(
        queryPlanOf([variantOf("SDRs in New York", numResults as number)]),
      ).success;
    expect(parse(1)).toBe(true);
    expect(parse(100)).toBe(true);
    expect(parse(0)).toBe(false);
    expect(parse(101)).toBe(false);
    expect(parse(10.5)).toBe(false);
    expect(parse("10")).toBe(false);
  });

  it("trims each query and bounds it to 500 characters without control characters", () => {
    const parse = (query: string) =>
      sourcingQueryPlanSchema.safeParse(queryPlanOf([variantOf(query)]));
    expect(parse("  SDRs in New York  ").data?.variants[0]?.query).toBe(
      "SDRs in New York",
    );
    expect(parse("q".repeat(500)).success).toBe(true);
    expect(parse("q".repeat(501)).success).toBe(false);
    expect(parse("   ").success).toBe(false);
    expect(parse("SDRs\nin New York").success).toBe(false);
    expect(parse("SDRs\u0000in New York").success).toBe(false);
  });

  it("refuses an unknown key and a schema version other than 1", () => {
    expect(
      sourcingQueryPlanSchema.safeParse({
        ...queryPlanOf(variants(1)),
        extra: true,
      }).success,
    ).toBe(false);
    expect(
      sourcingQueryPlanSchema.safeParse({
        ...queryPlanOf(variants(1)),
        schemaVersion: 2,
      }).success,
    ).toBe(false);
  });

  describe("projected cost", () => {
    it("prices twenty-five variants of a hundred results at 2,425,000 micro-USD", () => {
      expect(
        sourcingQueryPlanProjectedCostMicroUsd(queryPlanOf(variants(25, 100))),
      ).toBe(2_425_000);
    });

    it("charges the base price up to ten results and a thousandth of a dollar for each more", () => {
      const cost = (numResults: number) =>
        sourcingQueryPlanProjectedCostMicroUsd({
          variants: [variantOf("q", numResults)],
        });
      expect(cost(1)).toBe(7_000);
      expect(cost(10)).toBe(7_000);
      expect(cost(11)).toBe(8_000);
      expect(cost(100)).toBe(97_000);
    });

    it("sums over variants and is zero for none", () => {
      expect(
        sourcingQueryPlanProjectedCostMicroUsd({
          variants: [variantOf("a", 10), variantOf("b", 20), variantOf("c", 5)],
        }),
      ).toBe(7_000 + 17_000 + 7_000);
      expect(sourcingQueryPlanProjectedCostMicroUsd({ variants: [] })).toBe(0);
    });
  });
});

describe("queryPlanMentionsProtectedAttribute", () => {
  const mentions = (...queries: string[]) =>
    queryPlanMentionsProtectedAttribute({
      variants: queries.map((query) => ({ query })),
    });

  it.each([
    "SDRs under 28 in New York",
    "sales reps over 40 in Chicago",
    "account executives aged 35 in Austin",
    "engineers below the age of 30",
    "founders 25-35 years old",
    "a 29 year old sales rep",
    "a 30yo designer",
    "people born in 1995",
    "young sales professionals",
    "younger candidates for an SDR role",
    "senior engineers in their 30s",
    "SDRs in their twenties",
    "older workers in logistics",
    "women in sales",
    "female founders in fintech",
    "male account executives",
    "men's apparel retail managers",
    "WOMEN in sales",
    "Women’s health product managers",
    "millennial recruiters",
    "twenty-something SDRs in Austin",
    "gen z account executives",
    "Gen Alpha content creators",
    "a 35 years of age product lead",
    "managers close to retirement",
    "non-binary designers",
    "digital natives in sales",
    "girls who code alumni",
    "not too old for a startup",
    "too young to lead a team",
    "an old sales rep",
    "AEs who are older than 45",
    "SDRs over 50",
    "50+ year olds in sales",
    "junior in age but senior in title",
    "people at retirement age",
  ])("flags %s", (query) => {
    expect(mentions(query)).toBe(true);
  });

  it.each([
    "SDRs with 1 to 3 years of experience in New York",
    "account executives with 5+ years of experience",
    "over 10 years of experience in enterprise sales",
    "under 50 employees fintech startups",
    "companies with over 200 people in Berlin",
    "startups under 20 million in funding",
    "recently funded series A fintech companies",
    "head of management consulting in Boston",
    "mentors and managers in operations",
    "team leads who manage engineers",
    "software engineers at companies founded in 2019",
    "customer success managers in 2024",
    "1990s hardware engineers",
    "1 to 3 years of experience in sales",
    "SDRs with 2-4 years of experience",
    "3 years of experience as an AE",
    "AEs with 10+ yrs in enterprise software",
    "companies with 25 years of history",
    "general counsel at generic software firms",
    "senior account executives",
    "junior developers in Berlin",
    "junior SDRs with 1 to 3 years of experience",
    "senior and staff engineers",
    "Old Navy store managers",
    "gold standard retail managers",
    "50+ employees fintech startups",
  ])("does not flag %s", (query) => {
    expect(mentions(query)).toBe(false);
  });

  it("flags a plan when any one variant mentions an attribute, and clears one that has none", () => {
    expect(
      mentions("SDRs in New York", "SDRs under 28 in New York", "BDRs in NYC"),
    ).toBe(true);
    expect(mentions("SDRs in New York", "BDRs in NYC")).toBe(false);
    expect(mentions()).toBe(false);
  });

  it("is case-insensitive and normalizes Unicode before matching", () => {
    expect(mentions("YOUNG SDRs")).toBe(true);
    expect(mentions("Fémale founders")).toBe(false);
    expect(mentions("FEMALE founders")).toBe(true);
  });
});

describe("sourcingChecklistV2ProtectedAttributeFindings", () => {
  const findingsOf = (overrides: Record<string, unknown>) =>
    sourcingChecklistV2ProtectedAttributeFindings(
      sourcingChecklistSpecV2Schema.parse(v2Spec(overrides)),
    );

  it("finds nothing in a spec that decides no age or gender", () => {
    expect(findingsOf({})).toEqual([]);
  });

  it.each([
    ["inferred_gender", { kind: "inferred_gender", value: "female" }],
    ["estimated_age", { kind: "estimated_age", min: null, max: 30 }],
  ])(
    "refuses a %s predicate on a requirement the agent did not get from the Member",
    (_kind, rule) => {
      for (const origin of ["agent", "assumed", "chosen"]) {
        expect(
          findingsOf({
            requirements: [v2Requirement({ origin, rule })],
          }),
        ).toEqual([
          { path: "requirements[0].rule", reason: "protected_predicate" },
        ]);
      }
    },
  );

  it("leaves the Member's own explicit rule alone", () => {
    expect(
      findingsOf({
        requirements: [
          v2Requirement({
            origin: "member",
            rule: { kind: "estimated_age", min: null, max: 30 },
          }),
          v2Requirement({
            id: "women-led",
            origin: "member",
            rule: { kind: "judgement", text: "Is a woman-led company?" },
          }),
        ],
      }),
    ).toEqual([]);
  });

  it("screens the text of a judgement requirement and of a preference", () => {
    expect(
      findingsOf({
        ranking: [
          v2Criterion({
            kind: "judgement",
            signal: null,
            text: "Is a young founder",
            values: null,
          }),
          v2Criterion(),
        ],
        requirements: [
          v2Requirement({
            id: "payments",
            rule: { kind: "judgement", text: "Worked on payments?" },
          }),
          v2Requirement({
            id: "female-led",
            rule: { kind: "judgement", text: "Is a female founder" },
          }),
        ],
      }),
    ).toEqual([
      { path: "requirements[1].rule.text", reason: "protected_text" },
      { path: "ranking[0].text", reason: "protected_text" },
    ]);
  });

  it("does not take years of experience in judgement text for an age", () => {
    expect(
      findingsOf({
        requirements: [
          v2Requirement({
            id: "experience",
            rule: {
              kind: "judgement",
              text: "Has 1 to 3 years of experience selling software?",
            },
          }),
        ],
      }),
    ).toEqual([]);
  });
});

describe("evidence v7 (search-provider evidence)", () => {
  const detail = {
    employer: "Ramp",
    months: null,
    promotions: null,
    truncated: null,
    growthPctPerYear: null,
    growthMeasured: null,
    definitionId: null,
    years: null,
    estimatedAge: null,
    graduationYear: null,
    companyHeadcount: null,
    ageBasis: null,
    inferredGender: null,
    companyStage: null,
    stageMeasured: null,
    companyRoundOn: null,
  };
  const v7 = (overrides: Record<string, unknown> = {}) => ({
    schemaVersion: 7,
    closeness: 0.75,
    evaluatorVersion: 2,
    provider: "exa",
    profileSchemaVersion: 5,
    judgement: { state: "complete" },
    requirements: [
      {
        id: "worked-at-ramp",
        status: "pass",
        closeness: 1,
        evidence: detail,
        judgement: null,
      },
    ],
    ...overrides,
  });

  it("round-trips for every provider and profile schema version", () => {
    expect([...sourcingChecklistEvidenceProviders]).toEqual([
      "crust",
      "exa",
      "import",
    ]);
    for (const provider of sourcingChecklistEvidenceProviders) {
      for (const profileSchemaVersion of [1, 2, 3, 4, 5]) {
        const row = v7({ provider, profileSchemaVersion });
        expect(sourcingChecklistEvidenceV7Schema.parse(row)).toEqual(row);
        expect(sourcingChecklistEvidenceSchema.parse(row)).toEqual(row);
      }
    }
  });

  it("refuses a v7 row without a provider or a profile schema version", () => {
    for (const key of ["provider", "profileSchemaVersion"]) {
      const row: Record<string, unknown> = v7();
      delete row[key];
      expect(
        sourcingChecklistEvidenceV7Schema.safeParse(row).success,
        key,
      ).toBe(false);
      expect(sourcingChecklistEvidenceSchema.safeParse(row).success, key).toBe(
        false,
      );
    }
  });

  it("refuses an unknown provider and a profile schema version outside 1 to 5", () => {
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(v7({ provider: "bing" }))
        .success,
    ).toBe(false);
    for (const profileSchemaVersion of [0, 6, 1.5, "3"]) {
      expect(
        sourcingChecklistEvidenceV7Schema.safeParse(
          v7({ profileSchemaVersion }),
        ).success,
        String(profileSchemaVersion),
      ).toBe(false);
    }
  });

  it("keeps the v6 fields' rules", () => {
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(v7({ evaluatorVersion: 0 }))
        .success,
    ).toBe(false);
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(
        v7({ evaluatorVersion: null }),
      ).success,
    ).toBe(true);
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(v7({ extra: true })).success,
    ).toBe(false);
  });

  it("keeps v6 readable and writes v7 under evaluator version 4", () => {
    expect(sourcingChecklistEvaluatorVersion).toBe(4);
    const v6Row = {
      schemaVersion: 6,
      closeness: 1,
      evaluatorVersion: 1,
      judgement: { state: "none" },
      requirements: [],
    };
    expect(sourcingChecklistEvidenceV6Schema.parse(v6Row)).toEqual(v6Row);
    expect(sourcingChecklistEvidenceSchema.parse(v6Row)).toEqual(v6Row);
    expect(sourcingChecklistEvidenceV6Schema.safeParse(v7()).success).toBe(
      false,
    );
  });

  it("refuses schema version 8", () => {
    expect(
      sourcingChecklistEvidenceSchema.safeParse(v7({ schemaVersion: 8 }))
        .success,
    ).toBe(false);
  });
});

describe("Zod and JSON Schema agreement (checklist v2)", () => {
  const defs = sourcingChecklistSpecV2JsonSchema.$defs;

  it("is strict, frozen, and leaves the v1 schema alone", () => {
    expect(strictJsonSchemaProblems(sourcingChecklistSpecV2JsonSchema)).toEqual(
      [],
    );
    expect(Object.isFrozen(sourcingChecklistSpecV2JsonSchema)).toBe(true);
    expect(JSON.stringify(sourcingChecklistSpecJsonSchema)).not.toContain(
      "queryPlan",
    );
    expect(sourcingChecklistSpecJsonSchema.properties.schemaVersion.const).toBe(
      1,
    );
  });

  it("declares exactly the keys a v2 spec carries, all required", () => {
    expect(propertyKeys(sourcingChecklistSpecV2JsonSchema)).toEqual(
      Object.keys(v2Spec()).sort(),
    );
    expect(sourcingChecklistSpecV2JsonSchema.properties.schemaVersion).toEqual({
      const: 2,
      type: "integer",
    });
    expect(sourcingChecklistSpecV2JsonSchema.properties.kind.const).toBe(
      "checklist",
    );
  });

  it("carries no pool filters, derived filters or sort", () => {
    const text = JSON.stringify(sourcingChecklistSpecV2JsonSchema);
    for (const gone of [
      "filters",
      "checklistFilter",
      "derived",
      "sort",
      "radiusKm",
    ]) {
      expect(text, gone).not.toContain(`"${gone}"`);
    }
  });

  it("pairs the query plan's bounds with the zod schema", () => {
    const plan = defs.queryPlan;
    expect(propertyKeys(plan)).toEqual(["schemaVersion", "variants"]);
    expect(plan.properties.schemaVersion).toEqual({
      const: 1,
      type: "integer",
    });
    expect(plan.properties.variants).toMatchObject({
      maxItems: 25,
      minItems: 1,
    });
    expect(plan.properties.variants.items.properties).toEqual({
      numResults: { maximum: 100, minimum: 1, type: "integer" },
      query: { maxLength: 500, minLength: 1, type: "string" },
    });
  });

  it("takes string company ids in the predicate and the ranking criterion", () => {
    for (const properties of [
      defs.checklistRulePredicate.properties,
      defs.checklistRankingCriterion.properties,
    ]) {
      expect(properties.companyIds.anyOf[0]).toEqual({
        items: { maxLength: 64, minLength: 1, type: "string" },
        maxItems: 50,
        minItems: 1,
        type: "array",
      });
    }
  });

  it("lists exactly the v2 signals, plus null, and the closed rule kinds", () => {
    expect(defs.checklistRankingCriterion.properties.signal.enum).toEqual([
      ...sourcingChecklistV2Signals,
      null,
    ]);
    expect(defs.checklistRankingCriterion.properties.signal.enum).not.toContain(
      "employer_growth",
    );
    expect(defs.checklistRulePredicate.properties.kind.enum).toEqual(
      [...sourcingChecklistRuleKinds].filter((kind) => kind !== "group"),
    );
  });

  it("declares the v2 definition predicate's keys and the latest-round note", () => {
    const predicate = defs.checklistDefinition.properties.predicate;
    expect(propertyKeys(predicate)).toEqual(
      Object.keys(v2Definition().predicate).sort(),
    );
    expect(predicate.properties.fundingStages.description).toContain(
      "latest funding round",
    );
    expect(predicate.properties.fundingStages.anyOf[0].items.enum).toEqual([
      ...sourcingChecklistFundingStages,
    ]);
  });

  it("shares the rule tree, group and requirement definitions with v1", () => {
    for (const shared of [
      "checklistRule",
      "checklistRuleGroup",
      "checklistRequirement",
    ] as const) {
      expect(defs[shared]).toBe(sourcingChecklistSpecJsonSchema.$defs[shared]);
    }
  });
});

describe("the v2-only person_country rule", () => {
  const requirementWith = (rule: Record<string, unknown>) =>
    v2Requirement({ id: "in-country", label: "Located in the US", rule });
  const personCountry = { countryCodes: ["US"], kind: "person_country" };

  it("is accepted by a v2 spec, alone or inside a group", () => {
    for (const rule of [
      personCountry,
      { kind: "group", op: "not", rules: [personCountry] },
    ]) {
      const result = sourcingChecklistSpecV2Schema.safeParse(
        v2Spec({ requirements: [requirementWith(rule)] }),
      );
      expect(result.success, JSON.stringify(rule)).toBe(true);
    }
  });

  it("refuses lowercase, empty, repeated and extra country fields", () => {
    for (const rule of [
      { countryCodes: ["us"], kind: "person_country" },
      { countryCodes: [], kind: "person_country" },
      { countryCodes: ["US", "US"], kind: "person_country" },
      { countryCodes: ["USA"], kind: "person_country" },
      { countryCodes: ["US"], kind: "person_country", min: 1 },
    ]) {
      expect(
        sourcingChecklistSpecV2Schema.safeParse(
          v2Spec({ requirements: [requirementWith(rule)] }),
        ).success,
        JSON.stringify(rule),
      ).toBe(false);
    }
  });

  it("is refused by a checklist v1 spec", () => {
    const v1 = sourcingChecklistSpecSchema.safeParse({
      definitions: [],
      filters: [],
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      ranking: [],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "in-country",
          label: "Located in the US",
          origin: "agent",
          rule: personCountry,
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    });
    expect(v1.success).toBe(false);
  });

  it("stays out of the model-facing rule kinds and both hand-written JSON schemas", () => {
    expect(sourcingChecklistRuleKindsV2Only).toEqual(["person_country"]);
    expect(sourcingChecklistRuleKinds).not.toContain("person_country");
    for (const schema of [
      sourcingChecklistSpecJsonSchema,
      sourcingChecklistSpecV2JsonSchema,
    ]) {
      expect(
        schema.$defs.checklistRulePredicate.properties.kind.enum,
      ).not.toContain("person_country");
    }
  });

  it("has no allowance and no bound", () => {
    const rule = sourcingChecklistSpecV2Schema.parse(
      v2Spec({ requirements: [requirementWith(personCountry)] }),
    ).requirements[0]!.rule;
    expect(sourcingChecklistAllowanceUnit(rule)).toBe("none");
    expect(sourcingChecklistDefaultAllowance(rule)).toEqual({
      max: null,
      min: null,
    });
  });
});

describe("the largest query plan and the default run cap", () => {
  it("projects no more than a run is allowed to spend on its variants", () => {
    const largest = {
      variants: Array.from(
        { length: sourcingQueryPlanMaximumVariants },
        () => ({
          numResults: sourcingQueryPlanMaximumResultsPerVariant,
        }),
      ),
    };
    expect(sourcingQueryPlanProjectedCostMicroUsd(largest)).toBeLessThanOrEqual(
      sourcingRunDefaultCostCapMicroUsd,
    );
  });
});
