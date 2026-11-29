import { describe, expect, it } from "vitest";

import vectors from "../../src/talent-intelligence/market-refresh.vectors.json" with { type: "json" };
import {
  classifyMarketRefreshChanges,
  decideMarketRefreshRequest,
  estimateMarketRefreshCostMicroUsd,
  isMarketRefreshPhaseDone,
  marketRefreshChangeKinds,
  marketRefreshDecisions,
  marketRefreshOutcomeOf,
  type MarketRefreshChangeFacts,
  type MarketRefreshChangeThresholds,
  type MarketRefreshSnapshotFigures,
  type MarketRefreshSnapshotPair,
} from "../../src/index.js";

describe("market refresh vectors", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.estimate.length).toBeGreaterThanOrEqual(8);
    expect(vectors.decision.length).toBeGreaterThanOrEqual(12);
  });

  it("covers every decision", () => {
    expect(new Set(vectors.decision.map((vector) => vector.expected))).toEqual(
      new Set(marketRefreshDecisions),
    );
  });

  it.each(vectors.estimate)("estimates $name", (vector) => {
    expect(estimateMarketRefreshCostMicroUsd(vector)).toBe(vector.expected);
  });

  it.each(vectors.decision)("decides $name", (vector) => {
    expect(decideMarketRefreshRequest(vector)).toBe(vector.expected);
  });
});

describe("estimateMarketRefreshCostMicroUsd", () => {
  const base = {
    companyCount: 1,
    newsTaskCount: 1,
    lookupReserveMicroUsd: 7000,
    newsReserveMicroUsd: 500_000,
    confirmationsPerTask: 5,
  };

  it.each([
    ["companyCount", -1],
    ["newsTaskCount", 1.5],
    ["lookupReserveMicroUsd", -7000],
    ["newsReserveMicroUsd", Number.NaN],
    ["confirmationsPerTask", -1],
  ])("refuses a bad %s", (key, value) => {
    expect(() =>
      estimateMarketRefreshCostMicroUsd({ ...base, [key]: value }),
    ).toThrow(RangeError);
  });

  it("refuses a total that is not a safe integer", () => {
    expect(() =>
      estimateMarketRefreshCostMicroUsd({
        ...base,
        companyCount: Number.MAX_SAFE_INTEGER,
        lookupReserveMicroUsd: 2,
      }),
    ).toThrow(RangeError);
  });
});

describe("marketRefreshOutcomeOf", () => {
  it("lets a failure code win over a stop at the cap", () => {
    expect(
      marketRefreshOutcomeOf({
        failureCode: "deadline_passed",
        capStopped: true,
      }),
    ).toBe("failed");
  });

  it("records a stop at the cap, and otherwise completion", () => {
    expect(
      marketRefreshOutcomeOf({ failureCode: null, capStopped: true }),
    ).toBe("stopped_at_cap");
    expect(
      marketRefreshOutcomeOf({ failureCode: null, capStopped: false }),
    ).toBe("completed");
  });
});

describe("isMarketRefreshPhaseDone", () => {
  const progress = {
    pendingSnapshotJobs: 0,
    pendingNewsTasks: 0,
    snapshotQueueDone: true,
    newsQueueDone: true,
  };

  it("waits for the snapshot queue and its jobs", () => {
    expect(isMarketRefreshPhaseDone(progress, "snapshots", true)).toBe(true);
    expect(
      isMarketRefreshPhaseDone(
        { ...progress, pendingSnapshotJobs: 1 },
        "snapshots",
        true,
      ),
    ).toBe(false);
    expect(
      isMarketRefreshPhaseDone(
        { ...progress, snapshotQueueDone: false },
        "snapshots",
        true,
      ),
    ).toBe(false);
  });

  it("waits for the news queue and its tasks", () => {
    expect(
      isMarketRefreshPhaseDone(
        { ...progress, pendingNewsTasks: 2 },
        "news",
        true,
      ),
    ).toBe(false);
    expect(
      isMarketRefreshPhaseDone(
        { ...progress, newsQueueDone: false },
        "news",
        true,
      ),
    ).toBe(false);
  });

  it("counts news in a scheduled run only when news can run", () => {
    const newsPending = { ...progress, newsQueueDone: false };
    expect(isMarketRefreshPhaseDone(newsPending, "scheduled", true)).toBe(
      false,
    );
    expect(isMarketRefreshPhaseDone(newsPending, "scheduled", false)).toBe(
      true,
    );
    expect(
      isMarketRefreshPhaseDone(
        { ...newsPending, pendingSnapshotJobs: 1 },
        "scheduled",
        false,
      ),
    ).toBe(false);
  });
});

const thresholds: MarketRefreshChangeThresholds = {
  headcountMinPercent: 10,
  headcountMinPeople: 5,
  opennessMinPoints: 10,
};

const empty: MarketRefreshChangeFacts = {
  companiesAdded: [],
  signals: [],
  companiesDormant: [],
  fundingPairs: [],
  headcountPairs: [],
  openness: [],
};

