import { describe, expect, it, vi } from "vitest";

import {
  executeEmployerFactsCall,
  loadSourcingRunEmployerFactsSummary,
  parseAdmitEmployerFactCallResult,
  parseRecoverSourcingEmployerFactsResult,
  registerEmployerFactRequests,
  unavailableEmployerFacts,
  type EmployerFactsPort,
  type EmployerFactsStore,
} from "../src/index.ts";

const runId = "78000000-0000-4000-8000-000000000040";
const correlationId = "78000000-0000-4000-8000-000000000050";
const command = Object.freeze({
  correlationId,
  expectedGeneration: 1,
  sourcingRunId: runId,
});
const now = new Date("2026-09-11T12:00:00.000Z");
const clock = Object.freeze({ now: () => now });

function observation(providerCompanyId: number) {
  return {
    acquisitionStatus: "acquired",
    companyName: "Synthetic Employer",
    headcountGrowth12mBp: null,
    headcountGrowth1mBp: null,
    headcountGrowth3mBp: -250,
    headcountGrowth6mBp: -1200,
    headcountTotal: 120,
    lastFundingRoundType: "series_b",
    lastFundraiseOn: "2023-04-01",
    providerCompanyId,
  };
}

function calling(
  tier: "search" | "enrich",
  providerCompanyIds: number[],
  leaseExpiresAt = "2026-09-11T12:02:00.000Z",
) {
  return {
    attemptId: "78000000-0000-4000-8000-000000000101",
    claimToken: "78000000-0000-4000-8000-000000000102",
    leaseExpiresAt,
    maxCreditsMilli: tier === "search" ? providerCompanyIds.length * 30 : 2000,
    outcome: "calling" as const,
    providerCompanyIds,
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
    tier,
  };
}

function store(
  admission: Awaited<ReturnType<EmployerFactsStore["admitEmployerFactCall"]>>,
): EmployerFactsStore {
  return {
    admitEmployerFactCall: vi.fn(async () => admission),
    registerEmployerFactRequests: vi.fn(),
    settleEmployerFactCall: vi.fn(async (input) => ({
      attemptState:
        input.result.outcome === "accepted"
          ? ("succeeded" as const)
          : input.result.outcome === "ambiguous"
            ? ("unknown" as const)
            : input.result.dispatched
              ? ("refused" as const)
              : ("failed_before_dispatch" as const),
      loadedCount: input.result.observations.length,
      notFoundCount: 0,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
    })),
  };
}

function provider(
  overrides: Partial<EmployerFactsPort> = {},
): EmployerFactsPort {
  return {
    enrichCompany: vi.fn(async () => {
      throw new Error("not expected");
    }),
    provider: "crust",
    searchCompanies: vi.fn(async (request) => ({
      dispatched: true as const,
      metadata: {
        creditsUsedMilli: 30 * request.providerCompanyIds.length,
        privateRequestId: "synthetic-request-1",
        rateRemaining: 29,
        retryAfterMs: null,
      },
      outcome: "accepted" as const,
      value: {
        observations: [observation(request.providerCompanyIds[0] ?? 0)],
        responseBytes: 900,
        responseChecksum: "b".repeat(64),
      },
    })),
    ...overrides,
  };
}

