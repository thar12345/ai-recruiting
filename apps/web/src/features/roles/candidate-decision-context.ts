import {
  candidateDecisionContextSchema,
  candidateDecisionDwellMaximumMs,
  type CandidateDecisionContext,
} from "@provena/contracts";
import { z } from "zod";

import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";

/** A duplicate is decided on another run, but the pack must prove where the
 * Member saw it. The pack action checks these fields before stripping them. */
export const duplicatePackDecisionFields = {
  packId: "contextPackId",
  resultId: "contextPackResultId",
} as const;

/**
 * PRO-344. The form fields that carry where a row sat from the results screen
 * to the Approve and Reject Server Actions. This list is the one place that
 * names them: the controls render them, the dialog adds its own, the actions
 * accept exactly them, and everything else about a context is derived on the
 * server.
 *
 * Every value is a string, as form data is. `contextShownAt` is the client's
 * clock when the row appeared and `contextDialogOpenedAt` its clock when the
 * decision dialog opened: untrusted telemetry that only ever becomes a bounded
 * duration, never a stored timestamp. PRO-346: `contextFirstReasonCode` is the
 * reason the Member picked first in the dialog, or empty when none was picked.
 *
 * PRO-489: `contextSchemaVersion` says which stored shape the rest builds. A
 * card in a chat turn is version 3 and carries `contextTurnId`,
 * `contextCardOrdinal`, `contextCardsShown` and `contextPromptVersionId`; a card
 * with no turn to name is version 2, which carries the page fields. The fields
 * the other shape does not use are posted empty.
 *
 * PRO-587: a decision made in the chat's pack side panel is version 5. It
 * carries `contextConversationId` and `contextToolCallId` besides the version 3
 * fields, and `contextView` is `pack_panel`. The old forms post both new fields
 * empty, and each Server Action admits only the versions of its own surface.
 */
export const candidateDecisionContextFieldNames = [
  "contextSchemaVersion",
  "contextConversationId",
  "contextToolCallId",
  "contextTurnId",
  "contextCardOrdinal",
  "contextCardsShown",
  "contextPromptVersionId",
  "contextBand",
  "contextReview",
  "contextTier",
  "contextScore",
  "contextCompany",
  "contextView",
  "contextPage",
  "contextPageSize",
  "contextOrdinalOnPage",
  "contextShownAt",
  "contextFirstReasonCode",
  "contextDialogOpenedAt",
] as const;

export type CandidateDecisionContextFieldName =
  (typeof candidateDecisionContextFieldNames)[number];

export const candidateDecisionContextFieldsSchema = z
  .object({
    contextSchemaVersion: z.string(),
    contextConversationId: z.string(),
    contextToolCallId: z.string(),
    contextTurnId: z.string(),
    contextCardOrdinal: z.string(),
    contextCardsShown: z.string(),
    contextPromptVersionId: z.string(),
    contextBand: z.string(),
    contextReview: z.string(),
    contextTier: z.string(),
    contextScore: z.string(),
    contextCompany: z.string(),
    contextView: z.string(),
    contextPage: z.string(),
    contextPageSize: z.string(),
    contextOrdinalOnPage: z.string(),
    contextShownAt: z.string(),
    contextFirstReasonCode: z.string(),
    contextDialogOpenedAt: z.string(),
  })
  .strict();

export type CandidateDecisionContextFields = z.infer<
  typeof candidateDecisionContextFieldsSchema
>;

/** The fields a row renders. The others are read when the decision is
 * submitted: `contextShownAt` from the row's clock and the other two from the
 * dialog. An empty `contextCompany` means no company filter. */
export type CandidateDecisionPresentationFields = Omit<
  CandidateDecisionContextFields,
  "contextShownAt" | "contextFirstReasonCode" | "contextDialogOpenedAt"
>;

export function toCandidateDecisionPresentationFields(
  presentation: SourcingResultsDecisionPresentation,
): CandidateDecisionPresentationFields {
  if (presentation.kind === "pack_panel") {
    return {
      contextSchemaVersion: "5",
      contextConversationId: presentation.conversationId,
      contextToolCallId: presentation.toolCallId,
      contextTurnId: presentation.turnId,
      contextCardOrdinal: String(presentation.cardOrdinal),
      contextCardsShown: String(presentation.cardsShown),
      contextPromptVersionId: presentation.promptVersionId,
      contextBand: presentation.band,
      contextReview: "",
      contextTier: "",
      contextScore: "",
      contextCompany: "",
      contextView: "pack_panel",
      contextPage: "",
      contextPageSize: "",
      contextOrdinalOnPage: "",
    };
  }
  if (presentation.kind === "chat") {
    return {
      contextSchemaVersion: "3",
      contextConversationId: "",
      contextToolCallId: "",
      contextTurnId: presentation.turnId,
      contextCardOrdinal: String(presentation.cardOrdinal),
      contextCardsShown: String(presentation.cardsShown),
      contextPromptVersionId: presentation.promptVersionId,
      contextBand: presentation.band,
      contextReview: "",
      contextTier: "",
      contextScore: "",
      contextCompany: "",
      contextView: "chat",
      contextPage: "",
      contextPageSize: "",
      contextOrdinalOnPage: "",
    };
  }
  return {
    contextSchemaVersion: "2",
    contextConversationId: "",
    contextToolCallId: "",
    contextTurnId: "",
    contextCardOrdinal: "",
    contextCardsShown: "",
    contextPromptVersionId: "",
    contextBand: presentation.band,
    contextReview: presentation.review,
    contextTier: presentation.tier,
    contextScore: presentation.score,
    contextCompany: presentation.company ?? "",
    contextView: presentation.view,
    contextPage: String(presentation.page),
    contextPageSize: String(presentation.pageSize),
    contextOrdinalOnPage: String(presentation.ordinalOnPage),
  };
}

