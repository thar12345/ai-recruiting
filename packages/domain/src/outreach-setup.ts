import {
  evaluateInboxWarmupGate,
  type InboxWarmupGateResult,
  type SendingPolicy,
  type InboxWarmupStatus,
} from "./inbox-warmup.ts";

/**
 * The Outreach tab is one route showing one of five states. The state is
 * derived from persisted data here rather than chosen by a router, which is
 * what makes "all five render by changing data only" a property of the code
 * instead of a promise about it.
 *
 * The launch gate set is deliberately larger than the warm-up gate. PRD
 * V1-OUT-4 is a hard block with no override, but it is not the only block: the
 * client-review pointer (V1-OUT-28) and an explicit publish (V1-OUT-16) are
 * independent preconditions owned by other slices, and `app.campaigns` will
 * reject a launch that satisfies only the warm-up gate. Reporting all of them
 * keeps the refusal honest.
 */

export type OutreachSetupState =
  "live" | "no_domain" | "no_inbox" | "published" | "ready" | "warming";

export const outreachSetupStates = Object.freeze([
  "no_domain",
  "no_inbox",
  "warming",
  "ready",
  "published",
  "live",
] as const satisfies readonly OutreachSetupState[]);

export type SendingInboxSnapshot = Readonly<{
  email: string;
  healthScore: number | null;
  id: string;
  localPart: string;
  retiredAt: Date | null;
  /** The person this mailbox is. */
  firstName: string;
  lastName: string;
  signatureText: string;
  slowRampEnabled: boolean;
  warmupEnabled: boolean;
  /**
   * The sample behind `healthScore`: warm-up emails the provider reports as
   * sent and as landing in the inbox over the score's window. Informational,
   * so the health floor can be reviewed against real counts; never a gate
   * operand. Null until the provider has reported them.
   */
  warmupInboxCount: number | null;
  warmupSentCount: number | null;
  warmupStartedAt: Date | null;
  warmupStatus: InboxWarmupStatus;
}>;

export type SendingInboxReadiness = Readonly<{
  /**
   * What Provena will send from this mailbox a day. The same for every mailbox,
   * and true whether or not it can send yet: a warming mailbox is ramping
   * toward this number rather than lacking one.
   */
  effectiveDailyCap: number;
  gate: InboxWarmupGateResult;
  inbox: SendingInboxSnapshot;
  /** True only when the warm-up gate passes and the inbox is usable. */
  sendable: boolean;
  unusableReason: InboxUnusableReason | null;
}>;

export type InboxUnusableReason =
  "retired" | "warmup_disabled" | "warmup_failed" | "warmup_paused";

export type CampaignLaunchGate =
  | "client_review"
  | "inbox_unusable"
  | "published_members"
  | "sending_inbox"
  | "sequence_version"
  | "warmup_health"
  | "warmup_health_unknown"
  | "warmup_not_started"
  | "warmup_time_floor";

export const campaignLaunchGates = Object.freeze([
  "sequence_version",
  "sending_inbox",
  "warmup_not_started",
  "warmup_time_floor",
  "warmup_health_unknown",
  "warmup_health",
  "inbox_unusable",
  "client_review",
  "published_members",
] as const satisfies readonly CampaignLaunchGate[]);

const launchGateSet: ReadonlySet<string> = new Set(campaignLaunchGates);

export function isCampaignLaunchGate(
  value: unknown,
): value is CampaignLaunchGate {
  return typeof value === "string" && launchGateSet.has(value);
}

export type OutreachSetupInput = Readonly<{
  campaignStatus: "archived" | "draft" | "launched" | "paused" | "ready" | null;
  hasSendingDomain: boolean;
  inboxes: readonly SendingInboxReadiness[];
  publishedMemberCount: number;
}>;

function unusableReason(
  inbox: SendingInboxSnapshot,
): InboxUnusableReason | null {
  if (inbox.retiredAt !== null || inbox.warmupStatus === "retired") {
    return "retired";
  }
  if (inbox.warmupStatus === "failed") return "warmup_failed";
  if (inbox.warmupStatus === "paused") return "warmup_paused";
  // PRD V1-OUT-5: warm-up stays on permanently, so an inbox with it switched
  // off is not one V1 sends from.
  if (!inbox.warmupEnabled) return "warmup_disabled";
  return null;
}

export function evaluateSendingInbox(
  inbox: SendingInboxSnapshot,
  policy: SendingPolicy,
  now: Date,
): SendingInboxReadiness {
  const gate = evaluateInboxWarmupGate(
    { healthScore: inbox.healthScore, warmupStartedAt: inbox.warmupStartedAt },
    policy,
    now,
  );
  const reason = unusableReason(inbox);

  return Object.freeze({
    // Provena's figure, not the provider's. Every mailbox may send the same
    // number, so this is the policy value rather than anything read off the
    // row.
    effectiveDailyCap: policy.inboxDailySendCap,
    gate,
    inbox,
    sendable: gate.ready && reason === null,
    unusableReason: reason,
  });
}

