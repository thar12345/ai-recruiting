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
 * `private.review_decision_context_v1_valid` and `_v2_valid` are the
 * database's mirrors of the schemas below; change both together. A new shape is
 * a new `schemaVersion`, a new schema in the union and a new database
 * validator.
 *
 * The view names where the Member decided: the table, the cards, or the Focus
 * view (PRO-370). `private.review_decision_context_v1_valid` lists the same
 * three, and version 2 validates through it.
 *
 * Version 2 (PRO-346) adds what the decision dialog measured: which reason the
 * Member picked first and how long the dialog was open, so a later reader can
 * tell a considered label from a quick one.
 */
export const candidateDecisionViewModes = ["table", "cards", "focus"] as const;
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

const candidateDecisionContextBaseShape = {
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
};

const ordinalWithinPage = (value: {
  ordinalOnPage: number;
  pageSize: number;
}) => value.ordinalOnPage <= value.pageSize;
const ordinalWithinPageIssue = {
  message: "The row's place cannot exceed the page size.",
  path: ["ordinalOnPage"],
};

export const candidateDecisionContextV1Schema = z
  .object({ schemaVersion: z.literal(1), ...candidateDecisionContextBaseShape })
  .strict()
  .refine(ordinalWithinPage, ordinalWithinPageIssue);

/** One day. The dialog's own clock is as untrusted as the dwell. */
export const candidateDecisionDialogOpenMaximumMs = 86_400_000;

export const candidateDecisionContextV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    ...candidateDecisionContextBaseShape,
    /** The reason the Member picked first in the decision dialog, even if it
     * was later unpicked; null when the decision had no pick (a Role Brain or
     * custom rejection). */
    firstReasonCode: z
      .string()
      .regex(/^[a-z_]{1,64}$/u)
      .nullable(),
    /** How long the dialog had been open when the decision was submitted. */
    dialogOpenMs: z
      .number()
      .int()
      .min(0)
      .max(candidateDecisionDialogOpenMaximumMs)
      .nullable(),
  })
  .strict()
  .refine(ordinalWithinPage, ordinalWithinPageIssue);

export const candidateDecisionContextSchema = z.discriminatedUnion(
  "schemaVersion",
  [candidateDecisionContextV1Schema, candidateDecisionContextV2Schema],
);

export type CandidateDecisionContext = z.infer<
  typeof candidateDecisionContextSchema
>;
