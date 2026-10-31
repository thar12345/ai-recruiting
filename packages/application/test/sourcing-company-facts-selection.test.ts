import { describe, expect, it } from "vitest";

import type {
  SourcingChecklistRequirement,
  SourcingChecklistSpec,
} from "@provena/contracts";

import {
  collectSnapshotCompanyIds,
  selectRowsNeedingCompanyFacts,
} from "../src/sourcing-company-facts-selection.ts";
import { collectEmployerCompanyIds } from "../src/sourcing-company-facts.ts";

const asOfDateUtc = "2026-01-01";
const RAMP = 900002;
const ACME = 900010;

const highGrowth = {
  id: "high-growth",
  kind: "company_class" as const,
  name: "High-growth",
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

function requirement(
  overrides: Partial<SourcingChecklistRequirement>,
): SourcingChecklistRequirement {
  return {
    allowance: { max: null, min: null },
    id: "req",
    label: "Requirement",
    origin: "agent",
    rule: { kind: "promotion_count", max: null, min: 1 },
    ...overrides,
  } as SourcingChecklistRequirement;
}

const rampOrHighGrowth = requirement({
  id: "employer",
  rule: {
    kind: "group",
    op: "or",
    rules: [
      {
        companyIds: [RAMP],
        kind: "employer",
        quantifier: "any",
        values: ["Ramp"],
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
const roleTenure = requirement({
  id: "tenure",
  rule: { kind: "role_tenure_months", max: 24, min: 12 },
});
const promoted = requirement({
  id: "promoted",
  rule: { kind: "promotion_count", max: null, min: 1 },
});

const employerGrowthRanking = {
  companyIds: null,
  kind: "signal" as const,
  max: null,
  min: null,
  signal: "employer_growth" as const,
  text: null,
  values: null,
  weight: "medium" as const,
};

function spec(
  requirements: readonly SourcingChecklistRequirement[],
  overrides: Partial<SourcingChecklistSpec> = {},
): SourcingChecklistSpec {
  return {
    definitions: [highGrowth],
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
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [...requirements],
    schemaVersion: 1,
    sort: "stable",
    ...overrides,
  };
}

type PastEmployer = Readonly<{
  companyId: number;
  end: string;
  name: string;
  start: string;
}>;

function profile(
  companyId: number,
  name: string,
  currentStart: string,
  earlierTitle: string | null,
  otherPast: readonly PastEmployer[] = [],
) {
  const past = [
    ...(earlierTitle === null
      ? []
      : [
          {
            companyId,
            employerName: name,
            endDate: { precision: "month", value: currentStart },
            startDate: { precision: "month", value: "2022-01" },
            title: earlierTitle,
          },
        ]),
    ...otherPast.map((employer) => ({
      companyId: employer.companyId,
      employerName: employer.name,
      endDate: { precision: "month", value: employer.end },
      startDate: { precision: "month", value: employer.start },
      title: "Engineer",
    })),
  ];
  return {
    collectionEvidence: {
      currentEmployment: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 1,
      },
      employmentTruncated: false,
      pastEmployment: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: past.length,
      },
      schools: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 0,
      },
    },
    currentEmployment: [
      {
        companyId,
        employerName: name,
        endDate: null,
        startDate: { precision: "month", value: currentStart },
        title: "Senior SDR",
      },
    ],
    pastEmployment: past,
    schools: [],
  };
}

// 13 months in role at as-of 2026-01: inside the 12-24 window.
const inWindow = "2024-12";
// 26 months: two over the ceiling, so `near` under the default allowance.
const slightlyOver = "2023-11";
// 2 months: far outside the window, so `fail`.
const farOutside = "2025-11";

describe("selectRowsNeedingCompanyFacts", () => {
  const requirements = [rampOrHighGrowth, roleTenure, promoted];

  it("needs no lookup for a row the named employer already passes", () => {
    const row = {
      profileJson: profile(RAMP, "Ramp", inWindow, "SDR"),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec(requirements),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([]);
    expect(selection.snapshotRows).toEqual([]);
  });

  it("selects a row whose only open question is the definition", () => {
    const row = {
      profileJson: profile(ACME, "Acme", inWindow, "SDR"),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec(requirements),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([row]);
    expect(selection.snapshotRows).toEqual([row]);
  });

  it("selects a row that would be a near miss once the definition passes", () => {
    const row = {
      profileJson: profile(ACME, "Acme", slightlyOver, "SDR"),
      providerRank: 1,
    };
    expect(
      selectRowsNeedingCompanyFacts(spec(requirements), [row], asOfDateUtc)
        .decidingRows,
    ).toEqual([row]);
  });

  it("skips a row two other requirements already fail, however the definition resolves", () => {
    const row = {
      profileJson: profile(ACME, "Acme", farOutside, null),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec(requirements),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([]);
    expect(selection.snapshotRows).toEqual([]);
  });

  it("skips a row one other requirement fails outright", () => {
    const row = {
      profileJson: profile(ACME, "Acme", inWindow, null),
      providerRank: 1,
    };
    expect(
      selectRowsNeedingCompanyFacts(spec(requirements), [row], asOfDateUtc)
        .decidingRows,
    ).toEqual([]);
  });

  it("keeps only the deciding rows out of a mixed page, in input order", () => {
    const named = {
      profileJson: profile(RAMP, "Ramp", inWindow, "SDR"),
      providerRank: 1,
    };
    const open = {
      profileJson: profile(ACME, "Acme", inWindow, "SDR"),
      providerRank: 2,
    };
    const hopeless = {
      profileJson: profile(ACME, "Acme", farOutside, null),
      providerRank: 3,
    };
    const alsoOpen = {
      profileJson: profile(ACME + 1, "Beta", slightlyOver, "SDR"),
      providerRank: 4,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec(requirements),
      [named, open, hopeless, alsoOpen],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([open, alsoOpen]);
  });

  it("returns nothing for a spec with no definition and no growth ranking", () => {
    const row = {
      profileJson: profile(ACME, "Acme", inWindow, "SDR"),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec([roleTenure, promoted], { definitions: [] }),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([]);
    expect(selection.snapshotRows).toEqual([]);
  });

  describe("with an employer_growth ranking", () => {
    const ranked = spec(requirements, { ranking: [employerGrowthRanking] });

    it("adds snapshots for a row that is not hidden, without making it deciding", () => {
      const named = {
        profileJson: profile(RAMP, "Ramp", inWindow, "SDR"),
        providerRank: 1,
      };
      const selection = selectRowsNeedingCompanyFacts(
        ranked,
        [named],
        asOfDateUtc,
      );
      expect(selection.decidingRows).toEqual([]);
      expect(selection.snapshotRows).toEqual([named]);
    });

    it("still skips a row hidden even with every definition passed", () => {
      const hopeless = {
        profileJson: profile(ACME, "Acme", farOutside, null),
        providerRank: 1,
      };
      const selection = selectRowsNeedingCompanyFacts(
        ranked,
        [hopeless],
        asOfDateUtc,
      );
      expect(selection.snapshotRows).toEqual([]);
    });

    it("selects snapshots alone for a spec with no definition at all", () => {
      const row = {
        profileJson: profile(ACME, "Acme", inWindow, "SDR"),
        providerRank: 1,
      };
      const selection = selectRowsNeedingCompanyFacts(
        spec([roleTenure, promoted], {
          definitions: [],
          ranking: [employerGrowthRanking],
        }),
        [row],
        asOfDateUtc,
      );
      expect(selection.decidingRows).toEqual([]);
      expect(selection.snapshotRows).toEqual([row]);
    });
  });
});

describe("selectRowsNeedingCompanyFacts with stage and size definitions (PRO-311)", () => {
  const seriesC = {
    ...highGrowth,
    id: "series-c",
    predicate: {
      ...highGrowth.predicate,
      fundingStages: ["series_c" as const],
      minHeadcountGrowthPctPerYear: 0,
    },
  };
  const midSize = {
    ...highGrowth,
    id: "mid-size",
    predicate: {
      ...highGrowth.predicate,
      maxHeadcount: 200,
      minHeadcount: 50,
      minHeadcountGrowthPctPerYear: 0,
    },
  };
  const stageRule = (definitionId: string, minMonths: number | null) =>
    requirement({
      id: "defn",
      rule: {
        definitionId,
        kind: "employer_definition",
        minMonths,
        quantifier: "any",
      },
    });

  it("selects a row whose only undecided requirement is a stage definition", () => {
    const row = {
      profileJson: profile(ACME, "Acme", inWindow, "SDR"),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec([stageRule("series-c", null), roleTenure, promoted], {
        definitions: [seriesC],
      }),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([row]);
  });

  it("selects a row whose only undecided requirement is a size definition with a minimum stint", () => {
    const row = {
      profileJson: profile(ACME, "Acme", inWindow, "SDR"),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec([stageRule("mid-size", 6), roleTenure, promoted], {
        definitions: [midSize],
      }),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([row]);
  });

  it("skips a row two other requirements already fail", () => {
    const row = {
      profileJson: profile(ACME, "Acme", farOutside, null),
      providerRank: 1,
    };
    const selection = selectRowsNeedingCompanyFacts(
      spec([stageRule("series-c", null), roleTenure, promoted], {
        definitions: [seriesC],
      }),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([]);
  });

  describe("a raised-within milestone (PRO-317)", () => {
    const milestone = {
      ...highGrowth,
      id: "raised",
      predicate: {
        ...highGrowth.predicate,
        fundingStages: ["series_c" as const],
        measured: "today" as const,
        minHeadcountGrowthPctPerYear: 0,
        raisedWithinMonths: 12,
      },
    };

    it("selects a row whose only undecided requirement is a raised-within definition measured today", () => {
      const row = {
        profileJson: profile(ACME, "Acme", inWindow, "SDR"),
        providerRank: 1,
      };
      const selection = selectRowsNeedingCompanyFacts(
        spec([stageRule("raised", null), roleTenure, promoted], {
          definitions: [milestone],
        }),
        [row],
        asOfDateUtc,
      );
      expect(selection.decidingRows).toEqual([row]);
      expect(selection.snapshotRows).toEqual([row]);
    });

    it("skips it when two other requirements already fail", () => {
      const row = {
        profileJson: profile(ACME, "Acme", farOutside, null),
        providerRank: 1,
      };
      const selection = selectRowsNeedingCompanyFacts(
        spec([stageRule("raised", null), roleTenure, promoted], {
          definitions: [milestone],
        }),
        [row],
        asOfDateUtc,
      );
      expect(selection.decidingRows).toEqual([]);
    });
  });

  it("needs no lookup when a named employer in an or group already passes", () => {
    const row = {
      profileJson: profile(RAMP, "Ramp", inWindow, "SDR"),
      providerRank: 1,
    };
    const orGroup = requirement({
      id: "employer",
      rule: {
        kind: "group",
        op: "or",
        rules: [
          {
            companyIds: [RAMP],
            kind: "employer",
            quantifier: "any",
            values: ["Ramp"],
          },
          {
            definitionId: "series-c",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "any",
          },
        ],
      },
    });
    const selection = selectRowsNeedingCompanyFacts(
      spec([orGroup, roleTenure, promoted], { definitions: [seriesC] }),
      [row],
      asOfDateUtc,
    );
    expect(selection.decidingRows).toEqual([]);
  });
});

describe("collectSnapshotCompanyIds", () => {
  const PAST_A = 900020;
  const PAST_B = 900021;
  const PAST_C = 900022;
  const PAST_D = 900023;
  const pastOf = (...companyIds: number[]): PastEmployer[] =>
    companyIds.map((companyId) => ({
      companyId,
      end: "2021-12",
      name: `Past ${String(companyId)}`,
      start: "2018-01",
    }));

  const rampRow = {
    profileJson: profile(RAMP, "Ramp", inWindow, null, pastOf(PAST_A, PAST_B)),
    providerRank: 1,
  };
  const acmeRow = {
    profileJson: profile(ACME, "Acme", inWindow, null, pastOf(PAST_C, PAST_D)),
    providerRank: 2,
  };
  const rows = [rampRow, acmeRow];
  const allSixIds = [RAMP, ACME, PAST_A, PAST_B, PAST_C, PAST_D].sort(
    (a, b) => a - b,
  );

  const definitionRequirement = (
    quantifier: "any" | "current" | "past",
    id = `definition-${quantifier}`,
  ) =>
    requirement({
      id,
      rule: {
        definitionId: "high-growth",
        kind: "employer_definition",
        minMonths: null,
        quantifier,
      },
    });

  function collect(
    requirements: readonly SourcingChecklistRequirement[],
    overrides: Partial<SourcingChecklistSpec> = {},
    input: readonly { profileJson: unknown; providerRank: number }[] = rows,
  ): readonly number[] {
    const checklist = spec(requirements, overrides);
    // Ids are text; the fixture's Crust ids are the integers they spell.
    return collectSnapshotCompanyIds(
      checklist,
      selectRowsNeedingCompanyFacts(checklist, input, asOfDateUtc),
      asOfDateUtc,
    ).map(Number);
  }

  it("buys current employers only under a current quantifier, where the full collector buys all six", () => {
    expect(collect([definitionRequirement("current")])).toEqual([RAMP, ACME]);
    expect(collectEmployerCompanyIds(rows).map(Number)).toEqual(allSixIds);
  });

  it("buys past employers only under a past quantifier", () => {
    expect(collect([definitionRequirement("past")])).toEqual([
      PAST_A,
      PAST_B,
      PAST_C,
      PAST_D,
    ]);
  });

  it("buys every employer under an any quantifier", () => {
    expect(collect([definitionRequirement("any")])).toEqual(allSixIds);
  });

  it("takes the leaf's own quantifier through nested groups", () => {
    const nested = requirement({
      id: "nested",
      rule: {
        kind: "group",
        op: "not",
        rules: [
          {
            kind: "group",
            op: "or",
            rules: [
              {
                companyIds: [RAMP],
                kind: "employer",
                quantifier: "any",
                values: ["Ramp"],
              },
              {
                kind: "group",
                op: "and",
                rules: [
                  {
                    definitionId: "high-growth",
                    kind: "employer_definition",
                    minMonths: null,
                    quantifier: "current",
                  },
                  { kind: "title_held", scope: "any", values: ["SDR"] },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(collect([nested])).toEqual([RAMP, ACME]);
  });

  it("buys the union when two requirements read different scopes", () => {
    expect(
      collect([
        definitionRequirement("current", "definition-now"),
        definitionRequirement("past", "definition-before"),
      ]),
    ).toEqual(allSixIds);
  });

  it("buys both concurrent current employers under a current quantifier", () => {
    const concurrent = {
      profileJson: {
        ...profile(RAMP, "Ramp", inWindow, null),
        currentEmployment: [
          ...profile(RAMP, "Ramp", inWindow, null).currentEmployment,
          {
            companyId: ACME,
            employerName: "Acme",
            endDate: null,
            startDate: { precision: "month", value: "2025-01" },
            title: "Advisor",
          },
        ],
      },
      providerRank: 1,
    };
    expect(
      collect([definitionRequirement("current")], {}, [concurrent]),
    ).toEqual([RAMP, ACME]);
  });

  it("treats a past-array entry with no end date as current", () => {
    const open = {
      profileJson: {
        ...profile(RAMP, "Ramp", inWindow, null),
        pastEmployment: [
          {
            companyId: PAST_A,
            employerName: "Past A",
            endDate: null,
            startDate: { precision: "month", value: "2020-01" },
            title: "Engineer",
          },
        ],
      },
      providerRank: 1,
    };
    expect(collect([definitionRequirement("past")], {}, [open])).toEqual([]);
    expect(collect([definitionRequirement("current")], {}, [open])).toEqual([
      RAMP,
      PAST_A,
    ]);
  });

  it("never buys an employer whose entries carry no start date", () => {
    const undated = {
      profileJson: {
        ...profile(RAMP, "Ramp", inWindow, null),
        currentEmployment: [
          {
            companyId: ACME,
            employerName: "Acme",
            endDate: null,
            startDate: null,
            title: "Senior SDR",
          },
        ],
      },
      providerRank: 1,
    };
    expect(collect([definitionRequirement("current")], {}, [undated])).toEqual(
      [],
    );
  });

  it("widens to every employer of every non-hidden row under an employer_growth ranking", () => {
    const hiddenRow = {
      profileJson: profile(
        PAST_D + 1,
        "Hidden Co",
        farOutside,
        null,
        pastOf(PAST_D + 2),
      ),
      providerRank: 3,
    };
    expect(
      collect([roleTenure], { ranking: [employerGrowthRanking] }, [
        ...rows,
        hiddenRow,
      ]),
    ).toEqual(allSixIds);
  });

  it("lets the growth ranking widen a current definition to every snapshot-row employer", () => {
    const requirements = [definitionRequirement("current")];
    expect(collect(requirements)).toEqual([RAMP, ACME]);
    expect(collect(requirements, { ranking: [employerGrowthRanking] })).toEqual(
      allSixIds,
    );
  });

  it("buys nothing for a row two other requirements already fail", () => {
    const failing = {
      profileJson: profile(
        PAST_D + 1,
        "Failing Co",
        farOutside,
        null,
        pastOf(PAST_D + 2),
      ),
      providerRank: 3,
    };
    const requirements = [
      definitionRequirement("current"),
      roleTenure,
      promoted,
    ];
    expect(
      selectRowsNeedingCompanyFacts(spec(requirements), [failing], asOfDateUtc)
        .decidingRows,
    ).toEqual([]);
    expect(collect(requirements, {}, [failing])).toEqual([]);
  });

  it("returns ids sorted ascending and de-duplicated across rows", () => {
    const sameEmployer = {
      profileJson: profile(RAMP, "Ramp", inWindow, null),
      providerRank: 3,
    };
    expect(
      collect([definitionRequirement("current")], {}, [
        acmeRow,
        rampRow,
        sameEmployer,
      ]),
    ).toEqual([RAMP, ACME]);
  });
});
