// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import {
  unavailableEmployerFacts,
  type EmployerFactsPort,
  type EmployerFactsStore,
} from "@provena/application";
import { testUuid } from "@provena/testkit";

import {
  resolvePersistedEmployerFacts,
  type EmployerFactsWorkflowSteps,
} from "./resolve-employer-facts";

const command = Object.freeze({
  correlationId: testUuid(2),
  expectedGeneration: 1,
  sourcingRunId: testUuid(4),
});
const counts = Object.freeze({
  cachedCount: 1,
  employerCount: 3,
  enrichLoadedCount: 0,
  enrichRequestedCount: 0,
  factsLoadedCount: 2,
  failedCount: 0,
  notFoundCount: 1,
  pendingCount: 0,
  skippedBudgetCount: 0,
});
const clock = Object.freeze({
  now: () => new Date("2026-09-11T12:00:00.000Z"),
});

function observation(providerCompanyId: number) {
  return {
    acquisitionStatus: null,
    companyName: `Synthetic Employer ${providerCompanyId}`,
    headcountGrowth12mBp: null,
    headcountGrowth1mBp: null,
    headcountGrowth3mBp: null,
    headcountGrowth6mBp: -1200,
    headcountTotal: 42,
    lastFundingRoundType: "seed",
    lastFundraiseOn: "2021-02-01",
    providerCompanyId,
  };
}

function steps() {
  const ids: string[] = [];
  const sleeps: [string, string][] = [];
  const tools: EmployerFactsWorkflowSteps = {
    run: async (id, operation) => {
      ids.push(id);
      return JSON.parse(JSON.stringify(await operation())) as unknown;
    },
    sleep: async (id, duration) => {
      sleeps.push([id, duration]);
    },
  };
  return { ids, sleeps, tools };
}

function calling(ids: number[], attempt: number) {
  return {
    attemptId: testUuid(100 + attempt),
    claimToken: testUuid(200 + attempt),
    leaseExpiresAt: "2026-09-11T12:02:00.000Z",
    maxCreditsMilli: ids.length * 30,
    outcome: "calling" as const,
    providerCompanyIds: ids,
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
    tier: "search" as const,
  };
}

function store(
  admissions: Awaited<
    ReturnType<EmployerFactsStore["admitEmployerFactCall"]>
  >[],
): EmployerFactsStore {
  const admit = vi.fn<EmployerFactsStore["admitEmployerFactCall"]>();
  for (const admission of admissions) admit.mockResolvedValueOnce(admission);
  return {
    admitEmployerFactCall: admit,
    registerEmployerFactRequests: vi.fn(async () => ({
      counts,
      outcome: "registered" as const,
      schemaVersion: 1 as const,
    })),
    settleEmployerFactCall: vi.fn(async (input) => ({
      attemptState: "succeeded" as const,
      loadedCount: input.result.observations.length,
      notFoundCount: 0,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
    })),
  };
}

const provider: EmployerFactsPort = {
  enrichCompany: vi.fn(),
  provider: "crust",
  searchCompanies: vi.fn(async (request) => ({
    dispatched: true as const,
    metadata: {
      creditsUsedMilli: request.providerCompanyIds.length * 30,
      privateRequestId: "synthetic-request",
      rateRemaining: null,
      retryAfterMs: null,
    },
    outcome: "accepted" as const,
    value: {
      observations: request.providerCompanyIds.map(observation),
      responseBytes: 512,
      responseChecksum: "b".repeat(64),
    },
  })),
};

/**
 * An in-memory admission that paces like the database: one company permit,
 * Search spaced two seconds apart and Company Enrich four (15 rpm). Sleeps
 * advance the simulated clock; each provider call takes half a second.
 */
