import { describe, expect, it } from "vitest";

import { trendChartSample } from "@/features/v2/sample-data/chat/trend-chart";

import { trendChartSchema } from "./schema";

const line = {
  chart: "line",
  title: "Approval rate",
  unit: "percent",
  labels: ["Week 1", "Week 2"],
  series: [{ label: "Approval", values: [0.4, 0.5] }],
} as const;

function rejects(overrides: Record<string, unknown>): boolean {
  return !trendChartSchema.safeParse({ ...line, ...overrides }).success;
}

describe("trendChartSchema", () => {
  it("accepts the sample and a line with a gap", () => {
    expect(trendChartSchema.safeParse(trendChartSample).success).toBe(true);
    expect(
      trendChartSchema.safeParse({
        ...line,
        series: [{ label: "Approval", values: [null, 0.5] }],
      }).success,
    ).toBe(true);
  });

  it("rejects a series with the wrong number of values", () => {
    expect(rejects({ series: [{ label: "Approval", values: [0.4] }] })).toBe(
      true,
    );
  });

  it("rejects a bar chart with two series and a line chart with three", () => {
    const series = (label: string) => ({ label, values: [0.4, 0.5] });

    expect(
      rejects({ chart: "bar", series: [series("One"), series("Two")] }),
    ).toBe(true);
    expect(
      rejects({ series: [series("One"), series("Two"), series("Three")] }),
    ).toBe(true);
  });

  it("rejects a percent above 1 and a negative value", () => {
    expect(rejects({ series: [{ label: "Approval", values: [40, 50] }] })).toBe(
      true,
    );
    expect(
      rejects({ series: [{ label: "Approval", values: [-0.1, 0.5] }] }),
    ).toBe(true);
  });

  it("rejects a fractional count", () => {
    expect(
      rejects({
        unit: "count",
        series: [{ label: "Approved", values: [2.5, 3] }],
      }),
    ).toBe(true);
    expect(
      rejects({
        unit: "count",
        series: [{ label: "Approved", values: [2, 3] }],
      }),
    ).toBe(false);
  });

  it("rejects no labels, repeated labels and no figure to show", () => {
    expect(
      rejects({ labels: [], series: [{ label: "Approval", values: [] }] }),
    ).toBe(true);
    expect(rejects({ labels: ["Week 1", "Week 1"] })).toBe(true);
    expect(
      rejects({ series: [{ label: "Approval", values: [null, null] }] }),
    ).toBe(true);
  });

  it("rejects an unknown chart kind", () => {
    expect(rejects({ chart: "pie" })).toBe(true);
  });
});
