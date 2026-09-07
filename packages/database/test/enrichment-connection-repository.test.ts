import { describe, expect, it, vi } from "vitest";
import {
  createEnrichmentConnectionRepository,
  createEnrichmentDiscoveryProbeRepository,
} from "../src/enrichment-connection-repository.ts";
import { projectEnrichmentDiscoveryObservation } from "@provena/application";
const token = "10000000-0000-4000-8000-000000000001";
const correlation = "10000000-0000-4000-8000-000000000002";
const connection = "10000000-0000-4000-8000-000000000003";
const at = "2026-09-07T10:00:00.000Z";
const reserve = {
  probeToken: token,
  correlationId: correlation,
  requestedAt: at,
};
const observation = projectEnrichmentDiscoveryObservation(
  {
    outcome: "failed",
    errorCode: "provider_not_configured",
    observedAccess: null,
    creditsRemaining: null,
    receipts: [],
  },
  at,
)!;
const settle = {
  connectionId: connection,
  probeToken: token,
  correlationId: correlation,
  observation,
};
const latch = {
  connectionId: connection,
  correlationId: correlation,
  discoveryStage: "credits" as const,
  creditsUsed: 1.25,
};
const actor = { actorMemberId: token, actorAuthUserId: correlation };
const summary = {
  health: {
    provider: "crust",
    status: "pending",
    lastHealthCheckAt: null,
    lastErrorCode: null,
  },
  credits: { outcome: "unavailable" },
  figures: { outcome: "unavailable" },
};

describe("M5 connection repositories", () => {
  it("passes exact stable reserve token, correlation and original request time once", async () => {
    const query = vi
      .fn()
      .mockResolvedValue([
        {
          result: {
            outcome: "admitted",
            lease: {
              connectionId: connection,
              probeToken: token,
              startedAt: at,
              expiresAt: "2026-09-07T10:00:30.000Z",
            },
          },
        },
      ]);
    const port = createEnrichmentDiscoveryProbeRepository(
      query,
      () => new Date(at),
    );
    expect((await port.reserveEnrichmentDiscoveryProbe(reserve)).outcome).toBe(
      "admitted",
    );
    expect(query.mock.calls[0]?.slice(1)).toEqual([token, correlation, at]);
    expect(query.mock.calls[0]?.[0].join(" ")).toContain(
      "private.reserve_enrichment_discovery_probe(",
    );
  });
  it("uses only the scoped Crust overload and exact retained observation", async () => {
    const query = vi
      .fn()
      .mockResolvedValue([{ result: { outcome: "recorded" } }]);
    await createEnrichmentDiscoveryProbeRepository(
      query,
    ).settleEnrichmentDiscoveryProbe(settle);
    expect(query.mock.calls[0]?.slice(1)).toEqual([
      "crust",
      connection,
      token,
      correlation,
      JSON.stringify(observation),
    ]);
  });
  it("binds canonical connection and safe fractional billing evidence without a lease requirement", async () => {
    const query = vi
      .fn()
      .mockResolvedValue([{ result: { outcome: "latched" } }]);
    await createEnrichmentDiscoveryProbeRepository(
      query,
    ).latchEnrichmentDiscoveryBilling(latch);
    expect(query.mock.calls[0]?.slice(1)).toEqual([
      connection,
      correlation,
      "credits",
      1.25,
    ]);
  });
  it.each([
    null,
    [],
    [{ result: null }],
    [
      {
        result: {
          outcome: "admitted",
          lease: {
            connectionId: connection,
            probeToken: correlation,
            startedAt: at,
            expiresAt: "2026-09-07T10:00:30.000Z",
          },
        },
      },
    ],
    [{ result: { outcome: "waiting", nextEligibleAt: at } }],
    [{ result: { outcome: "stale", privateBody: "synthetic" } }],
  ])("refuses malformed or misassociated reserve output %j", async (result) => {
    const query = vi.fn().mockResolvedValue(result);
    await expect(
      createEnrichmentDiscoveryProbeRepository(
        query,
        () => new Date(at),
      ).reserveEnrichmentDiscoveryProbe(reserve),
    ).rejects.toMatchObject({ code: "invalid_result" });
    expect(query).toHaveBeenCalledTimes(1);
  });
  it.each(["reserve", "settle", "latch"] as const)(
    "contains uncertain %s query failure without retry or raw errors",
    async (kind) => {
      const query = vi
        .fn()
        .mockRejectedValue(new Error("synthetic-private-driver-detail"));
      const port = createEnrichmentDiscoveryProbeRepository(query);
      const invoke =
        kind === "reserve"
          ? () => port.reserveEnrichmentDiscoveryProbe(reserve)
          : kind === "settle"
            ? () => port.settleEnrichmentDiscoveryProbe(settle)
            : () => port.latchEnrichmentDiscoveryBilling(latch);
      await expect(invoke()).rejects.toMatchObject({
        message: "Enrichment repository failure: query_failed.",
        code: "query_failed",
      });
      expect(query).toHaveBeenCalledTimes(1);
    },
  );
  it("refuses runtime-expanded personal input before querying", async () => {
    const query = vi.fn();
    const port = createEnrichmentDiscoveryProbeRepository(query);
    const expanded = { ...reserve, profile: "synthetic" };
    await expect(
      port.reserveEnrichmentDiscoveryProbe(expanded),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      port.settleEnrichmentDiscoveryProbe({ ...settle, probeToken: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      port.latchEnrichmentDiscoveryBilling({ ...latch, creditsUsed: 0 }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(query).not.toHaveBeenCalled();
  });
  it("projects an active-pair read and null authorization refusal without manufacturing an empty record", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([{ result: summary }])
      .mockResolvedValueOnce([{ result: null }]);
    const port = createEnrichmentConnectionRepository(query);
    expect(await port.loadEnrichmentConnectionSummary(actor)).toEqual(summary);
    expect(query.mock.calls[0]?.slice(1)).toEqual([token, correlation]);
    expect(await port.loadEnrichmentConnectionSummary(actor)).toBeNull();
  });
  it("keeps valid credits when health is malformed and valid health when credits are malformed", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([
        {
          result: {
            ...summary,
            health: null,
            credits: { outcome: "available", remaining: 0 },
          },
        },
      ])
      .mockResolvedValueOnce([
        {
          result: {
            ...summary,
            credits: { outcome: "available", remaining: -1 },
          },
        },
      ]);
    const port = createEnrichmentConnectionRepository(query);
    expect(await port.loadEnrichmentConnectionSummary(actor)).toEqual({
      ...summary,
      health: null,
      credits: { outcome: "available", remaining: 0 },
    });
    expect(await port.loadEnrichmentConnectionSummary(actor)).toEqual(summary);
  });
  it("refuses malformed actor pair without a read", async () => {
    const query = vi.fn();
    await expect(
      createEnrichmentConnectionRepository(
        query,
      ).loadEnrichmentConnectionSummary({ ...actor, actorAuthUserId: "bad" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    expect(query).not.toHaveBeenCalled();
  });
});
