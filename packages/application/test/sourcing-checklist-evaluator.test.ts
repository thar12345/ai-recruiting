import { describe, expect, it } from "vitest";

import {
  sourcingChecklistEvaluatorVersion,
  type SourcingChecklistRequirement,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";
import {
  collectEmployerCompanyIds,
  type CompanyFactsView,
} from "../src/sourcing-company-facts.ts";
import {
  collectSnapshotCompanyIds,
  selectRowsNeedingCompanyFacts,
} from "../src/sourcing-company-facts-selection.ts";

const asOfDateUtc = "2026-01-01";

/** The fixtures name Crust companies by the integers their profiles carry;
 * the cache is keyed by the same id as text. */
function factsByCompany(
  entries: readonly (readonly [number, CompanyFactsView])[],
): ReadonlyMap<string, CompanyFactsView> {
  return new Map(entries.map(([id, view]) => [String(id), view] as const));
}

function requirement(
  overrides: Partial<SourcingChecklistRequirement>,
): SourcingChecklistRequirement {
  return {
    id: "req",
    label: "Requirement",
    rule: { kind: "promotion_count", min: 1, max: null },
    allowance: { min: null, max: null },
    origin: "agent",
    ...overrides,
  } as SourcingChecklistRequirement;
}

function checklistSpec(
  requirements: readonly SourcingChecklistRequirement[],
  ranking: SourcingChecklistSpec["ranking"] = [],
): SourcingChecklistSpec {
  return {
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Engineer"],
      },
    ],
    ranking,
    sort: "stable",
    requirements: [...requirements],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };
}

function knownEvidence(receivedCount: number, omittedByLimitCount = 0) {
  return {
    invalidWithinLimitCount: 0,
    omittedByLimitCount,
    receivedCount,
  };
}

function profileJson(overrides: Record<string, unknown> = {}) {
  return {
    collectionEvidence: {
      currentEmployment: knownEvidence(
        Array.isArray(overrides.currentEmployment)
          ? (overrides.currentEmployment as unknown[]).length
          : 0,
      ),
      employmentTruncated: false,
      pastEmployment: knownEvidence(
        Array.isArray(overrides.pastEmployment)
          ? (overrides.pastEmployment as unknown[]).length
          : 0,
      ),
      schools: knownEvidence(0),
    },
    currentEmployment: [],
    pastEmployment: [],
    schools: [],
    ...overrides,
  };
}

describe("evaluateSourcingChecklist -- bands", () => {
  it("bands a row Match when every requirement passes", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
      requirement({
        id: "promoted",
        rule: { kind: "promotion_count", min: 1, max: null },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Senior SDR",
              startDate: { precision: "month", value: "2024-12" },
              endDate: null,
            },
          ],
          pastEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              startDate: { precision: "month", value: "2023-01" },
              endDate: { precision: "month", value: "2024-12" },
            },
          ],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).toBe("match");
    expect(result!.matchRank).toBe(1);
    expect(result!.checklistEvidence.closeness).toBe(1);
    expect(result!.checklistEvidence.schemaVersion).toBe(7);
    expect(result!.checklistEvidence.evaluatorVersion).toBe(
      sourcingChecklistEvaluatorVersion,
    );
    for (const req of result!.checklistEvidence.requirements) {
      expect(req.status).toBe("pass");
      expect(req.closeness).toBe(1);
      expect(req.evidence).toHaveProperty("companyRoundOn", null);
    }
  });

  it("bands a row Near miss when exactly one requirement is near, all others pass", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
      requirement({
        id: "role-tenure",
        // 11 months of role tenure against a 12-24 band: 1 month below the
        // floor, default allowance 3 -> closeness 1 - 1/3 = 0.667 (near).
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              startDate: { precision: "month", value: "2025-01" },
              endDate: null,
            },
          ],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).toBe("near_miss");
    expect(result!.checklistEvidence.closeness).toBeCloseTo(0.6667, 3);
    const near = result!.checklistEvidence.requirements.find(
      (r) => r.id === "role-tenure",
    );
    expect(near!.status).toBe("near");
    expect(near!.evidence.months).toBe(11);
  });

  it("bands a row Hidden when a requirement fails outright, even alone", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        // 3 months against 12-24, distance 9 vs allowance 3: closeness 0 (fail).
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              startDate: { precision: "month", value: "2025-09" },
              endDate: null,
            },
          ],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).toBe("hidden");
    expect(result!.matchRank).toBeNull();
    // A hidden row still keeps its people/snapshot evidence -- it is not
    // dropped, only banded out of the visible Matches/Near misses tabs.
    expect(result!.checklistEvidence.requirements).toHaveLength(1);
  });

  it("bands a row Hidden when two or more requirements are not passing", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
      requirement({
        id: "promoted",
        rule: { kind: "promotion_count", min: 1, max: null },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 2,
              employerName: "Brex",
              title: "SDR",
              startDate: { precision: "month", value: "2024-01" },
              endDate: null,
            },
          ],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).toBe("hidden");
  });

  it("bands a row Near miss when exactly one requirement is unverified, all others pass", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
      requirement({
        id: "went-to-mit",
        rule: { kind: "school", values: ["MIT"] },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              startDate: { precision: "month", value: "2024-01" },
              endDate: null,
            },
          ],
          // No schools recorded at all -> unverified, not a fail.
          schools: [],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).toBe("near_miss");
    expect(result!.checklistEvidence.closeness).toBe(0.5);
    const school = result!.checklistEvidence.requirements.find(
      (r) => r.id === "went-to-mit",
    );
    expect(school!.status).toBe("unverified");
    expect(school!.closeness).toBeNull();
  });
});