const figures = (
  overrides: Partial<MarketRefreshSnapshotFigures> = {},
): MarketRefreshSnapshotFigures => ({
  snapshotOn: "2026-11-28",
  headcount: 100,
  fundingTotalUsd: 1_000_000,
  lastRoundToken: "seed",
  lastRoundOn: "2026-01-10",
  ...overrides,
});

const pair = (
  before: Partial<MarketRefreshSnapshotFigures> | null,
  after: Partial<MarketRefreshSnapshotFigures>,
  id = "c1",
): MarketRefreshSnapshotPair => ({
  marketCompanyId: id,
  companyName: `Company ${id}`,
  occurredAt: "2026-11-29T04:00:00.000Z",
  before: before === null ? null : figures(before),
  after: figures({ snapshotOn: "2026-11-29", ...after }),
});

const headcountKinds = (before: number | null, after: number | null) =>
  classifyMarketRefreshChanges(
    {
      ...empty,
      headcountPairs: [pair({ headcount: before }, { headcount: after })],
    },
    thresholds,
  ).map((change) => change.kind);

describe("classifyMarketRefreshChanges", () => {
  it("reads an added company with its entry reason", () => {
    const [change] = classifyMarketRefreshChanges(
      {
        ...empty,
        companiesAdded: [
          {
            marketCompanyId: "c1",
            companyName: "Acme",
            entryReason: "member",
            occurredAt: "2026-11-29T04:00:00.000Z",
          },
        ],
      },
      thresholds,
    );
    expect(change).toMatchObject({
      kind: "company_added",
      marketCompanyId: "c1",
      companyName: "Acme",
      before: null,
      after: null,
      detail: { entryReason: "member" },
    });
  });

  it("reads gained and lost signals with their reason", () => {
    const changes = classifyMarketRefreshChanges(
      {
        ...empty,
        signals: [
          {
            marketCompanyId: "c1",
            companyName: "Acme",
            signalKind: "hiring_surge",
            change: "lost",
            reason: "evidence_expired",
            occurredAt: "2026-11-29T04:00:00.000Z",
          },
          {
            marketCompanyId: "c2",
            companyName: "Beta",
            signalKind: "hiring_surge",
            change: "gained",
            reason: "evidence_found",
            occurredAt: "2026-11-29T04:00:00.000Z",
          },
        ],
      },
      thresholds,
    );
    expect(changes.map((change) => change.kind)).toEqual([
      "signal_gained",
      "signal_lost",
    ]);
    expect(changes[0]?.detail).toEqual({
      signalKind: "hiring_surge",
      reason: "evidence_found",
    });
  });

  it("reads a company gone dormant as tracked to dormant", () => {
    const [change] = classifyMarketRefreshChanges(
      {
        ...empty,
        companiesDormant: [
          {
            marketCompanyId: "c1",
            companyName: "Acme",
            occurredAt: "2026-11-29T04:00:00.000Z",
          },
        ],
      },
      thresholds,
    );
    expect(change).toMatchObject({
      kind: "company_dormant",
      before: "tracked",
      after: "dormant",
    });
  });

  describe("headcount", () => {
    it("moves at exactly the percent and people thresholds", () => {
      expect(headcountKinds(50, 55)).toEqual(["headcount_move"]);
    });

    it("does not move below the people threshold", () => {
      expect(headcountKinds(20, 24)).toEqual([]);
    });

    it("does not move below the percent threshold", () => {
      expect(headcountKinds(100, 109)).toEqual([]);
    });

    it("moves above both thresholds", () => {
      expect(headcountKinds(100, 130)).toEqual(["headcount_move"]);
    });

    it("moves for a decrease", () => {
      const [change] = classifyMarketRefreshChanges(
        {
          ...empty,
          headcountPairs: [pair({ headcount: 100 }, { headcount: 80 })],
        },
        thresholds,
      );
      expect(change).toMatchObject({
        kind: "headcount_move",
        before: 100,
        after: 80,
      });
    });

    it("yields nothing when either headcount is unknown", () => {
      expect(headcountKinds(null, 50)).toEqual([]);
      expect(headcountKinds(50, null)).toEqual([]);
    });

    it("yields nothing for a pair with no earlier snapshot", () => {
      expect(
        classifyMarketRefreshChanges(
          { ...empty, headcountPairs: [pair(null, { headcount: 500 })] },
          thresholds,
        ),
      ).toEqual([]);
    });

    it("follows the thresholds it is given", () => {
      const loose = {
        ...thresholds,
        headcountMinPercent: 1,
        headcountMinPeople: 1,
      };
      expect(
        classifyMarketRefreshChanges(
          {
            ...empty,
            headcountPairs: [pair({ headcount: 100 }, { headcount: 102 })],
          },
          loose,
        ),
      ).toHaveLength(1);
    });
  });

  describe("funding", () => {
    const kinds = (
      before: Partial<MarketRefreshSnapshotFigures> | null,
      after: Partial<MarketRefreshSnapshotFigures>,
    ) =>
      classifyMarketRefreshChanges(
        { ...empty, fundingPairs: [pair(before, after)] },
        thresholds,
      ).map((change) => change.kind);

    it("reads a later round day", () => {
      expect(kinds({}, { lastRoundOn: "2026-11-01" })).toEqual(["new_funding"]);
    });

    it("reads a round day where there was none", () => {
      expect(
        kinds({ lastRoundOn: null }, { lastRoundOn: "2026-11-01" }),
      ).toEqual(["new_funding"]);
    });

    it("reads a different round token", () => {
      expect(kinds({}, { lastRoundToken: "series_a" })).toEqual([
        "new_funding",
      ]);
    });

    it("reads a larger funding total", () => {
      expect(kinds({}, { fundingTotalUsd: 2_000_000 })).toEqual([
        "new_funding",
      ]);
    });

    it("reads nothing when the figures are equal", () => {
      expect(kinds({}, {})).toEqual([]);
    });

    it("reads nothing for an earlier round day, a smaller total or a lost token", () => {
      expect(
        kinds(
          {},
          {
            lastRoundOn: "2025-01-01",
            lastRoundToken: null,
            fundingTotalUsd: 10,
          },
        ),
      ).toEqual([]);
    });

    it("reads nothing for a pair with no earlier snapshot", () => {
      expect(kinds(null, { fundingTotalUsd: 9_000_000 })).toEqual([]);
    });

    it("carries the funding figures before and after", () => {
      const [change] = classifyMarketRefreshChanges(
        {
          ...empty,
          fundingPairs: [pair({}, { fundingTotalUsd: 2_000_000 })],
        },
        thresholds,
      );
      expect(change?.before).toEqual({
        fundingTotalUsd: 1_000_000,
        lastRoundToken: "seed",
        lastRoundOn: "2026-01-10",
      });
      expect(change?.after).toEqual({
        fundingTotalUsd: 2_000_000,
        lastRoundToken: "seed",
        lastRoundOn: "2026-01-10",
      });
    });
  });

  describe("openness", () => {
    const kinds = (before: number | null, after: number) =>
      classifyMarketRefreshChanges(
        {
          ...empty,
          openness: [
            {
              marketCompanyId: "c1",
              companyName: "Acme",
              before,
              after,
              occurredAt: "2026-11-29T04:00:00.000Z",
            },
          ],
        },
        thresholds,
      ).map((change) => change.kind);

    it("moves from no score at the threshold and above", () => {
      expect(kinds(null, 10)).toEqual(["openness_move"]);
      expect(kinds(null, 9)).toEqual([]);
    });

    it("moves by exactly the threshold in either direction", () => {
      expect(kinds(40, 50)).toEqual(["openness_move"]);
      expect(kinds(50, 40)).toEqual(["openness_move"]);
    });

    it("does not move by one point less", () => {
      expect(kinds(40, 49)).toEqual([]);
      expect(kinds(49, 40)).toEqual([]);
    });
  });

  it("orders by kind, then time, then company id", () => {
    const at = (time: string) => `2026-11-29T${time}.000Z`;
    const changes = classifyMarketRefreshChanges(
      {
        ...empty,
        companiesAdded: [
          {
            marketCompanyId: "b",
            companyName: "B",
            entryReason: "role",
            occurredAt: at("05:00:00"),
          },
          {
            marketCompanyId: "z",
            companyName: "Z",
            entryReason: "role",
            occurredAt: at("04:00:00"),
          },
          {
            marketCompanyId: "a",
            companyName: "A",
            entryReason: "role",
            occurredAt: at("04:00:00"),
          },
        ],
        openness: [
          {
            marketCompanyId: "a",
            companyName: "A",
            before: 0,
            after: 50,
            occurredAt: at("03:00:00"),
          },
        ],
        companiesDormant: [
          {
            marketCompanyId: "a",
            companyName: "A",
            occurredAt: at("03:00:00"),
          },
        ],
      },
      thresholds,
    );
    expect(
      changes.map((change) => [change.kind, change.marketCompanyId]),
    ).toEqual([
      ["company_added", "a"],
      ["company_added", "z"],
      ["company_added", "b"],
      ["company_dormant", "a"],
      ["openness_move", "a"],
    ]);
  });

  it("lists the kinds in the documented order", () => {
    expect([...marketRefreshChangeKinds]).toEqual([
      "company_added",
      "signal_gained",
      "signal_lost",
      "company_dormant",
      "new_funding",
      "headcount_move",
      "openness_move",
    ]);
  });

  it("carries only ids, names, dates, figures and codes", () => {
    const [change] = classifyMarketRefreshChanges(
      {
        ...empty,
        companiesAdded: [
          {
            marketCompanyId: "c1",
            companyName: "Acme",
            entryReason: "member",
            occurredAt: "2026-11-29T04:00:00.000Z",
          },
        ],
      },
      thresholds,
    );
    expect(Object.keys(change ?? {}).sort()).toEqual([
      "after",
      "before",
      "companyName",
      "detail",
      "kind",
      "marketCompanyId",
      "occurredAt",
    ]);
  });
});
