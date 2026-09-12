import {
  crustCompanyCohortSearchRequestSchema,
  type AdmitCompanyCohortCallResult,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  parseAdmitCompanyCohortCallResult,
  refuseCompanyCohortRoute,
  resolveCompanyCohort,
  unavailableCompanyCohortSearch,
  type CompanyCohortSearchPort,
  type CompanyCohortStore,
} from "../src/index.ts";

const command = Object.freeze({
  correlationId: "00000000-0000-4000-8000-000000000002",
  expectedGeneration: 1,
  routeOrdinal: 2,
  sourcingRunId: "00000000-0000-4000-8000-000000000001",
});

const request = crustCompanyCohortSearchRequestSchema.parse({
  fields: [
    "crustdata_company_id",
    "basic_info.name",
    "headcount.total",
    "headcount.growth_percent",
    "funding.last_round_type",
    "funding.last_fundraise_date",
    "revenue.acquisition_status",
  ],
  filters: {
    conditions: [
      {
        conditions: [
          { field: "basic_info.primary_domain", type: "in", value: ["a.test"] },
        ],
        op: "or",
      },
      { field: "headcount.growth_percent.6m", type: "=<", value: -10 },
    ],
    op: "and",
  },
  limit: 2,
  sorts: [
    { field: "headcount.total", order: "desc" },
    { field: "crustdata_company_id", order: "asc" },
  ],
});

async function hash(value: unknown) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function calling(
  overrides: Partial<
    Extract<AdmitCompanyCohortCallResult, { outcome: "calling" }>
  > = {},
) {
  return {
    attemptId: "00000000-0000-4000-8000-000000000010",
    claimToken: "00000000-0000-4000-8000-000000000011",
    leaseExpiresAt: "2099-01-01T00:02:00.000Z",
    maxCreditsMilli: 60,
    outcome: "calling" as const,
    request,
    requestHash: await hash({ apiVersion: "2025-11-01", request }),
    routeOrdinal: 2,
    schemaVersion: 1 as const,
    ...overrides,
  };
}

function observation(providerCompanyId: number) {
  return {
    acquisitionStatus: null,
    companyName: `Synthetic ${providerCompanyId}`,
    headcountGrowth12mBp: null,
    headcountGrowth1mBp: null,
    headcountGrowth3mBp: null,
    headcountGrowth6mBp: -1500,
    headcountTotal: 300,
    lastFundingRoundType: "series_b",
    lastFundraiseOn: "2023-01-01",
    providerCompanyId,
  };
}

function store(admission: AdmitCompanyCohortCallResult): CompanyCohortStore & {
  settleCompanyCohortCall: ReturnType<typeof vi.fn>;
} {
  return {
    admitCompanyCohortCall: vi.fn(async () => admission),
    settleCompanyCohortCall: vi.fn(async () => ({
      attemptState: "succeeded" as const,
      cohortOutcome: "resolved" as const,
      companyCount: 2,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
    })),
    refuseCompanyCohortRoute: vi.fn(async () => ({
      outcome: "refused" as const,
      schemaVersion: 1 as const,
    })),
  };
}

function provider(
  outcome: Awaited<ReturnType<CompanyCohortSearchPort["searchCompanyCohort"]>>,
): CompanyCohortSearchPort & { searchCompanyCohort: ReturnType<typeof vi.fn> } {
  return {
    provider: "crust",
    searchCompanyCohort: vi.fn(async () => outcome),
  };
}

const clock = { now: () => new Date("2099-01-01T00:00:00.000Z") };
const metadata = {
  creditsUsedMilli: 60,
  privateRequestId: "private-request-id",
  rateRemaining: 10,
  retryAfterMs: null,
};