describe("evaluateSourcingChecklist -- unverified never passes", () => {
  it("never bands a row Match when any requirement is unverified", () => {
    const spec = checklistSpec([
      requirement({
        id: "went-to-mit",
        rule: { kind: "school", values: ["MIT"] },
      }),
    ]);
    const rows = [
      { profileJson: profileJson({ schools: [] }), providerRank: 1 },
    ];
    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).not.toBe("match");
    expect(result!.band).toBe("near_miss");
  });
});

describe("evaluateSourcingChecklist -- near-miss score", () => {
  it("is the preference score multiplied by the row's closeness", () => {
    const spec = checklistSpec(
      [
        requirement({
          id: "role-tenure",
          rule: { kind: "role_tenure_months", min: 12, max: 24 },
        }),
      ],
      [
        {
          companyIds: null,
          kind: "signal",
          max: null,
          min: null,
          signal: "tenure_stability",
          text: null,
          values: null,
          weight: "high",
        },
      ],
    );
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              // 11 months role tenure -> closeness 0.6667 (near).
              startDate: { precision: "month", value: "2025-01" },
              endDate: null,
            },
          ],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.band).toBe("near_miss");
    expect(result!.matchScore).not.toBeNull();
    const closeness = result!.checklistEvidence.closeness;
    const expectedDisplayedScore = result!.matchScore! * closeness;
    // The evaluator does not itself expose a `displayedScore` field (the
    // database reader derives it, per the S1a plan) -- this proves the two
    // factors it would multiply are both present and correct on the row.
    expect(expectedDisplayedScore).toBeGreaterThan(0);
    expect(expectedDisplayedScore).toBeLessThan(result!.matchScore!);
  });
});

describe("evaluateSourcingChecklist -- concurrent current positions", () => {
  it("picks the latest-starting current entry as the current role", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 0, max: 1 },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Advisor",
              startDate: { precision: "month", value: "2020-01" },
              endDate: null,
            },
            {
              companyId: 2,
              employerName: "Brex",
              title: "SDR",
              startDate: { precision: "month", value: "2025-12" },
              endDate: null,
            },
          ],
        }),
        providerRank: 1,
      },
    ];

    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    // The 2020 entry would fail a 0-1 month band badly; the later 2025-12
    // entry is within it, so picking the latest start is what makes this Match.
    expect(result!.band).toBe("match");
  });
});

describe("evaluateSourcingChecklist -- ladder promotions vs sideways re-titles", () => {
  it("counts a rank-increasing title change at the same employer as a promotion", () => {
    const spec = checklistSpec([
      requirement({
        id: "promoted",
        rule: { kind: "promotion_count", min: 1, max: null },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Senior Engineer",
              startDate: { precision: "month", value: "2024-01" },
              endDate: null,
            },
          ],
          pastEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Engineer",
              startDate: { precision: "month", value: "2022-01" },
              endDate: { precision: "month", value: "2024-01" },
            },
          ],
        }),
        providerRank: 1,
      },
    ];
    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(
      result!.checklistEvidence.requirements.find((r) => r.id === "promoted")!
        .status,
    ).toBe("pass");
  });

  it("does not count a sideways re-title at the same employer as a promotion", () => {
    const spec = checklistSpec([
      requirement({
        id: "promoted",
        rule: { kind: "promotion_count", min: 1, max: null },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Support Engineer",
              startDate: { precision: "month", value: "2024-01" },
              endDate: null,
            },
          ],
          pastEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Software Engineer",
              startDate: { precision: "month", value: "2022-01" },
              endDate: { precision: "month", value: "2024-01" },
            },
          ],
        }),
        providerRank: 1,
      },
    ];
    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    // Not truncated and genuinely 0 promotions -> a confident fail, alone,
    // which is a Hidden band (not merely "near").
    expect(result!.band).toBe("hidden");
    expect(
      result!.checklistEvidence.requirements.find((r) => r.id === "promoted")!
        .status,
    ).toBe("fail");
  });
});

