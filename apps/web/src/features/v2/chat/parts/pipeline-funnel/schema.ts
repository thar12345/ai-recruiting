import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const pipelineFunnelSchema = z.object({
  roleId: roleIdSchema,
  windowDays: z.number().int().positive(),
  stages: z.array(
    z.object({
      stage: z.enum([
        "approved",
        "contacted",
        "replied",
        "withClient",
        "interviewing",
      ]),
      count: countSchema,
    }),
  ),
});

export type PipelineFunnelData = z.infer<typeof pipelineFunnelSchema>;

export const pipelineFunnelSkeleton: V2ChatSkeletonShape = "chart";
