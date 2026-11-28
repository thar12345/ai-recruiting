import { z } from "zod";

import { textSchema, type V2ChatSkeletonShape } from "../shared-schemas";

export const personaSchema = z.object({
  name: textSchema,
  fields: z.array(z.object({ label: textSchema, value: textSchema })),
  /** Proposed edits; empty when the persona is shown as it stands. */
  changes: z.array(
    z.object({ field: textSchema, before: textSchema, after: textSchema }),
  ),
});

export type PersonaData = z.infer<typeof personaSchema>;

export const personaSkeleton: V2ChatSkeletonShape = "card";
