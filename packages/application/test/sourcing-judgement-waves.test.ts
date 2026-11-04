import { describe, expect, it } from "vitest";

import {
  planSourcingJudgementWaves,
  sourcingJudgementWaveMaxBatches,
  sourcingJudgementWaveRowBudget,
} from "../src/index.ts";

const repeat = (rows: number, count: number) =>
  Array.from({ length: count }, () => rows);

describe("planSourcingJudgementWaves", () => {
  it("keeps today's four-batch waves for full Crust batches", () => {
    expect(planSourcingJudgementWaves(repeat(25, 9))).toEqual([
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [8],
    ]);
  });

  it("fills a wave to the row budget with mid-sized batches", () => {
    // Nine rows each: eleven fit in 100 rows, a twelfth would make 108.
    expect(planSourcingJudgementWaves(repeat(9, 14))).toEqual([
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      [11, 12, 13],
    ]);
  });

  it("never runs more batches in a wave than the ceiling", () => {
    const waves = planSourcingJudgementWaves(repeat(2, 30));
    expect(waves.map((wave) => wave.length)).toEqual([12, 12, 6]);
    expect(Math.max(...waves.map((wave) => wave.length))).toBe(
      sourcingJudgementWaveMaxBatches,
    );
  });

  it("waves a mixed Crust and Exa run by the rows each batch holds", () => {
    const rows = [25, 25, 25, 25, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 3];
    expect(planSourcingJudgementWaves(rows)).toEqual([
      [0, 1, 2, 3],
      [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      [16, 17],
    ]);
  });

  it("starts a new wave when a full batch would pass the row budget", () => {
    // 35 + 25 + 25 = 85 rows, and a third full batch would make 110.
    expect(planSourcingJudgementWaves([7, 7, 7, 7, 7, 25, 25, 25, 25])).toEqual(
      [
        [0, 1, 2, 3, 4, 5, 6],
        [7, 8],
      ],
    );
  });

  it("always takes at least one batch, even one over the row budget", () => {
    expect(planSourcingJudgementWaves([150, 5])).toEqual([[0], [1]]);
  });

  it("holds every batch exactly once, in order, and no wave over budget", () => {
    const rows = [25, 3, 18, 25, 25, 1, 9, 9, 9, 25, 2, 2, 2, 2, 14, 25];
    const waves = planSourcingJudgementWaves(rows);
    expect(waves.flat()).toEqual(rows.map((_, index) => index));
    for (const wave of waves) {
      expect(wave.length).toBeLessThanOrEqual(sourcingJudgementWaveMaxBatches);
      if (wave.length > 1) {
        expect(
          wave.reduce((sum, index) => sum + rows[index]!, 0),
        ).toBeLessThanOrEqual(sourcingJudgementWaveRowBudget);
      }
    }
  });

  it("returns no waves for no batches", () => {
    expect(planSourcingJudgementWaves([])).toEqual([]);
  });
});
