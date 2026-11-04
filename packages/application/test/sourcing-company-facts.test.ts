import { describe, expect, it, vi } from "vitest";

import {
  sourcingChecklistFundingStages,
  type SourcingChecklistDefinition,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import {
  collectEmployerCompanyIds,
  companyHistoryReserveMilli,
  employerDefinitionCloseness,
  employerDefinitionEvidence,
  ensureCompanyFacts,
  growthToday,
  growthWhileThere,
  headcountWhileThere,
  normalizeFundingStage,
  planCompanyHistoryNeeds,
  stageToday,
  stageWhileThere,
  type CompanyFundingRound,
  type CompanyFactsProviderPort,
  type CompanyFactsStorePort,
  type CompanyFactsView,
  type CompanyHistoryWrite,
  type CompanySnapshotWrite,
} from "../src/sourcing-company-facts.ts";
import type { SourcingEmployerStint } from "../src/sourcing-profile-facts.ts";

function facts(overrides: Partial<CompanyFactsView> = {}): CompanyFactsView {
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
    providerCompanyId: "1",
    snapshotObservedAt: "2025-12-01T00:00:00.000Z",
    totalInvestmentUsd: null,
    yearFounded: null,
    ...overrides,
  };
}

describe("collectEmployerCompanyIds", () => {
  it("gathers every distinct provider company id across current and past employment", () => {
    const ids = collectEmployerCompanyIds([
      {
        profileJson: {
          currentEmployment: [{ companyId: 1, employerName: "A" }],
          pastEmployment: [
            { companyId: 2, employerName: "B" },
            { companyId: 1, employerName: "A" },
          ],
        },
      },
      {
        profileJson: {
          currentEmployment: [{ companyId: 3, employerName: "C" }],
        },
      },
      { profileJson: { currentEmployment: [{ employerName: "No id" }] } },
    ]);
    expect(ids).toEqual(["1", "2", "3"]);
  });

  it("returns an empty array for rows with no dated companies", () => {
    expect(collectEmployerCompanyIds([{ profileJson: {} }])).toEqual([]);
  });
});

const asOf = Object.freeze({ precision: "day" as const, value: "2026-01-01" });

function stint(
  overrides: Partial<SourcingEmployerStint> = {},
): SourcingEmployerStint {
  return {
    providerCompanyId: "1",
    earliestStart: { precision: "day", value: "2024-01-01" },
    employerName: "Acme",
    isCurrent: true,
    knownSpanMonths: 24,
    latestEnd: null,
    promotions: 0,
    ...overrides,
  };
}

describe("growthWhileThere", () => {
  it("computes CAGR between the points nearest the stint's start and end", () => {
    const history = [
      { headcount: 1000, observedOn: "2024-01-01" },
      { headcount: 1440, observedOn: "2026-01-01" },
    ];
    // 1440/1000 over 24 months -> (1.44)^(0.5) - 1 = 0.2 -> 20%.
    expect(growthWhileThere(history, stint(), asOf)).toBe(20);
  });

  it("returns null for a stint shorter than six months", () => {
    const history = [
      { headcount: 1000, observedOn: "2025-08-01" },
      { headcount: 1100, observedOn: "2026-01-01" },
    ];
    expect(
      growthWhileThere(
        history,
        stint({ earliestStart: { precision: "day", value: "2025-08-01" } }),
        asOf,
      ),
    ).toBeNull();
  });

  it("returns null when no history point falls within 90 days of an anchor", () => {
    const history = [{ headcount: 1000, observedOn: "2020-01-01" }];
    expect(growthWhileThere(history, stint(), asOf)).toBeNull();
  });

  it("returns null for a past stint with no known end date", () => {
    const history = [{ headcount: 1000, observedOn: "2024-01-01" }];
    expect(
      growthWhileThere(
        history,
        stint({ isCurrent: false, latestEnd: null }),
        asOf,
      ),
    ).toBeNull();
  });
});

describe("growthToday", () => {
  it("reads the snapshot's stored 12-month figure", () => {
    expect(growthToday(facts({ growthPctTwelveMonthToday: 12.5 }))).toBe(12.5);
  });

  it("is null when the snapshot never reported one", () => {
    expect(growthToday(facts())).toBeNull();
  });
});

