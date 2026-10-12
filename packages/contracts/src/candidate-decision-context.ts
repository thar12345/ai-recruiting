import { z } from "zod";

import {
  sourcingResultsBandFilterSchema,
  sourcingResultsPageSizeSchema,
  sourcingResultsReviewFilterSchema,
  sourcingResultsScoreFilterSchema,
  sourcingResultsTierFilterSchema,
} from "./sourcing-run.ts";

/**
 * PRO-344. What the Member was looking at when they approved or rejected a
 * candidate: the filters, page and presentation that rebuild the list a row
 * was shown in, the row's place on that page, and how long the page had been
 * open. Results and `match_rank` are immutable per run, so this is enough to
 * reconstruct the list later and estimate position bias.
 *
 * `private.review_decision_context_v1_valid` is the database's mirror of the
 * version 1 schema below; change both together. A new shape is a new
 * `schemaVersion`, a new schema in the union and a new database validator.
 */
export const candidateDecisionViewModes = ["table", "cards"] as const;
export const candidateDecisionViewModeSchema = z.enum(
  candidateDecisionViewModes,
);

/** One day. The dwell is untrusted client telemetry, so a longer reading is
 * recorded as unknown rather than as a number. */
export const candidateDecisionDwellMaximumMs = 86_400_000;
export const candidateDecisionPageMaximum = 100_000;

/** `unknown`, or `name:` and the company name, as the results filter carries
 * it (`validSourcingCompanyToken`). */
const candidateDecisionCompanySchema = z
  .string()
  .refine(
    (value) =>
      value === "unknown" ||
      (value.startsWith("name:") &&
        Array.from(value.slice(5)).length >= 1 &&
        Array.from(value.slice(5)).length <= 300 &&
        value.slice(5).replace(/^ +| +$/gu, "") === value.slice(5) &&
        !/[\u0000-\u001f\u007f]/u.test(value)),
    { message: "Invalid company filter." },
  );

export const candidateDecisionContextV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    band: sourcingResultsBandFilterSchema,
    review: sourcingResultsReviewFilterSchema,
    tier: sourcingResultsTierFilterSchema,
    score: sourcingResultsScoreFilterSchema,
    company: candidateDecisionCompanySchema.nullable(),
    view: candidateDecisionViewModeSchema,
    page: z.number().int().min(1).max(candidateDecisionPageMaximum),
    pageSize: sourcingResultsPageSizeSchema,
    ordinalOnPage: z.number().int().min(1).max(100),
    dwellMs: z
      .number()
      .int()
      .min(0)
      .max(candidateDecisionDwellMaximumMs)
      .nullable(),
  })
  .strict()
  .refine((value) => value.ordinalOnPage <= value.pageSize, {
    message: "The row's place cannot exceed the page size.",
    path: ["ordinalOnPage"],
  });

export const candidateDecisionContextSchema = z.discriminatedUnion(
  "schemaVersion",
  [candidateDecisionContextV1Schema],
);

export type CandidateDecisionContext = z.infer<
  typeof candidateDecisionContextSchema
>;
