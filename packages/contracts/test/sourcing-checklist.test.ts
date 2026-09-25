import { describe, expect, it } from "vitest";

import {
  isSourcingChecklistSpec,
  sourcingChecklistDefaultAllowance,
  sourcingChecklistPoolFieldKeys,
  sourcingChecklistRuleDepth,
  sourcingChecklistSpecJsonSchema,
  sourcingChecklistSpecSchema,
  sourcingSearchSignals,
  sourcingSearchSorts,
  sourcingSearchSpecSchema,
  type SourcingChecklistRequirement,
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

  it("refuses a judgement ranking preference in S1", () => {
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
    expect(result.success).toBe(false);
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
