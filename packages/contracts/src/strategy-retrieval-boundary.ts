import { z } from "zod";

/** Protected read: does the current version's pinned Role Brain cover location? */
export const strategyLocationRuleCoverageSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        outcome: z.literal("loaded"),
        strategyVersionId: z.uuid().nullable(),
        locationRuleCovered: z.boolean(),
      })
      .strict(),
    z.object({ outcome: z.enum(["forbidden", "not_found"]) }).strict(),
  ],
);
export type StrategyLocationRuleCoverage = z.output<
  typeof strategyLocationRuleCoverageSchema
>;
