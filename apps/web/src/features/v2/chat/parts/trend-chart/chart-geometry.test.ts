import { describe, expect, it } from "vitest";

import { axisMax, pathOf, xOf, yOf } from "./chart-geometry";
import type { TrendChartData } from "./schema";

function chart(
  overrides: Partial<TrendChartData> & { values: (number | null)[] },
): TrendChartData {
  const { values, ...rest } = overrides;

  return {
    chart: "line",
    title: "Title",
    unit: "percent",
    labels: values.map((_, index) => `Period ${index + 1}`),
    series: [{ label: "Series", values }],
    ...rest,
  } as TrendChartData;
}

describe("the chart geometry", () => {
  it("places the baseline at the bottom and the maximum near the top", () => {
    expect(yOf(0, 80)).toBe(100);
    expect(yOf(80, 80)).toBe(6);
    expect(xOf(0, 4)).toBe(12.5);
    expect(xOf(3, 4)).toBe(87.5);
  });

  it("lifts the pen at a gap so it is never drawn as zero", () => {
    const path = pathOf([0.3, null, 0.4, 0.5], 1);

    expect(path.match(/M/gu)).toHaveLength(2);
    expect(path.match(/L/gu)).toHaveLength(1);
  });

  it("draws a lone point as a segment of its own and nothing for no values", () => {
    expect(pathOf([null, 0.3, null], 1).match(/M/gu)).toHaveLength(1);
    expect(pathOf([null, null], 1)).toBe("");
  });

  it("rounds a percent line up to a multiple of 40 points", () => {
    expect(axisMax(chart({ values: [0.54, 0.56] }))).toBe(0.8);
    expect(axisMax(chart({ values: [0.3, 0.4] }))).toBe(0.4);
    expect(axisMax(chart({ values: [0.85] }))).toBe(1);
  });

  it("gives a percent bar chart the whole 0 to 100% axis", () => {
    expect(axisMax(chart({ chart: "bar", values: [0.38, 0.56] }))).toBe(1);
  });

  it("rounds a count up to a multiple of 4", () => {
    expect(axisMax(chart({ unit: "count", values: [3, 9, null] }))).toBe(12);
    expect(axisMax(chart({ unit: "count", values: [0, 1] }))).toBe(4);
  });
});
