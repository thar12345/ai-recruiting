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
 * `private.review_decision_context_v1_valid` to `_v5_valid` are the database's
 * mirrors of the schemas below; change both together. A new shape is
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
 *
 * Version 4 (PRO-580) is version 3 plus where the decision came from: the
 * Member's own click (`source: "member"`) or the Member's confirmation of an
 * action the agent proposed (`source: "agent_proposal"`, naming the proposal).
 * No writer produces it yet; the training export drops both new keys, so the
 * export a version 3 context gives is the export a version 4 one gives.
 *
 * Version 5 (PRO-587) is a decision made in the pack side panel of a chat. It
 * is version 4 with `view: "pack_panel"` and the two ids version 4 cannot
 * hold: the conversation and the tool call whose card opened the panel, which
 * is a `sourcing_get_pack` or `sourcing_list_packs` call, or the proposal whose
 * job watch is the run. Its `turnId` is the agent turn that made that call, not
 * the sourcing chat's status turn. Version 5 also records a Member's
 * confirmation of a decision batch the agent proposed (PRO-589): `view:
 * "agent_batch"` with `source: "agent_proposal"`, the conversation, the turn
 * and the `sourcing_propose_decisions` call. The view and the source are
 * paired both ways, so a panel click is never a proposal and a batch is never
 * a click.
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

/** What a decision made from a chat card records, in versions 3 and 4. */
const candidateDecisionChatShape = {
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
};

const cardWithinCardsShown = (value: {
  cardOrdinal: number;
  cardsShown: number;
}) => value.cardOrdinal <= value.cardsShown;
const cardWithinCardsShownIssue = {
  message: "The card's place cannot exceed the cards shown.",
  path: ["cardOrdinal"],
};

export const candidateDecisionContextV3Schema = z
  .object({ schemaVersion: z.literal(3), ...candidateDecisionChatShape })
  .strict()
  .refine(cardWithinCardsShown, cardWithinCardsShownIssue);

export const candidateDecisionSources = ["member", "agent_proposal"] as const;
export const candidateDecisionSourceSchema = z.enum(candidateDecisionSources);

export const candidateDecisionContextV4Schema = z
  .object({
    schemaVersion: z.literal(4),
    ...candidateDecisionChatShape,
    /** Whose decision it was: the Member's own click, or the Member's
     * confirmation of an action the agent proposed. */
    source: candidateDecisionSourceSchema,
    /** The proposal the Member confirmed. Named exactly when the source is
     * `agent_proposal`, and null otherwise. */
    proposedActionId: z.string().uuid().nullable(),
  })
  .strict()
  .refine(cardWithinCardsShown, cardWithinCardsShownIssue)
  .refine(
    (value) =>
      (value.source === "agent_proposal") === (value.proposedActionId !== null),
    {
      message: "A proposal is named exactly when the source is a proposal.",
      path: ["proposedActionId"],
    },
  );

/** Where a version 5 decision was made: the pack side panel of a chat, or the
 * Member's confirmation of a batch the agent proposed (PRO-589). */
export const candidateDecisionViewPackPanel = "pack_panel";
export const candidateDecisionViewAgentBatch = "agent_batch";
export const candidateDecisionViewsV5 = [
  candidateDecisionViewPackPanel,
  candidateDecisionViewAgentBatch,
] as const;

export const candidateDecisionContextV5Schema = z
  .object({
    schemaVersion: z.literal(5),
    /** `pack_panel` for the Member's own click in the panel, `agent_batch`
     * for a confirmed agent batch: exactly when the source is a proposal. */
    view: z.enum(candidateDecisionViewsV5),
    /** The chat the panel was opened from, or that proposed the batch. */
    conversationId: z.string().uuid(),
    /** The agent turn that made the tool call whose card opened the panel, or
     * that proposed the batch. */
    turnId: z.string().uuid(),
    /**
     * The tool call whose card opened the panel: a `sourcing_get_pack` or
     * `sourcing_list_packs` call, or the proposal whose job watch is the run;
     * for a batch, the `sourcing_propose_decisions` call that proposed it.
     */
    toolCallId: z.string().uuid(),
    /** The card's place among the rows of the tab's list (or the batch's
     * items), from one. */
    cardOrdinal: candidateDecisionChatShape.cardOrdinal,
    /** How many rows the list (or batch) showed, never fewer than the place. */
    cardsShown: candidateDecisionChatShape.cardsShown,
    band: candidateDecisionChatShape.band,
    promptVersionId: candidateDecisionChatShape.promptVersionId,
    dwellMs: candidateDecisionChatShape.dwellMs,
    dialogOpenMs: candidateDecisionChatShape.dialogOpenMs,
    firstReasonCode: candidateDecisionChatShape.firstReasonCode,
    source: candidateDecisionSourceSchema,
    proposedActionId: z.string().uuid().nullable(),
  })
  .strict()
  .refine(cardWithinCardsShown, cardWithinCardsShownIssue)
  .refine(
    (value) =>
      (value.source === "agent_proposal") === (value.proposedActionId !== null),
    {
      message: "A proposal is named exactly when the source is a proposal.",
      path: ["proposedActionId"],
    },
  )
  .refine(
    (value) =>
      (value.view === candidateDecisionViewAgentBatch) ===
      (value.source === "agent_proposal"),
    {
      message: "An agent batch view is paired exactly with a proposal source.",
      path: ["view"],
    },
  );

export const candidateDecisionContextSchema = z.discriminatedUnion(
  "schemaVersion",
  [
    candidateDecisionContextV1Schema,
    candidateDecisionContextV2Schema,
    candidateDecisionContextV3Schema,
    candidateDecisionContextV4Schema,
    candidateDecisionContextV5Schema,
  ],
);

export type CandidateDecisionContext = z.infer<
  typeof candidateDecisionContextSchema
>;
