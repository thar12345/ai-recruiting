import { z } from "zod";

const sourcingRunHardExclusionSchema = z
  .object({
    description: z.string().min(1).max(500),
    id: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u),
    label: z.string().min(1).max(120),
  })
  .strict();

/**
 * Protected read of a Run's pinned Strategy hard exclusions and whether its
 * retrieval enforced them: a Crust Search Run compiles them into Filters, an
 * import selects people without them.
 */
export const sourcingRunHardExclusionCheckSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        enforcement: z.enum(["not_checked", "retrieval_filters"]),
        hardExclusions: z.array(sourcingRunHardExclusionSchema).max(20),
        outcome: z.literal("ready"),
        runId: z.uuid(),
        schemaVersion: z.literal(1),
        strategyVersionId: z.uuid(),
      })
      .strict(),
    z
      .object({
        outcome: z.enum(["forbidden", "not_found"]),
        schemaVersion: z.literal(1),
      })
      .strict(),
  ],
);
export type SourcingRunHardExclusionCheck = z.output<
  typeof sourcingRunHardExclusionCheckSchema
>;
