import { describe, expect, it } from "vitest";

import type {
  SourcingChecklistRequirement,
  SourcingChecklistSpec,
} from "@provena/contracts";

import { selectRowsNeedingCompanyFacts } from "../src/sourcing-company-facts-selection.ts";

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

function profile(
  companyId: number,
  name: string,
  currentStart: string,
  earlierTitle: string | null,
) {
  const past =
    earlierTitle === null
      ? []
      : [
          {
            companyId,
            employerName: name,
            endDate: { precision: "month", value: currentStart },
            startDate: { precision: "month", value: "2022-01" },
            title: earlierTitle,
          },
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
