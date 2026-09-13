import { describe, expect, it, vi } from "vitest";

import {
  allocateSourcingRunRoutes,
  buildStrategyPoolProbeRequest,
  probeCompanyCohortPersonPool,
  type CompanyCohortPersonPoolStore,
  type StrategyPoolProbePort,
} from "../src/index.ts";

const command = Object.freeze({
  correlationId: "00000000-0000-4000-8000-000000000801",
  expectedGeneration: 1,
  routeOrdinal: 2,
  sourcingRunId: "00000000-0000-4000-8000-000000000901",
});
const claimToken = "00000000-0000-4000-8000-000000000902";

const cohortFilters = {
  conditions: [
    {
      conditions: [
        {
          field: "experience.employment_details.current.title",
          type: "in",
          value: ["Software Engineer"],
        },
      ],
      op: "or",
    },
    {
      conditions: [
        {
          field: "experience.employment_details.past.company_id",
          type: "in",
          value: [101, 202],
        },
        {
          field: "experience.employment_details.end_date",
          type: "=>",
          value: "2025-09-13",
        },
      ],
      op: "and",
    },
  ],
  op: "and",
} as const;

async function admitted() {
  const built = await buildStrategyPoolProbeRequest({
    compilerId: "strategy-crustdata-compiler-v3",
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v3",
    wireFilter: cohortFilters as never,
  });
  return {
    attemptId: "00000000-0000-4000-8000-000000000903",
    claimToken,
    compilerId: "strategy-crustdata-compiler-v3" as const,
    mappingContractId:
      "crust-person-search-2025-11-01.strategy-filters-v3" as const,
    outcome: "admitted" as const,
    probeId: "00000000-0000-4000-8000-000000000904",
    request: built.request,
    requestHash: built.requestHash,
    routeOrdinal: 2,
    schemaVersion: 1 as const,
  };
}

function store(
  overrides: Partial<CompanyCohortPersonPoolStore> = {},
): CompanyCohortPersonPoolStore {
  return {
    admitCompanyCohortPersonProbe: vi.fn(),
    allocateSourcingRunRoutes: vi.fn(),
    settleStrategyPoolProbe: vi.fn(async () => ({
      observedAt: "2099-01-01T00:00:00.000Z",
      outcome: "recorded" as const,
      status: "succeeded" as const,
      totalCount: 0,
    })),
    ...overrides,
  };
}

function provider(totalCount: number | null): StrategyPoolProbePort & {
  probe: ReturnType<typeof vi.fn>;
} {
  return {
    probe: vi.fn(async () =>
      totalCount === null
        ? {
            creditsUsedMilli: null,
            providerDispatched: true,
            providerErrorCode: "provider_timeout",
            providerOutcome: "ambiguous" as const,
            providerRequestId: null,
            retryAfterMs: null,
            totalCount: null,
            usageOutcome: "unknown" as const,
          }
        : {
            creditsUsedMilli: 30,
            providerDispatched: true,
            providerErrorCode: null,
            providerOutcome: "accepted" as const,
            providerRequestId: "private-request-never-crosses",
            retryAfterMs: null,
            totalCount,
            usageOutcome: "known" as const,
          },
    ),
  };
}