describe("employer facts paid-call window", () => {
  it("dispatches one Search chunk and settles only validated company facts", async () => {
    const fake = store(calling("search", [101, 102]));
    const port = provider();
    const result = await executeEmployerFactsCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(result).toEqual({
      attemptState: "succeeded",
      loadedCount: 1,
      notFoundCount: 0,
      outcome: "settled",
      tier: "search",
    });
    expect(port.searchCompanies).toHaveBeenCalledExactlyOnceWith(
      { providerCompanyIds: [101, 102] },
      { correlationId, deadline: new Date("2026-09-11T12:00:30.000Z") },
    );
    expect(fake.settleEmployerFactCall).toHaveBeenCalledExactlyOnceWith({
      attemptId: "78000000-0000-4000-8000-000000000101",
      claimToken: "78000000-0000-4000-8000-000000000102",
      result: {
        creditsUsedMilli: 60,
        dispatched: true,
        errorCode: null,
        observations: [observation(101)],
        outcome: "accepted",
        providerRequestId: "synthetic-request-1",
        responseChecksum: "b".repeat(64),
        retryAfterMs: null,
      },
    });
  });

  it("settles a lease too short for the deadline as not dispatched", async () => {
    const fake = store(calling("search", [101], "2026-09-11T12:00:20.000Z"));
    const port = provider();
    await executeEmployerFactsCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(port.searchCompanies).not.toHaveBeenCalled();
    expect(fake.settleEmployerFactCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          creditsUsedMilli: null,
          dispatched: false,
          errorCode: "provider_timeout",
          outcome: "failed",
        }),
      }),
    );
  });

  it("records a thrown transport as an ambiguous possible dispatch", async () => {
    const fake = store(calling("enrich", [101]));
    const port = provider({
      enrichCompany: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    });
    const result = await executeEmployerFactsCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(result).toMatchObject({ attemptState: "unknown", tier: "enrich" });
    expect(fake.settleEmployerFactCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          dispatched: true,
          errorCode: "provider_unavailable",
          outcome: "ambiguous",
        }),
      }),
    );
  });

  it("refuses an adapter answer naming a company that was not requested", async () => {
    const fake = store(calling("search", [101]));
    const port = provider({
      searchCompanies: vi.fn(async () => ({
        dispatched: true as const,
        metadata: {
          creditsUsedMilli: 30,
          privateRequestId: null,
          rateRemaining: null,
          retryAfterMs: null,
        },
        outcome: "accepted" as const,
        value: {
          observations: [observation(999)],
          responseBytes: 10,
          responseChecksum: "c".repeat(64),
        },
      })),
    });
    await executeEmployerFactsCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(fake.settleEmployerFactCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          errorCode: "provider_response_malformed",
          observations: [],
          outcome: "failed",
        }),
      }),
    );
  });

  it("refuses employee reviews smuggled into an observation", async () => {
    const fake = store(calling("enrich", [101]));
    const port = provider({
      enrichCompany: vi.fn(async () => ({
        dispatched: true as const,
        metadata: {
          creditsUsedMilli: 2000,
          privateRequestId: null,
          rateRemaining: null,
          retryAfterMs: null,
        },
        outcome: "accepted" as const,
        value: {
          observations: [
            {
              ...observation(101),
              employeeReviews: ["private text"],
              fundingRounds: [],
              jobOpeningsCount: 3,
              jobOpeningsGrowth12mBp: null,
              jobOpeningsGrowth3mBp: null,
              newsTitles: ["Synthetic headline"],
            } as never,
          ],
          responseBytes: 10,
          responseChecksum: "c".repeat(64),
        },
      })),
    });
    await executeEmployerFactsCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(fake.settleEmployerFactCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          errorCode: "provider_response_malformed",
        }),
      }),
    );
  });

  it("passes non-calling admissions through without a provider call", async () => {
    const port = provider();
    for (const admission of [
      { outcome: "wait", retryAfterMs: 2000, schemaVersion: 1 },
      { outcome: "capability_unavailable", schemaVersion: 1 },
    ] as const) {
      const fake = store(admission);
      const result = await executeEmployerFactsCall(
        { provider: port, store: fake },
        command,
        clock,
      );
      expect(result.outcome).toBe(admission.outcome);
      expect(fake.settleEmployerFactCall).not.toHaveBeenCalled();
    }
    expect(port.searchCompanies).not.toHaveBeenCalled();
  });

  it("rejects malformed commands before touching the store", async () => {
    const fake = store(calling("search", [101]));
    await expect(
      executeEmployerFactsCall(
        { provider: unavailableEmployerFacts, store: fake },
        { ...command, correlationId: "not-a-uuid" },
        clock,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      registerEmployerFactRequests(fake, { ...command, expectedGeneration: 0 }),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(fake.admitEmployerFactCall).not.toHaveBeenCalled();
  });
});

describe("employer facts contracts", () => {
  it("rejects an admission whose reservation disagrees with the policy", () => {
    expect(() =>
      parseAdmitEmployerFactCallResult({
        ...calling("search", [101, 102]),
        maxCreditsMilli: 30,
      }),
    ).toThrow();
    expect(() =>
      parseAdmitEmployerFactCallResult({
        ...calling("enrich", [101, 102]),
        maxCreditsMilli: 2000,
      }),
    ).toThrow();
    expect(
      parseAdmitEmployerFactCallResult(calling("enrich", [101])).outcome,
    ).toBe("calling");
  });

  it("parses a bounded recovery scan and refuses a duplicated or oversized one", () => {
    const run = {
      companyId: "78000000-0000-4000-8000-000000000020",
      correlationId,
      generation: 1,
      pendingCount: 0,
      roleId: "78000000-0000-4000-8000-000000000030",
      sourcingRunId: runId,
    };
    const scan = {
      expiredCallingCount: 1,
      outcome: "recovered",
      runs: [run],
      schemaVersion: 1,
      stalledCount: 7,
    };
    expect(parseRecoverSourcingEmployerFactsResult(scan).runs).toEqual([run]);
    expect(() =>
      parseRecoverSourcingEmployerFactsResult({ ...scan, runs: [run, run] }),
    ).toThrow("Invalid employer facts recovery response.");
    expect(() =>
      parseRecoverSourcingEmployerFactsResult({
        ...scan,
        runs: Array.from({ length: 4 }, (_, index) => ({
          ...run,
          sourcingRunId: `78000000-0000-4000-8000-00000000004${index}`,
        })),
      }),
    ).toThrow("Invalid employer facts recovery response.");
    expect(() =>
      parseRecoverSourcingEmployerFactsResult({ ...scan, stalledCount: -1 }),
    ).toThrow("Invalid employer facts recovery response.");
  });

  it("refuses a summary for a different Role", async () => {
    const result = await loadSourcingRunEmployerFactsSummary(
      {
        loadSourcingRunEmployerFactsSummary: vi.fn(async () => ({
          latestRun: null,
          outcome: "ready" as const,
          roleId: "78000000-0000-4000-8000-000000000031",
          schemaVersion: 1 as const,
        })),
      },
      {
        actorAuthUserId: "78000000-0000-4000-8000-000000000001",
        actorMemberId: "78000000-0000-4000-8000-000000000010",
        roleId: "78000000-0000-4000-8000-000000000030",
      },
    );
    expect(result).toEqual({ outcome: "unavailable" });
  });
});