function pacedStore(input: Readonly<{ enrichCount: number }>) {
  let nowMs = Date.parse("2026-09-11T12:00:00.000Z");
  let nextAllowedMs = nowMs;
  let attempt = 0;
  const search = { pending: [9001] as number[], loaded: 0 };
  const enrich = {
    pending: Array.from(
      { length: input.enrichCount },
      (_, index) => 101 + index,
    ),
    loaded: 0,
  };
  const tiers = new Map<string, "search" | "enrich">();
  const counts = () => ({
    cachedCount: 0,
    employerCount: 1,
    enrichLoadedCount: enrich.loaded,
    enrichRequestedCount: input.enrichCount,
    factsLoadedCount: search.loaded,
    failedCount: 0,
    notFoundCount: 0,
    pendingCount: search.pending.length + enrich.pending.length,
    skippedBudgetCount: 0,
  });
  const fake: EmployerFactsStore = {
    admitEmployerFactCall: vi.fn<EmployerFactsStore["admitEmployerFactCall"]>(
      async () => {
        const tier = search.pending.length > 0 ? "search" : "enrich";
        const queue = tier === "search" ? search.pending : enrich.pending;
        if (queue.length === 0)
          return { counts: counts(), outcome: "complete", schemaVersion: 1 };
        if (nowMs < nextAllowedMs)
          return {
            outcome: "wait",
            retryAfterMs: Math.max(1000, nextAllowedMs - nowMs),
            schemaVersion: 1,
          };
        nextAllowedMs = nowMs + (tier === "search" ? 2000 : 4000);
        attempt += 1;
        const ids = tier === "search" ? [...queue] : [queue[0] as number];
        tiers.set(testUuid(100 + attempt), tier);
        return {
          ...calling(ids, attempt),
          leaseExpiresAt: new Date(nowMs + 120_000).toISOString(),
          maxCreditsMilli: tier === "search" ? ids.length * 30 : 2000,
          tier,
        };
      },
    ),
    registerEmployerFactRequests: vi.fn(async () => ({
      counts: counts(),
      outcome: "registered" as const,
      schemaVersion: 1 as const,
    })),
    settleEmployerFactCall: vi.fn(async (settlement) => {
      nowMs += 500;
      const tier = tiers.get(settlement.attemptId);
      if (tier === "search") {
        search.loaded += search.pending.length;
        search.pending = [];
      } else {
        enrich.loaded += 1;
        enrich.pending.shift();
      }
      return {
        attemptState: "succeeded" as const,
        loadedCount: settlement.result.observations.length,
        notFoundCount: 0,
        outcome: "settled" as const,
        schemaVersion: 1 as const,
      };
    }),
  };
  const pacedProvider: EmployerFactsPort = {
    enrichCompany: vi.fn(async (request) => ({
      dispatched: true as const,
      metadata: {
        creditsUsedMilli: 2000,
        privateRequestId: "synthetic-request",
        rateRemaining: null,
        retryAfterMs: null,
      },
      outcome: "accepted" as const,
      value: {
        observations: [
          {
            ...observation(request.providerCompanyId),
            fundingRounds: null,
            jobOpeningsCount: null,
            jobOpeningsGrowth12mBp: null,
            jobOpeningsGrowth3mBp: null,
            newsTitles: null,
          },
        ],
        responseBytes: 512,
        responseChecksum: "c".repeat(64),
      },
    })),
    provider: "crust",
    searchCompanies: provider.searchCompanies,
  };
  const ids: string[] = [];
  const sleeps: string[] = [];
  const tools: EmployerFactsWorkflowSteps = {
    run: async (id, operation) => {
      ids.push(id);
      return JSON.parse(JSON.stringify(await operation())) as unknown;
    },
    sleep: async (_id, duration) => {
      sleeps.push(duration);
      nowMs += Number.parseInt(duration, 10) * 1000;
    },
  };
  return {
    clock: Object.freeze({ now: () => new Date(nowMs) }),
    enrich,
    fake,
    ids,
    provider: pacedProvider,
    sleeps,
    tools,
  };
}

