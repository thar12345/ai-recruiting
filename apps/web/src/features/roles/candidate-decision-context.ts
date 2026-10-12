import {
  candidateDecisionContextSchema,
  candidateDecisionDwellMaximumMs,
  type CandidateDecisionContext,
} from "@provena/contracts";
import { z } from "zod";

import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";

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
 */
export const candidateDecisionContextFieldNames = [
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
  return {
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

/** The context to store, or null when any field is outside its vocabulary. */
export function toCandidateDecisionContext(
  fields: CandidateDecisionContextFields,
  nowMs: number,
): CandidateDecisionContext | null {
  const shownAt = clientClock(fields.contextShownAt);
  const dialogOpenedAt = clientClock(fields.contextDialogOpenedAt);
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
    dwellMs: boundCandidateDecisionDwellMs(shownAt, nowMs),
    firstReasonCode:
      fields.contextFirstReasonCode === ""
        ? null
        : fields.contextFirstReasonCode,
    dialogOpenMs: boundCandidateDecisionDwellMs(dialogOpenedAt, nowMs),
  });
  return parsed.success ? parsed.data : null;
}
