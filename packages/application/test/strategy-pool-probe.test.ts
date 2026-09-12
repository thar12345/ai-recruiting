import { describe, expect, it, vi } from "vitest";

import {
  strategyCrustdataGoldenVectorsV2,
  strategyCrustdataGoldenVectorsV3,
  strategyCrustdataMappingContractIdV3,
  strategyPoolProbeWireRequestSchema,
} from "@provena/contracts";

import { compileStrategyCrustdataFilters } from "../src/strategy-crustdata-compiler.ts";
import {
  buildStrategyPoolProbeRequest,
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
const vector = strategyCrustdataGoldenVectorsV2[0];
if (!vector) throw new Error("Expected a Filters V2 conformance vector");
const observedAt = "2026-09-11T12:00:00.000Z";

function fixture() {
  const loadBasis = vi
    .fn<StrategyPoolProbeStore["loadStrategyPoolProbeBasis"]>()
    .mockResolvedValue({
      outcome: "ready",
      asOfDateUtc: vector!.input.asOfDate,
      filtersSchemaVersion: 2,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
      filters: vector!.input.filters,
    });
  const admit = vi
    .fn<StrategyPoolProbeStore["admitStrategyPoolProbe"]>()
    .mockImplementation(async (command) => ({
      outcome: "admitted",
      probeId: id(7),
      attemptId: id(8),
      claimToken: command.claimToken,
      requestHash: command.requestHash,
    }));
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
  return {
    admit,
    loadBasis,
    probe,
    settle,
    ports: {
      newClaimToken: () => id(9),
      provider: { probe },
      store: {
        admitStrategyPoolProbe: admit,
        loadStrategyPoolProbeBasis: loadBasis,
        settleStrategyPoolProbe: settle,
      },
    },
  };
}

describe("Strategy pool-size probe", () => {
  it("sends one closed limit-1 count request for the exact compiled Strategy", async () => {
    const f = fixture();
    await expect(estimateStrategyPoolSize(input, f.ports)).resolves.toEqual({
      outcome: "estimated",
      totalCount: 4_210,
      observedAt,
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
      compilerId: "strategy-crustdata-compiler-v2",
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
      routeId: null,
    });
    expect(admitted.requestHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(f.settle).toHaveBeenCalledWith({
      attemptId: id(8),
      claimToken: id(9),
      observation: expect.objectContaining({ totalCount: 4_210 }),
      probeId: id(7),
    });
  });

  it("derives a stable request identity from the compiled filter", async () => {
    const compiled = await compileStrategyCrustdataFilters({
      asOfDateUtc: vector!.input.asOfDate,
      filters: vector!.input.filters,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
    });
    if (!compiled.ok) throw new Error("Expected the vector to compile");
    const first = await buildStrategyPoolProbeRequest(compiled.value);
    const second = await buildStrategyPoolProbeRequest(compiled.value);
    expect(first.requestHash).toBe(second.requestHash);
    expect(JSON.stringify(first.request)).not.toContain("exclude_profiles");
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
    await expect(estimateStrategyPoolSize(input, f.ports)).resolves.toEqual({
      outcome: "estimated",
      totalCount: 60_001,
      observedAt,
    });
    expect(f.probe).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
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
      });
      expect(f.probe).not.toHaveBeenCalled();
    },
  );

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
    expect(result).toEqual({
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
    const f = fixture();
    f.settle.mockResolvedValue({ outcome: "stale" });
    expect((await estimateStrategyPoolSize(input, f.ports)).outcome).toBe(
      "stale",
    );
    expect(f.probe).toHaveBeenCalledOnce();
  });
});