describe("company cohort resolution", () => {
  it("dispatches the frozen request once and settles only validated company evidence", async () => {
    const cohortStore = store(await calling());
    const port = provider({
      dispatched: true,
      metadata,
      outcome: "accepted",
      value: {
        observations: [observation(11), observation(12)],
        responseBytes: 500,
        responseChecksum: "d".repeat(64),
        totalCount: 7,
      },
    });
    await expect(
      resolveCompanyCohort(
        { provider: port, store: cohortStore },
        command,
        clock,
      ),
    ).resolves.toEqual({
      cohortOutcome: "resolved",
      companyCount: 2,
      outcome: "settled",
    });
    expect(port.searchCompanyCohort).toHaveBeenCalledExactlyOnceWith(
      request,
      expect.objectContaining({ correlationId: command.correlationId }),
    );
    expect(cohortStore.settleCompanyCohortCall).toHaveBeenCalledWith({
      attemptId: "00000000-0000-4000-8000-000000000010",
      claimToken: "00000000-0000-4000-8000-000000000011",
      result: expect.objectContaining({
        creditsUsedMilli: 60,
        dispatched: true,
        observations: [observation(11), observation(12)],
        outcome: "accepted",
        providerRequestId: "private-request-id",
        totalCount: 7,
      }),
    });
  });

  it("never sends a request whose hash differs from the frozen hash", async () => {
    const cohortStore = store(await calling({ requestHash: "e".repeat(64) }));
    const port = provider({
      dispatched: true,
      metadata,
      outcome: "accepted",
      value: {
        observations: [],
        responseBytes: 10,
        responseChecksum: "d".repeat(64),
        totalCount: 0,
      },
    });
    await resolveCompanyCohort(
      { provider: port, store: cohortStore },
      command,
      clock,
    );
    expect(port.searchCompanyCohort).not.toHaveBeenCalled();
    expect(cohortStore.settleCompanyCohortCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          dispatched: false,
          errorCode: "provider_invalid_request",
          outcome: "failed",
        }),
      }),
    );
  });

  it("settles an over-limit or duplicate provider answer as malformed", async () => {
    for (const observations of [
      [observation(1), observation(2), observation(3)],
      [observation(1), observation(1)],
    ]) {
      const cohortStore = store(await calling());
      await resolveCompanyCohort(
        {
          provider: provider({
            dispatched: true,
            metadata,
            outcome: "accepted",
            value: {
              observations,
              responseBytes: 10,
              responseChecksum: "d".repeat(64),
              totalCount: 3,
            },
          }),
          store: cohortStore,
        },
        command,
        clock,
      );
      expect(cohortStore.settleCompanyCohortCall).toHaveBeenCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({
            errorCode: "provider_response_malformed",
            observations: [],
            outcome: "failed",
          }),
        }),
      );
    }
  });

  it("records a thrown adapter call as an ambiguous dispatch", async () => {
    const cohortStore = store(await calling());
    const port: CompanyCohortSearchPort = {
      provider: "crust",
      searchCompanyCohort: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    };
    await resolveCompanyCohort(
      { provider: port, store: cohortStore },
      command,
      clock,
    );
    expect(cohortStore.settleCompanyCohortCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          dispatched: true,
          errorCode: "provider_unavailable",
          outcome: "ambiguous",
        }),
      }),
    );
  });

  it("returns frozen, waiting and closed admission answers without a call", async () => {
    for (const admission of [
      {
        cohortOutcome: "empty" as const,
        companyCount: 0,
        outcome: "settled" as const,
        schemaVersion: 1 as const,
      },
      {
        outcome: "wait" as const,
        retryAfterMs: 2000,
        schemaVersion: 1 as const,
      },
      { outcome: "capability_unavailable" as const, schemaVersion: 1 as const },
    ]) {
      const port = provider({
        dispatched: false,
        errorCode: "provider_not_configured",
        metadata,
        outcome: "failed",
      });
      const result = await resolveCompanyCohort(
        { provider: port, store: store(admission) },
        command,
        clock,
      );
      expect(result.outcome).toBe(admission.outcome);
      expect(port.searchCompanyCohort).not.toHaveBeenCalled();
    }
    await expect(
      unavailableCompanyCohortSearch.searchCompanyCohort(request, {
        correlationId: command.correlationId,
        deadline: new Date(),
      }),
    ).resolves.toMatchObject({ dispatched: false, outcome: "failed" });
  });

  it("refuses malformed commands before any store call", async () => {
    const cohortStore = store(await calling());
    await expect(
      resolveCompanyCohort(
        { provider: unavailableCompanyCohortSearch, store: cohortStore },
        { ...command, routeOrdinal: 4 },
        clock,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      refuseCompanyCohortRoute(
        cohortStore,
        { ...command, sourcingRunId: "not-a-uuid" },
        "capability_disabled",
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(cohortStore.admitCompanyCohortCall).not.toHaveBeenCalled();
    expect(cohortStore.refuseCompanyCohortRoute).not.toHaveBeenCalled();
  });

  it("rejects an admission whose ceiling is not the request's company limit", async () => {
    expect(() =>
      parseAdmitCompanyCohortCallResult({
        attemptId: "00000000-0000-4000-8000-000000000010",
        claimToken: "00000000-0000-4000-8000-000000000011",
        leaseExpiresAt: "2099-01-01T00:02:00.000Z",
        maxCreditsMilli: 90,
        outcome: "calling",
        request,
        requestHash: "a".repeat(64),
        routeOrdinal: 2,
        schemaVersion: 1,
      }),
    ).toThrow();
  });
});
