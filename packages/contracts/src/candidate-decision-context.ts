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
 * `private.review_decision_context_v1_valid`, `_v2_valid` and `_v3_valid` are
 * the database's mirrors of the schemas below; change both together. A new shape is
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
 *
 * Version 3 (PRO-481) is a decision made from a card in the sourcing chat. It
 * has its own shape, with `view: "chat"`, and `private.review_decision_context_v3_valid`
 * never admits a table, cards or focus view under it.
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

export const candidateDecisionContextV3Schema = z
  .object({
    schemaVersion: z.literal(3),
    /** A decision made from a card in the sourcing chat. It never validates
     * through the table, cards or focus views of versions 1 and 2. */
    view: z.literal("chat"),
    /** The chat turn the card was shown in: the run's newest status turn. */
    turnId: z.string().uuid(),
    /** The card's place among the cards of that turn, from one. */
    cardOrdinal: z.number().int().min(1).max(candidateDecisionPageMaximum),
    /** How many cards the turn showed, never fewer than the card's place. */
    cardsShown: z.number().int().min(1).max(candidateDecisionPageMaximum),
    band: z.enum(["match", "near_miss"]),
    /** The sourcing strategy version the run was pinned to. The web cannot read
     * the chat prompt version the turn was produced under. */
    promptVersionId: z.string().uuid(),
    dwellMs: z
      .number()
      .int()
      .min(0)
      .max(candidateDecisionDwellMaximumMs)
      .nullable(),
    dialogOpenMs: z
      .number()
      .int()
      .min(0)
      .max(candidateDecisionDialogOpenMaximumMs)
      .nullable(),
    firstReasonCode: z
      .string()
      .regex(/^[a-z_]{1,64}$/u)
      .nullable(),
  })
  .strict()
  .refine((value) => value.cardOrdinal <= value.cardsShown, {
    message: "The card's place cannot exceed the cards shown.",
    path: ["cardOrdinal"],
  });

export const candidateDecisionContextSchema = z.discriminatedUnion(
  "schemaVersion",
  [
    candidateDecisionContextV1Schema,
    candidateDecisionContextV2Schema,
    candidateDecisionContextV3Schema,
  ],
);

export type CandidateDecisionContext = z.infer<
  typeof candidateDecisionContextSchema
>;
