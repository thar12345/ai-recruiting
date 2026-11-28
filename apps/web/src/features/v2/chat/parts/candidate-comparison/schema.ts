import { z } from "zod";

import {
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const candidateComparisonSchema = z
  .object({
    roleId: roleIdSchema,
    candidates: z
      .array(z.object({ id: textSchema, name: textSchema }))
      .min(2)
      .max(3),
    rows: z.array(
      z.object({
        mustHave: textSchema,
        cells: z.array(
          z.object({
            status: z.enum(["met", "unclear", "notMet"]),
            quote: textSchema,
          }),
        ),
      }),
    ),
  })
  .refine((data) =>
    data.rows.every((row) => row.cells.length === data.candidates.length),
  );

export type CandidateComparisonData = z.infer<typeof candidateComparisonSchema>;

export const candidateComparisonSkeleton: V2ChatSkeletonShape = "card";