describe("company cohort person pool probe", () => {
  it("counts the narrowed person request once and settles its exact fence", async () => {
    const admission = await admitted();
    const ports = store({
      admitCompanyCohortPersonProbe: vi.fn(async () => admission),
    });
    const probe = provider(0);

    await expect(
      probeCompanyCohortPersonPool(
        { newClaimToken: () => claimToken, provider: probe, store: ports },
        command,
      ),
    ).resolves.toEqual({ outcome: "measured", totalCount: 0 });

    expect(ports.admitCompanyCohortPersonProbe).toHaveBeenCalledWith({
      ...command,
      claimToken,
      scope: "narrowed",
    });
    expect(probe.probe).toHaveBeenCalledOnce();
    expect(probe.probe).toHaveBeenCalledWith(admission.request);
    expect(ports.settleStrategyPoolProbe).toHaveBeenCalledWith(
      expect.objectContaining({
        attemptId: admission.attemptId,
        claimToken,
        probeId: admission.probeId,
      }),
    );
  });

  it("asks admission for the cohort-only count by scope and answers not required without a call", async () => {
    const admission = await admitted();
    const ports = store({
      admitCompanyCohortPersonProbe: vi
        .fn()
        .mockResolvedValueOnce(admission)
        .mockResolvedValueOnce({
          outcome: "not_required" as const,
          schemaVersion: 1 as const,
        }),
    });
    const probe = provider(57);

    await expect(
      probeCompanyCohortPersonPool(
        { newClaimToken: () => claimToken, provider: probe, store: ports },
        command,
        "cohort_only",
      ),
    ).resolves.toEqual({ outcome: "measured", totalCount: 0 });
    expect(ports.admitCompanyCohortPersonProbe).toHaveBeenLastCalledWith({
      ...command,
      claimToken,
      scope: "cohort_only",
    });
    await expect(
      probeCompanyCohortPersonPool(
        { newClaimToken: () => claimToken, provider: probe, store: ports },
        command,
        "cohort_only",
      ),
    ).resolves.toEqual({ outcome: "not_required" });
    expect(probe.probe).toHaveBeenCalledOnce();
  });

  it("refuses an unknown scope before admission", async () => {
    const ports = store();
    await expect(
      probeCompanyCohortPersonPool(
        {
          newClaimToken: () => claimToken,
          provider: provider(1),
          store: ports,
        },
        command,
        "whole_run" as never,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(ports.admitCompanyCohortPersonProbe).not.toHaveBeenCalled();
  });

  it("never sends a request whose identity differs from the admitted hash", async () => {
    const admission = { ...(await admitted()), requestHash: "f".repeat(64) };
    const ports = store({
      admitCompanyCohortPersonProbe: vi.fn(async () => admission),
      settleStrategyPoolProbe: vi.fn(async () => ({
        observedAt: "2099-01-01T00:00:00.000Z",
        outcome: "recorded" as const,
        status: "failed" as const,
        totalCount: null,
      })),
    });
    const probe = provider(10);

    await expect(
      probeCompanyCohortPersonPool(
        { newClaimToken: () => claimToken, provider: probe, store: ports },
        command,
      ),
    ).resolves.toEqual({ outcome: "unmeasured" });
    expect(probe.probe).not.toHaveBeenCalled();
    expect(ports.settleStrategyPoolProbe).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: expect.objectContaining({
          providerDispatched: false,
          providerErrorCode: "provider_invalid_request",
        }),
      }),
    );
  });

  it("retains an ambiguous count as unmeasured liability", async () => {
    const admission = await admitted();
    const ports = store({
      admitCompanyCohortPersonProbe: vi.fn(async () => admission),
      settleStrategyPoolProbe: vi.fn(async () => ({
        observedAt: "2099-01-01T00:00:00.000Z",
        outcome: "recorded" as const,
        status: "unknown" as const,
        totalCount: null,
      })),
    });

    await expect(
      probeCompanyCohortPersonPool(
        {
          newClaimToken: () => claimToken,
          provider: provider(null),
          store: ports,
        },
        command,
      ),
    ).resolves.toEqual({ outcome: "unmeasured" });
    expect(ports.settleStrategyPoolProbe).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: expect.objectContaining({ usageOutcome: "unknown" }),
      }),
    );
  });

  it.each([
    [
      {
        outcome: "measured" as const,
        schemaVersion: 1 as const,
        totalCount: 6,
      },
      { outcome: "measured", totalCount: 6 },
    ],
    [
      {
        outcome: "unmeasured" as const,
        reasonCode: "company_cohort_probe_budget_unavailable",
        schemaVersion: 1 as const,
      },
      { outcome: "unmeasured" },
    ],
    [
      {
        outcome: "wait" as const,
        retryAfterMs: 2000,
        schemaVersion: 1 as const,
      },
      { outcome: "wait", retryAfterMs: 2000 },
    ],
    [
      { outcome: "not_resolved" as const, schemaVersion: 1 as const },
      { outcome: "not_resolved" },
    ],
  ])(
    "answers a non-calling admission without a provider call",
    async (admission, expected) => {
      const probe = provider(5);
      await expect(
        probeCompanyCohortPersonPool(
          {
            newClaimToken: () => claimToken,
            provider: probe,
            store: store({
              admitCompanyCohortPersonProbe: vi.fn(async () => admission),
            }),
          },
          command,
        ),
      ).resolves.toEqual(expected);
      expect(probe.probe).not.toHaveBeenCalled();
    },
  );

  it("refuses an invalid command before admission", async () => {
    const ports = store();
    await expect(
      probeCompanyCohortPersonPool(
        {
          newClaimToken: () => claimToken,
          provider: provider(1),
          store: ports,
        },
        { ...command, routeOrdinal: 4 },
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(ports.admitCompanyCohortPersonProbe).not.toHaveBeenCalled();
  });
});

describe("Sourcing Run route allocation", () => {
  it("asks the database for the frozen allocation of the exact generation", async () => {
    const allocated = {
      outcome: "allocated" as const,
      routes: [
        {
          cohortPoolTotal: null,
          effectiveLimit: 70,
          emptyPoolCause: null,
          minimumLimit: 10,
          personPoolTotal: null,
          plannedLimit: 40,
          reason: "received_share" as const,
          routeOrdinal: 0,
        },
        {
          cohortPoolTotal: null,
          effectiveLimit: 30,
          emptyPoolCause: null,
          minimumLimit: 10,
          personPoolTotal: null,
          plannedLimit: 30,
          reason: "unchanged" as const,
          routeOrdinal: 1,
        },
        {
          cohortPoolTotal: 57,
          effectiveLimit: 0,
          emptyPoolCause: "template_excludes_cohort" as const,
          minimumLimit: 10,
          personPoolTotal: 0,
          plannedLimit: 30,
          reason: "released_empty_pool" as const,
          routeOrdinal: 2,
        },
      ],
      schemaVersion: 1 as const,
      unabsorbedCount: 0,
    };
    const ports = store({
      allocateSourcingRunRoutes: vi.fn(async () => allocated),
    });
    const runCommand = {
      correlationId: command.correlationId,
      expectedGeneration: command.expectedGeneration,
      sourcingRunId: command.sourcingRunId,
    };

    await expect(allocateSourcingRunRoutes(ports, runCommand)).resolves.toBe(
      allocated,
    );
    expect(ports.allocateSourcingRunRoutes).toHaveBeenCalledWith(runCommand);
    await expect(
      allocateSourcingRunRoutes(ports, {
        ...runCommand,
        expectedGeneration: 0,
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
  });
});
