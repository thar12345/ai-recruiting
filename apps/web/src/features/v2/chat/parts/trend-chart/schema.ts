import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const trendChartSchema = z
  .object({
    chart: z.enum(["line", "bar"]),
    title: textSchema,
    unit: z.enum(["percent", "count"]),
    labels: z.array(textSchema).min(1),
    series: z
      .array(
        z.object({
          label: textSchema,
          /** `null` is a week with no figure, not zero. */
          values: z.array(z.number().nullable()),
        }),
      )
      .min(1)
      .max(2),
  })
  .refine((data) =>
    data.series.every((series) => series.values.length === data.labels.length),
  );

export type TrendChartData = z.infer<typeof trendChartSchema>;

export const trendChartSkeleton: V2ChatSkeletonShape = "chart";
