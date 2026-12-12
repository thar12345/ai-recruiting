import { describe, expect, it } from "vitest";

import {
  sourcingChecklistEvidenceV7Schema,
  sourcingChecklistEvaluatorVersion,
  sourcingChecklistSpecSchema,
  sourcingChecklistSpecV2Schema,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";
import type { CompanyFactsView } from "../src/sourcing-company-facts.ts";

const asOfDateUtc = "2026-10-15";

const notes = { answers: [], assumptions: [] };
const queryPlan = {
  schemaVersion: 1,
  variants: [{ numResults: 10, query: "sales development representatives" }],
};

function requirement(id: string, rule: Record<string, unknown>) {
  return {
    allowance: { max: null, min: null },
    id,
    label: id,
    origin: "agent",
    rule,
  };
}

function specV2(
  requirements: readonly ReturnType<typeof requirement>[],
  definitions: readonly Record<string, unknown>[] = [],
) {
  return sourcingChecklistSpecV2Schema.parse({
    definitions,
    kind: "checklist",
    notes,
    queryPlan,
    ranking: [],
    requirements,
    schemaVersion: 2,
  });
}

const month = (value: string | null) => value;

function exaEntry(
  providerCompanyId: string | null,
  title: string,
  start: string,
  end: string | null,
) {
  return {
    employerName: "Northwind Synthetic",
    endDate:
      end === null
        ? null
        : { precision: "month", value: month(end)!.slice(0, 7) },
    location: null,
    providerCompanyId,
    startDate: { precision: "month", value: start.slice(0, 7) },
    title,
  };
}

function exaProfile(overrides: Record<string, unknown> = {}) {
  return {
    currentCompanyName: "Northwind Synthetic",
    currentEmployment: [
      exaEntry("synthetic-company-1", "Senior SDR", "2026-01-01", null),
    ],
    currentTitle: "Senior SDR",
    exaPersonId: "synthetic-person-1",
    firstName: "Avery",
    fullName: "Avery Quillfeather",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
    location: "Synthetic City, Nowhere",
    observedAt: null,
    pastEmployment: [
      exaEntry("synthetic-company-1", "SDR", "2025-03-01", "2026-01-01"),
    ],
    schemaVersion: 5,
    schools: [
      {
        degree: "BSc Synthetic Studies",
        endYear: 2016,
        name: "Synthetic University",
        startYear: 2012,
      },
    ],
    ...overrides,
  };
}

function exaFacts(overrides: Partial<CompanyFactsView> = {}): CompanyFactsView {
  return {
    acquisitionStatus: null,
    description: null,
    descriptionObservedAt: null,
    fundingRounds: [],
    growthPctTwelveMonthToday: null,
    headcountTotal: 120,
    history: [],
    historyStatus: "none",
    ipoOn: null,
    lastFundraiseOn: "2026-09-01",
    lastRoundType: "series_b",
    provider: "exa",
    providerCompanyId: "synthetic-company-1",
    snapshotObservedAt: "2026-10-14T00:00:00.000Z",
    totalInvestmentUsd: 4_717_125_000,
    yearFounded: 2018,
    ...overrides,
  };
}

const row = (profileJson: unknown) => [{ profileJson, providerRank: 1 }];

describe("a title requirement over titles written in other words", () => {
  const spec = specV2([
    requirement("senior-software-engineer", {
      kind: "title_held",
      scope: "current",
      values: ["Senior Software Engineer"],
    }),
  ]);
  const titled = (title: string) =>
    exaProfile({
      currentEmployment: [
        exaEntry("synthetic-company-1", title, "2025-01-01", null),
      ],
      currentTitle: title,
    });
  const band = (title: string) =>
    evaluateSourcingChecklist(spec, row(titled(title)), { asOfDateUtc })[0]!;

  it.each([
    "Sr Software Engineer",
    "Sr. Software Engineer",
    "Senior Software Development Engineer",
  ])("matches %s", (title) => {
    expect(band(title).band).toBe("match");
  });

  it.each([
    "Senior Full Stack Engineer",
    "Principal Software Engineer",
    "Software Engineer III",
    "SDE-III",
  ])("keeps %s as a near miss instead of hiding the person", (title) => {
    const result = band(title);
    expect(result.band).toBe("near_miss");
    expect(result.checklistEvidence.requirements[0]!.status).toBe("near");
  });

  it("still hides a title that has nothing to do with the phrase", () => {
    expect(band("Account Executive").band).toBe("hidden");
  });

  it("leaves a profile with no title unverified, never a fail", () => {
    const result = evaluateSourcingChecklist(
      spec,
      row(
        exaProfile({
          currentEmployment: [
            {
              ...exaEntry("synthetic-company-1", "x", "2025-01-01", null),
              title: null,
            },
          ],
          currentTitle: null,
        }),
      ),
      { asOfDateUtc },
    )[0]!;
    expect(result.checklistEvidence.requirements[0]!.status).toBe("unverified");
  });
});

describe("evaluating a v5 (Exa) profile against a checklist v2 spec", () => {
  it("counts the promotion and measures role tenure inside one company, from provider-string company ids", () => {
    const spec = specV2([
      requirement("promoted", { kind: "promotion_count", max: null, min: 1 }),
      requirement("tenure", {
        kind: "role_tenure_months",
        max: null,
        min: 6,
      }),
    ]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
    });
    expect(result!.band).toBe("match");
    const promoted = result!.checklistEvidence.requirements[0]!;
    expect(promoted.status).toBe("pass");
    expect(promoted.evidence.promotions).toBe(1);
    const tenure = result!.checklistEvidence.requirements[1]!;
    expect(tenure.status).toBe("pass");
    // Month-precision dates read at their tightest bound: Jan 2026 to mid
    // October 2026 is eight whole months.
    expect(tenure.evidence.months).toBe(8);
  });

  it("estimates age from the school years the profile carries", () => {
    const spec = specV2([
      requirement("age", { kind: "estimated_age", max: 40, min: 25 }),
    ]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
    });
    const age = result!.checklistEvidence.requirements[0]!;
    expect(age.status).toBe("pass");
    expect(age.evidence.estimatedAge).not.toBeNull();
    expect(age.evidence.ageBasis).toBe("degree_start");
  });

  it("infers gender from the given name the profile carries", () => {
    const spec = specV2([
      requirement("gender", { kind: "inferred_gender", value: "female" }),
    ]);
    const decided = evaluateSourcingChecklist(
      spec,
      row(exaProfile({ firstName: "Mary", fullName: "Mary Quillfeather" })),
      { asOfDateUtc },
    )[0]!;
    expect(
      decided.checklistEvidence.requirements[0]!.evidence.inferredGender,
    ).toBe("female");
    // The first token of the full name decides when no given name is saved.
    const fromFullName = evaluateSourcingChecklist(
      spec,
      row(exaProfile({ firstName: null, fullName: "Mary Quillfeather" })),
      { asOfDateUtc },
    )[0]!;
    expect(
      fromFullName.checklistEvidence.requirements[0]!.evidence.inferredGender,
    ).toBe("female");
  });

  it("writes v7 evidence naming Exa and the profile schema version, under the current evaluator version", () => {
    const spec = specV2([
      requirement("promoted", { kind: "promotion_count", max: null, min: 1 }),
    ]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
    });
    expect(result!.checklistEvidence).toMatchObject({
      evaluatorVersion: sourcingChecklistEvaluatorVersion,
      profileSchemaVersion: 5,
      provider: "exa",
      schemaVersion: 7,
    });
    expect(sourcingChecklistEvaluatorVersion).toBe(4);
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(result!.checklistEvidence)
        .success,
    ).toBe(true);
  });

  it("treats a named employer that is not among a complete v5 history as a fail, not unknown", () => {
    const spec = specV2([
      requirement("worked-at-acme", {
        companyIds: ["acme-id"],
        kind: "employer",
        quantifier: "any",
        values: ["Acme"],
      }),
    ]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
    });
    expect(result!.checklistEvidence.requirements[0]!.status).toBe("fail");
  });

  it("matches a named employer by the provider's string company id", () => {
    const spec = specV2([
      requirement("worked-at-northwind", {
        companyIds: ["synthetic-company-1"],
        kind: "employer",
        quantifier: "any",
        values: ["Some Other Name"],
      }),
    ]);
    const [result] = evaluateSourcingChecklist(
      spec,
      row(
        exaProfile({
          currentEmployment: [
            {
              ...exaEntry("synthetic-company-1", "SDR", "2025-01-01", null),
              employerName: null,
            },
          ],
          pastEmployment: [],
        }),
      ),
      { asOfDateUtc },
    );
    expect(result!.checklistEvidence.requirements[0]!.status).toBe("pass");
  });

  it("labels a Crust profile's evidence crust and a LinkedIn import's import", () => {
    const spec = specV2([
      requirement("promoted", { kind: "promotion_count", max: null, min: 0 }),
    ]);
    const crustProfile = {
      currentEmployment: [],
      pastEmployment: [],
      schemaVersion: 4,
      schools: [],
    };
    const crust = evaluateSourcingChecklist(spec, row(crustProfile), {
      asOfDateUtc,
    })[0]!;
    expect(crust.checklistEvidence).toMatchObject({
      profileSchemaVersion: 4,
      provider: "crust",
    });
    const imported = evaluateSourcingChecklist(spec, row(crustProfile), {
      asOfDateUtc,
      provider: "import",
    })[0]!;
    expect(imported.checklistEvidence.provider).toBe("import");
  });
});