/** The `contextShownAt` value for a row that appeared at `shownAtMs`, or the
 * empty string, meaning no dwell is known, before the row has mounted. */
export function candidateDecisionShownAtValue(
  shownAtMs: number | null,
): string {
  return shownAtMs === null ? "" : String(shownAtMs);
}

const integerPattern = /^(0|[1-9][0-9]{0,15})$/u;

function integer(value: string): number {
  return integerPattern.test(value) ? Number(value) : Number.NaN;
}

/** Milliseconds from a client clock reading (`shownAt`, or the dialog's
 * `openedAt`) to the server's clock, or null when that reading cannot be a
 * duration: missing, in the future, or more than a day old. */
export function boundCandidateDecisionDwellMs(
  shownAtMs: number | null,
  nowMs: number,
): number | null {
  if (shownAtMs === null || !Number.isSafeInteger(shownAtMs)) return null;
  const dwell = nowMs - shownAtMs;
  return Number.isSafeInteger(dwell) &&
    dwell >= 0 &&
    dwell <= candidateDecisionDwellMaximumMs
    ? dwell
    : null;
}

/** A client clock reading, or null when it is empty or not an integer. */
function clientClock(value: string): number | null {
  if (value === "") return null;
  const reading = integer(value);
  return Number.isNaN(reading) ? null : reading;
}

/**
 * The context to store, or null when any field is outside its vocabulary.
 * `strategyVersionId` is the one the same form fences the decision to: a chat
 * card's `promptVersionId` names the strategy version its run was pinned to, so
 * a form that names another version is not a card the Member decided and is
 * refused. A version 3 turn id is checked by its shape alone. A version 5 turn
 * and tool call are checked here by shape too, and the pack panel's action reads
 * the chat's record before this runs to confirm that the tool call is in the
 * conversation, belongs to the turn and shows the pack
 * (`verifyAgentPackProvenance`).
 */
export function toCandidateDecisionContext(
  fields: CandidateDecisionContextFields,
  nowMs: number,
  strategyVersionId: string,
): CandidateDecisionContext | null {
  const shownAt = clientClock(fields.contextShownAt);
  const dialogOpenedAt = clientClock(fields.contextDialogOpenedAt);
  const dwellMs = boundCandidateDecisionDwellMs(shownAt, nowMs);
  const dialogOpenMs = boundCandidateDecisionDwellMs(dialogOpenedAt, nowMs);
  const firstReasonCode =
    fields.contextFirstReasonCode === "" ? null : fields.contextFirstReasonCode;
  if (fields.contextSchemaVersion === "3") {
    if (fields.contextPromptVersionId !== strategyVersionId) return null;
    const parsed = candidateDecisionContextSchema.safeParse({
      schemaVersion: 3,
      view: fields.contextView,
      turnId: fields.contextTurnId,
      cardOrdinal: integer(fields.contextCardOrdinal),
      cardsShown: integer(fields.contextCardsShown),
      band: fields.contextBand,
      promptVersionId: fields.contextPromptVersionId,
      dwellMs,
      dialogOpenMs,
      firstReasonCode,
    });
    return parsed.success ? parsed.data : null;
  }
  if (fields.contextSchemaVersion === "5") {
    if (fields.contextPromptVersionId !== strategyVersionId) return null;
    const parsed = candidateDecisionContextSchema.safeParse({
      schemaVersion: 5,
      view: fields.contextView,
      conversationId: fields.contextConversationId,
      turnId: fields.contextTurnId,
      toolCallId: fields.contextToolCallId,
      cardOrdinal: integer(fields.contextCardOrdinal),
      cardsShown: integer(fields.contextCardsShown),
      band: fields.contextBand,
      promptVersionId: fields.contextPromptVersionId,
      dwellMs,
      dialogOpenMs,
      firstReasonCode,
      source: "member",
      proposedActionId: null,
    });
    return parsed.success ? parsed.data : null;
  }
  if (fields.contextSchemaVersion !== "2") return null;
  const parsed = candidateDecisionContextSchema.safeParse({
    schemaVersion: 2,
    band: fields.contextBand,
    review: fields.contextReview,
    tier: fields.contextTier,
    score: fields.contextScore,
    company: fields.contextCompany === "" ? null : fields.contextCompany,
    view: fields.contextView,
    page: integer(fields.contextPage),
    pageSize: integer(fields.contextPageSize),
    ordinalOnPage: integer(fields.contextOrdinalOnPage),
    dwellMs,
    firstReasonCode,
    dialogOpenMs,
  });
  return parsed.success ? parsed.data : null;
}
