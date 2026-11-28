import { z } from "zod";

import {
  epochMsSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const roleBrainUpdatedVia = [
  "kickoffCall",
  "clientDocument",
  "member",
] as const;

const roleBrainItemSchema = z.object({
  text: textSchema,
  /** Where the item came from, such as "Kickoff call". */
  citation: textSchema,
  /** The words the item was taken from, when there are any. */
  quote: textSchema.optional(),
});

const roleBrainSectionSchema = z.object({
  title: textSchema,
  items: z.array(roleBrainItemSchema).min(1),
});

export const roleBrainSchema = z.object({
  roleId: roleIdSchema,
  version: z.number().int().min(1),
  updatedAt: epochMsSchema,
  updatedVia: z.enum(roleBrainUpdatedVia),
  sections: z.array(roleBrainSectionSchema).min(1),
});

export type RoleBrainData = z.infer<typeof roleBrainSchema>;

/** A longer brain starts with this many sections and offers the rest. */
export const roleBrainCollapsedSectionCount = 3;

export const roleBrainSkeleton: V2ChatSkeletonShape = "list";
