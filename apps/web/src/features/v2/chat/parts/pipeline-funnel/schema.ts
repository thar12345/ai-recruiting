import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

/** The funnel's stages, in the order the Metrics screen lists them. */
export const pipelineFunnelStages = [
  "approved",
  "contacted",
  "replied",
  "interested",
  "withClient",
  "interviewing",
] as const;

export type PipelineFunnelStage = (typeof pipelineFunnelStages)[number];

export const pipelineFunnelSchema = z.object({
  roleId: roleIdSchema,
  windowDays: z.union([z.literal(30), z.literal(90), z.literal(365)]),
  stages: z
    .array(
      z.object({ stage: z.enum(pipelineFunnelStages), count: countSchema }),
    )
    .min(1)
    .max(pipelineFunnelStages.length)
    .refine(
      (rows) =>
        rows.every(
          ({ stage }, index) =>
            index === 0 ||
            pipelineFunnelStages.indexOf(stage) >
              pipelineFunnelStages.indexOf(rows[index - 1]?.stage ?? stage),
        ),
      "Stages must be unique and in funnel order.",
    ),
});

export type PipelineFunnelData = z.infer<typeof pipelineFunnelSchema>;

export const pipelineFunnelSkeleton: V2ChatSkeletonShape = "chart";