describe("evaluateSourcingChecklist -- allowance defaults", () => {
  it("applies the default 3-month floor / 12-month ceiling tolerance when allowance is null", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
        allowance: { min: null, max: null },
      }),
    ]);
    // 11 months (1 below the floor): default allowance 3 -> 0.667.
    const nearRow = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              startDate: { precision: "month", value: "2025-01" },
              endDate: null,
            },
          ],
        }),
        providerRank: 1,
      },
    ];
    const [withDefault] = evaluateSourcingChecklist(spec, nearRow, {
      asOfDateUtc,
    });
    expect(
      withDefault!.checklistEvidence.requirements[0]!.closeness,
    ).toBeCloseTo(0.6667, 3);

    // The same shortfall against an explicit, tighter allowance of 1 month
    // fails outright rather than reading as near.
    const tightSpec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
        allowance: { min: 1, max: null },
      }),
    ]);
    const [withTightAllowance] = evaluateSourcingChecklist(tightSpec, nearRow, {
      asOfDateUtc,
    });
    expect(
      withTightAllowance!.checklistEvidence.requirements[0]!.closeness,
    ).toBe(0);
  });

  it("gives promotion_count zero tolerance by default", () => {
    const spec = checklistSpec([
      requirement({
        id: "promoted-twice",
        rule: { kind: "promotion_count", min: 2, max: null },
      }),
    ]);
    const rows = [
      {
        profileJson: profileJson({
          currentEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Senior Engineer",
              startDate: { precision: "month", value: "2024-01" },
              endDate: null,
            },
          ],
          pastEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "Engineer",
              startDate: { precision: "month", value: "2022-01" },
              endDate: { precision: "month", value: "2024-01" },
            },
          ],
        }),
        providerRank: 1,
      },
    ];
    // Only 1 promotion actually happened, one short of the 2 required, with
    // no tolerance at all -> a confident fail (closeness 0), not "near".
    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.checklistEvidence.requirements[0]!.closeness).toBe(0);
  });
});

describe("evaluateSourcingChecklist -- truncated history", () => {
  it("marks an unmatched employer requirement unverified, not failed, when history was truncated", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "past",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
    ]);
    const rows = [
      {
        profileJson: {
          collectionEvidence: {
            currentEmployment: knownEvidence(0),
            employmentTruncated: true,
            pastEmployment: knownEvidence(20, 5),
            schools: knownEvidence(0),
          },
          currentEmployment: [],
          pastEmployment: [
            {
              companyId: 2,
              employerName: "Brex",
              title: "SDR",
              startDate: { precision: "month", value: "2022-01" },
              endDate: { precision: "month", value: "2024-01" },
            },
          ],
          schools: [],
        },
        providerRank: 1,
      },
    ];
    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    const req = result!.checklistEvidence.requirements[0]!;
    expect(req.status).toBe("unverified");
    expect(req.evidence.truncated).toBe(true);
  });

  it("still passes an employer requirement satisfied by the entries that were read, even truncated", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
    ]);
    const rows = [
      {
        profileJson: {
          collectionEvidence: {
            currentEmployment: knownEvidence(0),
            employmentTruncated: true,
            pastEmployment: knownEvidence(20, 5),
            schools: knownEvidence(0),
          },
          currentEmployment: [],
          pastEmployment: [
            {
              companyId: 1,
              employerName: "Ramp",
              title: "SDR",
              startDate: { precision: "month", value: "2022-01" },
              endDate: { precision: "month", value: "2024-01" },
            },
          ],
          schools: [],
        },
        providerRank: 1,
      },
    ];
    const [result] = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
    expect(result!.checklistEvidence.requirements[0]!.status).toBe("pass");
  });
});

