import { describe, expect, it } from "vitest";

import {
  sourcingChecklistEvidenceV7Schema,
  sourcingSearchSpecSchema,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";
import type { CompanyFactsView } from "../src/sourcing-company-facts.ts";
import { compileSourcingSearch } from "../src/sourcing-search-compiler.ts";

// PRO-308 (T1): the three new predicate kinds are contracts only and read as
// unverified until the tickets that compute them land. PRO-311 (T4) evaluates
// the employer_definition minMonths floor and the stage/size definition
// fields.

const asOfDateUtc = "2026-01-01";
const RAMP = 4242;

const allNullDetail = {
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
};

function highGrowth(predicate: Record<string, unknown> = {}) {
  return {
    id: "high-growth",
    kind: "company_class" as const,
    name: "High growth",
    predicate: {
      foundedAfter: null,
      measured: "today" as const,
      minHeadcountGrowthPctPerYear: 20,
      minTotalRaisedUsd: 0,
      notAcquired: true,
      notPublic: true,
      fundingStages: null,
      minHeadcount: null,
      maxHeadcount: null,
      ...predicate,
    },
  };
}

function spec(
  requirements: readonly Record<string, unknown>[],
  definitions: readonly unknown[] = [],
): SourcingChecklistSpec {
  return sourcingSearchSpecSchema.parse({
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Engineer"],
      },
    ],
    ranking: [],
    sort: "stable",
    requirements: requirements.map((rule, index) => ({
      id: `req-${String(index)}`,
      label: `Requirement ${String(index)}`,
      rule,
      allowance: { min: null, max: null },
      origin: "agent",
    })),
    definitions,
    notes: { assumptions: [], answers: [] },
  }) as SourcingChecklistSpec;
}

function knownEvidence(receivedCount: number) {
  return {
    invalidWithinLimitCount: 0,
    omittedByLimitCount: 0,
    receivedCount,
  };
}

function row(start = "2024-01-01") {
  return {
    profileJson: {
      collectionEvidence: {
        currentEmployment: knownEvidence(1),
        employmentTruncated: false,
        pastEmployment: knownEvidence(0),
        schools: knownEvidence(0),
      },
      currentEmployment: [
        {
          companyId: RAMP,
          employerName: "Ramp",
          endDate: null,
          startDate: { precision: "day", value: start },
          title: "Engineer",
        },
      ],
      pastEmployment: [],
      schools: [],
    },
    providerRank: 1,
  };
}

const passingEmployer = {
  kind: "employer",
  quantifier: "any",
  companyIds: [RAMP],
  values: ["Ramp"],
};

function facts(): CompanyFactsView {
  return {
    acquisitionStatus: null,
    description: null,
    descriptionObservedAt: null,
    fundingRounds: [],
    growthPctTwelveMonthToday: 80,
    headcountTotal: null,
    history: [],
    historyStatus: "none",
    ipoOn: null,
    lastFundraiseOn: null,
    lastRoundType: null,
    provider: "crust",
    providerCompanyId: String(RAMP),
    snapshotObservedAt: "2025-12-01T00:00:00.000Z",
    totalInvestmentUsd: null,
    yearFounded: 2015,
  };
}

function only(rules: readonly Record<string, unknown>[], definitions = []) {
  const [result] = evaluateSourcingChecklist(
    spec(rules, definitions),
    [row()],
    { asOfDateUtc, companyFacts: new Map([[String(RAMP), facts()]]) },
  );
  return result!;
}

describe("new predicate kinds read as unverified (PRO-308)", () => {
  it.each([
    { kind: "years_since_graduation", min: null, max: 8 },
    { kind: "inferred_gender", value: "female" },
  ])("$kind alone is unverified with all-null v6 evidence", (rule) => {
    const result = only([passingEmployer, rule]);
    const evidence = result.checklistEvidence;
    expect(evidence.schemaVersion).toBe(7);
    const entry = evidence.requirements[1]!;
    expect(entry.status).toBe("unverified");
    expect(entry.closeness).toBeNull();
    expect(entry.evidence).toEqual(allNullDetail);
    expect(result.band).toBe("near_miss");
    expect(sourcingChecklistEvidenceV7Schema.safeParse(evidence).success).toBe(
      true,
    );
  });

  it("stays unverified when nested in an and group beside a passing sibling", () => {
    const result = only([
      {
        kind: "group",
        op: "and",
        rules: [passingEmployer, { kind: "inferred_gender", value: "male" }],
      },
    ]);
    expect(result.checklistEvidence.requirements[0]!.status).toBe("unverified");
  });
});

