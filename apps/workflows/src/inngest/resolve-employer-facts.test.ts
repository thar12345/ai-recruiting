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

describe("employer facts workflow steps", () => {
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

  it("defers after the bounded number of waits", async () => {
    const fake = store(
      Array.from({ length: 13 }, () => ({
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
    expect(tools.sleeps).toHaveLength(12);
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