describe("evaluateSourcingChecklist -- rank order", () => {
  it("ranks every Match above every Near miss, and excludes Hidden rows from rank entirely", () => {
    const spec = checklistSpec([
      requirement({
        id: "worked-at-ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      }),
    ]);
    const matchRow = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: 1,
            employerName: "Ramp",
            title: "SDR",
            startDate: { precision: "month", value: "2024-01" },
            endDate: null,
          },
        ],
        schools: [{ name: "MIT" }],
      }),
      providerRank: 2,
    };
    const nearRow = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: 1,
            employerName: "Ramp",
            title: "SDR",
            startDate: { precision: "month", value: "2024-01" },
            endDate: null,
          },
        ],
        schools: [],
      }),
      providerRank: 1,
    };
    const hiddenRow = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: 2,
            employerName: "Brex",
            title: "SDR",
            startDate: { precision: "month", value: "2024-01" },
            endDate: null,
          },
        ],
      }),
      providerRank: 3,
    };
    // Add a second requirement only the near row leaves unverified.
    const specWithTwo = checklistSpec([
      spec.requirements[0]!,
      requirement({
        id: "went-to-mit",
        rule: { kind: "school", values: ["MIT"] },
      }),
    ]);

    const results = evaluateSourcingChecklist(
      specWithTwo,
      [matchRow, nearRow, hiddenRow],
      { asOfDateUtc },
    );
    const byProviderRank = new Map(results.map((r) => [r.providerRank, r]));
    expect(byProviderRank.get(2)!.band).toBe("match");
    expect(byProviderRank.get(1)!.band).toBe("near_miss");
    expect(byProviderRank.get(3)!.band).toBe("hidden");
    expect(byProviderRank.get(2)!.matchRank).toBe(1);
    expect(byProviderRank.get(1)!.matchRank).toBe(2);
    expect(byProviderRank.get(3)!.matchRank).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// S3 (PRO-302): company facts -- `employer_definition`, `employer_growth`,
// `current_company_tenure_sweet_spot`, and the `or`/`and` combinator fix.
// Candidates A-E reproduce the smart-sourcing plan's worked example (own
// synthetic headcount history engineered to hit its exact illustrative
// percentages: Ramp +35%/yr over 27 months, Anrok +60%/yr
// over 37 months -- comfortably above the >=50% clamp the illustrative
// "~69%/yr" also clears -- and Daloopa +28%/yr over 52 months).
// ---------------------------------------------------------------------------

