import { describe, expect, it } from "vitest";

import {
  estimateChecklistToolJsonSchema,
  isSourcingChecklistSpec,
  sourcingChecklistAllowanceUnit,
  sourcingChecklistDefaultAllowance,
  sourcingChecklistEvaluatorVersion,
  sourcingChecklistEvidenceSchema,
  sourcingChecklistEvidenceV4Schema,
  sourcingChecklistEvidenceV5Schema,
  sourcingChecklistEvidenceV6Schema,
  sourcingChecklistFundingStages,
  sourcingChecklistInferredGenders,
  sourcingChecklistDerivedPoolFieldKeys,
  sourcingChecklistJudgementCriteria,
  sourcingChecklistPoolFieldKeys,
  sourcingChecklistRuleDepth,
  sourcingChecklistRuleKinds,
  sourcingChecklistSpecJsonSchema,
  sourcingChecklistSpecSchema,
  sourcingSearchSignals,
  sourcingSearchSorts,
  sourcingSearchSpecSchema,
  type SourcingChecklistRequirement,
  type SourcingChecklistSpec,
} from "../src/index.js";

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
    expect(sourcingChecklistEvaluatorVersion).toBe(1);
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

  it("refuses schemaVersion 7", () => {
    expect(
      sourcingChecklistEvidenceSchema.safeParse({ ...v6(), schemaVersion: 7 })
        .success,
    ).toBe(false);
  });
});
