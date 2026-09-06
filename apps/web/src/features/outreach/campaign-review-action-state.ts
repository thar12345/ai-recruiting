/**
 * What ticking, pausing and resuming tell the CPL who did it.
 *
 * It sits apart from `campaign-review-actions.ts` for the reason
 * `sending-action-state.ts` and `sequence-action-state.ts` do: the card and the
 * editor import the union without dragging that module's `server-only` imports
 * into the browser bundle.
 */

export type CampaignReviewErrorCode =
  /** The campaign is archived, so there is nothing left to attest. */
  | "campaign-archived"
  /**
   * Launched or paused. Not a policy the command chose:
   * `campaigns_launch_requires_client_review_check` would reject a review
   * pointer that stopped naming the launched version.
   */
  | "campaign-live"
  | "client-review-required"
  | "conflict"
  | "invalid-request"
  | "not-found"
  | "not-launched"
  | "not-paused"
  | "sequence-not-sendable"
  | "unavailable";

export type CampaignReviewSuccessCode =
  "paused" | "resumed" | "reviewed" | "withdrawn";

export type CampaignReviewMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: CampaignReviewErrorCode; status: "error" }>
  | Readonly<{ code: CampaignReviewSuccessCode; status: "success" }>;

export const idleCampaignReviewState = Object.freeze({
  status: "idle",
} as const satisfies CampaignReviewMutationState);
