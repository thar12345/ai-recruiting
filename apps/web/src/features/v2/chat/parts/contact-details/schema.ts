import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const contactDetailsSchema = z.object({
  name: textSchema,
  /** A suppressed person: values are never shown. */
  doNotContact: z.boolean(),
  rows: z.array(
    z.object({
      channel: z.enum(["email", "phone", "linkedin", "x"]),
      value: textSchema.nullable(),
      status: z.enum(["verified", "found", "risky", "notFound", "pending"]),
    }),
  ),
});

export type ContactDetailsData = z.infer<typeof contactDetailsSchema>;

export const contactDetailsSkeleton: V2ChatSkeletonShape = "card";
