import { describe, expect, it, vi } from "vitest";

import {
  deadLetterMarketRefreshRequest,
  estimateMarketRefresh,
  loadMarketRefreshChanges,
  loadMarketRefreshRuns,
  requestMarketRefresh,
  type MarketRefreshEstimate,
  type MarketRefreshRunView,
  type MarketRefreshWebPort,
  type MarketRefreshWorkerPort,
} from "../../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorAuthUserId: id(11), actorMemberId: id(10) };
const requestId = id(4);
const keyId = id(5);
const correlationId = id(6);

const estimate = (
  overrides: Partial<MarketRefreshEstimate> = {},
): MarketRefreshEstimate => ({
  activeRun: null,
  capMicroUsd: 50_000_000,
  companyCount: 3,
  decision: "admissible",
  estimatedMicroUsd: 21_000,
  heldMicroUsd: 0,
  manualDailyLimit: 3,
  manualRunsToday: 0,
  newsTaskCount: 0,
  remainingMicroUsd: 50_000_000,
  scheduledRunPending: false,
  spentMicroUsd: 0,
  today: "2026-11-29",
  ...overrides,
});

const run = (
  overrides: Partial<MarketRefreshRunView> = {},
): MarketRefreshRunView => ({
  counts: {
    companiesAdded: 0,
    companiesChecked: 0,
    newsTasksRun: 0,
    signalsGained: 0,
    signalsLost: 0,
    spendMicroUsd: 0,
  },
  deadlineAt: new Date("2026-11-29T02:00:00.000Z"),
  endedAt: new Date("2026-11-29T01:00:00.000Z"),
  estimate: null,
  newsOutcome: null,
  requestId,
  requestedAt: new Date("2026-11-29T00:00:00.000Z"),
  requestedByMemberId: null,
  resultCode: null,
  startedAt: new Date("2026-11-29T00:10:00.000Z"),
  status: "completed",
  trigger: "scheduled",
  ...overrides,
});

const webPort = (
  overrides: Partial<MarketRefreshWebPort> = {},
): MarketRefreshWebPort => ({
  estimateMarketRefresh: vi.fn(async () => ({
    estimate: estimate(),
    outcome: "loaded" as const,
  })),
  loadMarketRefreshChanges: vi.fn(async () => ({
    outcome: "not_found" as const,
  })),
  loadMarketRefreshRuns: vi.fn(async () => ({
    hasMore: false,
    outcome: "loaded" as const,
    runs: [],
  })),
  requestMarketRefresh: vi.fn(async () => ({
    estimate: estimate(),
    outcome: "queued" as const,
    requestId,
    wasReplayed: false,
  })),
  ...overrides,
});

describe("estimateMarketRefresh", () => {
  it("returns the estimate when the database's decision is the domain's", async () => {
    const port = webPort();
    await expect(estimateMarketRefresh(port, actor)).resolves.toEqual({
      estimate: estimate(),
      outcome: "loaded",
    });
  });

  it.each([
    [
      {
        activeRun: {
          deadlineAt: new Date(),
          requestId,
          trigger: "scheduled" as const,
        },
      },
      "already_running",
    ],
    [{ scheduledRunPending: true }, "scheduled_run_pending"],
    [
      { scheduledRunPending: true, manualRunsToday: 3 },
      "scheduled_run_pending",
    ],
    [{ manualRunsToday: 3 }, "rate_limited"],
    [
      { companyCount: 0, estimatedMicroUsd: 0, newsTaskCount: 0 },
      "nothing_to_refresh",
    ],
    [{ remainingMicroUsd: 20_999 }, "cap_too_low"],
    [{ remainingMicroUsd: 21_000 }, "admissible"],
  ] as const)("accepts the decision for %j", async (overrides, decision) => {
    const port = webPort({
      estimateMarketRefresh: vi.fn(async () => ({
        estimate: estimate({ ...overrides, decision }),
        outcome: "loaded" as const,
      })),
    });
    await expect(estimateMarketRefresh(port, actor)).resolves.toMatchObject({
      outcome: "loaded",
    });
  });

  it("throws when the database's decision is not the one the figures give", async () => {
    const port = webPort({
      estimateMarketRefresh: vi.fn(async () => ({
        estimate: estimate({ decision: "cap_too_low" }),
        outcome: "loaded" as const,
      })),
    });
    await expect(estimateMarketRefresh(port, actor)).rejects.toThrow(
      "market_refresh_estimate_mismatch",
    );
  });

  it("passes a refused actor through and never asks for a malformed one", async () => {
    const forbidden = webPort({
      estimateMarketRefresh: vi.fn(async () => ({
        outcome: "actor_forbidden" as const,
      })),
    });
    await expect(estimateMarketRefresh(forbidden, actor)).resolves.toEqual({
      outcome: "actor_forbidden",
    });
    const port = webPort();
    await expect(
      estimateMarketRefresh(port, { ...actor, actorMemberId: "not-a-uuid" }),
    ).resolves.toEqual({ outcome: "actor_forbidden" });
    expect(port.estimateMarketRefresh).not.toHaveBeenCalled();
  });
});