describe("employer definitions over Exa company facts", () => {
  const recentlyFunded = {
    id: "recently-funded",
    kind: "company_class",
    name: "Raised in the last year",
    predicate: {
      foundedAfter: null,
      fundingStages: null,
      maxHeadcount: null,
      minHeadcount: null,
      minTotalRaisedUsd: 0,
      raisedWithinMonths: 12,
    },
  };
  const definitionRequirement = requirement("funded", {
    definitionId: "recently-funded",
    kind: "employer_definition",
    minMonths: null,
    quantifier: "current",
  });

  it("passes raisedWithinMonths 12 from the snapshot's latest round alone", () => {
    const spec = specV2([definitionRequirement], [recentlyFunded]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
      companyFacts: new Map([["synthetic-company-1", exaFacts()]]),
    });
    const entry = result!.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("pass");
    expect(entry.evidence.companyRoundOn).toBe("2026-09-01");
  });

  it("fails a round older than the window and the grace band", () => {
    const spec = specV2([definitionRequirement], [recentlyFunded]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
      companyFacts: new Map([
        [
          "synthetic-company-1",
          exaFacts({ lastFundraiseOn: "2022-01-01", lastRoundType: "seed" }),
        ],
      ]),
    });
    expect(result!.checklistEvidence.requirements[0]!.status).toBe("fail");
  });

  it("reads an employer the lookup missed as unverified", () => {
    const spec = specV2([definitionRequirement], [recentlyFunded]);
    const [result] = evaluateSourcingChecklist(spec, row(exaProfile()), {
      asOfDateUtc,
      companyFacts: new Map([
        [
          "synthetic-company-1",
          exaFacts({
            headcountTotal: null,
            lastFundraiseOn: null,
            lastRoundType: null,
            totalInvestmentUsd: null,
            yearFounded: null,
          }),
        ],
      ]),
    });
    expect(result!.checklistEvidence.requirements[0]!.status).toBe(
      "unverified",
    );
  });

  it("reads a v1 notAcquired or notPublic over Exa facts as unverified, though the same null passes for Crust", () => {
    const v1 = sourcingChecklistSpecSchema.parse({
      definitions: [
        {
          id: "private-and-independent",
          kind: "company_class",
          name: "Independent",
          predicate: {
            foundedAfter: null,
            fundingStages: null,
            maxHeadcount: null,
            measured: "today",
            minHeadcount: null,
            minHeadcountGrowthPctPerYear: 0,
            minTotalRaisedUsd: 0,
            notAcquired: true,
            notPublic: true,
            raisedWithinMonths: null,
          },
        },
      ],
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["SDR"],
        },
      ],
      kind: "checklist",
      notes,
      ranking: [],
      requirements: [
        requirement("independent", {
          definitionId: "private-and-independent",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "current",
        }),
      ],
      schemaVersion: 1,
      sort: "stable",
    });
    const overExa = evaluateSourcingChecklist(v1, row(exaProfile()), {
      asOfDateUtc,
      companyFacts: new Map([["synthetic-company-1", exaFacts()]]),
    })[0]!;
    expect(overExa.checklistEvidence.requirements[0]!.status).toBe(
      "unverified",
    );

    const crustProfile = exaProfile({
      currentEmployment: [
        {
          companyId: 77,
          employerName: "Northwind Synthetic",
          endDate: null,
          startDate: { precision: "month", value: "2026-01" },
          title: "Senior SDR",
        },
      ],
      pastEmployment: [],
      schemaVersion: 4,
    });
    const overCrust = evaluateSourcingChecklist(v1, row(crustProfile), {
      asOfDateUtc,
      companyFacts: new Map([
        ["77", exaFacts({ provider: "crust", providerCompanyId: "77" })],
      ]),
    })[0]!;
    expect(overCrust.checklistEvidence.requirements[0]!.status).toBe("pass");
  });
});