function checklistSpecWithDefinition(
  overrides: Partial<SourcingChecklistSpec> = {},
): SourcingChecklistSpec {
  return {
    definitions: [
      {
        id: "high-growth",
        kind: "company_class",
        name: "High-growth",
        predicate: {
          foundedAfter: null,
          measured: "while_there",
          minHeadcountGrowthPctPerYear: 20,
          minTotalRaisedUsd: 0,
          notAcquired: true,
          notPublic: true,
          fundingStages: null,
          minHeadcount: null,
          maxHeadcount: null,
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
        values: ["Engineer"],
      },
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "req",
        label: "Meets the definition",
        origin: "agent",
        rule: {
          definitionId: "high-growth",
          kind: "employer_definition",
          minMonths: null,
          quantifier: "any",
        },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
    ...overrides,
  };
}

describe("planCompanyHistoryNeeds", () => {
  const row = {
    profileJson: {
      currentEmployment: [
        {
          companyId: 1,
          employerName: "Acme",
          endDate: null,
          startDate: { precision: "day", value: "2024-01-01" },
          title: "Engineer",
        },
      ],
    },
  };

  it("names a company whose categorical snapshot already passes under a while_there definition", () => {
    const factsMap = new Map([["1", facts({ providerCompanyId: "1" })]]);
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [row],
        factsMap,
        asOf,
      ),
    ).toEqual(["1"]);
  });

  it("skips a company with no snapshot yet", () => {
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [row],
        new Map(),
        asOf,
      ),
    ).toEqual([]);
  });

  it("skips a company that fails the categorical parts (no history could change that)", () => {
    const factsMap = new Map([
      ["1", facts({ acquisitionStatus: "acquired", providerCompanyId: "1" })],
    ]);
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [row],
        factsMap,
        asOf,
      ),
    ).toEqual([]);
  });

  it("skips a stint shorter than six months", () => {
    const shortRow = {
      profileJson: {
        currentEmployment: [
          {
            companyId: 1,
            employerName: "Acme",
            endDate: null,
            startDate: { precision: "day", value: "2025-11-01" },
            title: "Engineer",
          },
        ],
      },
    };
    const factsMap = new Map([["1", facts({ providerCompanyId: "1" })]]);
    expect(
      planCompanyHistoryNeeds(
        checklistSpecWithDefinition(),
        [shortRow],
        factsMap,
        asOf,
      ),
    ).toEqual([]);
  });

  it("scopes a current-quantifier predicate to current stints", () => {
    const rowWithPast = {
      profileJson: {
        currentEmployment: row.profileJson.currentEmployment,
        pastEmployment: [
          {
            companyId: 2,
            employerName: "Globex",
            endDate: { precision: "day", value: "2021-01-01" },
            startDate: { precision: "day", value: "2018-01-01" },
            title: "Engineer",
          },
        ],
      },
    };
    const factsMap = new Map([
      ["1", facts({ providerCompanyId: "1" })],
      ["2", facts({ providerCompanyId: "2" })],
    ]);
    const withQuantifier = (quantifier: "any" | "current" | "past") =>
      checklistSpecWithDefinition({
        requirements: [
          {
            allowance: { max: null, min: null },
            id: "req",
            label: "Meets the definition",
            origin: "agent",
            rule: {
              definitionId: "high-growth",
              kind: "employer_definition",
              minMonths: null,
              quantifier,
            },
          },
        ],
      });
    expect(
      planCompanyHistoryNeeds(
        withQuantifier("current"),
        [rowWithPast],
        factsMap,
        asOf,
      ),
    ).toEqual(["1"]);
    expect(
      planCompanyHistoryNeeds(
        withQuantifier("past"),
        [rowWithPast],
        factsMap,
        asOf,
      ),
    ).toEqual(["2"]);
    expect(
      planCompanyHistoryNeeds(
        withQuantifier("any"),
        [rowWithPast],
        factsMap,
        asOf,
      ),
    ).toEqual(["1", "2"]);
  });

  it("returns nothing when every definition is measured today", () => {
    const spec = checklistSpecWithDefinition({
      definitions: [
        {
          id: "high-growth",
          kind: "company_class",
          name: "High-growth",
          predicate: {
            foundedAfter: null,
            measured: "today",
            minHeadcountGrowthPctPerYear: 20,
            minTotalRaisedUsd: 0,
            notAcquired: true,
            notPublic: true,
            fundingStages: null,
            minHeadcount: null,
            maxHeadcount: null,
            raisedWithinMonths: null,
          },
        },
      ],
    });
    const factsMap = new Map([["1", facts({ providerCompanyId: "1" })]]);
    expect(planCompanyHistoryNeeds(spec, [row], factsMap, asOf)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// PRO-311: company stage, size and minimum stint length
// ---------------------------------------------------------------------------

type DefinitionPredicate = SourcingChecklistDefinition["predicate"];

function definition(
  predicate: Partial<DefinitionPredicate> = {},
): SourcingChecklistDefinition {
  return {
    id: "def",
    kind: "company_class",
    name: "Definition",
    predicate: {
      foundedAfter: null,
      fundingStages: null,
      maxHeadcount: null,
      measured: "while_there",
      minHeadcount: null,
      minHeadcountGrowthPctPerYear: 0,
      minTotalRaisedUsd: 0,
      notAcquired: false,
      notPublic: false,
      raisedWithinMonths: null,
      ...predicate,
    },
  };
}

function rounds(
  entries: readonly (readonly [string, string])[],
): readonly CompanyFundingRound[] {
  return entries.map(([announcedOn, roundType]) => ({
    amountUsd: null,
    announcedOn,
    roundType,
  }));
}

const ladder = rounds([
  ["2018-01-15", "series_a"],
  ["2019-03-15", "series_b"],
  ["2021-05-15", "series_c"],
  ["2023-02-15", "series_d"],
  ["2025-02-15", "series_e"],
]);

function pastStint(
  start: string | null,
  end: string | null,
  overrides: Partial<SourcingEmployerStint> = {},
): SourcingEmployerStint {
  return stint({
    earliestStart:
      start === null
        ? null
        : { precision: start.length === 4 ? "year" : "month", value: start },
    isCurrent: false,
    knownSpanMonths: 24,
    latestEnd:
      end === null
        ? null
        : { precision: end.length === 4 ? "year" : "month", value: end },
    ...overrides,
  });
}

function currentStint(start: string | null): SourcingEmployerStint {
  return stint({
    earliestStart:
      start === null
        ? null
        : { precision: start.length === 4 ? "year" : "month", value: start },
    isCurrent: true,
    latestEnd: null,
  });
}

function close(
  predicate: Partial<DefinitionPredicate>,
  view: CompanyFactsView,
  target: SourcingEmployerStint,
  minMonths: number | null = null,
  allowanceMin: number | null = null,
  asOfOverride: { precision: "day"; value: string } = asOf,
) {
  return employerDefinitionCloseness(
    definition(predicate),
    view,
    target,
    allowanceMin,
    asOfOverride,
    minMonths,
  );
}

describe("normalizeFundingStage", () => {
  it.each(sourcingChecklistFundingStages)("maps %s to itself", (stage) => {
    expect(normalizeFundingStage(stage)).toBe(stage);
  });

  it.each(["post_ipo_debt", "post_ipo_equity", "post_ipo_secondary"])(
    "maps %s to ipo",
    (token) => {
      expect(normalizeFundingStage(token)).toBe("ipo");
    },
  );

  it.each([
    "debt_financing",
    "secondary_market",
    "series_unknown",
    "corporate_round",
    "private_equity",
    "Series C",
    "",
    null,
  ])("maps %j to no stage", (token) => {
    expect(normalizeFundingStage(token)).toBeNull();
  });
});

describe("stageWhileThere", () => {
  it("reads every stage held across a past stint", () => {
    const reading = stageWhileThere(
      pastStint("2020", "2022"),
      facts({ fundingRounds: ladder }),
      asOf,
    );
    expect(reading).toEqual({
      atEnd: "series_c",
      complete: true,
      held: ["series_b", "series_c"],
    });
  });

  it("holds the stage in force at the start when no round fell inside the stint", () => {
    expect(
      stageWhileThere(
        pastStint("2023-06", "2024-12"),
        facts({ fundingRounds: ladder }),
        asOf,
      ),
    ).toEqual({ atEnd: "series_d", complete: true, held: ["series_d"] });
  });

  it("runs a current stint to the as-of date", () => {
    expect(
      stageWhileThere(
        currentStint("2020"),
        facts({ fundingRounds: ladder }),
        asOf,
      )?.held,
    ).toEqual(["series_b", "series_c", "series_d", "series_e"]);
  });

  it("returns null for a past stint with no end date", () => {
    expect(stageWhileThere(pastStint("2020", null), facts(), asOf)).toBeNull();
  });

  it("is incomplete before the first known round: no earlier round is not unfunded", () => {
    expect(
      stageWhileThere(
        pastStint("2016", "2017"),
        facts({ fundingRounds: ladder }),
        asOf,
      ),
    ).toEqual({ atEnd: null, complete: false, held: [] });
  });

  it("uses the snapshot's dated last round as the only dated round", () => {
    const view = facts({
      lastFundraiseOn: "2024-05-15",
      lastRoundType: "series_c",
    });
    expect(
      stageWhileThere(pastStint("2022-01", "2024-12"), view, asOf),
    ).toEqual({ atEnd: "series_c", complete: false, held: ["series_c"] });
  });

  it("extends the cached rounds with a later snapshot round", () => {
    const view = facts({
      fundingRounds: rounds([["2021-05-15", "series_c"]]),
      lastFundraiseOn: "2025-06-01",
      lastRoundType: "series_d",
    });
    expect(stageWhileThere(currentStint("2024"), view, asOf)?.atEnd).toBe(
      "series_d",
    );
  });

  it("ignores a neutral snapshot round", () => {
    const view = facts({
      fundingRounds: rounds([["2021-05-15", "series_c"]]),
      lastFundraiseOn: "2025-06-01",
      lastRoundType: "debt_financing",
    });
    expect(stageWhileThere(currentStint("2024"), view, asOf)?.atEnd).toBe(
      "series_c",
    );
  });

  it("treats an unknown round as an unknown stage that ends the known run", () => {
    const view = facts({
      fundingRounds: rounds([
        ["2019-03-15", "series_b"],
        ["2021-05-15", "series_unknown"],
        ["2024-02-15", "series_d"],
      ]),
    });
    expect(stageWhileThere(pastStint("2020", "2022"), view, asOf)).toEqual({
      atEnd: null,
      complete: false,
      held: ["series_b"],
    });
  });

  it("skips a neutral round without changing the stage", () => {
    const view = facts({
      fundingRounds: rounds([
        ["2019-03-15", "series_b"],
        ["2021-05-15", "debt_financing"],
        ["2022-05-15", "series_c"],
      ]),
    });
    expect(
      stageWhileThere(pastStint("2020", "2023"), view, asOf)?.held,
    ).toEqual(["series_b", "series_c"]);
  });

  it("lets the later stage win a same-day tie", () => {
    const view = facts({
      fundingRounds: rounds([
        ["2021-05-15", "series_c"],
        ["2021-05-15", "series_b"],
      ]),
    });
    expect(stageWhileThere(currentStint("2022"), view, asOf)?.atEnd).toBe(
      "series_c",
    );
  });

  it("reads a stint with no start date only by its end state", () => {
    expect(
      stageWhileThere(
        pastStint(null, "2022"),
        facts({ fundingRounds: ladder }),
        asOf,
      ),
    ).toEqual({ atEnd: "series_c", complete: false, held: ["series_c"] });
  });

  it("treats the IPO date as the ipo stage", () => {
    const view = facts({ ipoOn: "2021-07-15" });
    expect(
      stageWhileThere(pastStint("2020", "2022"), view, asOf)?.held,
    ).toEqual(["ipo"]);
  });
});

describe("stageToday", () => {
  it("is the latest known stage", () => {
    expect(stageToday(facts({ fundingRounds: ladder }), asOf)).toBe("series_e");
  });

  it("is null after an unknown round", () => {
    expect(
      stageToday(
        facts({
          fundingRounds: rounds([
            ["2021-05-15", "series_c"],
            ["2024-05-15", "series_unknown"],
          ]),
        }),
        asOf,
      ),
    ).toBeNull();
  });

  it("falls back to the snapshot's undated last round when nothing is dated", () => {
    expect(stageToday(facts({ lastRoundType: "series_c" }), asOf)).toBe(
      "series_c",
    );
    expect(stageToday(facts({ lastRoundType: "corporate_round" }), asOf)).toBe(
      null,
    );
  });
});

describe("headcountWhileThere", () => {
  const history = [
    { headcount: 100, observedOn: "2022-06-01" },
    { headcount: 400, observedOn: "2024-06-01" },
  ];

  it("reads the point nearest the stint's midpoint", () => {
    // 2022-01-01 to 2023-01-01 has its midpoint near 2022-07-01.
    expect(
      headcountWhileThere(history, pastStint("2022-01", "2023-01"), asOf),
    ).toBe(100);
  });

  it("is null when the nearest point is more than ninety days away", () => {
    expect(
      headcountWhileThere(
        [{ headcount: 100, observedOn: "2022-01-01" }],
        pastStint("2022-07", "2022-09"),
        asOf,
      ),
    ).toBeNull();
  });

  it("is null without a start date", () => {
    expect(headcountWhileThere(history, pastStint(null, "2023"), asOf)).toBe(
      null,
    );
  });

  it("ends a current stint at the as-of date", () => {
    // 2024-01-01 to 2026-01-01: midpoint 2025-01-01, nearest point 2024-06-01
    // is 214 days away, so nothing qualifies; a closer point does.
    expect(headcountWhileThere(history, currentStint("2024-01"), asOf)).toBe(
      null,
    );
    expect(
      headcountWhileThere(
        [...history, { headcount: 700, observedOn: "2025-01-10" }],
        currentStint("2024-01"),
        asOf,
      ),
    ).toBe(700);
  });
});

describe("employerDefinitionCloseness: stage while there", () => {
  const seriesC = { fundingStages: ["series_c" as const] };

  it("passes someone who left at Series C from a company now at Series E (A1)", () => {
    const outcome = close(
      seriesC,
      facts({ fundingRounds: ladder, historyStatus: "complete" }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.stageMeasured).toBe("while_there");
  });

  it("is undecided before the first known round even though today's stage would have matched (R1)", () => {
    const outcome = close(
      { fundingStages: ["series_e"] },
      facts({ fundingRounds: ladder, historyStatus: "complete" }),
      pastStint("2016", "2017"),
    );
    expect(outcome.closeness).toBeNull();
    expect(outcome.companyStage).toBeNull();
    expect(outcome.stageMeasured).toBeNull();
  });

  it("fails a stint spent entirely at another stage", () => {
    const outcome = close(
      seriesC,
      facts({ fundingRounds: ladder }),
      pastStint("2023-06", "2024-12"),
    );
    expect(outcome.closeness).toBe(0);
    expect(outcome.companyStage).toBe("series_d");
    expect(outcome.stageMeasured).toBe("while_there");
  });

  it("passes a current stint that spans the stage", () => {
    const outcome = close(
      seriesC,
      facts({ fundingRounds: ladder }),
      currentStint("2020"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyStage).toBe("series_c");
  });

  it("is decided from the snapshot alone when its last round predates the stint", () => {
    const outcome = close(
      seriesC,
      facts({ lastFundraiseOn: "2021-03-15", lastRoundType: "series_c" }),
      currentStint("2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.stageMeasured).toBe("while_there");
  });

  it("passes on the snapshot's last round when it falls inside the stint", () => {
    const outcome = close(
      seriesC,
      facts({ lastFundraiseOn: "2024-05-15", lastRoundType: "series_c" }),
      pastStint("2022-01", "2024-12"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyStage).toBe("series_c");
  });

  it("does not let today's stage stand in once a dated round is known (R1)", () => {
    const view = facts({
      lastFundraiseOn: "2025-02-15",
      lastRoundType: "series_e",
    });
    // The company is at Series E today, which the past stint never saw.
    const past = close(
      { fundingStages: ["series_e"] },
      view,
      pastStint("2020", "2022"),
    );
    // A current stint begun before the round cannot name its own start stage.
    const current = close(seriesC, view, currentStint("2022"));
    for (const outcome of [past, current]) {
      expect(outcome.closeness).toBeNull();
      expect(outcome.companyStage).toBeNull();
      expect(outcome.stageMeasured).toBeNull();
    }
  });

  it("is undecided when the snapshot's only round is non-equity", () => {
    const outcome = close(
      seriesC,
      facts({ lastFundraiseOn: "2024-05-15", lastRoundType: "debt_financing" }),
      pastStint("2022-01", "2024-12"),
    );
    expect(outcome.closeness).toBeNull();
  });

  it("is undecided across an unknown round (R1)", () => {
    const outcome = close(
      seriesC,
      facts({
        fundingRounds: rounds([
          ["2019-03-15", "series_b"],
          ["2021-05-15", "series_unknown"],
          ["2024-02-15", "series_d"],
        ]),
        historyStatus: "complete",
      }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBeNull();
  });

  it("ignores a non-equity round between two stages", () => {
    const outcome = close(
      seriesC,
      facts({
        fundingRounds: rounds([
          ["2019-03-15", "series_b"],
          ["2021-05-15", "debt_financing"],
          ["2022-05-15", "series_c"],
        ]),
      }),
      pastStint("2020", "2023"),
    );
    expect(outcome.closeness).toBe(1);
  });

  it("uses today's stage for a past stint with no end date and labels it today (A2)", () => {
    const outcome = close(
      seriesC,
      facts({ fundingRounds: rounds([["2021-05-15", "series_c"]]) }),
      pastStint("2020", null),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.stageMeasured).toBe("today");
    expect(outcome.companyStage).toBe("series_c");
  });

  it("uses an undated last round and labels it today (A2)", () => {
    const outcome = close(
      seriesC,
      facts({ lastRoundType: "series_c" }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.stageMeasured).toBe("today");
  });

  it("reads a stint with no start date by its end state", () => {
    const view = facts({ fundingRounds: ladder });
    expect(close(seriesC, view, pastStint(null, "2022")).closeness).toBe(1);
    expect(close(seriesC, view, pastStint(null, "2024")).closeness).toBeNull();
  });

  it("passes the ipo stage from the IPO date", () => {
    const outcome = close(
      { fundingStages: ["ipo"] },
      facts({ ipoOn: "2021-07-15" }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyStage).toBe("ipo");
  });

  it("measures a today definition by today's stage and never needs history", () => {
    const view = facts({
      lastFundraiseOn: "2024-05-15",
      lastRoundType: "series_c",
    });
    const outcome = close(
      { fundingStages: ["series_c"], measured: "today" },
      view,
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.stageMeasured).toBe("today");
  });

  it("is undecided without a snapshot", () => {
    expect(
      employerDefinitionCloseness(
        definition(seriesC),
        undefined,
        currentStint("2022"),
        null,
        asOf,
        null,
      ).closeness,
    ).toBeNull();
    expect(
      close(seriesC, facts({ snapshotObservedAt: null }), currentStint("2022"))
        .closeness,
    ).toBeNull();
  });

  it("is undecided for a snapshot cached before stage fields were kept", () => {
    expect(close(seriesC, facts(), currentStint("2022")).closeness).toBeNull();
  });
});

describe("employerDefinitionCloseness: headcount", () => {
  const bounds = { maxHeadcount: 200, minHeadcount: 50 };
  const history = [{ headcount: 120, observedOn: "2022-07-01" }];

  it("passes on the cached headcount nearest the midpoint", () => {
    const outcome = close(
      bounds,
      facts({ history }),
      pastStint("2022-01", "2023-01"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyHeadcount).toBe(120);
    expect(outcome.stageMeasured).toBe("while_there");
  });

  it("fails on a cached headcount outside the range", () => {
    const outcome = close(
      bounds,
      facts({ history: [{ headcount: 400, observedOn: "2022-07-01" }] }),
      pastStint("2022-01", "2023-01"),
    );
    expect(outcome.closeness).toBe(0);
    expect(outcome.companyHeadcount).toBe(400);
  });

  it("falls back to today's headcount and labels it today", () => {
    const outcome = close(
      bounds,
      facts({ headcountTotal: 150 }),
      pastStint("2022-01", "2023-01"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyHeadcount).toBe(150);
    expect(outcome.stageMeasured).toBe("today");
  });

  it("is undecided with no history and no snapshot headcount", () => {
    expect(
      close(bounds, facts(), pastStint("2022-01", "2023-01")).closeness,
    ).toBeNull();
  });

  it("applies a lone bound", () => {
    const view = facts({ headcountTotal: 30 });
    expect(
      close({ minHeadcount: 50 }, view, currentStint("2022")).closeness,
    ).toBe(0);
    expect(
      close({ maxHeadcount: 50 }, view, currentStint("2022")).closeness,
    ).toBe(1);
  });

  it("decides a past stint with no history on today's headcount", () => {
    expect(
      close(bounds, facts({ headcountTotal: 80 }), pastStint(null, "2023"))
        .closeness,
    ).toBe(1);
  });
});

describe("employerDefinitionCloseness: minimum stint length", () => {
  const plain = facts();

  it.each([
    [36, 1],
    [35, 2 / 3],
    [34, 1 / 3],
  ])(
    "scores a 36-month floor over a %i-month stint as %d",
    (span, expected) => {
      const outcome = close({}, plain, stint({ knownSpanMonths: span }), 36);
      expect(outcome.closeness).toBeCloseTo(expected, 5);
      expect(outcome.months).toBe(span);
    },
  );

  it("is undecided when the span is unknown", () => {
    const outcome = close({}, plain, stint({ knownSpanMonths: null }), 36);
    expect(outcome.closeness).toBeNull();
    expect(outcome.months).toBeNull();
  });

  it("writes no months when the rule has no floor", () => {
    expect(close({}, plain, stint()).months).toBeNull();
  });
});

describe("employerDefinitionCloseness: combinations", () => {
  it("scores the weaker of growth and duration", () => {
    const outcome = close(
      {
        fundingStages: ["series_c"],
        minHeadcountGrowthPctPerYear: 20,
        measured: "while_there",
      },
      facts({
        growthPctTwelveMonthToday: 15,
        lastFundraiseOn: "2021-03-15",
        lastRoundType: "series_c",
      }),
      currentStint("2022"),
      null,
      10,
    );
    expect(outcome.closeness).toBeCloseTo(0.5, 5);
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.growthPctPerYear).toBe(15);
    expect(outcome.growthMeasured).toBe("today");
  });

  it("lets a definite stage fail decide although growth is unknown", () => {
    const outcome = close(
      { fundingStages: ["seed"], minHeadcountGrowthPctPerYear: 20 },
      facts({ fundingRounds: ladder }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(0);
  });

  it("short-circuits an acquired company before any stage evidence", () => {
    const outcome = close(
      { fundingStages: ["series_c"], notAcquired: true },
      facts({ acquisitionStatus: "acquired", fundingRounds: ladder }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(0);
    expect(outcome.companyStage).toBeNull();
    expect(outcome.stageMeasured).toBeNull();
  });

  it("needs no growth figure at a floor of zero, even for a shrinking company", () => {
    const outcome = close(
      { fundingStages: ["series_c"] },
      facts({
        growthPctTwelveMonthToday: -30,
        lastFundraiseOn: "2021-03-15",
        lastRoundType: "series_c",
      }),
      currentStint("2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.growthMeasured).toBeNull();
    expect(outcome.growthPctPerYear).toBeNull();
  });

  it("keeps a growth-only definition's closeness and evidence", () => {
    const outcome = close(
      { minHeadcountGrowthPctPerYear: 20 },
      facts({ growthPctTwelveMonthToday: 30 }),
      currentStint("2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.growthPctPerYear).toBe(30);
    expect(outcome.growthMeasured).toBe("today");
    expect(outcome.companyStage).toBeNull();
    expect(outcome.companyHeadcount).toBeNull();
    expect(outcome.stageMeasured).toBeNull();
    expect(outcome.months).toBeNull();
  });
});

describe("employerDefinitionCloseness: raisedWithinMonths beside the other operands", () => {
  const seriesC = { fundingStages: ["series_c" as const] };
  const decided = facts({ fundingRounds: ladder, historyStatus: "complete" });

  it("still fails a definite fail from another operand", () => {
    const outcome = close(
      { notAcquired: true, raisedWithinMonths: 12 },
      facts({ acquisitionStatus: "acquired", fundingRounds: ladder }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(0);
  });

  it("reads a null window exactly as before", () => {
    expect(
      close(
        { ...seriesC, raisedWithinMonths: null },
        decided,
        pastStint("2020", "2022"),
      ),
    ).toEqual(close(seriesC, decided, pastStint("2020", "2022")));
  });
});

describe("employerDefinitionCloseness: raised within (PRO-317)", () => {
  const target = pastStint("2020", "2022");
  const milestone = {
    fundingStages: ["series_c" as const],
    measured: "today" as const,
    raisedWithinMonths: 12,
  };
  const lastRound = (on: string | null, type: string | null) =>
    facts({ lastFundraiseOn: on, lastRoundType: type });
  const complete = (
    entries: readonly (readonly [string, string])[],
    overrides: Partial<CompanyFactsView> = {},
  ) =>
    facts({
      fundingRounds: rounds(entries),
      historyStatus: "complete",
      ...overrides,
    });

  /** Asserts the evidence contract for a round (E1 to E3): the round's own
   * stage and date, never a `stageMeasured` label or a headcount. */
  function expectRound(
    outcome: ReturnType<typeof close>,
    closeness: number,
    stage: string | null,
    on: string | null,
  ): void {
    if (closeness === 0 || closeness === 1) {
      expect(outcome.closeness).toBe(closeness);
    } else {
      expect(outcome.closeness).toBeCloseTo(closeness, 3);
    }
    expect(outcome.companyStage).toBe(stage);
    expect(outcome.companyRoundOn).toBe(on);
    expect(outcome.stageMeasured).toBeNull();
    expect(outcome.companyHeadcount).toBeNull();
  }

  function expectNotKnown(outcome: ReturnType<typeof close>): void {
    expect(outcome.closeness).toBeNull();
    expect(outcome.companyStage).toBeNull();
    expect(outcome.companyRoundOn).toBeNull();
    expect(outcome.stageMeasured).toBeNull();
    expect(outcome.companyHeadcount).toBeNull();
  }

  it("row 1: passes on a wanted last round inside the window", () => {
    expectRound(
      close(milestone, lastRound("2025-06-15", "series_c"), target),
      1,
      "series_c",
      "2025-06-15",
    );
  });

  it.each(["2025-01-01", "2026-01-01", "2026-01-20"])(
    "row 2: counts a wanted round on %s as inside the window (R1)",
    (on) => {
      expectRound(
        close(milestone, lastRound(on, "series_c"), target),
        1,
        "series_c",
        on,
      );
    },
  );

  it.each([
    ["2024-12-31", 0.9946],
    ["2024-11-16", 0.75],
    ["2024-10-01", 0.5],
  ])("row 3: scales the three-month grace band, %s", (on, closeness) => {
    expectRound(
      close(milestone, lastRound(on, "series_c"), target),
      closeness,
      "series_c",
      on,
    );
  });

  it("row 4: fails the day before the grace band", () => {
    expectRound(
      close(milestone, lastRound("2024-09-30", "series_c"), target),
      0,
      "series_c",
      "2024-09-30",
    );
  });

  it.each([
    ["debt_financing", null],
    [null, null],
  ])(
    "row 5: fails when the newest round, a %s one, is too old",
    (type, stage) => {
      expectRound(
        close(milestone, lastRound("2023-06-10", type), target),
        0,
        stage,
        "2023-06-10",
      );
    },
  );

  it.each(["2025-06-15", "2024-11-16"])(
    "row 6: fails a newest round below every wanted stage, %s",
    (on) => {
      expectRound(
        close(milestone, lastRound(on, "series_b"), target),
        0,
        "series_b",
        on,
      );
    },
  );

  it("row 7: is not known when the last round is a later stage", () => {
    expectNotKnown(
      close(milestone, lastRound("2025-06-15", "series_d"), target),
    );
  });

  it.each(["debt_financing", "series_unknown"])(
    "row 8: is not known when the last round is %s",
    (type) => {
      expectNotKnown(close(milestone, lastRound("2025-06-15", type), target));
    },
  );

  it("row 9: is not known when the last round has a type and no date", () => {
    expectNotKnown(close(milestone, lastRound(null, "series_c"), target));
  });

  it("row 10: is not known, never not met, with no funding record", () => {
    expectNotKnown(close(milestone, facts(), target));
  });

  it.each([
    ["series_unknown", null],
    ["series_a", "series_a"],
    [null, null],
  ])(
    "row 11: with no stages, a %s round counts as an equity round",
    (type, stage) => {
      expectRound(
        close(
          { ...milestone, fundingStages: null },
          lastRound("2025-06-15", type),
          target,
        ),
        1,
        stage,
        "2025-06-15",
      );
    },
  );

  it("row 12: with no stages, a grant is not an equity round", () => {
    expectNotKnown(
      close(
        { ...milestone, fundingStages: null },
        lastRound("2025-06-15", "grant"),
        target,
      ),
    );
  });

  it("row 13: with no stages, a post-IPO equity round counts and is not the IPO (R5)", () => {
    expectRound(
      close(
        { ...milestone, fundingStages: null },
        facts({
          ipoOn: "2015-05-01",
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "post_ipo_equity",
        }),
        target,
      ),
      1,
      null,
      "2025-06-15",
    );
  });

  it("row 14: with no stages, a post-IPO debt round does not count", () => {
    expectNotKnown(
      close(
        { ...milestone, fundingStages: null },
        facts({
          ipoOn: "2015-05-01",
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "post_ipo_debt",
        }),
        target,
      ),
    );
  });

  it("row 15: with no stages, an old IPO and no last round is not known", () => {
    expectNotKnown(
      close(
        { ...milestone, fundingStages: null },
        facts({ ipoOn: "2015-05-01" }),
        target,
      ),
    );
  });

  it.each([null, ["ipo" as const]])(
    "row 16: reads a recent IPO date as an IPO round, stages %j",
    (fundingStages) => {
      expectRound(
        close(
          { ...milestone, fundingStages, raisedWithinMonths: 18 },
          facts({ ipoOn: "2025-03-01" }),
          target,
        ),
        1,
        "ipo",
        "2025-03-01",
      );
    },
  );

  it("row 17: fails an IPO-only milestone for a company public long ago", () => {
    expectRound(
      close(
        { ...milestone, fundingStages: ["ipo"], raisedWithinMonths: 18 },
        facts({ ipoOn: "2015-05-01" }),
        target,
      ),
      0,
      "ipo",
      "2015-05-01",
    );
  });

  it("row 18: a post-IPO equity round is never the IPO (R5)", () => {
    expectRound(
      close(
        { ...milestone, fundingStages: ["ipo"], raisedWithinMonths: 18 },
        facts({
          ipoOn: "2015-05-01",
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "post_ipo_equity",
        }),
        target,
      ),
      0,
      null,
      "2025-06-15",
    );
  });

  it("row 19: an IPO-only milestone with no IPO date is not known", () => {
    expectNotKnown(
      close(
        { ...milestone, fundingStages: ["ipo"], raisedWithinMonths: 18 },
        facts({
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "post_ipo_equity",
        }),
        target,
      ),
    );
  });

  it("row 20: fails an IPO-only milestone when the newest round is the growth stage below it (R9)", () => {
    expectRound(
      close(
        { ...milestone, fundingStages: ["ipo"] },
        lastRound("2025-06-15", "growth"),
        target,
      ),
      0,
      "growth",
      "2025-06-15",
    );
  });

  it("row 21: a recent IPO date alone does not settle a staged milestone", () => {
    expectNotKnown(close(milestone, facts({ ipoOn: "2025-03-01" }), target));
  });

  it("row 22: an old IPO date fails a staged milestone", () => {
    expectRound(
      close(milestone, facts({ ipoOn: "2015-03-01" }), target),
      0,
      "ipo",
      "2015-03-01",
    );
  });

  it("row 23: passes on the newest of two wanted rounds in complete history", () => {
    expectRound(
      close(
        milestone,
        complete([
          ["2025-02-15", "series_c"],
          ["2025-08-15", "series_c"],
        ]),
        target,
      ),
      1,
      "series_c",
      "2025-08-15",
    );
  });

  it.each([
    ["2025-02-15", "2025-08-15"],
    ["2025-08-15", "2025-08-15"],
  ])(
    "row 24: with two wanted stages the newest wanted round is the evidence, %s / %s",
    (cDay, dDay) => {
      expectRound(
        close(
          { ...milestone, fundingStages: ["series_c", "series_d"] },
          complete([
            [cDay, "series_c"],
            [dDay, "series_d"],
          ]),
          target,
        ),
        1,
        "series_d",
        "2025-08-15",
      );
    },
  );

  it("row 25: a wanted round earlier in complete history passes though the last round is later", () => {
    expectRound(
      close(
        milestone,
        complete(
          [
            ["2025-02-15", "series_c"],
            ["2025-08-15", "series_d"],
          ],
          { lastFundraiseOn: "2025-08-15", lastRoundType: "series_d" },
        ),
        target,
      ),
      1,
      "series_c",
      "2025-02-15",
    );
  });

  it("row 26: a wanted round in the band is a near miss though a later round exists", () => {
    expectRound(
      close(
        milestone,
        complete([
          ["2024-11-16", "series_c"],
          ["2025-08-15", "series_d"],
        ]),
        target,
      ),
      0.75,
      "series_c",
      "2024-11-16",
    );
  });

  it.each([
    [[["2023-02-15", "series_c"]] as const],
    [
      [
        ["2025-03-15", "debt_financing"],
        ["2023-02-15", "series_c"],
      ] as const,
    ],
  ])(
    "row 27: fails when complete history reaching the last round holds no recent wanted round, %#",
    (extra) => {
      expectRound(
        close(
          milestone,
          complete([...extra, ["2025-08-15", "series_d"]], {
            lastFundraiseOn: "2025-08-15",
            lastRoundType: "series_d",
          }),
          target,
        ),
        0,
        "series_d",
        "2025-08-15",
      );
    },
  );

  it("row 27: complete history that does not reach the snapshot's last round does not settle it (R11)", () => {
    expectNotKnown(
      close(
        milestone,
        complete([
          ["2023-02-15", "series_c"],
          ["2025-08-15", "series_d"],
        ]),
        target,
      ),
    );
  });

  it("row 28: an untyped recent round in complete history keeps it not known", () => {
    expectNotKnown(
      close(
        milestone,
        complete(
          [
            ["2025-03-15", "series_unknown"],
            ["2025-08-15", "series_d"],
          ],
          { lastFundraiseOn: "2025-08-15", lastRoundType: "series_d" },
        ),
        target,
      ),
    );
  });

  it("row 29: a stale complete cache cannot overturn a later snapshot round (R11)", () => {
    expectNotKnown(
      close(
        milestone,
        complete([["2023-02-15", "series_b"]], {
          lastFundraiseOn: "2025-08-15",
          lastRoundType: "series_d",
        }),
        target,
      ),
    );
  });

  it("row 30: a cached round newer than an older snapshot round passes", () => {
    expectRound(
      close(
        milestone,
        complete(
          [
            ["2024-01-15", "series_b"],
            ["2025-07-15", "series_c"],
          ],
          { lastFundraiseOn: "2024-01-15", lastRoundType: "series_b" },
        ),
        target,
      ),
      1,
      "series_c",
      "2025-07-15",
    );
  });

  it.each([
    ["2025-06-15", 1],
    ["2023-06-15", 0],
  ])(
    "row 31: dates an undated typed last round from the cache, %s",
    (on, closeness) => {
      expectRound(
        close(
          milestone,
          complete([[on, "series_c"]], { lastRoundType: "series_c" }),
          target,
        ),
        closeness,
        "series_c",
        on,
      );
    },
  );

  it.each([
    complete([["2023-06-15", "series_b"]], { lastRoundType: "series_c" }),
    complete([], { lastRoundType: "series_c" }),
  ])(
    "row 32: an undated typed last round the cache cannot match is not known, %#",
    (view) => {
      expectNotKnown(close(milestone, view, target));
    },
  );

  it("row 33: cached rounds with no last-round fields on the snapshot are not known", () => {
    expectNotKnown(
      close(milestone, complete([["2023-06-15", "series_c"]]), target),
    );
  });

  it("row 34: a last round between two wanted stages is not known", () => {
    expectNotKnown(
      close(
        { ...milestone, fundingStages: ["series_a", "series_c"] },
        lastRound("2025-06-15", "series_b"),
        target,
      ),
    );
  });

  it.each([
    ["2026-02-28", 1],
    ["2026-02-27", 0.9946],
    ["2025-11-28", 0.5],
    ["2025-11-27", 0],
  ])(
    "row 35: clamps 31 May less three months to 28 February, round on %s",
    (on, closeness) => {
      expectRound(
        close(
          { ...milestone, raisedWithinMonths: 3 },
          lastRound(on, "series_c"),
          target,
          null,
          null,
          { precision: "day", value: "2026-05-31" },
        ),
        closeness,
        "series_c",
        on,
      );
    },
  );

  it("reads the same facts the same under today and while_there", () => {
    const view = lastRound("2025-06-15", "series_c");
    expect(
      close({ ...milestone, measured: "while_there" }, view, target),
    ).toEqual(close({ ...milestone, measured: "today" }, view, target));
  });

  it("reads the same for a current, a past and an undated stint", () => {
    const view = lastRound("2025-06-15", "series_c");
    const expected = close(milestone, view, target);
    expect(expected.closeness).toBe(1);
    for (const other of [
      currentStint("2023"),
      pastStint("2010", "2011"),
      pastStint(null, null),
    ]) {
      expect(close(milestone, view, other)).toEqual(expected);
    }
  });

  it("fails an acquired company with no round evidence, and is not known for an unknown founding year", () => {
    const acquired = close(
      { ...milestone, notAcquired: true },
      facts({
        acquisitionStatus: "acquired",
        description: null,
        descriptionObservedAt: null,
        lastFundraiseOn: "2025-06-15",
        lastRoundType: "series_c",
      }),
      target,
    );
    expect(acquired.closeness).toBe(0);
    expect(acquired.companyRoundOn).toBeNull();
    expect(acquired.companyStage).toBeNull();

    expectNotKnown(
      close(
        { ...milestone, foundedAfter: 2010 },
        lastRound("2025-06-15", "series_c"),
        target,
      ),
    );
  });

  describe("beside a headcount range and growth (section 4.6)", () => {
    const sized = { ...milestone, maxHeadcount: 200, minHeadcount: 50 };
    const passing = {
      headcountTotal: 120,
      lastFundraiseOn: "2025-06-15",
      lastRoundType: "series_c",
    };

    it("writes the round and no headcount when both pass", () => {
      expectRound(
        close(sized, facts(passing), target),
        1,
        "series_c",
        "2025-06-15",
      );
    });

    it("writes the headcount and no round when the headcount alone fails", () => {
      const outcome = close(
        sized,
        facts({ ...passing, headcountTotal: 400 }),
        target,
      );
      expect(outcome.closeness).toBe(0);
      expect(outcome.companyHeadcount).toBe(400);
      expect(outcome.stageMeasured).toBe("today");
      expect(outcome.companyRoundOn).toBeNull();
      expect(outcome.companyStage).toBeNull();
    });

    it("writes the round when the round failed as well as the headcount", () => {
      expectRound(
        close(
          sized,
          facts({
            headcountTotal: 400,
            lastFundraiseOn: "2023-06-15",
            lastRoundType: "series_c",
          }),
          target,
        ),
        0,
        "series_c",
        "2023-06-15",
      );
    });

    it("writes the headcount when the round is not known and the headcount fails", () => {
      const outcome = close(
        sized,
        facts({
          headcountTotal: 400,
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "series_d",
        }),
        target,
      );
      expect(outcome.closeness).toBe(0);
      expect(outcome.companyHeadcount).toBe(400);
      expect(outcome.companyRoundOn).toBeNull();
    });

    it("drops the round when the growth floor fails", () => {
      const outcome = close(
        { ...milestone, minHeadcountGrowthPctPerYear: 20 },
        facts({ ...passing, growthPctTwelveMonthToday: 5 }),
        target,
      );
      expect(outcome.closeness).toBe(0);
      expect(outcome.companyRoundOn).toBeNull();
      expect(outcome.companyStage).toBeNull();
    });

    it("keeps the round when growth is only near", () => {
      const outcome = close(
        { ...milestone, minHeadcountGrowthPctPerYear: 20 },
        facts({ ...passing, growthPctTwelveMonthToday: 15 }),
        target,
        null,
        10,
      );
      expect(outcome.closeness).toBeCloseTo(0.5, 5);
      expect(outcome.companyRoundOn).toBe("2025-06-15");
      expect(outcome.companyStage).toBe("series_c");
      expect(outcome.growthPctPerYear).toBe(15);
    });

    it("keeps the round and the months when the stint is a little short of minMonths", () => {
      const outcome = close(
        milestone,
        lastRound("2024-11-16", "series_c"),
        pastStint("2020", "2022", { knownSpanMonths: 35 }),
        36,
      );
      expect(outcome.closeness).toBeCloseTo(0.67, 2);
      expect(outcome.months).toBe(35);
      expect(outcome.companyRoundOn).toBe("2024-11-16");
    });
  });

  it("evidence keys carry the round", () => {
    const outcome = close(
      milestone,
      lastRound("2025-06-15", "series_c"),
      target,
    );
    expect(employerDefinitionEvidence(outcome)).toMatchObject({
      companyHeadcount: null,
      companyRoundOn: "2025-06-15",
      companyStage: "series_c",
      stageMeasured: null,
    });
  });

  it("regression: a stage-only definition with the field null is unchanged (A4)", () => {
    const outcome = close(
      { fundingStages: ["series_c"], raisedWithinMonths: null },
      facts({ fundingRounds: ladder, historyStatus: "complete" }),
      pastStint("2020", "2022"),
    );
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.companyRoundOn).toBeNull();
    expect(outcome.stageMeasured).toBe("while_there");
  });
});

describe("employerDefinitionCloseness: evidence provenance (R8)", () => {
  // A stint from 2022 to 2023 at a company whose round history is cached
  // (so the stage is read while there) and whose size is today's.
  const target = pastStint("2022-01", "2023-01");
  const stageView = {
    fundingRounds: rounds([["2021-05-15", "series_c"]]),
    headcountTotal: 150,
  };
  const both = { fundingStages: ["series_c" as const], minHeadcount: 50 };

  it("writes both figures when their provenance agrees", () => {
    const outcome = close(
      both,
      facts({
        ...stageView,
        history: [{ headcount: 120, observedOn: "2022-07-01" }],
      }),
      target,
    );
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.companyHeadcount).toBe(120);
    expect(outcome.stageMeasured).toBe("while_there");

    const today = close(
      { ...both, fundingStages: ["series_c"], measured: "today" },
      facts(stageView),
      target,
    );
    expect(today.companyStage).toBe("series_c");
    expect(today.companyHeadcount).toBe(150);
    expect(today.stageMeasured).toBe("today");
  });

  it("keeps the while-there stage when both pass with different provenance", () => {
    const outcome = close(both, facts(stageView), target);
    expect(outcome.closeness).toBe(1);
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.companyHeadcount).toBeNull();
    expect(outcome.stageMeasured).toBe("while_there");
  });

  it("keeps today's headcount when it is the operand that failed", () => {
    const outcome = close(
      { ...both, minHeadcount: 500 },
      facts(stageView),
      target,
    );
    expect(outcome.closeness).toBe(0);
    expect(outcome.companyStage).toBeNull();
    expect(outcome.companyHeadcount).toBe(150);
    expect(outcome.stageMeasured).toBe("today");
  });

  it("keeps the while-there stage when it is the operand that failed", () => {
    const outcome = close(
      { ...both, fundingStages: ["series_a"] },
      facts(stageView),
      target,
    );
    expect(outcome.closeness).toBe(0);
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.companyHeadcount).toBeNull();
    expect(outcome.stageMeasured).toBe("while_there");
  });

  it("keeps the while-there headcount when it passes beside a failing today stage", () => {
    const outcome = close(
      { ...both, fundingStages: ["series_e"] },
      facts({
        fundingRounds: [],
        history: [{ headcount: 120, observedOn: "2022-07-01" }],
        lastRoundType: "series_c",
      }),
      target,
    );
    // Stage: undated last round -> today's series_c, which fails series_e.
    expect(outcome.closeness).toBe(0);
    expect(outcome.companyStage).toBe("series_c");
    expect(outcome.companyHeadcount).toBeNull();
    expect(outcome.stageMeasured).toBe("today");
  });

  it("builds the evidence keys from an outcome", () => {
    const outcome = close(both, facts(stageView), target, 12);
    expect(employerDefinitionEvidence(outcome)).toEqual({
      companyHeadcount: null,
      companyRoundOn: null,
      companyStage: "series_c",
      definitionId: "def",
      growthMeasured: null,
      growthPctPerYear: null,
      months: 24,
      stageMeasured: "while_there",
    });
  });
});

function specFor(
  predicate: Partial<DefinitionPredicate>,
  minMonths: number | null = null,
): SourcingChecklistSpec {
  const base = checklistSpecWithDefinition();
  return {
    ...base,
    definitions: [
      definition({
        ...predicate,
        measured: predicate.measured ?? "while_there",
      }),
    ],
    requirements: [
      {
        ...base.requirements[0]!,
        rule: {
          definitionId: "def",
          kind: "employer_definition",
          minMonths,
          quantifier: "any",
        },
      },
    ],
  };
}

function rowFor(start: string, end: string | null = null, companyId = 1) {
  return {
    profileJson: {
      currentEmployment:
        end === null
          ? [
              {
                companyId,
                employerName: "Acme",
                endDate: null,
                startDate: { precision: "month", value: start },
                title: "Engineer",
              },
            ]
          : [],
      pastEmployment:
        end === null
          ? []
          : [
              {
                companyId,
                employerName: "Acme",
                endDate: { precision: "month", value: end },
                startDate: { precision: "month", value: start },
                title: "Engineer",
              },
            ],
    },
  };
}

const e = (view: CompanyFactsView) => new Map([["1", view]]);

describe("planCompanyHistoryNeeds: stage and size (PRO-311)", () => {
  const stage = { fundingStages: ["series_c" as const] };

  it("plans a stage the snapshot cannot measure while the person was there", () => {
    const view = facts({
      lastFundraiseOn: "2025-02-15",
      lastRoundType: "series_e",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [rowFor("2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual(["1"]);
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [rowFor("2020-01", "2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual(["1"]);
  });

  it("plans nothing when the snapshot already decides", () => {
    const before = facts({
      lastFundraiseOn: "2021-03-15",
      lastRoundType: "series_c",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [rowFor("2022-01")],
        e(before),
        asOf,
      ),
    ).toEqual([]);
    const inside = facts({
      lastFundraiseOn: "2024-05-15",
      lastRoundType: "series_c",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [rowFor("2022-01", "2024-12")],
        e(inside),
        asOf,
      ),
    ).toEqual([]);
  });

  it("plans nothing for a today-measured definition", () => {
    const view = facts({
      lastFundraiseOn: "2025-02-15",
      lastRoundType: "series_e",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor({ ...stage, measured: "today" }),
        [rowFor("2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual([]);
  });

  it("plans nothing once the history is complete", () => {
    const view = facts({
      historyStatus: "complete",
      lastFundraiseOn: "2025-02-15",
      lastRoundType: "series_e",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [rowFor("2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual([]);
  });

  it("plans nothing when the categorical part fails", () => {
    const view = facts({
      acquisitionStatus: "acquired",
      description: null,
      descriptionObservedAt: null,
      lastFundraiseOn: "2025-02-15",
      lastRoundType: "series_e",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor({ ...stage, notAcquired: true }),
        [rowFor("2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual([]);
  });

  it("plans nothing for a stint too short for minMonths", () => {
    const view = facts({
      lastFundraiseOn: "2025-02-15",
      lastRoundType: "series_e",
    });
    // 2022-01 to 2026-01 is 48 months: a 60-month floor is 12 short.
    expect(
      planCompanyHistoryNeeds(
        specFor(stage, 60),
        [rowFor("2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual([]);
    expect(
      planCompanyHistoryNeeds(
        specFor(stage, 24),
        [rowFor("2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual(["1"]);
  });

  it("plans nothing when a stage already failed while the person was there", () => {
    const view = facts({ fundingRounds: ladder });
    expect(
      planCompanyHistoryNeeds(
        specFor({ ...stage, measured: "while_there" }),
        [rowFor("2023-06", "2024-12")],
        e(view),
        asOf,
      ),
    ).toEqual([]);
  });

  it("plans a headcount definition whose stint has both anchors", () => {
    const view = facts({ headcountTotal: 150 });
    const size = { maxHeadcount: 200, minHeadcount: 50 };
    expect(
      planCompanyHistoryNeeds(
        specFor(size),
        [rowFor("2022-01", "2023-01")],
        e(view),
        asOf,
      ),
    ).toEqual(["1"]);
  });

  it("plans a three-month stint for a stage definition but not for a growth-only one", () => {
    const view = facts({
      lastFundraiseOn: "2025-12-15",
      lastRoundType: "series_e",
    });
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [rowFor("2025-10")],
        e(view),
        asOf,
      ),
    ).toEqual(["1"]);
    expect(
      planCompanyHistoryNeeds(
        specFor({ minHeadcountGrowthPctPerYear: 20 }),
        [rowFor("2025-10")],
        e(facts()),
        asOf,
      ),
    ).toEqual([]);
  });

  it("plans nothing for a growth floor of zero with no stage or size", () => {
    expect(
      planCompanyHistoryNeeds(
        specFor({}),
        [rowFor("2022-01")],
        e(facts()),
        asOf,
      ),
    ).toEqual([]);
  });

  it("orders by the most recent start, a stint without one last", () => {
    const view = (id: number) =>
      facts({
        lastFundraiseOn: "2025-02-15",
        lastRoundType: "series_e",
        providerCompanyId: String(id),
      });
    const map = new Map([
      ["1", view(1)],
      ["2", view(2)],
      ["3", view(3)],
    ]);
    expect(
      planCompanyHistoryNeeds(
        specFor(stage),
        [
          rowFor("2020-01", null, 1),
          rowFor("2023-01", null, 2),
          rowFor("2021-01", null, 3),
        ],
        map,
        asOf,
      ),
    ).toEqual(["2", "3", "1"]);
  });
});

describe("planCompanyHistoryNeeds: raised within (PRO-317)", () => {
  const milestone = {
    fundingStages: ["series_c" as const],
    measured: "today" as const,
    raisedWithinMonths: 12,
  };
  const lastRound = (on: string | null, type: string | null) =>
    facts({ lastFundraiseOn: on, lastRoundType: type });
  const plan = (
    predicate: Partial<DefinitionPredicate>,
    view: CompanyFactsView,
    row = rowFor("2022-01"),
    minMonths: number | null = null,
  ) =>
    planCompanyHistoryNeeds(
      specFor({ ...milestone, ...predicate }, minMonths),
      [row],
      e(view),
      asOf,
    );

  it.each([
    [
      "row 7: a later-stage last round",
      {},
      lastRound("2025-06-15", "series_d"),
    ],
    ["row 8: a debt last round", {}, lastRound("2025-06-15", "debt_financing")],
    [
      "row 8: an untyped-stage last round",
      {},
      lastRound("2025-06-15", "series_unknown"),
    ],
    ["row 9: a typed last round with no date", {}, lastRound(null, "series_c")],
    [
      "row 12: a grant with no stages",
      { fundingStages: null },
      lastRound("2025-06-15", "grant"),
    ],
    [
      "row 14: a post-IPO debt round with no stages",
      { fundingStages: null },
      facts({
        ipoOn: "2015-05-01",
        lastFundraiseOn: "2025-06-15",
        lastRoundType: "post_ipo_debt",
      }),
    ],
    [
      "row 34: a stage between two wanted stages",
      { fundingStages: ["series_a" as const, "series_c" as const] },
      lastRound("2025-06-15", "series_b"),
    ],
  ])("plans history for %s", (_name, predicate, view) => {
    expect(plan(predicate, view)).toEqual(["1"]);
  });

  it.each([
    ["row 10: no funding record at all (A3)", {}, facts()],
    [
      "row 1: a wanted round in the window",
      {},
      lastRound("2025-06-15", "series_c"),
    ],
    [
      "row 3: a wanted round in the band",
      {},
      lastRound("2024-11-16", "series_c"),
    ],
    ["row 4: a round too old", {}, lastRound("2024-09-30", "series_c")],
    [
      "row 6: a stage below every wanted one",
      {},
      lastRound("2025-06-15", "series_b"),
    ],
    [
      "row 15: an old IPO date and no last round",
      { fundingStages: null },
      facts({ ipoOn: "2015-05-01" }),
    ],
    [
      "row 19: an IPO-only milestone with no IPO date",
      { fundingStages: ["ipo" as const], raisedWithinMonths: 18 },
      lastRound("2025-06-15", "post_ipo_equity"),
    ],
    ["row 21: a recent IPO date alone", {}, facts({ ipoOn: "2025-03-01" })],
  ])("plans nothing for %s", (_name, predicate, view) => {
    expect(plan(predicate, view)).toEqual([]);
  });

  it("plans nothing for an IPO-only milestone whose last round is a private stage", () => {
    expect(
      plan(
        { fundingStages: ["ipo"] },
        lastRound("2025-06-15", "series_unknown"),
      ),
    ).toEqual([]);
  });

  it("plans nothing once the history is complete", () => {
    expect(
      plan(
        {},
        facts({
          fundingRounds: rounds([
            ["2025-03-15", "series_unknown"],
            ["2025-08-15", "series_d"],
          ]),
          historyStatus: "complete",
          lastFundraiseOn: "2025-08-15",
          lastRoundType: "series_d",
        }),
      ),
    ).toEqual([]);
    expect(
      plan(
        {},
        facts({
          fundingRounds: rounds([["2023-02-15", "series_b"]]),
          historyStatus: "complete",
          lastFundraiseOn: "2025-08-15",
          lastRoundType: "series_d",
        }),
      ),
    ).toEqual([]);
  });

  it("plans nothing when the categorical part fails", () => {
    expect(
      plan(
        { notAcquired: true },
        facts({
          acquisitionStatus: "acquired",
          description: null,
          descriptionObservedAt: null,
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "series_d",
        }),
      ),
    ).toEqual([]);
  });

  it("plans nothing when the stint is too short for minMonths", () => {
    expect(
      plan({}, lastRound("2025-06-15", "series_d"), rowFor("2025-10"), 12),
    ).toEqual([]);
  });

  it("plans nothing for a today definition whose headcount range fails on today's headcount", () => {
    const view = facts({
      headcountTotal: 400,
      lastFundraiseOn: "2025-06-15",
      lastRoundType: "series_d",
    });
    expect(plan({ maxHeadcount: 200, minHeadcount: 50 }, view)).toEqual([]);
    expect(plan({ maxHeadcount: 600, minHeadcount: 50 }, view)).toEqual(["1"]);
  });

  it("plans a while_there definition with a headcount range when the round is pending", () => {
    expect(
      plan(
        { maxHeadcount: 200, measured: "while_there", minHeadcount: 50 },
        facts({
          headcountTotal: 120,
          lastFundraiseOn: "2025-06-15",
          lastRoundType: "series_d",
        }),
      ),
    ).toEqual(["1"]);
  });

  it("honours a current quantifier: the current employer, not a past one", () => {
    const base = specFor({ ...milestone });
    const spec: SourcingChecklistSpec = {
      ...base,
      requirements: [
        {
          ...base.requirements[0]!,
          rule: {
            definitionId: "def",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "current",
          },
        },
      ],
    };
    const view = lastRound("2025-06-15", "series_d");
    expect(
      planCompanyHistoryNeeds(spec, [rowFor("2022-01")], e(view), asOf),
    ).toEqual(["1"]);
    expect(
      planCompanyHistoryNeeds(
        spec,
        [rowFor("2020-01", "2022-01")],
        e(view),
        asOf,
      ),
    ).toEqual([]);
  });

  it("orders companies by most recent stint start first", () => {
    const view = lastRound("2025-06-15", "series_d");
    const map = new Map([
      ["1", facts({ ...view, providerCompanyId: "1" })],
      ["2", facts({ ...view, providerCompanyId: "2" })],
      ["3", facts({ ...view, providerCompanyId: "3" })],
    ]);
    expect(
      planCompanyHistoryNeeds(
        specFor(milestone),
        [
          rowFor("2020-01", null, 1),
          rowFor("2023-01", null, 2),
          rowFor("2021-01", null, 3),
        ],
        map,
        asOf,
      ),
    ).toEqual(["2", "3", "1"]);
  });
});

// ---------------------------------------------------------------------------
// `ensureCompanyFacts`
// ---------------------------------------------------------------------------

function fakeClock(startMs: number) {
  let now = startMs;
  return {
    now: () => new Date(now),
    sleep: async (ms: number) => {
      now += ms;
    },
  };
}

function fakeStore(
  initial: ReadonlyMap<string, CompanyFactsView> = new Map(),
  admit: CompanyFactsStorePort["admit"] = async () => ({
    outcome: "admitted" as const,
  }),
): CompanyFactsStorePort & {
  cache: Map<string, CompanyFactsView>;
  snapshotCalls: number;
  historyCalls: number;
} {
  const cache = new Map(initial);
  return {
    admit,
    cache,
    historyCalls: 0,
    loadCompanyFacts: async (_provider, ids) => {
      const result = new Map<string, CompanyFactsView>();
      for (const id of ids) {
        const value = cache.get(id);
        if (value !== undefined) result.set(id, value);
      }
      return result;
    },
    async recordHistory(params) {
      const existing =
        cache.get(params.companyId) ??
        facts({ providerCompanyId: params.companyId });
      cache.set(params.companyId, {
        ...existing,
        history: params.write?.history ?? existing.history,
        historyStatus: params.status,
      });
      this.historyCalls += 1;
    },
    async recordSnapshots(params) {
      for (const snapshot of params.snapshots) {
        const existing = cache.get(snapshot.providerCompanyId);
        cache.set(snapshot.providerCompanyId, {
          ...(existing ??
            facts({ providerCompanyId: snapshot.providerCompanyId })),
          ...snapshot,
          snapshotObservedAt: "2026-01-01T00:00:00.000Z",
        });
      }
      this.snapshotCalls += 1;
    },
    async reserveHistory(params) {
      const outcomes = new Map<
        string,
        "fresh" | "pending_elsewhere" | "reserve"
      >();
      for (const id of params.companyIds) {
        const existing = cache.get(id);
        outcomes.set(
          id,
          existing?.historyStatus === "complete" ? "fresh" : "reserve",
        );
      }
      return outcomes;
    },
    async reserveSnapshots(params) {
      const outcomes = new Map<
        string,
        "fresh" | "pending_elsewhere" | "reserve"
      >();
      for (const id of params.companyIds) {
        outcomes.set(id, cache.has(id) ? "fresh" : "reserve");
      }
      return outcomes;
    },
    snapshotCalls: 0,
  };
}

function fakeProvider(
  snapshots: readonly CompanySnapshotWrite[],
  history: readonly CompanyHistoryWrite[] = [],
): CompanyFactsProviderPort & { enrichCalls: number; searchCalls: number } {
  const port = {
    enrichCalls: 0,
    async enrich(companyIds: readonly string[]) {
      port.enrichCalls += 1;
      return {
        creditsUsedMilli: companyIds.length * 2_000,
        results: history.filter((row) =>
          companyIds.includes(row.providerCompanyId),
        ),
      };
    },
    async searchByIds(companyIds: readonly string[]) {
      port.searchCalls += 1;
      return {
        creditsUsedMilli: companyIds.length * 30,
        results: snapshots.filter((row) =>
          companyIds.includes(row.providerCompanyId),
        ),
      };
    },
    searchCalls: 0,
  };
  return port;
}

describe("ensureCompanyFacts", () => {
  it("fetches a snapshot for every distinct company on the first run", async () => {
    const store = fakeStore();
    const provider = fakeProvider([
      {
        acquisitionStatus: null,
        description: null,
        growthPctTwelveMonthToday: 10,
        headcountTotal: null,
        ipoOn: null,
        lastFundraiseOn: null,
        lastRoundType: null,
        name: null,
        provider: "crust",
        providerCompanyId: "1",
        totalInvestmentUsd: null,
        yearFounded: 2018,
      },
      {
        acquisitionStatus: null,
        description: null,
        growthPctTwelveMonthToday: 15,
        headcountTotal: null,
        ipoOn: null,
        lastFundraiseOn: null,
        lastRoundType: null,
        name: null,
        provider: "crust",
        providerCompanyId: "2",
        totalInvestmentUsd: null,
        yearFounded: 2019,
      },
    ]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: ["1", "2"],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.snapshotCalls).toBe(1);
    expect(result.facts.size).toBe(2);
    expect(result.facts.get("1")?.growthPctTwelveMonthToday).toBe(10);
    expect(result.companyCreditsUsedMilli).toBe(2 * 30);
    expect(provider.searchCalls).toBe(1);
    expect(result.budgetExhausted).toBe(false);
  });

  it("a second run over the same employers makes zero provider calls", async () => {
    const store = fakeStore(
      new Map([
        [
          "1",
          facts({
            providerCompanyId: "1",
            snapshotObservedAt: "2026-01-01T00:00:00.000Z",
          }),
        ],
      ]),
    );
    const provider = fakeProvider([]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: ["1"],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.snapshotCalls).toBe(0);
    expect(provider.searchCalls).toBe(0);
    expect(result.facts.get("1")).toBeDefined();
  });

  it("fetches history only for the ids planHistory names, after snapshots are loaded", async () => {
    const store = fakeStore();
    const provider = fakeProvider(
      [
        {
          acquisitionStatus: null,
          description: null,
          growthPctTwelveMonthToday: null,
          headcountTotal: null,
          ipoOn: null,
          lastFundraiseOn: null,
          lastRoundType: null,
          name: null,
          provider: "crust",
          providerCompanyId: "1",
          totalInvestmentUsd: null,
          yearFounded: 2018,
        },
      ],
      [
        {
          history: [
            { headcount: 100, observedOn: "2024-01-01" },
            { headcount: 150, observedOn: "2026-01-01" },
          ],
          providerCompanyId: "1",
          rounds: [],
        },
      ],
    );

    let plannedWith: readonly string[] = [];
    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: ["1"],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: (factsMap) => {
        plannedWith = [...factsMap.keys()];
        return ["1"];
      },
      provider,
      runId: "run",
      store,
    });

    expect(plannedWith).toEqual(["1"]);
    expect(result.historyCalls).toBe(1);
    expect(result.facts.get("1")?.history).toHaveLength(2);
    expect(result.companyCreditsUsedMilli).toBe(30 + 2_000);
  });

  it("stops without failing when the deadline has already passed", async () => {
    const store = fakeStore();
    const provider = fakeProvider([]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(120_000),
      companyIds: ["1"],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.timedOut).toBe(true);
    expect(result.snapshotCalls).toBe(0);
  });

  it("stops the phase without throwing when the gate reports credits exhausted", async () => {
    const store = fakeStore(new Map(), async () => ({
      outcome: "credits_exhausted" as const,
    }));
    const provider = fakeProvider([]);

    const result = await ensureCompanyFacts({
      claimToken: "token",
      clock: fakeClock(0),
      companyIds: ["1"],
      deadline: new Date(60_000),
      jobId: "job",
      planHistory: () => [],
      provider,
      runId: "run",
      store,
    });

    expect(result.snapshotCalls).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(provider.searchCalls).toBe(0);
  });

  describe("with a credit budget (S7)", () => {
    function snapshot(providerCompanyId: number): CompanySnapshotWrite {
      return {
        acquisitionStatus: null,
        description: null,
        growthPctTwelveMonthToday: 10,
        headcountTotal: null,
        ipoOn: null,
        lastFundraiseOn: null,
        lastRoundType: null,
        name: null,
        provider: "crust",
        providerCompanyId: String(providerCompanyId),
        totalInvestmentUsd: null,
        yearFounded: 2018,
      };
    }

    it("trims a snapshot batch to the worst-case price the budget affords, then stops", async () => {
      const store = fakeStore();
      const provider = fakeProvider([1, 2, 3, 4].map(snapshot));

      const result = await ensureCompanyFacts({
        // 90 milli affords exactly three snapshots at the 30-milli worst case.
        budgetMilli: 90,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1", "2", "3", "4"],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      expect(provider.searchCalls).toBe(2);
      expect([...result.facts.keys()].sort()).toEqual(["1", "2", "3"]);
      expect(result.companyCreditsUsedMilli).toBe(90);
      expect(result.budgetExhausted).toBe(true);
    });

    it("admits and dispatches batches strictly one after the other unless a concurrency is asked for", async () => {
      const events: string[] = [];
      const store = fakeStore(new Map(), async () => {
        events.push("admit");
        await Promise.resolve();
        return { outcome: "admitted" as const };
      });
      const inner = fakeProvider([1, 2, 3, 4, 5].map(snapshot));
      const provider: CompanyFactsProviderPort = {
        enrich: inner.enrich,
        searchByIds: async (companyIds) => {
          events.push(`start ${companyIds.join(",")}`);
          for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
          events.push(`end ${companyIds.join(",")}`);
          return inner.searchByIds(companyIds);
        },
      };

      await ensureCompanyFacts({
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1", "2", "3", "4", "5"],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      expect(events).toEqual([
        "admit",
        "start 1,2",
        "end 1,2",
        "admit",
        "start 3,4",
        "end 3,4",
        "admit",
        "start 5",
        "end 5",
      ]);
    });

    it("makes no provider call and reports exhaustion when not even one company fits", async () => {
      const store = fakeStore();
      const provider = fakeProvider([snapshot(1)]);

      const result = await ensureCompanyFacts({
        budgetMilli: 29,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1"],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => ["1"],
        provider,
        runId: "run",
        store,
      });

      expect(provider.searchCalls).toBe(0);
      expect(provider.enrichCalls).toBe(0);
      expect(result.companyCreditsUsedMilli).toBe(0);
      expect(result.facts.size).toBe(0);
      expect(result.budgetExhausted).toBe(true);
    });

    it("charges a batch whose spend the provider never reported at its worst case", async () => {
      const store = fakeStore();
      const searchByIds = vi.fn(async (companyIds: readonly string[]) => ({
        creditsUsedMilli: null,
        results: companyIds.map((id) => snapshot(Number(id))),
      }));
      const provider: CompanyFactsProviderPort = {
        enrich: vi.fn(),
        searchByIds,
      };

      const result = await ensureCompanyFacts({
        budgetMilli: 60,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1", "2", "3"],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      // The first batch of two is charged 60 milli although the provider
      // reported nothing, so the third company cannot be afforded.
      expect(searchByIds).toHaveBeenCalledTimes(1);
      expect(result.facts.has("3")).toBe(false);
      expect(result.budgetExhausted).toBe(true);
    });

    it("lets later batches through when reported spend stays under the worst case", async () => {
      const store = fakeStore();
      const searchByIds = vi.fn(async (companyIds: readonly string[]) => ({
        creditsUsedMilli: 0,
        results: companyIds.map((id) => snapshot(Number(id))),
      }));
      const provider: CompanyFactsProviderPort = {
        enrich: vi.fn(),
        searchByIds,
      };

      const result = await ensureCompanyFacts({
        budgetMilli: 60,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1", "2", "3", "4"],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => [],
        provider,
        runId: "run",
        snapshotBatchSize: 2,
        store,
      });

      expect(searchByIds).toHaveBeenCalledTimes(2);
      expect(result.facts.size).toBe(4);
      expect(result.budgetExhausted).toBe(false);
    });

    it("trims history to what the remaining budget affords before reserving any", async () => {
      const store = fakeStore();
      const reserveHistory = vi.spyOn(store, "reserveHistory");
      const provider = fakeProvider(
        [snapshot(1)],
        [1, 2, 3].map((id) => ({
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: String(id),
          rounds: [],
        })),
      );

      const result = await ensureCompanyFacts({
        // 30 for the one snapshot, 4,000 for two histories at 2,000 each.
        budgetMilli: 4_030,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1"],
        deadline: new Date(60_000),
        jobId: "job",
        planHistory: () => ["1", "2", "3"],
        provider,
        runId: "run",
        store,
      });

      expect(reserveHistory).toHaveBeenCalledTimes(1);
      expect(reserveHistory.mock.calls[0]![0].companyIds).toEqual(["1", "2"]);
      expect(provider.enrichCalls).toBe(1);
      expect(result.companyCreditsUsedMilli).toBe(30 + 4_000);
      expect(result.budgetExhausted).toBe(true);
    });

    it("holds history to the surplus beyond the reserve while snapshots keep the whole budget", async () => {
      const store = fakeStore();
      const reserveHistory = vi.spyOn(store, "reserveHistory");
      const provider = fakeProvider(
        [1, 2, 3].map(snapshot),
        [1, 2, 3].map((id) => ({
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: String(id),
          rounds: [],
        })),
      );

      const result = await ensureCompanyFacts({
        // 90 for three snapshots leaves 6,010; holding back 3,000 leaves a
        // 3,010 surplus, which affords one history at 2,000 and not two.
        budgetMilli: 6_100,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1", "2", "3"],
        deadline: new Date(60_000),
        historyReserveMilli: 3_000,
        jobId: "job",
        planHistory: () => ["1", "2", "3"],
        provider,
        runId: "run",
        store,
      });

      expect(provider.searchCalls).toBe(1);
      expect([...result.facts.keys()].sort()).toEqual(["1", "2", "3"]);
      expect(reserveHistory).toHaveBeenCalledTimes(1);
      expect(reserveHistory.mock.calls[0]![0].companyIds).toEqual(["1"]);
      expect(result.companyCreditsUsedMilli).toBe(90 + 2_000);
      expect(result.budgetExhausted).toBe(true);
    });

    it("fetches no history at all when the reserve consumes the whole remaining budget", async () => {
      const store = fakeStore();
      const reserveHistory = vi.spyOn(store, "reserveHistory");
      const provider = fakeProvider([1, 2].map(snapshot), []);

      const result = await ensureCompanyFacts({
        budgetMilli: 27_000,
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1", "2"],
        deadline: new Date(60_000),
        historyReserveMilli: 27_000,
        jobId: "job",
        planHistory: () => ["1", "2"],
        provider,
        runId: "run",
        store,
      });

      expect(result.facts.size).toBe(2);
      expect(reserveHistory).not.toHaveBeenCalled();
      expect(provider.enrichCalls).toBe(0);
      expect(result.companyCreditsUsedMilli).toBe(60);
    });

    it("ignores the reserve when the call carries no budget", async () => {
      const provider = fakeProvider([1].map(snapshot), [
        {
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: "1",
          rounds: [],
        },
      ]);

      await ensureCompanyFacts({
        claimToken: "token",
        clock: fakeClock(0),
        companyIds: ["1"],
        deadline: new Date(60_000),
        historyReserveMilli: 1_000_000,
        jobId: "job",
        planHistory: () => ["1"],
        provider,
        runId: "run",
        store: fakeStore(),
      });

      expect(provider.enrichCalls).toBe(1);
    });

    describe("a stage-only while_there definition (PRO-311)", () => {
      const ids = Array.from({ length: 30 }, (_, index) => index + 1);
      const stageSpec = (() => {
        const base = checklistSpecWithDefinition();
        return {
          ...base,
          definitions: [definition({ fundingStages: ["series_c"] })],
          requirements: [
            {
              ...base.requirements[0]!,
              rule: {
                definitionId: "def",
                kind: "employer_definition" as const,
                minMonths: null,
                quantifier: "any" as const,
              },
            },
          ],
        };
      })();
      const rows = ids.map((id) => ({
        profileJson: {
          currentEmployment: [
            {
              companyId: id,
              employerName: `Employer ${String(id)}`,
              endDate: null,
              startDate: { precision: "month", value: "2022-01" },
              title: "Engineer",
            },
          ],
        },
      }));
      // A last round dated after the stint began leaves the stage unreadable
      // without the round history.
      const undatedForStint = (id: number): CompanySnapshotWrite => ({
        ...snapshot(id),
        lastFundraiseOn: "2025-12-15",
        lastRoundType: "series_e",
      });

      async function run(historyReserveMilli: number) {
        const store = fakeStore();
        const reserveHistory = vi.spyOn(store, "reserveHistory");
        const provider = fakeProvider(
          ids.map(undatedForStint),
          ids.map((id) => ({
            history: [],
            providerCompanyId: String(id),
            rounds: [],
          })),
        );
        const budgetMilli = 30 * 30 + 3 * 2_000;
        const result = await ensureCompanyFacts({
          budgetMilli,
          claimToken: "token",
          clock: fakeClock(0),
          companyIds: ids.map(String),
          deadline: new Date(60_000),
          historyReserveMilli,
          jobId: "job",
          planHistory: (loaded) =>
            planCompanyHistoryNeeds(stageSpec, rows, loaded, asOf),
          provider,
          runId: "run",
          store,
        });
        return { budgetMilli, provider, reserveHistory, result };
      }

      it("reserves and fetches only the histories the budget affords", async () => {
        const { budgetMilli, provider, reserveHistory, result } = await run(0);

        expect(reserveHistory).toHaveBeenCalledTimes(1);
        expect(reserveHistory.mock.calls[0]![0].companyIds).toHaveLength(3);
        expect(provider.enrichCalls).toBe(1);
        expect(result.budgetExhausted).toBe(true);
        expect(result.companyCreditsUsedMilli).toBeLessThanOrEqual(budgetMilli);
      });

      it("fetches no history when the reserve holds the whole remaining budget", async () => {
        const { provider, reserveHistory } = await run(6_000);

        expect(reserveHistory).not.toHaveBeenCalled();
        expect(provider.enrichCalls).toBe(0);
      });
    });

    describe("a raised-within milestone (PRO-317)", () => {
      const ids = Array.from({ length: 30 }, (_, index) => index + 1);
      const milestoneSpec = (() => {
        const base = checklistSpecWithDefinition();
        return {
          ...base,
          definitions: [
            definition({
              fundingStages: ["series_c"],
              measured: "today",
              raisedWithinMonths: 12,
            }),
          ],
          requirements: [
            {
              ...base.requirements[0]!,
              rule: {
                definitionId: "def",
                kind: "employer_definition" as const,
                minMonths: null,
                quantifier: "any" as const,
              },
            },
          ],
        };
      })();
      const rows = ids.map((id) => ({
        profileJson: {
          currentEmployment: [
            {
              companyId: id,
              employerName: `Employer ${String(id)}`,
              endDate: null,
              startDate: { precision: "month", value: "2022-01" },
              title: "Engineer",
            },
          ],
        },
      }));
      // A later-stage last round inside the window: the snapshot cannot say
      // whether a Series C was raised, so the round history is worth buying.
      const laterStage = (id: number): CompanySnapshotWrite => ({
        ...snapshot(id),
        lastFundraiseOn: "2025-06-15",
        lastRoundType: "series_d",
      });

      async function run(historyReserveMilli: number) {
        const store = fakeStore();
        const reserveHistory = vi.spyOn(store, "reserveHistory");
        const provider = fakeProvider(
          ids.map(laterStage),
          ids.map((id) => ({
            history: [],
            providerCompanyId: String(id),
            rounds: [],
          })),
        );
        const budgetMilli = 30 * 30 + 3 * 2_000;
        const result = await ensureCompanyFacts({
          budgetMilli,
          claimToken: "token",
          clock: fakeClock(0),
          companyIds: ids.map(String),
          deadline: new Date(60_000),
          historyReserveMilli,
          jobId: "job",
          planHistory: (loaded) =>
            planCompanyHistoryNeeds(milestoneSpec, rows, loaded, asOf),
          provider,
          runId: "run",
          store,
        });
        return { budgetMilli, provider, reserveHistory, result };
      }

      it("reserves and fetches only the histories the budget affords", async () => {
        const { budgetMilli, provider, reserveHistory, result } = await run(0);

        expect(reserveHistory).toHaveBeenCalledTimes(1);
        expect(reserveHistory.mock.calls[0]![0].companyIds).toHaveLength(3);
        expect(provider.enrichCalls).toBe(1);
        expect(result.budgetExhausted).toBe(true);
        expect(result.companyCreditsUsedMilli).toBeLessThanOrEqual(budgetMilli);
      });

      it("fetches no history when the reserve holds the whole remaining budget", async () => {
        const { provider, reserveHistory } = await run(6_000);

        expect(reserveHistory).not.toHaveBeenCalled();
        expect(provider.enrichCalls).toBe(0);
      });
    });

    it("never spends more than the budget across both phases", async () => {
      const provider = fakeProvider(
        [1, 2, 3].map(snapshot),
        [1, 2, 3].map((id) => ({
          history: [{ headcount: 100, observedOn: "2024-01-01" }],
          providerCompanyId: String(id),
          rounds: [],
        })),
      );

      for (const budgetMilli of [0, 30, 90, 2_090, 5_000, 6_090, 100_000]) {
        const result = await ensureCompanyFacts({
          budgetMilli,
          claimToken: "token",
          clock: fakeClock(0),
          companyIds: ["1", "2", "3"],
          deadline: new Date(60_000),
          jobId: "job",
          planHistory: () => ["1", "2", "3"],
          provider,
          runId: "run",
          store: fakeStore(),
        });
        expect(result.companyCreditsUsedMilli).toBeLessThanOrEqual(budgetMilli);
      }
    });
  });
});

describe("companyHistoryReserveMilli", () => {
  it("holds the people-search price of every page the run could still claim", () => {
    // Forty pages at 100 results and 30 milli-credits each: page 1 leaves
    // thirty-nine.
    expect(companyHistoryReserveMilli({ pageOrdinal: 1, pageSize: 100 })).toBe(
      117_000,
    );
    expect(companyHistoryReserveMilli({ pageOrdinal: 4, pageSize: 100 })).toBe(
      108_000,
    );
    expect(companyHistoryReserveMilli({ pageOrdinal: 10, pageSize: 100 })).toBe(
      90_000,
    );
    expect(companyHistoryReserveMilli({ pageOrdinal: 20, pageSize: 100 })).toBe(
      60_000,
    );
  });

  it("holds nothing on the last claimable page or beyond it", () => {
    expect(companyHistoryReserveMilli({ pageOrdinal: 40, pageSize: 100 })).toBe(
      0,
    );
    expect(companyHistoryReserveMilli({ pageOrdinal: 42, pageSize: 100 })).toBe(
      0,
    );
  });

  it("scales with the page size and an explicit page cap", () => {
    expect(
      companyHistoryReserveMilli({ pageOrdinal: 1, pageSize: 50 }, 3),
    ).toBe(3_000);
  });
});
