import { describe, expect, it } from "vitest";

import {
  companyCohortPersonProbeRunMilliCredits,
  sourcingRunPolicyV2,
  sourcingRunRouteAllocationSchema,
  sourcingRunRouteLimitFloor,
  sourcingRunRoutePolicy,
  sourcingRunRoutePolicyV1,
  sourcingRunRoutePolicyV2,
} from "../src/index.ts";

const released = Object.freeze({
  cohortPoolTotal: null,
  effectiveLimit: 0,
  emptyPoolCause: null,
  minimumLimit: 10,
  personPoolTotal: 3,
  plannedLimit: 25,
  reason: "released_empty_pool" as const,
  routeOrdinal: 1,
});

describe("Sourcing Run route policies", () => {
  it("mirrors the immutable database rows and pins V2 for new Runs", () => {
    expect(sourcingRunRoutePolicyV1).toEqual({
      cohortOnlyPersonProbe: false,
      cohortProbeMilliCreditsPerRoute: 30,
      id: "sourcing-run-routes-2026-09-12-v1",
      minimumRouteLimit: 25,
      recentlyLeftTitleScope: "current",
    });
    expect(sourcingRunRoutePolicyV2).toEqual({
      cohortOnlyPersonProbe: true,
      cohortProbeMilliCreditsPerRoute: 60,
      id: "sourcing-run-routes-2026-09-13-v2",
      minimumRouteLimit: 10,
      recentlyLeftTitleScope: "past",
    });
    expect(sourcingRunRoutePolicy).toBe(sourcingRunRoutePolicyV2);
    expect(sourcingRunPolicyV2.retrieval.routeLimitMinimum).toBe(10);
    expect(sourcingRunRouteLimitFloor).toBe(10);
  });

  it("pins both person-pool counts of every cohort route", () => {
    expect(companyCohortPersonProbeRunMilliCredits(0)).toBe(0);
    expect(companyCohortPersonProbeRunMilliCredits(2)).toBe(120);
  });
});

describe("route allocation causes", () => {
  it("accepts an unmeasured cause and each cause that agrees with its counts", () => {
    expect(sourcingRunRouteAllocationSchema.safeParse(released).success).toBe(
      true,
    );
    expect(
      sourcingRunRouteAllocationSchema.safeParse({
        ...released,
        cohortPoolTotal: 4,
        emptyPoolCause: "cohort_pool_below_minimum",
      }).success,
    ).toBe(true);
    expect(
      sourcingRunRouteAllocationSchema.safeParse({
        ...released,
        cohortPoolTotal: 57,
        emptyPoolCause: "template_excludes_cohort",
      }).success,
    ).toBe(true);
  });

  it("refuses a cause that contradicts its counts or its reason", () => {
    expect(
      sourcingRunRouteAllocationSchema.safeParse({
        ...released,
        cohortPoolTotal: 57,
        emptyPoolCause: "cohort_pool_below_minimum",
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteAllocationSchema.safeParse({
        ...released,
        cohortPoolTotal: 4,
        emptyPoolCause: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteAllocationSchema.safeParse({
        ...released,
        cohortPoolTotal: 57,
        effectiveLimit: 35,
        emptyPoolCause: "template_excludes_cohort",
        plannedLimit: 25,
        personPoolTotal: null,
        reason: "received_share",
      }).success,
    ).toBe(false);
  });
});
