import { describe, expect, it, vi } from "vitest";
import {
  createEnrichmentConnectionRepository,
  createEnrichmentDiscoveryProbeRepository,
} from "../src/enrichment-connection-repository.ts";
import {
  loadEnrichmentConnectionSummary,
  parseEnrichmentConnectionSummary,
  projectEnrichmentDiscoveryObservation,
  projectEnrichmentVendorFigures,
  type EnrichmentVendorFigureOperands,
} from "@provena/application";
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
    const query = vi.fn().mockResolvedValue([
      {
        result: {
          outcome: "admitted",
          lease: {
            connectionId: connection,
            probeToken: token,
            startedAt: at,
            expiresAt: "2026-09-07T10:00:30.000Z",
            tokenLimitRpm: null,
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
            tokenLimitRpm: null,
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

describe("M7 composed connection figures boundary", () => {
  function operands(qualifying: number): EnrichmentVendorFigureOperands {
    const extra = qualifying === 0 ? 0 : 2;
    return {
      schemaVersion: 1,
      counts: {
        attemptCount: qualifying + extra,
        qualifyingAttemptCount: qualifying,
        verifiedPersonalAttemptCount: Math.min(qualifying, 70),
        errorCount: extra / 2,
        ambiguousCount: extra / 2,
        uncertainCount: 0,
        inProgressCount: 0,
        reuseCount: 1,
        noCallFailureCount: 1,
      },
      first100: {
        verifiedCount: Math.min(qualifying, 60),
        lockedAt: qualifying >= 100 ? at : null,
      },
      latest100: {
        verifiedCount: qualifying > 100 ? 59 : Math.min(qualifying, 60),
      },
      credits: {
        knownCredits: (qualifying + extra) * 1.25,
        missingCreditCount: 0,
      },
    };
  }
  async function read(value: unknown) {
    const execute = vi.fn().mockResolvedValue([{ result: value }]);
    const port = createEnrichmentConnectionRepository(execute);
    const result = await loadEnrichmentConnectionSummary(port, actor);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
    ]);
    // The repository and application both parse; raw operands must survive both.
    expect(parseEnrichmentConnectionSummary(result)).toEqual(result);
    return result;
  }
  it.each([0, 99, 100, 101])(
    "retains strict raw operands through the actual repository at%s qualifying attempts",
    async (qualifying) => {
      const raw = operands(qualifying);
      const result = await read({
        ...summary,
        figures: { outcome: "available", operands: raw },
        credits: { outcome: "available", remaining: 0 },
      });
      expect(result.figures).toEqual({ outcome: "available", operands: raw });
      expect(result.credits).toEqual({ outcome: "available", remaining: 0 });
      if (result.figures.outcome !== "available")
        throw new Error("Missing fixture operands.");
      const view = projectEnrichmentVendorFigures(result.figures.operands);
      if (qualifying === 0) expect(view.outcome).toBe("empty");
      else if (qualifying < 100)
        expect(view).toMatchObject({
          outcome: "available",
          first100: { outcome: "not_yet", progress: qualifying },
          latest100: { outcome: "not_yet", progress: qualifying },
        });
      else
        expect(view).toMatchObject({
          outcome: "available",
          first100: { outcome: "available", numerator: 60, denominator: 100 },
          latest100: {
            outcome: "available",
            numerator: qualifying === 100 ? 60 : 59,
            denominator: 100,
          },
          first100LockedAt: at,
        });
    },
  );
  it.each([null, 0, 0.25])(
    "keeps figures readable during health failure and preserves credit balance%s",
    async (remaining) => {
      const raw = operands(100);
      const result = await read({
        health: null,
        figures: { outcome: "available", operands: raw },
        credits: { outcome: "available", remaining },
      });
      expect(result.health).toBeNull();
      expect(result.figures).toEqual({ outcome: "available", operands: raw });
      expect(result.credits).toEqual({ outcome: "available", remaining });
    },
  );
  it("keeps known incomplete spend and the immutable verified denominator when bounces reduce both rates", async () => {
    const raw = operands(100);
    const result = await read({
      ...summary,
      figures: {
        outcome: "available",
        operands: {
          ...raw,
          first100: { verifiedCount: 20, lockedAt: at },
          latest100: { verifiedCount: 20 },
          credits: { knownCredits: 14, missingCreditCount: 7 },
        },
      },
    });
    if (result.figures.outcome !== "available")
      throw new Error("Missing fixture operands.");
    expect(
      projectEnrichmentVendorFigures(result.figures.operands),
    ).toMatchObject({
      outcome: "available",
      first100: { numerator: 20, denominator: 100 },
      latest100: { numerator: 20, denominator: 100 },
      creditsPerVerifiedEmail: {
        knownCredits: 14,
        missingCreditCount: 7,
        verifiedPersonalAttemptCount: 70,
        complete: false,
        ratio: 0.2,
      },
    });
  });
  it.each([
    { outcome: "available", operands: { ...operands(100), schemaVersion: 2 } },
    {
      outcome: "available",
      operands: { ...operands(100), rawPayload: "synthetic private payload" },
    },
    {
      outcome: "available",
      operands: {
        ...operands(100),
        counts: { ...operands(100).counts, qualifyingAttemptCount: 1000 },
      },
    },
    {
      outcome: "available",
      operands: {
        ...operands(100),
        credits: { knownCredits: 0, missingCreditCount: 103 },
      },
    },
    { outcome: "available", percentage: 60 },
  ])(
    "isolates malformed figure input from health and known credits",
    async (figures) => {
      const result = await read({
        ...summary,
        figures,
        credits: { outcome: "available", remaining: 0.5 },
      });
      expect(result).toEqual({
        health: summary.health,
        figures: { outcome: "unavailable" },
        credits: { outcome: "available", remaining: 0.5 },
      });
    },
  );
});