describe("years of experience default allowance (PRO-308)", () => {
  it("tolerates one year below a floor, not the old three months scaled over twelve", () => {
    // 1996-07 to 2026-01 is 354 months: 29.5 years against a floor of 30.
    const [result] = evaluateSourcingChecklist(
      spec([{ kind: "years_of_experience", min: 30, max: null }]),
      [row("1996-07-01")],
      { asOfDateUtc },
    );
    expect(result!.checklistEvidence.requirements[0]!.closeness).toBeCloseTo(
      0.5,
      5,
    );
  });
});

describe("company stage, size and minimum stint (PRO-311)", () => {
  const definitionRule = {
    kind: "employer_definition",
    quantifier: "any",
    definitionId: "high-growth",
  };

  function evaluate(
    rule: Record<string, unknown>,
    predicate: Record<string, unknown>,
    overrides: Partial<CompanyFactsView> = {},
  ) {
    const [result] = evaluateSourcingChecklist(
      spec([rule], [highGrowth(predicate)] as never),
      [row()],
      {
        asOfDateUtc,
        companyFacts: new Map([[String(RAMP), { ...facts(), ...overrides }]]),
      },
    );
    return result!.checklistEvidence.requirements[0]!;
  }

  it("passes on the old fields when no new field is set", () => {
    expect(evaluate(definitionRule, {}).status).toBe("pass");
  });

  it("passes minMonths 12 over a 24-month stint and writes the length", () => {
    const entry = evaluate({ ...definitionRule, minMonths: 12 }, {});
    expect(entry.status).toBe("pass");
    expect(entry.evidence.months).toBe(24);
  });

  it("fails minMonths 36 over a 24-month stint", () => {
    expect(evaluate({ ...definitionRule, minMonths: 36 }, {}).status).toBe(
      "fail",
    );
  });

  it("passes a stage the snapshot's dated last round proves for the whole stint", () => {
    const entry = evaluate(
      definitionRule,
      { fundingStages: ["series_a"], measured: "while_there" },
      { lastFundraiseOn: "2023-06-01", lastRoundType: "series_a" },
    );
    expect(entry.status).toBe("pass");
    expect(entry.evidence.companyStage).toBe("series_a");
    expect(entry.evidence.stageMeasured).toBe("while_there");
  });

  it("reads a stage with no last round as unverified", () => {
    const entry = evaluate(
      definitionRule,
      { fundingStages: ["series_a"], measured: "while_there" },
      { lastFundraiseOn: null, lastRoundType: null },
    );
    expect(entry.status).toBe("unverified");
    expect(entry.evidence.companyStage).toBeNull();
  });

  it("passes a headcount range on today's headcount and labels it today", () => {
    const entry = evaluate(
      definitionRule,
      { minHeadcount: 10 },
      { headcountTotal: 50 },
    );
    expect(entry.status).toBe("pass");
    expect(entry.evidence.companyHeadcount).toBe(50);
    expect(entry.evidence.stageMeasured).toBe("today");
  });

  it("reads a headcount bound with no headcount as unverified", () => {
    expect(
      evaluate(definitionRule, { maxHeadcount: 500 }, { headcountTotal: null })
        .status,
    ).toBe("unverified");
  });

  it("still fails outright on a definite miss in the evaluated fields", () => {
    const [result] = evaluateSourcingChecklist(
      spec([definitionRule], [
        highGrowth({ fundingStages: ["seed"], notAcquired: true }),
      ] as never),
      [row()],
      {
        asOfDateUtc,
        companyFacts: new Map([
          [String(RAMP), { ...facts(), acquisitionStatus: "acquired" }],
        ]),
      },
    );
    expect(result!.checklistEvidence.requirements[0]!.status).toBe("fail");
  });

  it("writes evidence that parses under the v5 schema", () => {
    const [result] = evaluateSourcingChecklist(
      spec([{ ...definitionRule, minMonths: 12 }], [
        highGrowth({ minHeadcount: 10 }),
      ] as never),
      [row()],
      {
        asOfDateUtc,
        companyFacts: new Map([
          [String(RAMP), { ...facts(), headcountTotal: 50 }],
        ]),
      },
    );
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(result!.checklistEvidence)
        .success,
    ).toBe(true);
  });
});

