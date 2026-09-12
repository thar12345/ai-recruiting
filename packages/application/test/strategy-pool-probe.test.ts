import { describe, expect, it, vi } from "vitest";

import {
  strategyCrustdataGoldenVectorsV3,
  strategyCrustdataMappingContractIdV3,
  strategyPoolProbeResponseSchema,
  strategyPoolProbeWireRequestSchema,
} from "@provena/contracts";

import {
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
} from "../src/strategy-crustdata-compiler.ts";
import {
  buildStrategyPoolProbeRequest,
  combineStrategyPoolProbeRoutes,
  estimateStrategyPoolSize,
  unavailableStrategyPoolProbe,
  type StrategyPoolProbePort,
  type StrategyPoolProbeStore,
} from "../src/strategy-pool-probe.ts";

const id = (n: number) =>
  `a5160000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  strategyVersionId: id(4),
  correlationId: id(5),
};
const vector = strategyCrustdataGoldenVectorsV3.find(
  (candidate) => candidate.id === "nyc_senior_ic",
);
if (!vector) throw new Error("Expected the NYC senior IC Filters V3 vector");
const observedAt = "2026-09-11T12:00:00.000Z";

/** The same reviewed vector with its two root alternatives as named routes. */
const routedFilters = Object.freeze({
  ...vector.input.filters,
  routes: [
    {
      childId: "senior_engineer",
      intent: "Core NYC ICs",
      kind: "filtered",
      share: 70,
      sort: "profile_updated",
    },
    {
      childId: "staff_title",
      intent: "Staff engineers",
      kind: "filtered",
      share: 30,
      sort: "role_started",
    },
  ],
});

function fixture(filters: unknown = vector!.input.filters) {
  const loadBasis = vi
    .fn<StrategyPoolProbeStore["loadStrategyPoolProbeBasis"]>()
    .mockResolvedValue({
      outcome: "ready",
      asOfDateUtc: vector!.input.asOfDate,
      filtersSchemaVersion: 3,
      mappingContractId: strategyCrustdataMappingContractIdV3,
      filters,
    });
  let probeNumber = 10;
  const admit = vi
    .fn<StrategyPoolProbeStore["admitStrategyPoolProbe"]>()
    .mockImplementation(async (command) => {
      probeNumber += 2;
      return {
        outcome: "admitted",
        probeId: id(probeNumber),
        attemptId: id(probeNumber + 1),
        claimToken: command.claimToken,
        requestHash: command.requestHash,
      };
    });
  const settle = vi
    .fn<StrategyPoolProbeStore["settleStrategyPoolProbe"]>()
    .mockImplementation(async ({ observation }) => ({
      outcome: "recorded",
      status:
        observation.providerOutcome === "accepted" ? "succeeded" : "failed",
      totalCount: observation.totalCount,
      observedAt,
    }));
  const probe = vi.fn<StrategyPoolProbePort["probe"]>().mockResolvedValue({
    providerDispatched: true,
    providerOutcome: "accepted",
    totalCount: 4_210,
    creditsUsedMilli: 30,
    usageOutcome: "known",
    providerRequestId: "synthetic-request",
    providerErrorCode: null,
    retryAfterMs: null,
  });
  const sleep = vi.fn(async () => undefined);
  return {
    admit,
    loadBasis,
    probe,
    settle,
    sleep,
    ports: {
      newClaimToken: () => id(9),
      provider: { probe },
      sleep,
      store: {
        admitStrategyPoolProbe: admit,
        loadStrategyPoolProbeBasis: loadBasis,
        settleStrategyPoolProbe: settle,
      },
    },
  };
}

describe("Strategy pool-size probe", () => {
  it("sends one closed limit-1 count request for Filters without named routes", async () => {
    const f = fixture();
    const result = await estimateStrategyPoolSize(input, f.ports);
    expect(strategyPoolProbeResponseSchema.parse(result)).toEqual({
      outcome: "estimated",
      totalCount: 4_210,
      observedAt,
      routes: [
        {
          routeId: null,
          intent: null,
          outcome: "estimated",
          totalCount: 4_210,
          observedAt,
        },
      ],
    });
    expect(f.probe).toHaveBeenCalledOnce();
    const request = f.probe.mock.calls[0]![0];
    expect(strategyPoolProbeWireRequestSchema.parse(request)).toEqual({
      fields: ["crustdata_person_id"],
      filters: vector!.expected,
      limit: 1,
      sorts: [{ field: "crustdata_person_id", order: "asc" }],
    });
    const admitted = f.admit.mock.calls[0]![0];
    expect(admitted).toMatchObject({
      ...input,
      asOfDateUtc: vector!.input.asOfDate,
      claimToken: id(9),
      compilerId: "strategy-crustdata-compiler-v3",
      mappingContractId: strategyCrustdataMappingContractIdV3,
      routeId: null,
    });
    expect(admitted.requestHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(f.settle).toHaveBeenCalledWith({
      attemptId: id(13),
      claimToken: id(9),
      observation: expect.objectContaining({ totalCount: 4_210 }),
      probeId: id(12),
    });
  });

  it("counts every named route with its own fenced request and sums an upper bound", async () => {
    const f = fixture(routedFilters);
    f.probe
      .mockResolvedValueOnce({
        providerDispatched: true,
        providerOutcome: "accepted",
        totalCount: 2_400,
        creditsUsedMilli: 30,
        usageOutcome: "known",
        providerRequestId: null,
        providerErrorCode: null,
        retryAfterMs: null,
      })
      .mockResolvedValueOnce({
        providerDispatched: true,
        providerOutcome: "accepted",
        totalCount: 310,
        creditsUsedMilli: 30,
        usageOutcome: "known",
        providerRequestId: null,
        providerErrorCode: null,
        retryAfterMs: null,
      });
    const result = await estimateStrategyPoolSize(input, f.ports);
    expect(result).toMatchObject({
      outcome: "estimated",
      totalCount: 2_710,
      routes: [
        {
          routeId: "senior_engineer",
          intent: "Core NYC ICs",
          totalCount: 2_400,
        },
        { routeId: "staff_title", intent: "Staff engineers", totalCount: 310 },
      ],
    });
    expect(f.admit.mock.calls.map(([command]) => command.routeId)).toEqual([
      "senior_engineer",
      "staff_title",
    ]);
    const requests = f.probe.mock.calls.map(([request]) => request.filters);
    expect(requests[0]!.conditions[0]).toEqual({
      conditions: [vector!.expected.conditions[0]!.conditions[0]],
      op: "or",
    });
    expect(requests[1]!.conditions[0]).toEqual({
      conditions: [vector!.expected.conditions[0]!.conditions[1]],
      op: "or",
    });
    expect(requests[0]!.conditions.slice(1)).toEqual(
      vector!.expected.conditions.slice(1),
    );
    const hashes = f.admit.mock.calls.map(([command]) => command.requestHash);
    expect(new Set(hashes).size).toBe(2);
  });

  it("derives a stable request identity from the compiled filter", async () => {
    const compiled = await compileStrategyCrustdataFilters({
      asOfDateUtc: vector!.input.asOfDate,
      filters: vector!.input.filters,
      mappingContractId: strategyCrustdataMappingContractIdV3,
    });
    if (!compiled.ok) throw new Error("Expected the vector to compile");
    const first = await buildStrategyPoolProbeRequest(compiled.value);
    const second = await buildStrategyPoolProbeRequest(compiled.value);
    expect(first.requestHash).toBe(second.requestHash);
    expect(JSON.stringify(first.request)).not.toContain("exclude_profiles");
    const routes = await compileStrategyCrustdataRoutes({
      compiled: compiled.value,
      filters: vector!.input.filters,
    });
    if (!routes.ok) throw new Error("Expected the vector to compile routes");
    const whole = await buildStrategyPoolProbeRequest({
      ...compiled.value,
      wireFilter: routes.value[0]!.wireFilter,
    });
    // The implicit whole-root route shares the cached whole-Strategy count.
    expect(whole.requestHash).toBe(first.requestHash);
    expect(routes.value[0]!.filterHash).toBe(compiled.value.filterHash);
  });

  it("builds the closed count request for every compiled Filters V3 vector", async () => {
    expect(strategyCrustdataGoldenVectorsV3.length).toBeGreaterThan(0);
    for (const v3Vector of strategyCrustdataGoldenVectorsV3) {
      const compiled = await compileStrategyCrustdataFilters({
        asOfDateUtc: v3Vector.input.asOfDate,
        filters: v3Vector.input.filters,
        mappingContractId: strategyCrustdataMappingContractIdV3,
      });
      if (!compiled.ok) throw new Error(`Expected ${v3Vector.id} to compile`);
      const { request } = await buildStrategyPoolProbeRequest(compiled.value);
      expect(strategyPoolProbeWireRequestSchema.parse(request).filters).toEqual(
        compiled.value.wireFilter,
      );
    }
  });

  it("reuses a cached count without calling the provider", async () => {
    const f = fixture();
    f.admit.mockResolvedValue({
      outcome: "cached",
      probeId: id(7),
      totalCount: 60_001,
      observedAt,
    });
    await expect(
      estimateStrategyPoolSize(input, f.ports),
    ).resolves.toMatchObject({
      outcome: "estimated",
      totalCount: 60_001,
      observedAt,
    });
    expect(f.probe).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });

  it("waits once for the shared Search permit before counting a route", async () => {
    const f = fixture();
    f.admit.mockResolvedValueOnce({ outcome: "waiting" });
    const result = await estimateStrategyPoolSize(input, f.ports);
    expect(result.outcome).toBe("estimated");
    expect(f.sleep).toHaveBeenCalledOnce();
    expect(f.admit).toHaveBeenCalledTimes(2);
    expect(f.probe).toHaveBeenCalledOnce();
  });

  it.each(["waiting", "forbidden", "stale", "unavailable"] as const)(
    "never calls the provider after %s admission",
    async (outcome) => {
      const f = fixture();
      f.admit.mockResolvedValue({ outcome });
      await expect(estimateStrategyPoolSize(input, f.ports)).resolves.toEqual({
        outcome,
        totalCount: null,
        observedAt: null,
        routes: [
          {
            routeId: null,
            intent: null,
            outcome,
            totalCount: null,
            observedAt: null,
          },
        ],
      });
      expect(f.probe).not.toHaveBeenCalled();
    },
  );

  it("stops counting later routes after a stale admission", async () => {
    const f = fixture(routedFilters);
    f.admit.mockResolvedValueOnce({ outcome: "stale" });
    const result = await estimateStrategyPoolSize(input, f.ports);
    expect(result.outcome).toBe("stale");
    expect(result.routes.map((route) => route.outcome)).toEqual([
      "stale",
      "unavailable",
    ]);
    expect(f.admit).toHaveBeenCalledOnce();
    expect(f.probe).not.toHaveBeenCalled();
  });

  it("stops before admission when the basis is not the exact current version", async () => {
    const f = fixture();
    f.loadBasis.mockResolvedValue({ outcome: "stale" });
    expect((await estimateStrategyPoolSize(input, f.ports)).outcome).toBe(
      "stale",
    );
    expect(f.admit).not.toHaveBeenCalled();
    const invalid = await estimateStrategyPoolSize(
      { ...input, roleId: "not-a-uuid" },
      f.ports,
    );
    expect(invalid.outcome).toBe("unavailable");
    expect(f.loadBasis).toHaveBeenCalledOnce();
  });

  it("settles a thrown or malformed provider result as retained ambiguous liability", async () => {
    const f = fixture();
    f.probe.mockRejectedValue(new Error("PRIVATE_PROVIDER_ERROR"));
    const result = await estimateStrategyPoolSize(input, f.ports);
    expect(result).toMatchObject({
      outcome: "unavailable",
      totalCount: null,
      observedAt: null,
    });
    expect(f.settle.mock.calls[0]![0].observation).toEqual({
      providerDispatched: true,
      providerOutcome: "ambiguous",
      totalCount: null,
      creditsUsedMilli: null,
      usageOutcome: "unknown",
      providerRequestId: null,
      providerErrorCode: "provider_call_ambiguous",
      retryAfterMs: null,
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });

  it("records the unconfigured port as a zero-dispatch failure", async () => {
    const f = fixture();
    const result = await estimateStrategyPoolSize(input, {
      ...f.ports,
      provider: unavailableStrategyPoolProbe,
    });
    expect(result.outcome).toBe("unavailable");
    expect(f.settle.mock.calls[0]![0].observation).toMatchObject({
      providerDispatched: false,
      usageOutcome: "not_dispatched",
      providerErrorCode: "provider_not_configured",
    });
  });

  it("never dispatches a second request after a stale settlement", async () => {
    const f = fixture(routedFilters);
    f.settle.mockResolvedValue({ outcome: "stale" });
    expect((await estimateStrategyPoolSize(input, f.ports)).outcome).toBe(
      "stale",
    );
    expect(f.probe).toHaveBeenCalledOnce();
  });

  it("reports no estimate unless every route was counted", () => {
    expect(
      combineStrategyPoolProbeRoutes([
        {
          routeId: "a",
          intent: "A",
          outcome: "estimated",
          totalCount: 10,
          observedAt,
        },
        {
          routeId: "b",
          intent: "B",
          outcome: "waiting",
          totalCount: null,
          observedAt: null,
        },
      ]),
    ).toMatchObject({ outcome: "waiting", totalCount: null });
  });
});
