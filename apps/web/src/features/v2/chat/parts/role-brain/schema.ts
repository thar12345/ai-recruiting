import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const roleBrainSchema = z.object({
  roleId: roleIdSchema,
  version: countSchema,
  sections: z.array(
    z.object({
      title: textSchema,
      items: z.array(z.object({ text: textSchema, citation: textSchema })),
    }),
  ),
});

export type RoleBrainData = z.infer<typeof roleBrainSchema>;

export const roleBrainSkeleton: V2ChatSkeletonShape = "list";