describe("employer facts workflow steps", () => {
  it("resolves fifteen Company Enrich calls under 15 rpm spacing without stranding a request", async () => {
    const paced = pacedStore({ enrichCount: 15 });
    const result = await resolvePersistedEmployerFacts(
      { provider: paced.provider, store: paced.fake },
      paced.tools,
      command,
      paced.clock,
    );
    expect(result.outcome).toBe("complete");
    expect(result.callCount).toBe(16);
    expect(result.counts).toMatchObject({
      enrichLoadedCount: 15,
      pendingCount: 0,
    });
    expect(paced.enrich.pending).toEqual([]);
    expect(paced.provider.enrichCompany).toHaveBeenCalledTimes(15);
    // Ordinary spacing is one short wait per call, never a growing backoff.
    expect(paced.sleeps.length).toBeGreaterThanOrEqual(15);
    expect(new Set(paced.sleeps)).toEqual(new Set(["2s", "4s"]));
  });

  it("registers, performs one fenced call per step and stops when complete", async () => {
    const fake = store([
      calling([101, 102], 1),
      calling([103], 2),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result).toEqual({ callCount: 2, counts, outcome: "complete" });
    expect(tools.ids).toEqual([
      "register-employer-fact-requests",
      "resolve-employer-facts-0",
      "resolve-employer-facts-1",
      "resolve-employer-facts-2",
    ]);
    expect(tools.sleeps).toEqual([]);
    expect(fake.settleEmployerFactCall).toHaveBeenNthCalledWith(1, {
      attemptId: testUuid(101),
      claimToken: testUuid(201),
      result: expect.objectContaining({
        creditsUsedMilli: 60,
        dispatched: true,
        errorCode: null,
        outcome: "accepted",
        providerRequestId: "synthetic-request",
        responseChecksum: "b".repeat(64),
      }),
    });
  });

  it("waits between steps rather than inside the paid-call window", async () => {
    const fake = store([
      { outcome: "wait", retryAfterMs: 4500, schemaVersion: 1 },
      { counts, outcome: "budget_exhausted", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider: unavailableEmployerFacts, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result.outcome).toBe("budget_exhausted");
    expect(tools.sleeps).toEqual([["wait-employer-facts-0", "5s"]]);
    expect(fake.settleEmployerFactCall).not.toHaveBeenCalled();
  });

  it("backs off repeated short token hints until a one-minute cooldown passes", async () => {
    const fake = store([
      ...Array.from({ length: 5 }, () => ({
        outcome: "wait" as const,
        retryAfterMs: 2_000,
        schemaVersion: 1 as const,
      })),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result.outcome).toBe("complete");
    expect(tools.sleeps.map(([, duration]) => duration)).toEqual([
      "2s",
      "5s",
      "15s",
      "30s",
      "65s",
    ]);
  });

  it("does nothing further for a stale Run generation", async () => {
    const fake = store([]);
    vi.mocked(fake.registerEmployerFactRequests).mockResolvedValueOnce({
      outcome: "stale",
      schemaVersion: 1,
    });
    const tools = steps();
    await expect(
      resolvePersistedEmployerFacts(
        { provider, store: fake },
        tools.tools,
        command,
        clock,
      ),
    ).resolves.toEqual({ callCount: 0, counts: null, outcome: "stale" });
    expect(fake.admitEmployerFactCall).not.toHaveBeenCalled();
  });

  it("defers after eight consecutive waits with no progress", async () => {
    const fake = store(
      Array.from({ length: 9 }, () => ({
        outcome: "wait" as const,
        retryAfterMs: 125_000,
        schemaVersion: 1 as const,
      })),
    );
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result).toEqual({ callCount: 0, counts: null, outcome: "deferred" });
    expect(tools.sleeps).toHaveLength(8);
    expect(fake.admitEmployerFactCall).toHaveBeenCalledTimes(9);
  });

  it("resets the stall bound after each settled call", async () => {
    const waits = (length: number) =>
      Array.from({ length }, () => ({
        outcome: "wait" as const,
        retryAfterMs: 2_000,
        schemaVersion: 1 as const,
      }));
    const fake = store([
      ...waits(7),
      calling([101], 1),
      ...waits(7),
      calling([102], 2),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result.outcome).toBe("complete");
    expect(result.callCount).toBe(2);
    expect(tools.sleeps).toHaveLength(14);
    // The backoff restarts from its first floor once a call settles.
    expect(tools.sleeps[7]?.[1]).toBe("2s");
  });

  it("defers when the whole resolution's sleep budget is spent", async () => {
    const admissions: Awaited<
      ReturnType<EmployerFactsStore["admitEmployerFactCall"]>
    >[] = [];
    for (let call = 1; call <= 12; call += 1)
      admissions.push(
        ...Array.from({ length: 6 }, () => ({
          outcome: "wait" as const,
          retryAfterMs: 2_000,
          schemaVersion: 1 as const,
        })),
        calling([100 + call], call),
      );
    const fake = store(admissions);
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    const slept = tools.sleeps.reduce(
      (total, [, duration]) => total + Number.parseInt(duration, 10),
      0,
    );
    expect(result.outcome).toBe("deferred");
    expect(slept).toBeLessThanOrEqual(1200);
    // Each stall backs off 2 + 5 + 15 + 30 + 65 + 125 = 242 seconds.
    expect(result.callCount).toBe(4);
  });

  it("defers once the settled-call bound is reached", async () => {
    const fake = store(
      Array.from({ length: 37 }, (_, index) => calling([100 + index], index)),
    );
    const tools = steps();
    const result = await resolvePersistedEmployerFacts(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result).toEqual({
      callCount: 36,
      counts: null,
      outcome: "deferred",
    });
    expect(fake.admitEmployerFactCall).toHaveBeenCalledTimes(36);
  });

  it("surfaces an unavailable database so the step is retried", async () => {
    const fake = store([]);
    vi.mocked(fake.admitEmployerFactCall).mockRejectedValueOnce(
      new Error("synthetic database outage"),
    );
    await expect(
      resolvePersistedEmployerFacts(
        { provider, store: fake },
        steps().tools,
        command,
        clock,
      ),
    ).rejects.toThrow("synthetic database outage");
    expect(provider.enrichCompany).not.toHaveBeenCalled();
  });
});
