import {
  evaluateInboxWarmupGate,
  type InboxWarmupGateResult,
  type InboxWarmupPolicy,
  type InboxWarmupStatus,
} from "./inbox-warmup.ts";
import {
  resolveInboxDailyCap,
  type InboxCapConfiguration,
} from "./inbox-daily-cap.ts";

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
  /** The Role holding this inbox, or null when it is a warm spare. */
  assignedRoleId: string | null;
  dailyCap: number | null;
  dailyCapCeiling: number | null;
  email: string;
  healthScore: number | null;
  id: string;
  localPart: string;
  providerAccountType: string | null;
  retiredAt: Date | null;
  slowRampEnabled: boolean;
  warmupEnabled: boolean;
  warmupStartedAt: Date | null;
  warmupStatus: InboxWarmupStatus;
}>;

export type SendingInboxReadiness = Readonly<{
  /** The effective cap, or null when no account type has been recorded. */
  effectiveDailyCap: number | null;
  gate: InboxWarmupGateResult;
  inbox: SendingInboxSnapshot;
  /** True only when the warm-up gate passes and the inbox is usable. */
  sendable: boolean;
  unusableReason: InboxUnusableReason | null;
}>;

export type InboxUnusableReason =
  | "account_type_unknown"
  | "retired"
  | "warmup_disabled"
  | "warmup_failed"
  | "warmup_paused";

export type CampaignLaunchGate =
  | "campaign_cap_override"
  | "client_review"
  | "inbox_account_type"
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
  "inbox_account_type",
  "campaign_cap_override",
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
  if (inbox.dailyCapCeiling === null) return "account_type_unknown";
  return null;
}

export function evaluateSendingInbox(
  inbox: SendingInboxSnapshot,
  policy: InboxWarmupPolicy,
  now: Date,
): SendingInboxReadiness {
  const gate = evaluateInboxWarmupGate(
    { healthScore: inbox.healthScore, warmupStartedAt: inbox.warmupStartedAt },
    policy,
    now,
  );
  const configuration: InboxCapConfiguration = {
    ceiling: inbox.dailyCapCeiling,
    configured: inbox.dailyCap,
  };
  const cap = resolveInboxDailyCap(configuration);
  const reason = unusableReason(inbox);

  return Object.freeze({
    effectiveDailyCap: cap.ok ? cap.value : null,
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
 * The inboxes a Role holds. An inbox held by nobody is a warm spare and belongs
 * to no Role's capacity until it is claimed; one held by another Role is not
 * available at all, because its daily cap is already spoken for.
 */
export function selectRoleInboxes(
  inboxes: readonly SendingInboxReadiness[],
  roleId: string,
): readonly SendingInboxReadiness[] {
  return Object.freeze(
    inboxes.filter((candidate) => candidate.inbox.assignedRoleId === roleId),
  );
}

/**
 * A Role's sending capacity is the sum of the caps of the inboxes it holds.
 *
 * Only sendable inboxes count. An inbox still warming has a cap on paper and
 * cannot send today, so including it would promise throughput the gate refuses
 * to deliver. A Role holding nothing sendable has no capacity rather than a
 * capacity of zero-by-default, which is why this is null rather than 0.
 */
export function resolveRoleSendingCapacity(
  inboxes: readonly SendingInboxReadiness[],
): number | null {
  const sendable = inboxes.filter(
    (candidate) => candidate.sendable && candidate.effectiveDailyCap !== null,
  );
  if (sendable.length === 0) return null;
  return sendable.reduce(
    (total, candidate) => total + (candidate.effectiveDailyCap ?? 0),
    0,
  );
}

/**
 * The campaign's own inbox: the one its version names, provided that inbox is
 * still held by this Role.
 *
 * The previous fallback took the first sendable inbox on the domain, which
 * could hand over one another Role holds. A Role with nothing of its own has no
 * inbox rather than somebody else's.
 */
export function selectCampaignInbox(
  inboxes: readonly SendingInboxReadiness[],
  campaignInboxId: string | null,
  roleId: string | null,
): SendingInboxReadiness | null {
  const held = roleId === null ? inboxes : selectRoleInboxes(inboxes, roleId);
  if (campaignInboxId !== null) {
    const chosen = held.find(
      (candidate) => candidate.inbox.id === campaignInboxId,
    );
    if (chosen !== undefined) return chosen;
  }
  return held.find((candidate) => candidate.sendable) ?? held[0] ?? null;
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
  // The Company has a domain and this Role holds nothing on it. That is not
  // "no domain": the domain is warmed and sending for another Role, and what
  // this Role needs is an inbox of its own - a spare it can claim, or another
  // mailbox ordered from the provider. Different message, different action.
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
  /** The version's requested cap, which may not exceed the inbox's. */
  dailyCapOverride: number | null;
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
    if (
      input.inbox.unusableReason !== null &&
      input.inbox.unusableReason !== "account_type_unknown"
    ) {
      unmet.push("inbox_unusable");
    }
    if (input.inbox.effectiveDailyCap === null) {
      unmet.push("inbox_account_type");
    } else if (
      input.dailyCapOverride !== null &&
      input.dailyCapOverride > input.inbox.effectiveDailyCap
    ) {
      // PRD V1-OUT-5: a version asking for more than the inbox allows is
      // refused rather than quietly clamped, so the disagreement about how much
      // this inbox may send is visible instead of silently resolved.
      unmet.push("campaign_cap_override");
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
