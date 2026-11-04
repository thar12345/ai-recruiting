import { describe, expect, it } from "vitest";

import {
  planSourcingJudgementWaves,
  planSourcingJudgementWavesForRun,
  sourcingJudgementWaveMaxBatches,
  sourcingJudgementWaveRowBudget,
} from "../src/index.ts";

const repeat = (rows: number, count: number) =>
  Array.from({ length: count }, () => rows);

describe("planSourcingJudgementWaves", () => {
  it("runs full Crust batches four at a time", () => {
    expect(planSourcingJudgementWaves(repeat(25, 9))).toEqual([
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [8],
    ]);
  });

  it("never runs more batches in a wave than the ceiling, however small", () => {
    const waves = planSourcingJudgementWaves(repeat(2, 30));
    expect(waves.map((wave) => wave.length)).toEqual([4, 4, 4, 4, 4, 4, 4, 2]);
    expect(Math.max(...waves.map((wave) => wave.length))).toBe(
      sourcingJudgementWaveMaxBatches,
    );
    expect(sourcingJudgementWaveMaxBatches).toBe(4);
  });

  it("waves a mixed Crust and Exa run four batches at a time", () => {
    const rows = [25, 25, 25, 25, 7, 7, 7, 7, 7, 7, 3];
    expect(planSourcingJudgementWaves(rows)).toEqual([
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [8, 9, 10],
    ]);
  });

  it("starts a new wave before a batch would pass the row budget", () => {
    // The ceiling reaches the budget first for real batches (4 x 25 = 100), so
    // only a batch larger than any the cut makes can show the row rule.
    expect(sourcingJudgementWaveRowBudget).toBe(100);
    expect(planSourcingJudgementWaves([60, 60, 5])).toEqual([[0], [1, 2]]);
  });

  it("always takes at least one batch, even one over the row budget", () => {
    expect(planSourcingJudgementWaves([150, 5])).toEqual([[0], [1]]);
  });

  it("holds every batch exactly once, in order, within both limits", () => {
    const rows = [25, 3, 18, 25, 25, 1, 9, 9, 9, 25, 2, 2, 2, 2, 14, 25];
    const waves = planSourcingJudgementWaves(rows);
    expect(waves.flat()).toEqual(rows.map((_, index) => index));
    for (const wave of waves) {
      expect(wave.length).toBeLessThanOrEqual(sourcingJudgementWaveMaxBatches);
      expect(
        wave.reduce((sum, index) => sum + rows[index]!, 0),
      ).toBeLessThanOrEqual(sourcingJudgementWaveRowBudget);
    }
  });

  it("returns no waves for no batches", () => {
    expect(planSourcingJudgementWaves([])).toEqual([]);
  });
});

describe("planSourcingJudgementWavesForRun", () => {
  it("plans from the stored counts", () => {
    expect(planSourcingJudgementWavesForRun(6, [25, 5, 5, 5, 5, 5])).toEqual([
      [0, 1, 2, 3],
      [4, 5],
    ]);
  });

  it("plans waves of four when the begin output predates the counts", () => {
    expect(planSourcingJudgementWavesForRun(6, undefined)).toEqual([
      [0, 1, 2, 3],
      [4, 5],
    ]);
    expect(planSourcingJudgementWavesForRun(0, undefined)).toEqual([]);
  });

  it.each([
    ["a count missing", [25, 25]],
    ["a count too many", [25, 25, 25, 25]],
    ["a zero count", [25, 0, 25]],
    ["a count over a full batch", [25, 26, 25]],
    ["a fractional count", [25, 2.5, 25]],
    ["a string count", [25, "25", 25]],
    ["an object", { 0: 25, 1: 25, 2: 25, length: 3 }],
    ["null", null],
  ])("does not trust a stored value with %s", (_name, stored) => {
    expect(planSourcingJudgementWavesForRun(3, stored)).toEqual([[0, 1, 2]]);
  });
});
