import type { CampaignMemberSummaryCounts } from "./campaign-membership.ts";

const tokenPattern = /^[0-9a-f]{64}$/u;

/** A rendered token names exactly the unacknowledged bounces one read saw. */
export function isCampaignBounceAcknowledgementToken(
  value: unknown,
): value is string {
  return typeof value === "string" && tokenPattern.test(value);
}

export type CampaignBounceAcknowledgementState =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{
      kind: "available";
      acknowledgedCount: number;
      unacknowledgedCount: number;
      /** Present exactly when an unacknowledged bounce exists. */
      token: string | null;
    }>;

export type CampaignMembersAttention = Readonly<{
  attention: boolean;
  /** Non-null only when acknowledging the bounces would clear the tag. */
  acknowledgeToken: string | null;
}>;

function count(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Bounces are the only acknowledgeable reason. Failed and blocked members keep
 * the tag without a control, and a bounce whose acknowledgement cannot be read
 * or reconciled with the bounced count keeps the tag rather than hiding it.
 */
export function projectCampaignMembersAttention(
  input: Readonly<{
    counts: Pick<CampaignMemberSummaryCounts, "failed" | "blocked" | "bounced">;
    bounces: CampaignBounceAcknowledgementState;
    roleArchived: boolean;
  }>,
): CampaignMembersAttention {
  const { failed, blocked, bounced } = input.counts;
  const needsAction = failed > 0 || blocked > 0;
  if (bounced <= 0) return { attention: needsAction, acknowledgeToken: null };
  const state = input.bounces;
  const known =
    state.kind === "available" &&
    count(state.acknowledgedCount) &&
    count(state.unacknowledgedCount) &&
    state.acknowledgedCount + state.unacknowledgedCount === bounced &&
    (state.unacknowledgedCount > 0
      ? isCampaignBounceAcknowledgementToken(state.token)
      : state.token === null);
  if (!known || state.kind !== "available")
    return { attention: true, acknowledgeToken: null };
  if (state.unacknowledgedCount === 0)
    return { attention: needsAction, acknowledgeToken: null };
  return {
    attention: true,
    acknowledgeToken: needsAction || input.roleArchived ? null : state.token,
  };
}
