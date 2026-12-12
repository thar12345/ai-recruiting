import { describe, expect, it, vi } from "vitest";

import {
  loadAutonomousSourcingTargetMarketSignals,
  loadMarketCompanySignals,
  loadMarketSignalsOverview,
  setMarketCompanyListedOn,
  type LoadAutonomousSourcingTargetMarketSignalsPortResult,
  type LoadMarketCompanySignalsPortResult,
  type LoadMarketSignalsOverviewPortResult,
  type SetMarketCompanyListedOnCommand,
  type SetMarketCompanyListedOnResult,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(8), actorMemberId: id(7) };

const signal = {
  functionKey: null,
  kind: "layoffs",
  occurredOn: "2026-11-13",
  origin: "news_research",
  publisher: "news.example.test",
  signalId: id(101),
  sourceUrl: "https://news.example.test/story-101",
  strength: "high",
} as const;

describe("reading the market signals overview", () => {
  it("hands the actor to the port and returns what it reads", async () => {
    const loaded: LoadMarketSignalsOverviewPortResult = {
      outcome: "loaded",
      overview: {
        asOf: "2026-11-23",
        changes: [],
        companies: [
          {
            domain: "aurora.example.test",
            liveSignalCount: 1,
            marketCompanyId: id(1),
            name: "Aurora Pay",
            score: {
              opennessScore: 30,
              scoredOn: "2026-11-23",
              state: "current",
            },
            signals: [signal],
            signalsTruncated: false,
          },
        ],
        companiesTruncated: false,
        changesTruncated: false,
        dormantCount: 2,
        latestScoredOn: "2026-11-23",
        trackedCount: 1,
      },
    };
    const port = { loadMarketSignalsOverview: vi.fn(async () => loaded) };

    expect(await loadMarketSignalsOverview(port, actor)).toBe(loaded);
    expect(port.loadMarketSignalsOverview).toHaveBeenCalledExactlyOnceWith(
      actor,
    );
  });

  it("passes a refusal through", async () => {
    const port = {
      loadMarketSignalsOverview: vi.fn(
        async (): Promise<LoadMarketSignalsOverviewPortResult> => ({
          outcome: "actor_forbidden",
        }),
      ),
    };

    expect(await loadMarketSignalsOverview(port, actor)).toEqual({
      outcome: "actor_forbidden",
    });
  });
});

describe("reading one company's market signals", () => {
  it("hands the actor and the company to the port", async () => {
    const found: LoadMarketCompanySignalsPortResult = { outcome: "not_found" };
    const port = { loadMarketCompanySignals: vi.fn(async () => found) };

    expect(await loadMarketCompanySignals(port, actor, id(1))).toBe(found);
    expect(port.loadMarketCompanySignals).toHaveBeenCalledExactlyOnceWith(
      actor,
      id(1),
    );
  });
});

describe("reading the market side of a Role's targets", () => {
  it("hands the actor, the Role and the ids in order to the port", async () => {
    const loaded: LoadAutonomousSourcingTargetMarketSignalsPortResult = {
      companies: [
        { market: null, targetCompanyId: id(3) },
        {
          market: {
            liveSignalCount: 1,
            marketCompanyId: id(1),
            score: {
              opennessScore: null,
              scoredOn: "2026-11-20",
              state: "stale",
            },
            signals: [signal],
            signalsTruncated: false,
            trackingStatus: "tracked",
          },
          targetCompanyId: id(2),
        },
      ],
      outcome: "loaded",
    };
    const port = {
      loadAutonomousSourcingTargetMarketSignals: vi.fn(async () => loaded),
    };

    expect(
      await loadAutonomousSourcingTargetMarketSignals(port, actor, id(5), [
        id(3),
        id(2),
      ]),
    ).toBe(loaded);
    expect(
      port.loadAutonomousSourcingTargetMarketSignals,
    ).toHaveBeenCalledExactlyOnceWith(actor, id(5), [id(3), id(2)]);
  });
});

describe("setting a company's listing day", () => {
  const command: SetMarketCompanyListedOnCommand = {
    ...actor,
    correlationId: id(12),
    expectedLockVersion: BigInt(4),
    idempotencyKey: id(11),
    listedOn: "2026-10-01",
    marketCompanyId: id(1),
  };

  it("hands the whole command to the port and returns its answer", async () => {
    const decided: SetMarketCompanyListedOnResult = {
      listedOn: "2026-10-01",
      listedOnOrigin: "member",
      lockVersion: BigInt(5),
      outcome: "set",
      wasReplayed: false,
    };
    const port = { setMarketCompanyListedOn: vi.fn(async () => decided) };

    expect(await setMarketCompanyListedOn(port, command)).toBe(decided);
    expect(port.setMarketCompanyListedOn).toHaveBeenCalledExactlyOnceWith(
      command,
    );
  });

  it("returns a conflict with what the company holds now", async () => {
    const conflict: SetMarketCompanyListedOnResult = {
      listedOn: "2025-04-01",
      listedOnOrigin: "news",
      lockVersion: BigInt(9),
      outcome: "conflict",
      wasReplayed: false,
    };
    const port = { setMarketCompanyListedOn: vi.fn(async () => conflict) };

    expect(await setMarketCompanyListedOn(port, command)).toBe(conflict);
  });
});
