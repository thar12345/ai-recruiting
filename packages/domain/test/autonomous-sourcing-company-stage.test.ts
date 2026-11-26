import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/company-stage.vectors.json" with { type: "json" };
import {
  autonomousSourcingAboveStageVerdicts,
  autonomousSourcingStageNeedsGrowth,
  autonomousSourcingStageRoundOrder,
  autonomousSourcingStageRoundRank,
  autonomousSourcingStageVerdict,
  autonomousSourcingStageVerdicts,
  autonomousSourcingTargetStatusReasons,
  isAutonomousSourcingClientStageKnown,
  isAutonomousSourcingStageAbove,
} from "../src/index.js";

describe("autonomous sourcing company stage catalogue", () => {
  it("orders the rounds from the earliest and gives each one place", () => {
    expect([...autonomousSourcingStageRoundOrder]).toEqual([
      "pre_seed",
      "angel",
      "seed",
      "series_a",
      "series_b",
      "series_c",
      "series_d",
      "series_e",
      "series_f",
      "series_g",
      "series_h",
      "series_i",
      "series_j",
    ]);
  });

  it("names five verdicts, and every one but below is a reason a company is left out", () => {
    expect([...autonomousSourcingStageVerdicts]).toEqual([
      "below",
      "above_client",
      "above_client_growth_unknown",
      "above_client_by_funding",
      "stage_unknown",
    ]);
    for (const verdict of autonomousSourcingStageVerdicts) {
      expect(
        (autonomousSourcingTargetStatusReasons as readonly string[]).includes(
          verdict,
        ),
      ).toBe(verdict !== "below");
    }
    expect([...autonomousSourcingAboveStageVerdicts]).toEqual([
      "above_client",
      "above_client_growth_unknown",
      "above_client_by_funding",
    ]);
    expect(isAutonomousSourcingStageAbove("above_client_by_funding")).toBe(
      true,
    );
    expect(isAutonomousSourcingStageAbove("stage_unknown")).toBe(false);
    expect(isAutonomousSourcingStageAbove("below")).toBe(false);
  });
});

describe("shared SQL and TypeScript company stage vectors", () => {
  it.each(vectors.verdicts)("reads $name", ({ client, expected, target }) => {
    expect(autonomousSourcingStageVerdict(client, target)).toBe(expected);
  });

  it.each(vectors.clientKnown)("reads $name", ({ client, expected }) => {
    expect(isAutonomousSourcingClientStageKnown(client)).toBe(expected);
  });

  it.each(vectors.needsGrowth)(
    "reads $name",
    ({ client, expected, target }) => {
      expect(autonomousSourcingStageNeedsGrowth(client, target)).toBe(expected);
    },
  );

  it.each(vectors.rounds)("ranks $round", ({ rank, round }) => {
    expect(autonomousSourcingStageRoundRank(round)).toBe(rank);
  });
});

describe("the Warp Role", () => {
  const warp = {
    fundingTotalUsd: 73_000_000,
    growthBasisPoints: 4_000,
    headcount: 60,
    latestRound: "series_b",
  };
  const candidates = [
    ["Anthropic", 3_500, 18_000, "above_client"],
    ["Cursor", 850, null, "above_client_growth_unknown"],
    ["Cognition", 350, 50_000, "above_client"],
    ["Sourcegraph", 125, -2_000, "below"],
    ["Greptile", 25, 21_000, "below"],
    ["CodeRabbit", 60, 15_000, "below"],
    ["Augment Code", 90, 2_000, "below"],
  ] as const;

  it("leaves out Anthropic, Cursor and Cognition and keeps the other four", () => {
    const verdicts = Object.fromEntries(
      candidates.map(([name, headcount, growthBasisPoints, _expected]) => [
        name,
        autonomousSourcingStageVerdict(warp, {
          fundingTotalUsd: null,
          growthBasisPoints,
          headcount,
          latestRound: null,
        }),
      ]),
    );
    expect(verdicts).toEqual(
      Object.fromEntries(
        candidates.map(([name, , , expected]) => [name, expected]),
      ),
    );
    expect(
      candidates
        .filter(([name]) => verdicts[name] !== "below")
        .map(([name]) => name),
    ).toEqual(["Anthropic", "Cursor", "Cognition"]);
  });
});
