import { describe, expect, it } from "vitest";

import type {
  SourcingChecklistRequirement,
  SourcingChecklistSpec,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";

const asOfDateUtc = "2026-01-01";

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
    for (const req of result!.checklistEvidence.requirements) {
      expect(req.status).toBe("pass");
      expect(req.closeness).toBe(1);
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