describe("evaluateSourcingChecklist -- company facts (S3, PRO-302)", () => {
  const ROBINHOOD = 631432;
  const PALANTIR = 900001;
  const RAMP = 900002;
  const RIPPLING = 900003;
  const ANROK = 900004;
  const DALOOPA = 900005;
  const OTHER_CO = 900006;

  const highGrowthDefinition = {
    id: "high-growth",
    kind: "company_class" as const,
    name: "High-growth startup",
    predicate: {
      foundedAfter: null,
      measured: "while_there" as const,
      minHeadcountGrowthPctPerYear: 20,
      minTotalRaisedUsd: 0,
      notAcquired: true,
      notPublic: true,
      fundingStages: null,
      minHeadcount: null,
      maxHeadcount: null,
      raisedWithinMonths: null,
    },
  };

  function companyFacts({
    providerCompanyId,
    ...overrides
  }: Omit<Partial<CompanyFactsView>, "providerCompanyId"> & {
    providerCompanyId?: number;
  } = {}): CompanyFactsView {
    return {
      acquisitionStatus: null,
      description: null,
      descriptionObservedAt: null,
      fundingRounds: [],
      growthPctTwelveMonthToday: null,
      headcountTotal: null,
      history: [],
      historyStatus: "none",
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      provider: "crust",
      providerCompanyId: String(providerCompanyId ?? 0),
      snapshotObservedAt: "2025-12-01T00:00:00.000Z",
      totalInvestmentUsd: null,
      yearFounded: 2015,
      ...overrides,
    };
  }

  const employerOrDefinitionRequirement = requirement({
    id: "employer-or-definition",
    rule: {
      kind: "group",
      op: "or",
      rules: [
        {
          companyIds: [ROBINHOOD, PALANTIR],
          kind: "employer",
          quantifier: "any",
          values: ["Robinhood", "Palantir"],
        },
        {
          definitionId: "high-growth",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "any",
        },
      ],
    },
  });
  const minTenureRequirement = requirement({
    id: "min-company-tenure",
    rule: { kind: "company_tenure_months", max: null, min: 12 },
  });
  const maxTenureRequirement = requirement({
    id: "max-company-tenure",
    rule: { kind: "company_tenure_months", max: 48, min: null },
  });

  const namedCompanyPreference = {
    companyIds: [ROBINHOOD, PALANTIR],
    kind: "signal" as const,
    max: null,
    min: null,
    signal: "named_company_experience" as const,
    text: null,
    values: ["Robinhood", "Palantir"],
    weight: "high" as const,
  };
  const employerGrowthPreference = {
    companyIds: null,
    kind: "signal" as const,
    max: null,
    min: null,
    signal: "employer_growth" as const,
    text: null,
    values: null,
    weight: "medium" as const,
  };
  const tenureSweetSpotPreference = {
    companyIds: null,
    kind: "signal" as const,
    max: null,
    min: null,
    signal: "current_company_tenure_sweet_spot" as const,
    text: null,
    values: null,
    weight: "low" as const,
  };

  const workedExampleSpec: SourcingChecklistSpec = {
    ...checklistSpec(
      [
        employerOrDefinitionRequirement,
        minTenureRequirement,
        maxTenureRequirement,
      ],
      [
        namedCompanyPreference,
        employerGrowthPreference,
        tenureSweetSpotPreference,
      ],
    ),
    definitions: [highGrowthDefinition],
  };

  function requirementEvidence(
    result: ReturnType<typeof evaluateSourcingChecklist>[number],
    id: string,
  ) {
    const evidence = result.checklistEvidence.requirements.find(
      (item) => item.id === id,
    );
    if (evidence === undefined) throw new Error(`missing requirement ${id}`);
    return evidence;
  }

  it("candidate A: Ramp (+35%/yr while there) OR named Robinhood -> Match, 92", () => {
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: RAMP,
            employerName: "Ramp",
            endDate: null,
            startDate: { precision: "day", value: "2023-10-01" },
            title: "Senior Software Engineer",
          },
        ],
        pastEmployment: [
          {
            companyId: ROBINHOOD,
            employerName: "Robinhood",
            endDate: { precision: "day", value: "2023-01-01" },
            startDate: { precision: "day", value: "2020-01-01" },
            title: "Software Engineer",
          },
        ],
      }),
      providerRank: 1,
    };
    const facts = factsByCompany([
      [
        RAMP,
        companyFacts({
          history: [
            { headcount: 1000, observedOn: "2023-10-01" },
            { headcount: 1964, observedOn: "2026-01-01" },
          ],
          providerCompanyId: RAMP,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(workedExampleSpec, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    expect(result!.band).toBe("match");
    expect(result!.checklistEvidence.closeness).toBe(1);
    expect(result!.matchScore).toBeCloseTo(91.6667, 3);
  });

  it("candidate B: Rippling (+28%/yr measured today) with a Palantir internship -> Match, 65", () => {
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: RIPPLING,
            employerName: "Rippling",
            endDate: null,
            startDate: { precision: "day", value: "2024-05-01" },
            title: "SWE II",
          },
        ],
        pastEmployment: [
          {
            companyId: PALANTIR,
            employerName: "Palantir",
            endDate: { precision: "day", value: "2019-09-01" },
            startDate: { precision: "day", value: "2019-06-01" },
            title: "Software Engineering Intern",
          },
        ],
      }),
      providerRank: 2,
    };
    const facts = factsByCompany([
      [
        RIPPLING,
        companyFacts({
          growthPctTwelveMonthToday: 28,
          providerCompanyId: RIPPLING,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(workedExampleSpec, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    expect(result!.band).toBe("match");
    expect(result!.matchScore).toBeCloseTo(65, 3);
  });

  it("candidate C: Anrok (+60%/yr while there, unnamed) -> Match, 50", () => {
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: ANROK,
            employerName: "Anrok",
            endDate: null,
            startDate: { precision: "day", value: "2022-12-01" },
            title: "Staff Engineer",
          },
        ],
      }),
      providerRank: 3,
    };
    const facts = factsByCompany([
      [
        ANROK,
        companyFacts({
          history: [
            { headcount: 1000, observedOn: "2022-12-01" },
            { headcount: 4260, observedOn: "2026-01-01" },
          ],
          providerCompanyId: ANROK,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(workedExampleSpec, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    expect(result!.band).toBe("match");
    expect(result!.matchScore).toBeCloseTo(50, 3);
    const evidence = requirementEvidence(result!, "employer-or-definition");
    expect(evidence.evidence.growthMeasured).toBe("while_there");
    expect(evidence.evidence.growthPctPerYear).toBe(60);
  });

  it("candidate D: Daloopa (+28%/yr while there), 52 months -> Near miss, ~17.78", () => {
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: DALOOPA,
            employerName: "Daloopa",
            endDate: null,
            startDate: { precision: "day", value: "2021-09-01" },
            title: "Software Engineer",
          },
        ],
      }),
      providerRank: 4,
    };
    const facts = factsByCompany([
      [
        DALOOPA,
        companyFacts({
          history: [
            { headcount: 1000, observedOn: "2021-09-01" },
            { headcount: 2915, observedOn: "2026-01-01" },
          ],
          providerCompanyId: DALOOPA,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(workedExampleSpec, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    expect(result!.band).toBe("near_miss");
    const closeness = result!.checklistEvidence.closeness;
    expect(closeness).toBeCloseTo(0.6667, 3);
    expect(result!.matchScore).toBeCloseTo(26.6667, 3);
    expect(result!.matchScore! * closeness).toBeCloseTo(17.78, 1);

    const tenureEvidence = requirementEvidence(result!, "max-company-tenure");
    expect(tenureEvidence.status).toBe("near");
  });

  it("candidate E: 72 months at the current company -> Hidden", () => {
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: OTHER_CO,
            employerName: "Other Co",
            endDate: null,
            startDate: { precision: "day", value: "2020-01-01" },
            title: "Software Engineer",
          },
        ],
      }),
      providerRank: 5,
    };
    const facts = factsByCompany([
      [
        OTHER_CO,
        companyFacts({
          growthPctTwelveMonthToday: 25,
          providerCompanyId: OTHER_CO,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(workedExampleSpec, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    expect(result!.band).toBe("hidden");
    expect(result!.matchRank).toBeNull();
    const tenureEvidence = requirementEvidence(result!, "max-company-tenure");
    expect(tenureEvidence.status).toBe("fail");
    expect(tenureEvidence.closeness).toBe(0);
  });

  it("measured-today fallback: a stint predating usable history reads 'today', not 'while there' (S3-3)", () => {
    const spec = checklistSpec([
      requirement({
        id: "high-growth-any",
        rule: {
          definitionId: "high-growth",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "any",
        },
      }),
    ]);
    const specWithDefinition: SourcingChecklistSpec = {
      ...spec,
      definitions: [highGrowthDefinition],
    };
    const row = {
      profileJson: profileJson({
        pastEmployment: [
          {
            companyId: PALANTIR,
            employerName: "Palantir",
            endDate: { precision: "day", value: "2019-09-01" },
            startDate: { precision: "day", value: "2019-06-01" },
            title: "Software Engineering Intern",
          },
        ],
      }),
      providerRank: 1,
    };
    // The company's history simply does not reach back to 2019 -- exactly
    // the S3-3 cap/time-budget fallback shape, indistinguishable at this
    // pure layer from "history was never fetched for this stint's window".
    const facts = factsByCompany([
      [
        PALANTIR,
        companyFacts({
          growthPctTwelveMonthToday: 22,
          history: [{ headcount: 5000, observedOn: "2025-01-01" }],
          providerCompanyId: PALANTIR,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(specWithDefinition, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    const evidence = requirementEvidence(result!, "high-growth-any");
    expect(evidence.evidence.growthMeasured).toBe("today");
    expect(evidence.evidence.growthPctPerYear).toBe(22);
    expect(evidence.status).toBe("pass");
  });

  it("categorical short-circuit needs no history: an acquired company fails without reading growth", () => {
    const spec = checklistSpec([
      requirement({
        id: "high-growth-any",
        rule: {
          definitionId: "high-growth",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "any",
        },
      }),
    ]);
    const specWithDefinition: SourcingChecklistSpec = {
      ...spec,
      definitions: [highGrowthDefinition],
    };
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: RAMP,
            employerName: "Ramp",
            endDate: null,
            startDate: { precision: "day", value: "2023-10-01" },
            title: "Software Engineer",
          },
        ],
      }),
      providerRank: 1,
    };
    const facts = factsByCompany([
      [
        RAMP,
        companyFacts({
          acquisitionStatus: "acquired",
          description: null,
          descriptionObservedAt: null,
          providerCompanyId: RAMP,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(specWithDefinition, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    const evidence = requirementEvidence(result!, "high-growth-any");
    expect(evidence.status).toBe("fail");
    expect(evidence.evidence.growthPctPerYear).toBeNull();
    expect(evidence.evidence.growthMeasured).toBeNull();
  });

  it("carries the best failing stint's stage and provenance in the evidence (PRO-311)", () => {
    const stageDefinition = {
      ...highGrowthDefinition,
      predicate: {
        ...highGrowthDefinition.predicate,
        fundingStages: ["series_c" as const],
        minHeadcountGrowthPctPerYear: 0,
      },
    };
    const specWithDefinition: SourcingChecklistSpec = {
      ...checklistSpec([
        requirement({
          id: "stage-any",
          rule: {
            definitionId: "high-growth",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "any",
          },
        }),
      ]),
      definitions: [stageDefinition],
    };
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: RAMP,
            employerName: "Ramp",
            endDate: null,
            startDate: { precision: "day", value: "2024-01-01" },
            title: "Software Engineer",
          },
        ],
      }),
      providerRank: 1,
    };
    const facts = factsByCompany([
      [
        RAMP,
        companyFacts({
          lastFundraiseOn: "2023-05-15",
          lastRoundType: "series_d",
          providerCompanyId: RAMP,
        }),
      ],
    ]);

    const [result] = evaluateSourcingChecklist(specWithDefinition, [row], {
      asOfDateUtc,
      companyFacts: facts,
    });

    const evidence = requirementEvidence(result!, "stage-any");
    expect(evidence.status).toBe("fail");
    expect(evidence.evidence.companyStage).toBe("series_d");
    expect(evidence.evidence.stageMeasured).toBe("while_there");
  });

  it("or/and fix: a passing named-employer branch outweighs an unresolved definition sibling (was forced unverified pre-S3)", () => {
    const spec = checklistSpec([employerOrDefinitionRequirement]);
    const specWithDefinition: SourcingChecklistSpec = {
      ...spec,
      definitions: [highGrowthDefinition],
    };
    const row = {
      profileJson: profileJson({
        currentEmployment: [
          {
            companyId: ROBINHOOD,
            employerName: "Robinhood",
            endDate: null,
            startDate: { precision: "day", value: "2024-01-01" },
            title: "Software Engineer",
          },
        ],
      }),
      providerRank: 1,
    };
    // No facts entry at all for Robinhood: the `employer_definition` branch
    // is genuinely unresolved (no snapshot), while the named-employer branch
    // still passes outright.
    const [result] = evaluateSourcingChecklist(specWithDefinition, [row], {
      asOfDateUtc,
      companyFacts: new Map(),
    });

    const evidence = requirementEvidence(result!, "employer-or-definition");
    expect(evidence.status).toBe("pass");
    expect(evidence.closeness).toBe(1);
  });
});

describe("evaluateSourcingChecklist -- narrowed company facts (PRO-324)", () => {
  const CURRENT_FAST = 910001;
  const PAST_SLOW = 910002;
  const PAST_NAMED = 910003;
  const CURRENT_SLOW = 910004;
  const PAST_FAST = 910005;
  const CURRENT_ACQUIRED = 910006;
  const PAST_OTHER = 910007;

  const todayDefinition = {
    id: "high-growth",
    kind: "company_class" as const,
    name: "High-growth",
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
      raisedWithinMonths: null,
    },
  };

  function view(
    providerCompanyId: number,
    overrides: Partial<CompanyFactsView>,
  ): CompanyFactsView {
    return {
      acquisitionStatus: null,
      description: null,
      descriptionObservedAt: null,
      fundingRounds: [],
      growthPctTwelveMonthToday: 5,
      headcountTotal: 200,
      history: [],
      historyStatus: "none",
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: "series_b",
      provider: "crust",
      providerCompanyId: String(providerCompanyId),
      snapshotObservedAt: "2025-12-01T00:00:00.000Z",
      totalInvestmentUsd: 50_000_000,
      yearFounded: 2015,
      ...overrides,
    };
  }

  const everyCompanyFacts: ReadonlyMap<string, CompanyFactsView> = new Map(
    [
      view(CURRENT_FAST, { growthPctTwelveMonthToday: 35 }),
      view(PAST_SLOW, { growthPctTwelveMonthToday: 5 }),
      view(PAST_NAMED, { growthPctTwelveMonthToday: 60 }),
      view(CURRENT_SLOW, { growthPctTwelveMonthToday: 10 }),
      view(PAST_FAST, { growthPctTwelveMonthToday: 50 }),
      view(CURRENT_ACQUIRED, {
        acquisitionStatus: "acquired",
        description: null,
        descriptionObservedAt: null,
        growthPctTwelveMonthToday: 40,
      }),
      view(PAST_OTHER, { growthPctTwelveMonthToday: 25 }),
    ].map((facts) => [facts.providerCompanyId, facts] as const),
  );

  const employment = (
    companyId: number,
    start: string,
    end: string | null,
  ) => ({
    companyId,
    employerName: `Company ${String(companyId)}`,
    endDate: end === null ? null : { precision: "day", value: end },
    startDate: { precision: "day", value: start },
    title: "Engineer",
  });

  const rows = [
    {
      profileJson: profileJson({
        currentEmployment: [employment(CURRENT_FAST, "2024-01-01", null)],
        pastEmployment: [
          employment(PAST_SLOW, "2019-01-01", "2021-01-01"),
          employment(PAST_NAMED, "2016-01-01", "2018-01-01"),
        ],
      }),
      providerRank: 1,
    },
    {
      profileJson: profileJson({
        currentEmployment: [employment(CURRENT_SLOW, "2023-06-01", null)],
        pastEmployment: [
          employment(PAST_FAST, "2018-06-01", "2023-01-01"),
          employment(PAST_NAMED, "2016-01-01", "2018-01-01"),
        ],
      }),
      providerRank: 2,
    },
    {
      // Fails the named past employer outright, so no definition can rescue
      // it and it is not a deciding row.
      profileJson: profileJson({
        currentEmployment: [employment(CURRENT_ACQUIRED, "2022-01-01", null)],
        pastEmployment: [employment(PAST_OTHER, "2018-01-01", "2021-12-01")],
      }),
      providerRank: 3,
    },
  ];

  const requirements = [
    requirement({
      id: "current-high-growth",
      rule: {
        definitionId: "high-growth",
        kind: "employer_definition",
        minMonths: null,
        quantifier: "current",
      },
    }),
    requirement({
      id: "past-named",
      rule: {
        companyIds: [PAST_NAMED],
        kind: "employer",
        quantifier: "past",
        values: ["Company 910003"],
      },
    }),
  ];

  /** The map a scan page loaded before PRO-324 (every employer of every
   * snapshot row) and the one it loads now, each a subset of one fixture. */
  function factsFor(ids: readonly string[]) {
    const wanted = new Set(ids);
    return new Map(
      [...everyCompanyFacts].filter(([companyId]) => wanted.has(companyId)),
    );
  }
  function maps(spec: SourcingChecklistSpec) {
    const selection = selectRowsNeedingCompanyFacts(spec, rows, asOfDateUtc);
    return {
      narrowed: factsFor(
        collectSnapshotCompanyIds(spec, selection, asOfDateUtc),
      ),
      previous: factsFor(collectEmployerCompanyIds(selection.snapshotRows)),
    };
  }

  const definitionSpec: SourcingChecklistSpec = {
    ...checklistSpec(requirements),
    definitions: [todayDefinition],
  };

  it("reads the same facts whether or not unread employers are in the map", () => {
    const { narrowed, previous } = maps(definitionSpec);
    expect([...narrowed.keys()].map(Number)).toEqual([
      CURRENT_FAST,
      CURRENT_SLOW,
    ]);
    expect(previous.size).toBeGreaterThan(narrowed.size);

    const before = evaluateSourcingChecklist(definitionSpec, rows, {
      asOfDateUtc,
      companyFacts: previous,
    });
    const after = evaluateSourcingChecklist(definitionSpec, rows, {
      asOfDateUtc,
      companyFacts: narrowed,
    });
    expect(after).toEqual(before);
    // The fast current employer is a Match; the slow one is not, though its
    // unread past employer would have passed under an `any` quantifier.
    expect(after[0]!.band).toBe("match");
    expect(after[1]!.band).not.toBe("match");
  });

  it("keeps every deciding row identical, and a hidden row hidden, when a hidden row shares an unread employer", () => {
    const sharing = [
      ...rows,
      {
        // Currently at the employer row 2 only held in the past, and with no
        // named past employer: hidden whatever any facts say.
        profileJson: profileJson({
          currentEmployment: [employment(PAST_FAST, "2024-01-01", null)],
        }),
        providerRank: 4,
      },
    ];
    const selection = selectRowsNeedingCompanyFacts(
      definitionSpec,
      sharing,
      asOfDateUtc,
    );
    expect(selection.decidingRows.map((row) => row.providerRank)).toEqual([
      1, 2,
    ]);
    const narrowed = factsFor(
      collectSnapshotCompanyIds(definitionSpec, selection, asOfDateUtc),
    );
    const previous = factsFor(
      collectEmployerCompanyIds(selection.snapshotRows),
    );
    expect(previous.has(String(PAST_FAST))).toBe(true);
    expect(narrowed.has(String(PAST_FAST))).toBe(false);

    const before = evaluateSourcingChecklist(definitionSpec, sharing, {
      asOfDateUtc,
      companyFacts: previous,
    });
    const after = evaluateSourcingChecklist(definitionSpec, sharing, {
      asOfDateUtc,
      companyFacts: narrowed,
    });
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(before[3]!.band).toBe("hidden");
    expect(after[3]!.band).toBe("hidden");
  });

  it("reads the same facts under an employer_growth ranking", () => {
    const spec: SourcingChecklistSpec = {
      ...checklistSpec(requirements, [
        {
          companyIds: null,
          kind: "signal",
          max: null,
          min: null,
          signal: "employer_growth",
          text: null,
          values: null,
          weight: "medium",
        },
      ]),
      definitions: [todayDefinition],
    };
    const { narrowed, previous } = maps(spec);
    expect(
      evaluateSourcingChecklist(spec, rows, {
        asOfDateUtc,
        companyFacts: narrowed,
      }),
    ).toEqual(
      evaluateSourcingChecklist(spec, rows, {
        asOfDateUtc,
        companyFacts: previous,
      }),
    );
  });
});
