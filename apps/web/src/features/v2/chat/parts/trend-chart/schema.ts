import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

/** One value per period; `null` is a period with too few to show, never zero. */
const valuesSchema = z.array(z.number().nonnegative().nullable());

const seriesSchema = z.object({ label: textSchema, values: valuesSchema });

const base = {
  title: textSchema,
  /** A percent value is a ratio from 0 to 1, the same as a metrics rate. */
  unit: z.enum(["percent", "count"]),
  labels: z.array(textSchema).min(1).max(13),
};

export const trendChartSchema = z
  .discriminatedUnion("chart", [
    z.object({
      chart: z.literal("line"),
      ...base,
      series: z.array(seriesSchema).min(1).max(2),
    }),
    z.object({
      chart: z.literal("bar"),
      ...base,
      series: z.array(seriesSchema).length(1),
    }),
  ])
  .superRefine((data, context) => {
    const issue = (message: string) =>
      context.addIssue({ code: "custom", message, path: ["series"] });

    if (new Set(data.labels).size !== data.labels.length) {
      issue("Period labels must be unique");
    }

    for (const { values } of data.series) {
      if (values.length !== data.labels.length) {
        issue("Each series needs one value per period");
      }
      for (const value of values) {
        if (value === null) continue;
        if (data.unit === "percent" && value > 1) {
          issue("A percent value is a ratio from 0 to 1");
        }
        if (data.unit === "count" && !Number.isInteger(value)) {
          issue("A count is a whole number");
        }
      }
    }

    if (data.series.every(({ values }) => values.every((v) => v === null))) {
      issue("At least one value must be shown");
    }
  });

export type TrendChartData = z.infer<typeof trendChartSchema>;

export const trendChartSkeleton: V2ChatSkeletonShape = "chart";
