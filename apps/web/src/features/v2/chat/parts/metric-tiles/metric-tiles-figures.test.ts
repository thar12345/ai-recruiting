import { describe, expect, it } from "vitest";

import { metricTilesSample } from "@/features/v2/sample-data/chat/metric-tiles";

import { metricTiles } from "./metric-tiles-figures";
import type { MetricTilesData } from "./schema";

const base: MetricTilesData = {
  roleId: "fe",
  windowDays: 90,
  approval: { approved: 4, decided: 10 },
  reply: { replied: 4, contacted: 10 },
};

function ids(data: MetricTilesData): readonly string[] {
  return metricTiles(data).map(({ id }) => id);
}

describe("metricTiles", () => {
  it("shows a rate from 10 decided and the counts from 9", () => {
    const [atMinimum] = metricTiles(base);
    const [belowMinimum] = metricTiles({
      ...base,
      approval: { approved: 4, decided: 9 },
    });

    expect(atMinimum).toMatchObject({
      id: "approval",
      rate: { kind: "rate", ratio: 0.4 },
    });
    expect(belowMinimum).toMatchObject({
      id: "approval",
      rate: { kind: "tooFew", numerator: 4, denominator: 9, needed: 10 },
    });
  });

  it("decides each rate on its own base", () => {
    const tiles = metricTiles({
      ...base,
      approval: { approved: 4, decided: 15 },
      reply: { replied: 0, contacted: 3 },
    });

    expect(tiles.map((tile) => tile.id === "reply" && tile.rate.kind)).toEqual([
      false,
      "tooFew",
    ]);
    expect(tiles[0]).toMatchObject({ rate: { kind: "rate" } });
  });

  it("leaves out the cost tile under 10 approvals", () => {
    const cost = (approvals: number): MetricTilesData => ({
      ...base,
      cost: { spentCents: 5_000, approvals },
    });

    expect(ids(cost(9))).toEqual(["approval", "reply"]);
    expect(metricTiles(cost(10)).at(-1)).toEqual({
      id: "cost",
      cents: 500,
      spentCents: 5_000,
    });
  });

  it("leaves out the time tile under 10 decided", () => {
    const time = (decided: number): MetricTilesData => ({
      ...base,
      approval: { approved: 2, decided },
      decisionTime: { medianSeconds: 30, p90Seconds: 90 },
    });

    expect(ids(time(9))).toEqual(["approval", "reply"]);
    expect(ids(time(10))).toEqual(["approval", "reply", "decisionTime"]);
  });

  it("lists all four tiles for the full sample", () => {
    expect(ids(metricTilesSample)).toEqual([
      "approval",
      "reply",
      "cost",
      "decisionTime",
    ]);
  });
});
