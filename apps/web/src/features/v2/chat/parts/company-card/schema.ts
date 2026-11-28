import { z } from "zod";

import {
  companyIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const companyCardSchema = z.object({
  companyId: companyIdSchema,
  /** Empty means the company's brain is still being set up. */
  brainItems: z.array(z.object({ text: textSchema, source: textSchema })),
});

export type CompanyCardData = z.infer<typeof companyCardSchema>;

export const companyCardSkeleton: V2ChatSkeletonShape = "card";
