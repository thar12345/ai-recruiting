import { describe, expect, it } from "vitest";

import {
  classifyStrategyPoolSize,
  sourcingCrustSearchTransportRequestSchema,
  sourcingProfessionalSearchProjectionV1,
  strategyCrustdataGoldenVectors,
  strategyPoolProbeObservationSchema,
  strategyPoolProbePolicyV1,
  strategyPoolProbeResponseSchema,
  strategyPoolProbeWireRequestSchema,
} from "../src/index.ts";

const filters = strategyCrustdataGoldenVectors[0]?.expected;
if (!filters) throw new Error("Expected a Strategy conformance vector");

const observation = {
  providerDispatched: true,
  providerOutcome: "accepted" as const,
  totalCount: 4_210,
  creditsUsedMilli: 30,
  usageOutcome: "known" as const,
  providerRequestId: null,
  providerErrorCode: null,
  retryAfterMs: null,
};

describe("Strategy pool-size probe contract", () => {
  it("pins the reviewed one-row, 30 milli-credit, 24-hour policy", () => {
    expect(strategyPoolProbePolicyV1).toEqual({
      schemaVersion: 1,
      limit: 1,
      requestCardinality: 1,
      maximumCreditsMilli: 30,
      cacheTtlHours: 24,
      broadPoolAbove: 50_000,
      narrowPoolBelow: 50,
      maximumRoutes: 4,
      routeAdmissionWaitMilliseconds: 2_100,
    });
  });

  it.each([
    [50_001, "too_broad"],
    [50_000, "within_range"],
    [50, "within_range"],
    [49, "too_narrow"],
    [0, "too_narrow"],
  ] as const)("classifies a %i-person pool as %s", (count, band) => {
    expect(classifyStrategyPoolSize(count)).toBe(band);
  });

  it("accepts only the closed identity-only count request", () => {
    const request = {
      fields: ["crustdata_person_id"],
      filters,
      limit: 1,
      sorts: [{ field: "crustdata_person_id", order: "asc" }],
    };
    expect(strategyPoolProbeWireRequestSchema.safeParse(request).success).toBe(
      true,
    );
    for (const widened of [
      { ...request, limit: 2 },
      { ...request, fields: [...sourcingProfessionalSearchProjectionV1] },
      { ...request, post_processing: { exclude_profiles: [] } },
      { ...request, search: { query: "rank" } },
    ])
      expect(
        strategyPoolProbeWireRequestSchema.safeParse(widened).success,
      ).toBe(false);
  });

  it("keeps observation usage and outcome evidence internally consistent", () => {
    expect(
      strategyPoolProbeObservationSchema.safeParse(observation).success,
    ).toBe(true);
    for (const invalid of [
      { ...observation, totalCount: null },
      { ...observation, usageOutcome: "unknown" },
      { ...observation, providerDispatched: false },
      {
        ...observation,
        providerOutcome: "failed",
        providerErrorCode: "provider_unavailable",
      },
    ])
      expect(
        strategyPoolProbeObservationSchema.safeParse(invalid).success,
      ).toBe(false);
  });

  it("requires a count and time exactly when an estimate is returned", () => {
    const observedAt = "2026-09-11T12:00:00.000Z";
    const route = (routeId: string, totalCount: number) => ({
      routeId,
      intent: `Route ${routeId}`,
      outcome: "estimated" as const,
      totalCount,
      observedAt,
    });
    expect(
      strategyPoolProbeResponseSchema.safeParse({
        outcome: "estimated",
        totalCount: 12,
        observedAt,
        routes: [route("core", 8), route("movers", 4)],
      }).success,
    ).toBe(true);
    for (const invalid of [
      { outcome: "unavailable", totalCount: 12, observedAt: null, routes: [] },
      // Every route must be counted before the Strategy has an estimate.
      { outcome: "estimated", totalCount: 12, observedAt, routes: [] },
      {
        outcome: "estimated",
        totalCount: 8,
        observedAt,
        routes: [
          route("core", 8),
          { ...route("movers", 4), outcome: "waiting", totalCount: null },
        ],
      },
    ])
      expect(strategyPoolProbeResponseSchema.safeParse(invalid).success).toBe(
        false,
      );
  });
});

describe("closed Search sorts", () => {
  const base = {
    filters,
    fields: [...sourcingProfessionalSearchProjectionV1],
    limit: 300,
  };

  it("accepts the historical identity order and the recency-first order", () => {
    for (const sorts of [
      [{ field: "crustdata_person_id", order: "asc" }],
      [
        { field: "metadata.updated_at", order: "desc" },
        { field: "crustdata_person_id", order: "asc" },
      ],
    ])
      expect(
        sourcingCrustSearchTransportRequestSchema.safeParse({ ...base, sorts })
          .success,
      ).toBe(true);
  });

  it.each([
    [[{ field: "metadata.updated_at", order: "desc" }]],
    [
      [
        { field: "crustdata_person_id", order: "asc" },
        { field: "metadata.updated_at", order: "desc" },
      ],
    ],
    [
      [
        { field: "metadata.updated_at", order: "asc" },
        { field: "crustdata_person_id", order: "asc" },
      ],
    ],
    [[]],
  ])("refuses any other order %#", (sorts) => {
    expect(
      sourcingCrustSearchTransportRequestSchema.safeParse({ ...base, sorts })
        .success,
    ).toBe(false);
  });
});
