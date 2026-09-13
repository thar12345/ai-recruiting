import { describe, expect, it } from "vitest";

import {
  allocateStrategyRouteLimits,
  strategyRouteSharesAreHonoured,
} from "../src/index.js";

describe("route shares under a per-route minimum", () => {
  it("plans four routes at 25 each under a 25-row minimum whatever their shares", () => {
    expect(
      allocateStrategyRouteLimits({
        batchSize: 100,
        minimumLimit: 25,
        shares: [35, 30, 15, 20],
      }),
    ).toEqual([25, 25, 25, 25]);
    expect(
      strategyRouteSharesAreHonoured({
        batchSize: 100,
        minimumLimit: 25,
        shares: [35, 30, 15, 20],
      }),
    ).toEqual({
      honoured: false,
      limits: [25, 25, 25, 25],
      proportional: [35, 30, 15, 20],
    });
  });

  it("follows every valid share at every batch size under a 10-row minimum", () => {
    for (const batchSize of [100, 150, 333, 500]) {
      for (const shares of [
        [35, 30, 15, 20],
        [10, 10, 10, 70],
        [25, 25, 25, 25],
        [40, 60],
      ]) {
        expect(
          strategyRouteSharesAreHonoured({
            batchSize,
            minimumLimit: 10,
            shares,
          }).honoured,
        ).toBe(true);
      }
    }
  });

  it("names a ranked route's 100-row cap as not following its share", () => {
    const split = strategyRouteSharesAreHonoured({
      batchSize: 500,
      maximumLimits: [100, null],
      minimumLimit: 10,
      shares: [40, 60],
    });
    expect(split.honoured).toBe(false);
    expect(split.limits).toEqual([100, 400]);
    expect(split.proportional).toEqual([200, 300]);
  });

  it("reports a batch that cannot be placed without limits", () => {
    expect(
      strategyRouteSharesAreHonoured({
        batchSize: 30,
        minimumLimit: 10,
        shares: [25, 25, 25, 25],
      }),
    ).toEqual({ honoured: false, limits: null, proportional: [8, 8, 7, 7] });
  });
});
