import {
  candidateDecisionContextSchema,
  candidateDecisionDwellMaximumMs,
  type CandidateDecisionContext,
} from "@provena/contracts";
import { z } from "zod";

import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";

/**
 * PRO-344. The hidden form fields that carry where a row sat from the results
 * screen to the Approve and Reject Server Actions. This list is the one place
 * that names them: the controls render them, the actions accept exactly them,
 * and everything else about a context is derived on the server.
 *
 * Every value is a string, as form data is. `contextShownAt` is the client's
 * clock when the row appeared: untrusted telemetry that only ever becomes a
 * bounded dwell time, never a stored timestamp.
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
  })
  .strict();

export type CandidateDecisionContextFields = z.infer<
  typeof candidateDecisionContextFieldsSchema
>;

/** The fields a row renders, which are all but `contextShownAt`: that one is
 * read from the browser's clock when the form is submitted. An empty
 * `contextCompany` means no company filter. */
export type CandidateDecisionPresentationFields = Omit<
  CandidateDecisionContextFields,
  "contextShownAt"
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

/** Milliseconds from the client's `shownAt` to the server's clock, or null
 * when that reading cannot be a dwell: missing, in the future, or more than a
 * day old. */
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

/** The context to store, or null when any field is outside its vocabulary. */
export function toCandidateDecisionContext(
  fields: CandidateDecisionContextFields,
  nowMs: number,
): CandidateDecisionContext | null {
  const shownAt =
    fields.contextShownAt === "" ? null : integer(fields.contextShownAt);
  const parsed = candidateDecisionContextSchema.safeParse({
    schemaVersion: 1,
    band: fields.contextBand,
    review: fields.contextReview,
    tier: fields.contextTier,
    score: fields.contextScore,
    company: fields.contextCompany === "" ? null : fields.contextCompany,
    view: fields.contextView,
    page: integer(fields.contextPage),
    pageSize: integer(fields.contextPageSize),
    ordinalOnPage: integer(fields.contextOrdinalOnPage),
    dwellMs: boundCandidateDecisionDwellMs(
      Number.isNaN(shownAt) ? null : shownAt,
      nowMs,
    ),
  });
  return parsed.success ? parsed.data : null;
}
