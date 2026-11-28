import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

/** A rate is shown only from this many decided (or contacted) people. */
export const metricTilesMinimum = 10;

export const metricTilesSchema = z
  .object({
    roleId: roleIdSchema,
    approval: z.object({ approved: countSchema, decided: countSchema }),
    reply: z.object({ replied: countSchema, contacted: countSchema }),
  })
  .refine(
    (data) =>
      data.approval.approved <= data.approval.decided &&
      data.reply.replied <= data.reply.contacted,
  );

export type MetricTilesData = z.infer<typeof metricTilesSchema>;

export const metricTilesSkeleton: V2ChatSkeletonShape = "card";
