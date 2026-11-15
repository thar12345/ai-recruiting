import {
  candidateReviewStandardReasonCodes,
  type CandidateReviewStandardReasonCode,
} from "./candidate-review-reason.ts";
import type { SourcingBriefItemKey } from "./sourcing-brief.ts";

/**
 * PRO-588. Where a rejection reason points in the search brief. The code only
 * says which brief item a reason is about and which way it leans; it never
 * decides how far to move an answer. The agent decides that, the brief schema
 * validates it, and the Member's confirmation is the gate, so no threshold
 * lives here.
 */

/** The rejection reasons a Member can give besides a standard code. */
export type SourcingRejectionReasonKey =
  | CandidateReviewStandardReasonCode
  | "role_brain_anti_pattern"
  | "custom";

export type SourcingRejectionReasonBriefHint = Readonly<{
  /** The way the item's answer should move when the reason repeats, if it has one. */
  direction: "higher" | "lower" | null;
  item: SourcingBriefItemKey;
}>;

export const sourcingRejectionReasonBriefHints: Readonly<
  Record<SourcingRejectionReasonKey, SourcingRejectionReasonBriefHint | null>
> = Object.freeze({
  already_done_exact_role: Object.freeze({
    direction: null,
    item: "must_haves",
  }),
  custom: null,
  role_brain_anti_pattern: Object.freeze({
    direction: null,
    item: "must_haves",
  }),
  tenure_too_long: Object.freeze({ direction: null, item: "must_haves" }),
  too_junior: Object.freeze({ direction: "higher", item: "seniority" }),
  too_senior: Object.freeze({ direction: "lower", item: "seniority" }),
  wrong_industry: Object.freeze({
    direction: null,
    item: "target_companies",
  }),
});

export function isSourcingRejectionStandardReason(
  value: string,
): value is CandidateReviewStandardReasonCode {
  return (candidateReviewStandardReasonCodes as readonly string[]).includes(
    value,
  );
}