describe("raised within (PRO-317)", () => {
  const definitionRule = {
    kind: "employer_definition",
    quantifier: "any",
    definitionId: "high-growth",
  };
  const milestone = {
    fundingStages: ["series_c"],
    measured: "today",
    minHeadcountGrowthPctPerYear: 0,
    raisedWithinMonths: 12,
  };
  const seriesC = (on: string): Partial<CompanyFactsView> => ({
    lastFundraiseOn: on,
    lastRoundType: "series_c",
  });

  function evaluate(
    rule: Record<string, unknown>,
    overrides: Partial<CompanyFactsView>,
    predicate: Record<string, unknown> = milestone,
  ) {
    const [result] = evaluateSourcingChecklist(
      spec([rule], [highGrowth(predicate)] as never),
      [row()],
      {
        asOfDateUtc,
        companyFacts: new Map([[String(RAMP), { ...facts(), ...overrides }]]),
      },
    );
    return result!;
  }

  it("passes on a wanted round in the window and writes its date", () => {
    const result = evaluate(definitionRule, seriesC("2025-06-01"));
    const entry = result.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("pass");
    expect(result.band).toBe("match");
    expect(entry.evidence.companyRoundOn).toBe("2025-06-01");
    expect(entry.evidence.companyStage).toBe("series_c");
    expect(entry.evidence.stageMeasured).toBeNull();
    expect(entry.evidence.companyHeadcount).toBeNull();
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(result.checklistEvidence)
        .success,
    ).toBe(true);
  });

  it("reads a wanted round in the grace band as near, a near miss", () => {
    const result = evaluate(definitionRule, seriesC("2024-11-16"));
    const entry = result.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("near");
    expect(result.band).toBe("near_miss");
    expect(entry.evidence.companyRoundOn).toBe("2024-11-16");
  });

  it("fails a round that is too old, hides the row and keeps the last round", () => {
    const result = evaluate(definitionRule, seriesC("2023-06-01"));
    const entry = result.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("fail");
    expect(result.band).toBe("hidden");
    expect(entry.evidence.companyRoundOn).toBe("2023-06-01");
    expect(entry.evidence.companyStage).toBe("series_c");
  });

  it("reads an employer with no funding record as unverified, never not met", () => {
    const result = evaluate(definitionRule, {});
    const entry = result.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("unverified");
    expect(result.band).toBe("near_miss");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      definitionId: "high-growth",
    });
  });

  it("passes with the round of the passing employer when quantifier any meets one that fails", () => {
    const BREX = 5151;
    const profileRow = {
      profileJson: {
        collectionEvidence: {
          currentEmployment: knownEvidence(1),
          employmentTruncated: false,
          pastEmployment: knownEvidence(1),
          schools: knownEvidence(0),
        },
        currentEmployment: [
          {
            companyId: RAMP,
            employerName: "Ramp",
            endDate: null,
            startDate: { precision: "day", value: "2024-01-01" },
            title: "Engineer",
          },
        ],
        pastEmployment: [
          {
            companyId: BREX,
            employerName: "Brex",
            endDate: { precision: "day", value: "2023-12-01" },
            startDate: { precision: "day", value: "2022-01-01" },
            title: "Engineer",
          },
        ],
        schools: [],
      },
      providerRank: 1,
    };
    const [result] = evaluateSourcingChecklist(
      spec([definitionRule], [highGrowth(milestone)] as never),
      [profileRow],
      {
        asOfDateUtc,
        companyFacts: new Map([
          [String(RAMP), { ...facts(), ...seriesC("2023-06-01") }],
          [
            String(BREX),
            {
              ...facts(),
              ...seriesC("2025-09-01"),
              providerCompanyId: String(BREX),
            },
          ],
        ]),
      },
    );
    const entry = result!.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("pass");
    expect(entry.evidence.companyRoundOn).toBe("2025-09-01");
  });

  describe("inside a not group", () => {
    const notRule = (child: Record<string, unknown>) => ({
      kind: "group",
      op: "not",
      rules: [child],
    });

    it("passes a round that is too old, carrying that round", () => {
      const entry = evaluate(notRule(definitionRule), seriesC("2023-06-01"))
        .checklistEvidence.requirements[0]!;
      expect(entry.status).toBe("pass");
      expect(entry.evidence.companyRoundOn).toBe("2023-06-01");
    });

    it("fails a round inside the window", () => {
      const entry = evaluate(notRule(definitionRule), seriesC("2025-06-01"))
        .checklistEvidence.requirements[0]!;
      expect(entry.status).toBe("fail");
      expect(entry.evidence.companyRoundOn).toBe("2025-06-01");
    });

    it("stays unverified with no funding record", () => {
      const entry = evaluate(notRule(definitionRule), {}).checklistEvidence
        .requirements[0]!;
      expect(entry.status).toBe("unverified");
    });
  });

  it("passes on a named employer in an or group whatever the milestone says", () => {
    const [result] = evaluateSourcingChecklist(
      spec(
        [
          {
            kind: "group",
            op: "or",
            rules: [passingEmployer, definitionRule],
          },
        ],
        [highGrowth(milestone)] as never,
      ),
      [row()],
      { asOfDateUtc },
    );
    expect(result!.checklistEvidence.requirements[0]!.status).toBe("pass");
  });

  it("reads a too-old round as unverified when the employment history was truncated", () => {
    const base = row();
    const truncatedRow = {
      ...base,
      profileJson: {
        ...base.profileJson,
        collectionEvidence: {
          ...base.profileJson.collectionEvidence,
          employmentTruncated: true,
          pastEmployment: {
            invalidWithinLimitCount: 0,
            omittedByLimitCount: 5,
            receivedCount: 20,
          },
        },
      },
    };
    const [result] = evaluateSourcingChecklist(
      spec([definitionRule], [highGrowth(milestone)] as never),
      [truncatedRow],
      {
        asOfDateUtc,
        companyFacts: new Map([
          [String(RAMP), { ...facts(), ...seriesC("2023-06-01") }],
        ]),
      },
    );
    expect(result!.checklistEvidence.requirements[0]!.status).toBe(
      "unverified",
    );
  });
});

describe("a spec with every new predicate parses, compiles and evaluates unverified (PRO-308)", () => {
  it("accepts the flat model shape end to end", () => {
    const full = spec(
      [
        { kind: "estimated_age", min: 25, max: 35 },
        { kind: "years_since_graduation", min: 1, max: 6 },
        { kind: "inferred_gender", value: "female" },
        {
          kind: "employer_definition",
          quantifier: "any",
          definitionId: "high-growth",
          minMonths: 12,
        },
      ],
      [
        highGrowth({
          fundingStages: ["seed", "series_a"],
          minHeadcount: 10,
          maxHeadcount: 200,
        }),
      ] as never,
    );
    const compiled = compileSourcingSearch(full, { asOfDateUtc });
    expect(compiled.ok).toBe(true);

    const [result] = evaluateSourcingChecklist(full, [row()], {
      asOfDateUtc,
      companyFacts: new Map([[String(RAMP), facts()]]),
    });
    expect(
      result!.checklistEvidence.requirements.map((entry) => entry.status),
    ).toEqual(["near", "unverified", "unverified", "unverified"]);
    expect(result!.checklistEvidence.schemaVersion).toBe(7);
  });
});
