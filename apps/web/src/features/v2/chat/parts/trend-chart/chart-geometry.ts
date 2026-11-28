import { niceMax } from "@/features/v2/metrics/metrics-figures";

import type { TrendChartData } from "./schema";

/** The plot keeps this share free above the top gridline for a marker. */
const topPercent = 6;

/** Where a value sits down the plot, as a percentage of its height. */
export function yOf(value: number, max: number): number {
  return topPercent + (1 - value / max) * (100 - topPercent);
}

/** Where a period sits across the plot, as a percentage of its width. */
export function xOf(index: number, count: number): number {
  return ((index + 0.5) * 100) / count;
}

/**
 * An SVG path through the values. A missing value lifts the pen, so a gap is
 * never drawn as zero and a lone point has a marker but no segment.
 */
export function pathOf(
  values: readonly (number | null)[],
  max: number,
): string {
  let path = "";
  let penDown = false;

  values.forEach((value, index) => {
    if (value === null) {
      penDown = false;

      return;
    }
    const point = `${xOf(index, values.length).toFixed(2)} ${yOf(value, max).toFixed(2)}`;
    path += `${penDown ? " L " : " M "}${point}`;
    penDown = true;
  });

  return path.trim();
}

/**
 * The value at the top gridline. Percent bars always span 0 to 100%; a percent
 * line rounds its largest value up to a multiple of 40 points, capped at 100%;
 * a count rounds up to a multiple of 4 so the middle gridline is whole.
 */
export function axisMax(data: TrendChartData): number {
  const largest = Math.max(
    0,
    ...data.series.flatMap(({ values }) =>
      values.flatMap((value) => (value === null ? [] : [value])),
    ),
  );

  if (data.unit === "count") return niceMax(largest, 4);
  if (data.chart === "bar") return 1;

  const largestPercent = Math.round(largest * 1_000) / 10;

  return Math.min(100, niceMax(largestPercent, 40)) / 100;
}

/** The gridlines from the baseline to the top, as shares of the axis maximum. */
export const gridFractions = [0, 0.5, 1] as const;
