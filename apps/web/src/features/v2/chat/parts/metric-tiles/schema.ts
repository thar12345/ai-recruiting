import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const metricTilesSchema = z
  .object({
    roleId: roleIdSchema,
    windowDays: z.literal([30, 90]),
    approval: z.object({ approved: countSchema, decided: countSchema }),
    reply: z.object({ replied: countSchema, contacted: countSchema }),
    cost: z
      .object({ spentCents: countSchema, approvals: countSchema.min(1) })
      .optional(),
    decisionTime: z
      .object({ medianSeconds: countSchema, p90Seconds: countSchema })
      .optional(),
  })
  .superRefine((data, context) => {
    if (data.approval.approved > data.approval.decided) {
      context.addIssue({
        code: "custom",
        message: "approved cannot exceed decided",
        path: ["approval", "approved"],
      });
    }
    if (data.reply.replied > data.reply.contacted) {
      context.addIssue({
        code: "custom",
        message: "replied cannot exceed contacted",
        path: ["reply", "replied"],
      });
    }
    if (
      data.decisionTime !== undefined &&
      data.decisionTime.p90Seconds < data.decisionTime.medianSeconds
    ) {
      context.addIssue({
        code: "custom",
        message: "p90 cannot be faster than the median",
        path: ["decisionTime", "p90Seconds"],
      });
    }
  });

export type MetricTilesData = z.infer<typeof metricTilesSchema>;

export const metricTilesSkeleton: V2ChatSkeletonShape = "card";
