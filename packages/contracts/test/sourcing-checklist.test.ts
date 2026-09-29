import { describe, expect, it } from "vitest";

import {
  estimateChecklistToolJsonSchema,
  isSourcingChecklistSpec,
  sourcingChecklistDefaultAllowance,
  sourcingChecklistEvidenceSchema,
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

  // S6 (PRO-305) lifts S1's own ban on a judgement ranking preference.
  it("accepts a judgement ranking preference", () => {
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
    ] as never;
    const result = sourcingChecklistSpecSchema.safeParse(spec);
    expect(result.success).toBe(true);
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

  it("refuses a derived filter on any field but current_role_tenure_months", () => {
    const spec = sdrChecklistSpec();
    spec.filters = [
      ...spec.filters,
      {
        companyIds: null,
        derived: { fromRequirementIds: ["role-tenure"] },
        field: "years_of_experience",
        max: 10,
        min: null,
        mode: "include",
        radiusKm: null,
        values: null,
      } as unknown as (typeof spec.filters)[number],
    ];
    expect(sourcingChecklistSpecSchema.safeParse(spec).success).toBe(false);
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