/**
 * The inbox a campaign sends from, or the best candidate when no campaign
 * version has picked one yet. The wireframe orders inboxes so the primary
 * function name leads; readiness breaks the tie so the card reports the state
 * the CPL is waiting on.
 */
/**
 * A Role's sending capacity: Provena's per-mailbox figure times the mailboxes
 * that can actually send today. Three warm mailboxes at fifteen a day is
 * forty-five.
 *
 * Only sendable mailboxes count. One still warming has a cap on paper and
 * cannot send today, so including it would promise throughput the gate refuses
 * to deliver. A Role with nothing sendable has no capacity rather than a
 * capacity of zero-by-default, which is why this is null rather than 0.
 *
 * The provider's own reported cap is deliberately not consulted. Provena owns
 * this number; the provider's figure is carried for display so a disagreement
 * is visible rather than silently resolved.
 */
export function resolveRoleSendingCapacity(
  inboxes: readonly SendingInboxReadiness[],
  policy: SendingPolicy,
): number | null {
  const sendable = inboxes.filter((candidate) => candidate.sendable).length;
  if (sendable === 0) return null;
  return policy.inboxDailySendCap * sendable;
}

/**
 * The mailbox to show as the Role's primary: the first that can send, or the
 * first there is.
 *
 * The campaign version no longer names one. A Role sends across all its
 * mailboxes, so a stored pointer could only ever be a stale subset of the
 * answer, and every mailbox on the Role's domain belongs to the Role by
 * construction.
 */
export function selectCampaignInbox(
  inboxes: readonly SendingInboxReadiness[],
): SendingInboxReadiness | null {
  return inboxes.find((candidate) => candidate.sendable) ?? inboxes[0] ?? null;
}

/**
 * PRD V1-SCR-10 states 1-5. Ordering matters: a launched campaign is live
 * whatever its inbox now reports, because pausing a warmed inbox must not make
 * a live campaign look like it never launched.
 */
export function deriveOutreachSetupState(
  input: OutreachSetupInput,
): OutreachSetupState {
  if (
    input.campaignStatus === "launched" ||
    input.campaignStatus === "paused"
  ) {
    return "live";
  }
  if (!input.hasSendingDomain) return "no_domain";
  // A domain with no mailbox should not be reachable: setup creates both in one
  // transaction. It is still a distinct state rather than folded into
  // "no_domain", because if it ever happens the two need different messages and
  // silently reporting a domain-less Role would hide the inconsistency.
  if (input.inboxes.length === 0) return "no_inbox";
  if (!input.inboxes.some((candidate) => candidate.sendable)) return "warming";
  return input.publishedMemberCount > 0 ? "published" : "ready";
}

export type CampaignLaunchDecision =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; unmet: readonly CampaignLaunchGate[] }>;

export type CampaignLaunchInput = Readonly<{
  clientReviewedVersionId: string | null;
  currentVersionId: string | null;
  inbox: SendingInboxReadiness | null;
  publishedMemberCount: number;
}>;

/**
 * Decide, before spending a round trip, whether a launch can succeed. The
 * database re-evaluates every one of these in `private.launch_campaign`, so a
 * caller that reaches PostgreSQL directly is refused identically; this exists
 * to name the unmet gates on the screen, not to be trusted as the enforcement.
 */
export function evaluateCampaignLaunch(
  input: CampaignLaunchInput,
): CampaignLaunchDecision {
  const unmet: CampaignLaunchGate[] = [];

  if (input.currentVersionId === null) unmet.push("sequence_version");
  if (input.inbox === null) {
    unmet.push("sending_inbox");
  } else {
    for (const failure of input.inbox.gate.unmet) {
      switch (failure.code) {
        case "inbox_warmup_not_started":
          unmet.push("warmup_not_started");
          break;
        case "inbox_warmup_time_floor_unmet":
          unmet.push("warmup_time_floor");
          break;
        case "inbox_warmup_health_unknown":
          unmet.push("warmup_health_unknown");
          break;
        case "inbox_warmup_health_below_threshold":
          unmet.push("warmup_health");
          break;
      }
    }
    if (input.inbox.unusableReason !== null) {
      unmet.push("inbox_unusable");
    }
  }

  // PRD V1-OUT-28: the gate is met only when a version exists and it is the
  // one that was reviewed. A campaign with no version has reviewed nothing, so
  // reporting the gate as met there would be a false green.
  if (
    input.currentVersionId === null ||
    input.clientReviewedVersionId !== input.currentVersionId
  ) {
    unmet.push("client_review");
  }
  if (input.publishedMemberCount <= 0) unmet.push("published_members");

  return unmet.length === 0
    ? Object.freeze({ ok: true })
    : Object.freeze({ ok: false, unmet: Object.freeze(unmet) });
}
