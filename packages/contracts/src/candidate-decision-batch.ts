import {
  candidateReviewApprovalReasonCodes,
  candidateReviewStandardReasonCodes,
} from "@provena/domain";
import { z } from "zod";

/**
 * PRO-589. A batch of candidate decisions the agent proposes and the Member
 * confirms once. These are the parts the tool, its executor and the card share:
 * how many people one batch can name, which catalogue reasons a batch can carry
 * and what a confirmed batch writes down per person.
 */

/** A pack holds 50 candidates a band and one confirmation decides them in
 * order inside its 60 second lease, so a larger selection is refused. */
export const candidateDecisionBatchMaximumItems = 50;

export const candidateDecisionBatchDecisions = ["approve", "reject"] as const;
export type CandidateDecisionBatchDecision =
  (typeof candidateDecisionBatchDecisions)[number];

/** The rejection standards, and the approval tags a note is not required for:
 * a batch has no note, so `other` is never offered. */
export const candidateDecisionBatchRejectionCodes =
  candidateReviewStandardReasonCodes;
export const candidateDecisionBatchApprovalCodes =
  candidateReviewApprovalReasonCodes.filter(
    (code): code is Exclude<typeof code, "other"> => code !== "other",
  );

export const candidateDecisionBatchReasonCodes = [
  ...candidateDecisionBatchRejectionCodes,
  ...candidateDecisionBatchApprovalCodes,
] as const;
export const candidateDecisionBatchReasonCodeSchema = z.enum(
  candidateDecisionBatchReasonCodes,
);

export type CandidateDecisionBatchReasonCode = z.infer<
  typeof candidateDecisionBatchReasonCodeSchema
>;

/** What became of one person of a confirmed batch. */
export const candidateDecisionBatchOutcomes = [
  "decided",
  "changed",
  "suppressed",
  "superseded",
  "blocked",
  "failed",
] as const;
export type CandidateDecisionBatchOutcome =
  (typeof candidateDecisionBatchOutcomes)[number];

/**
 * What a confirmed batch writes down: ids and tokens only, a person's outcome
 * under the key the proposal gave them. It is the proposal's `result_json`, so
 * it stays far under the 8 KiB the settle door allows.
 */
export const candidateDecisionBatchResultSchema = z.strictObject({
  counts: z.strictObject({
    blocked: z.int().min(0).max(candidateDecisionBatchMaximumItems),
    changed: z.int().min(0).max(candidateDecisionBatchMaximumItems),
    decided: z.int().min(0).max(candidateDecisionBatchMaximumItems),
    failed: z.int().min(0).max(candidateDecisionBatchMaximumItems),
    suppressed: z.int().min(0).max(candidateDecisionBatchMaximumItems),
    superseded: z.int().min(0).max(candidateDecisionBatchMaximumItems),
  }),
  decision: z.enum(candidateDecisionBatchDecisions),
  items: z
    .array(
      z.strictObject({
        key: z.string().regex(/^[a-z0-9_-]{1,64}$/u),
        outcome: z.enum(candidateDecisionBatchOutcomes),
      }),
    )
    .min(1)
    .max(candidateDecisionBatchMaximumItems),
});
export type CandidateDecisionBatchResult = z.infer<
  typeof candidateDecisionBatchResultSchema
>;