describe("requestMarketRefresh", () => {
  it("asks the door with the key and the correlation id", async () => {
    const port = webPort();
    await expect(
      requestMarketRefresh(port, actor, {
        correlationId,
        idempotencyKey: keyId,
      }),
    ).resolves.toMatchObject({ outcome: "queued", requestId });
    expect(port.requestMarketRefresh).toHaveBeenCalledWith(actor, {
      correlationId,
      idempotencyKey: keyId,
    });
  });

  it.each([
    ["a key that is no id", { correlationId, idempotencyKey: "key" }],
    [
      "a correlation that is no id",
      { correlationId: "x", idempotencyKey: keyId },
    ],
  ])("refuses %s before the door", async (_name, command) => {
    const port = webPort();
    await expect(requestMarketRefresh(port, actor, command)).resolves.toEqual({
      outcome: "invalid_request",
    });
    expect(port.requestMarketRefresh).not.toHaveBeenCalled();
  });

  it("refuses an actor with no ids before the door", async () => {
    const port = webPort();
    await expect(
      requestMarketRefresh(
        port,
        { actorAuthUserId: "x", actorMemberId: id(10) },
        { correlationId, idempotencyKey: keyId },
      ),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(port.requestMarketRefresh).not.toHaveBeenCalled();
  });

  it("returns a refusal with the figures it was held to", async () => {
    const refused = estimate({ decision: "cap_too_low", remainingMicroUsd: 5 });
    const port = webPort({
      requestMarketRefresh: vi.fn(async () => ({
        estimate: refused,
        outcome: "cap_too_low" as const,
      })),
    });
    await expect(
      requestMarketRefresh(port, actor, {
        correlationId,
        idempotencyKey: keyId,
      }),
    ).resolves.toEqual({ estimate: refused, outcome: "cap_too_low" });
  });
});

describe("loadMarketRefreshRuns", () => {
  it("validates the page before the door", async () => {
    const port = webPort();
    for (const command of [
      { before: null, limit: 0 },
      { before: null, limit: 51 },
      { before: null, limit: 1.5 },
      { before: "x", limit: 5 },
    ]) {
      await expect(
        loadMarketRefreshRuns(port, actor, command),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(port.loadMarketRefreshRuns).not.toHaveBeenCalled();
    await expect(
      loadMarketRefreshRuns(port, actor, { before: requestId, limit: 50 }),
    ).resolves.toMatchObject({ outcome: "loaded" });
    expect(port.loadMarketRefreshRuns).toHaveBeenCalledWith(actor, {
      before: requestId,
      limit: 50,
    });
  });

  it("returns the runs as the door gave them", async () => {
    const runs = [run(), run({ requestId: id(9), trigger: "manual" })];
    const port = webPort({
      loadMarketRefreshRuns: vi.fn(async () => ({
        hasMore: true,
        outcome: "loaded" as const,
        runs,
      })),
    });
    await expect(
      loadMarketRefreshRuns(port, actor, { before: null, limit: 2 }),
    ).resolves.toEqual({ hasMore: true, outcome: "loaded", runs });
  });
});

describe("loadMarketRefreshChanges", () => {
  const thresholds = {
    headcountMinPercent: 10,
    headcountMinPeople: 5,
    opennessMinPoints: 10,
  };
  const company = (n: number) => ({
    companyName: `Company ${n}`,
    marketCompanyId: id(100 + n),
  });
  const figures = (headcount: number | null, day: string) => ({
    fundingTotalUsd: 1_000_000,
    headcount,
    lastRoundOn: "2026-03-01",
    lastRoundToken: "seed",
    snapshotOn: day,
  });
  const totals = {
    companiesAdded: 0,
    companiesDormant: 0,
    fundingPairs: 0,
    headcountPairs: 2,
    openness: 2,
    signals: 0,
  };
  const noneTruncated = {
    companiesAdded: false,
    companiesDormant: false,
    fundingPairs: false,
    headcountPairs: false,
    openness: false,
    signals: false,
  };

  const port = () =>
    webPort({
      loadMarketRefreshChanges: vi.fn(async () => ({
        facts: {
          companiesAdded: [],
          companiesDormant: [],
          fundingPairs: [],
          headcountPairs: [
            {
              ...company(1),
              after: figures(130, "2026-10-01"),
              before: figures(100, "2026-09-20"),
              occurredAt: "2026-10-01T12:00:00.000Z",
            },
            {
              ...company(2),
              after: figures(101, "2026-10-01"),
              before: figures(100, "2026-09-20"),
              occurredAt: "2026-10-01T12:00:00.000Z",
            },
          ],
          openness: [
            {
              ...company(3),
              after: 60,
              before: null,
              occurredAt: "2026-10-01T01:15:00.000Z",
            },
            {
              ...company(4),
              after: 45,
              before: 40,
              occurredAt: "2026-10-01T01:25:00.000Z",
            },
          ],
          signals: [],
        },
        outcome: "loaded" as const,
        run: run(),
        thresholds,
        totals,
        truncated: noneTruncated,
        window: {
          from: new Date("2026-10-01T01:00:00.000Z"),
          to: new Date("2026-10-01T02:00:00.000Z"),
        },
      })),
    });

  it("reads the rows as changes past the thresholds the door returned", async () => {
    const result = await loadMarketRefreshChanges(port(), actor, { requestId });
    expect(result).toMatchObject({ outcome: "loaded", thresholds, totals });
    if (result.outcome !== "loaded") throw new Error("not loaded");
    expect(
      result.changes.map((change) => [change.kind, change.marketCompanyId]),
    ).toEqual([
      ["headcount_move", id(101)],
      ["openness_move", id(103)],
    ]);
    expect(result.changes[0]).toMatchObject({ after: 130, before: 100 });
    expect(result.changes[1]).toMatchObject({ after: 60, before: null });
  });

  it("passes the door's refusals through and validates the id", async () => {
    const missing = webPort({
      loadMarketRefreshChanges: vi.fn(async () => ({
        outcome: "not_found" as const,
      })),
    });
    await expect(
      loadMarketRefreshChanges(missing, actor, { requestId }),
    ).resolves.toEqual({ outcome: "not_found" });
    const untouched = webPort();
    await expect(
      loadMarketRefreshChanges(untouched, actor, { requestId: "x" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(untouched.loadMarketRefreshChanges).not.toHaveBeenCalled();
  });
});

describe("deadLetterMarketRefreshRequest", () => {
  const envelope = {
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId: id(7),
    outboxEventId: id(8),
    recordId: id(9),
    roleId: null,
    schemaVersion: 1,
  };

  it("dead-letters the job the event names", async () => {
    const doors: Pick<
      MarketRefreshWorkerPort,
      "deadLetterMarketRefreshRequest"
    > = {
      deadLetterMarketRefreshRequest: vi.fn(async () => ({
        outcome: "dead_lettered" as const,
      })),
    };
    await expect(
      deadLetterMarketRefreshRequest(doors, envelope),
    ).resolves.toEqual({ outcome: "dead_lettered" });
    expect(doors.deadLetterMarketRefreshRequest).toHaveBeenCalledWith(id(9));
  });

  it("names no job for a payload that is not the run's envelope", async () => {
    const doors: Pick<
      MarketRefreshWorkerPort,
      "deadLetterMarketRefreshRequest"
    > = { deadLetterMarketRefreshRequest: vi.fn() };
    for (const payload of [
      null,
      {},
      { ...envelope, recordId: "x" },
      { ...envelope, companyId: id(1) },
      { ...envelope, name: "Example Company" },
    ]) {
      await expect(
        deadLetterMarketRefreshRequest(doors, payload),
      ).resolves.toEqual({ outcome: "not_found" });
    }
    expect(doors.deadLetterMarketRefreshRequest).not.toHaveBeenCalled();
  });
});
