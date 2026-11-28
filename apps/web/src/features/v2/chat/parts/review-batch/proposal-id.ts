import type { SampleRoleId } from "@/features/v2/sample-data/shared";

export type ReviewBatchDecision = "approve" | "reject";

/**
 * The id of the proposal for deciding on a set of candidates, such as
 * `review-batch.approve-fe-tom-aiko`. Pass the ids in payload order so the same
 * set gives the same id whatever order they were ticked in.
 */
export function reviewBatchProposalId(
  roleId: SampleRoleId,
  decision: ReviewBatchDecision,
  candidateIds: readonly string[],
): string {
  return `review-batch.${decision}-${roleId}-${candidateIds.join("-")}`;
}
