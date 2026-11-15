import {
  resolveSendingInboxDailyCap,
  type SendingInboxOrigin,
} from "./sending-inbox-origin.ts";
import {
  evaluateInboxWarmupGate,
  type InboxWarmupGateResult,
  type SendingPolicy,
  type InboxWarmupStatus,
} from "./inbox-warmup.ts";

/**
 * The Outreach tab is one route showing one of nine states. The state is
 * derived from persisted data here rather than chosen by a router, which is
 * what makes "every state renders by changing data only" a property of the
 * code instead of a promise about it.
 *
 * The launch gate set is deliberately larger than the warm-up gate. PRD
 * V1-OUT-4 is a hard block with no override, but it is not the only block: the
 * client-review pointer (V1-OUT-28) and an explicit publish (V1-OUT-16) are
 * independent preconditions owned by other slices, and `app.campaigns` will
 * reject a launch that satisfies only the warm-up gate. Reporting all of them
 * keeps the refusal honest.
 */

/**
 * A domain's lifecycle, in the order it moves through. The order is part of the
 * contract: a provider observation may move a domain forward through it and
 * never back, and `failed` and `retired` are left alone entirely.
 */
export const sendingDomainStatuses = Object.freeze([
  "requested",
  "provisioning",
  "warming",
  "ready",
  "failed",
  "retired",
] as const);

export type SendingDomainStatus = (typeof sendingDomainStatuses)[number];

const sendingDomainStatusSet: ReadonlySet<string> = new Set(
  sendingDomainStatuses,
);

export function isSendingDomainStatus(
  value: unknown,
): value is SendingDomainStatus {
  return typeof value === "string" && sendingDomainStatusSet.has(value);
}

/**
 * Why a domain order failed, as the provider adapter records it. The list is
 * closed on purpose: the card names a fix only for a code it knows, and a code
 * it does not know is handed to Provena rather than to the CPL.
 */
export const sendingFailureCodes = Object.freeze([
  "domain_unavailable",
  "domain_restricted",
  "domain_invalid",
  "mailbox_invalid",
  "payment_failed",
  "provider_not_configured",
  "provider_unavailable",
] as const);

export type SendingFailureCode = (typeof sendingFailureCodes)[number];

const sendingFailureCodeSet: ReadonlySet<string> = new Set(sendingFailureCodes);

export function isSendingFailureCode(
  value: unknown,
): value is SendingFailureCode {
  return typeof value === "string" && sendingFailureCodeSet.has(value);
}

/**
 * Who can act on a failed order. A CPL can fix a refused name by choosing
 * another; nobody on the client side can fix a payment or a missing provider
 * credential, so those go to Provena and the card offers no action.
 */
export type SendingFailureKind = "cpl_fixable" | "provena_ops";

const cplFixableFailures: ReadonlySet<SendingFailureCode> = new Set([
  "domain_unavailable",
  "domain_restricted",
  "domain_invalid",
  "mailbox_invalid",
]);

/**
 * An unrecorded or unrecognised code is Provena's to look at: telling a CPL to
 * fix something the card cannot name would send them chasing the wrong thing.
 */
export function classifySendingFailure(
  code: string | null,
): SendingFailureKind {
  if (isSendingFailureCode(code) && cplFixableFailures.has(code)) {
    return "cpl_fixable";
  }
  return "provena_ops";
}

/**
 * The infrastructure half of the tab's state: where the Role's domain and
 * mailboxes are before the campaign is consulted. The Company register shows
 * the same states from the same rows, which is why this is separable from the
 * campaign-aware derivation below.
 */
export type SendingDomainState =
  | "no_domain"
  | "no_inbox"
  | "order_failed"
  | "ordering"
  | "provisioning"
  | "ready"
  | "warming";

/**
 * The infrastructure states plus what the campaign row says about itself. A
 * launched campaign, one paused to edit and one stopped by its Role being
 * archived are three different things to a CPL, so they are three states here
 * rather than one "live".
 */
export type OutreachSetupState =
  SendingDomainState | "live" | "paused" | "published" | "stopped";

export const outreachSetupStates = Object.freeze([
  "no_domain",
  "ordering",
  "provisioning",
  "order_failed",
  "no_inbox",
  "warming",
  "ready",
  "published",
  "live",
  "paused",
  "stopped",
] as const satisfies readonly OutreachSetupState[]);

export type SendingInboxSnapshot = Readonly<{
  origin: SendingInboxOrigin;
  clientConnectionStatus: "connected" | "disconnecting" | "disconnected" | null;
  haltedAt: Date | null;
  email: string;
  healthScore: number | null;
  /**
   * The provider's own word for the mailbox's health, as the sync stored it;
   * `unknown` until the first sync. Carried for review beside the score; the
   * card renders the score and the report's age rather than the provider's
   * word.
   */
  healthStatus: string;
  identityStatus: "pending" | "verified" | "mismatch";
  /**
   * True once `app.messages` records mail sent from this mailbox. The person
   * it sends as is then a matter of record and cannot be corrected, because
   * nothing stores the name a sent message went out under.
   */
  hasSent: boolean;
  id: string;
  /** When the provider last reported on this mailbox; null before any sync. */
  lastHealthSyncAt: Date | null;
  localPart: string;
  /**
   * The cap the provider reports for this mailbox. Connected inboxes must
   * have a valid observed cap and never exceed it. Null until reported.
   */
  providerReportedDailyCap: number | null;
  retiredAt: Date | null;
  /** The person this mailbox is, and what they do. */
  firstName: string;
  lastName: string;
  title: string;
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
   * The mailbox's sending ceiling. Connected inboxes additionally honor the
   * provider's observed capacity; unknown provider capacity resolves to zero.
   */
  effectiveDailyCap: number;
  gate: InboxWarmupGateResult;
  inbox: SendingInboxSnapshot;
  /** True only when the warm-up gate passes and the inbox is usable. */
  sendable: boolean;
  unusableReason: InboxUnusableReason | null;
}>;

export type InboxUnusableReason =
  | "retired"
  | "halted"
  | "warmup_disabled"
  | "warmup_failed"
  | "warmup_paused"
  | "account_unavailable"
  | "provider_capacity_unknown";

export type CampaignLaunchGate =
  | "client_review"
  | "inbox_unusable"
  | "published_members"
  | "sending_inbox"
  | "sender_identity"
  | "sequence_version"
  | "warmup_health"
  | "warmup_health_unknown"
  | "warmup_not_started"
  | "warmup_time_floor";

export const campaignLaunchGates = Object.freeze([
  "sequence_version",
  "sending_inbox",
  "sender_identity",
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

export type OutreachMemberCounts = Readonly<{
  pending: number;
  eligible: number;
  linkedinOnly: number;
  blocked: number;
  enrolled: number;
  completed: number;
}>;

function isMemberCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** The protected summary's closed JSON shape; unknown or imprecise counts fail closed. */
export function parseOutreachMemberCounts(
  value: unknown,
): OutreachMemberCounts | null {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== 6 ||
    !Object.keys(value).every((key) =>
      [
        "pending",
        "eligible",
        "linkedinOnly",
        "blocked",
        "enrolled",
        "completed",
      ].includes(key),
    ) ||
    !("pending" in value) ||
    !isMemberCount(value.pending) ||
    !("eligible" in value) ||
    !isMemberCount(value.eligible) ||
    !("linkedinOnly" in value) ||
    !isMemberCount(value.linkedinOnly) ||
    !("blocked" in value) ||
    !isMemberCount(value.blocked) ||
    !("enrolled" in value) ||
    !isMemberCount(value.enrolled) ||
    !("completed" in value) ||
    !isMemberCount(value.completed)
  )
    return null;
  const counts = Object.freeze({
    pending: value.pending,
    eligible: value.eligible,
    linkedinOnly: value.linkedinOnly,
    blocked: value.blocked,
    enrolled: value.enrolled,
    completed: value.completed,
  });
  return Number.isSafeInteger(countOutreachMembers(counts)) ? counts : null;
}

export function countOutreachMembers(counts: OutreachMemberCounts): number {
  return (
    counts.pending +
    counts.eligible +
    counts.linkedinOnly +
    counts.blocked +
    counts.enrolled +
    counts.completed
  );
}

export type OutreachSetupInput = Readonly<{
  campaignStatus: "archived" | "draft" | "launched" | "paused" | "ready" | null;
  /** The Role's domain as stored, or null when it has none. */
  domainStatus: SendingDomainStatus | null;
  inboxes: readonly SendingInboxReadiness[];
  memberCounts: OutreachMemberCounts;
}>;

export type SendingDomainStateInput = Readonly<{
  anySendable: boolean;
  domainStatus: SendingDomainStatus | null;
  inboxCount: number;
}>;

function unusableReason(
  inbox: SendingInboxSnapshot,
  now: Date,
): InboxUnusableReason | null {
  if (inbox.retiredAt !== null || inbox.warmupStatus === "retired") {
    return "retired";
  }
  if (inbox.haltedAt !== null) return "halted";
  if (inbox.warmupStatus === "failed") return "warmup_failed";
  if (inbox.warmupStatus === "paused") return "warmup_paused";
  if (inbox.origin === "client_connected") {
    if (
      inbox.clientConnectionStatus !== "connected" ||
      inbox.slowRampEnabled ||
      inbox.healthStatus !== "healthy" ||
      inbox.warmupStatus !== "ready" ||
      inbox.lastHealthSyncAt === null ||
      !Number.isFinite(now.getTime()) ||
      !Number.isFinite(inbox.lastHealthSyncAt.getTime()) ||
      inbox.lastHealthSyncAt.getTime() < now.getTime() - 30 * 60_000 ||
      inbox.lastHealthSyncAt.getTime() > now.getTime() + 60_000
    ) {
      return "account_unavailable";
    }
    if (
      inbox.providerReportedDailyCap === null ||
      !Number.isInteger(inbox.providerReportedDailyCap) ||
      inbox.providerReportedDailyCap < 1 ||
      inbox.providerReportedDailyCap > 32_767
    ) {
      return "provider_capacity_unknown";
    }
    return null;
  }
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
  const gate: InboxWarmupGateResult =
    inbox.origin === "client_connected"
      ? Object.freeze({
          elapsedHours: null,
          healthScore: null,
          ready: true,
          safeToSendAt: null,
          unmet: Object.freeze([]),
        })
      : evaluateInboxWarmupGate(
          {
            healthScore: inbox.healthScore,
            warmupStartedAt: inbox.warmupStartedAt,
          },
          policy,
          now,
        );
  const reason = unusableReason(inbox, now);

  return Object.freeze({
    effectiveDailyCap:
      inbox.origin === "client_connected"
        ? Math.min(
            resolveSendingInboxDailyCap(inbox.origin, policy),
            inbox.providerReportedDailyCap !== null &&
              Number.isInteger(inbox.providerReportedDailyCap) &&
              inbox.providerReportedDailyCap > 0 &&
              inbox.providerReportedDailyCap <= 32_767
              ? inbox.providerReportedDailyCap
              : 0,
          )
        : resolveSendingInboxDailyCap(inbox.origin, policy),
    gate,
    inbox,
    sendable:
      gate.ready && reason === null && inbox.identityStatus === "verified",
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
 * Connected inboxes contribute their own smaller ceiling and valid provider
 * capacity; provisioned inboxes retain the stored policy ceiling.
 */
export function resolveRoleSendingCapacity(
  inboxes: readonly SendingInboxReadiness[],
  policy: SendingPolicy,
): number | null {
  const sendable = inboxes.filter((candidate) => candidate.sendable);
  if (sendable.length === 0) return null;
  return sendable.reduce(
    (total, candidate) =>
      total +
      Math.min(
        candidate.effectiveDailyCap,
        resolveSendingInboxDailyCap(candidate.inbox.origin, policy),
      ),
    0,
  );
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
 * The domain's stored status decides the states before warm-up, because until
 * the provider has accepted the order no mailbox carries a clock and the
 * inboxes cannot tell "ordered" from "provisioning" from "refused". Once the
 * domain is warming or ready the mailboxes are the truth: a domain the
 * provider calls ready with nothing sendable on it is still warming.
 */
export function deriveSendingDomainState(
  input: SendingDomainStateInput,
): SendingDomainState {
  switch (input.domainStatus) {
    // The loaders exclude retired domains, so this branch is only reachable
    // from a caller that read the row some other way; a retired domain is not
    // one the Role sends from, which is what "no domain" means.
    case null:
    case "retired":
      return "no_domain";
    case "requested":
      return "ordering";
    case "provisioning":
      return "provisioning";
    case "failed":
      return "order_failed";
    case "warming":
    case "ready":
      break;
  }
  // A domain with no mailbox should not be reachable: setup creates both in one
  // transaction. It is still a distinct state rather than folded into
  // "no_domain", because if it ever happens the two need different messages and
  // silently reporting a domain-less Role would hide the inconsistency.
  if (input.inboxCount === 0) return "no_inbox";
  return input.anySendable ? "ready" : "warming";
}

/**
 * PRD V1-SCR-10 states 1-5, plus the pre-warm-up states a provider order adds.
 * Ordering matters: a campaign that has been launched keeps its own state
 * whatever its inbox now reports, because pausing a warmed inbox must not make
 * a launched campaign look like it never launched.
 *
 * `paused` and `stopped` are separated from `live` for the same reason in the
 * other direction: a paused campaign sends nothing, and the archive trigger
 * `roles_archive_stops_campaign` archives the campaign of an archived Role, so
 * reporting either as live would claim sending that cannot be happening.
 */
export function deriveOutreachSetupState(
  input: OutreachSetupInput,
): OutreachSetupState {
  if (input.campaignStatus === "launched") return "live";
  if (input.campaignStatus === "paused") return "paused";
  if (input.campaignStatus === "archived") return "stopped";
  const connectedMailboxReady = input.inboxes.some(
    (candidate) =>
      candidate.inbox.origin === "client_connected" && candidate.sendable,
  );
  const domainState = connectedMailboxReady
    ? "ready"
    : deriveSendingDomainState({
        anySendable: input.inboxes.some((candidate) => candidate.sendable),
        domainStatus: input.domainStatus,
        inboxCount: input.inboxes.length,
      });
  if (domainState !== "ready") return domainState;
  return countOutreachMembers(input.memberCounts) > 0 ? "published" : "ready";
}

export type CampaignLaunchDecision =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; unmet: readonly CampaignLaunchGate[] }>;

export type CampaignLaunchInput = Readonly<{
  unusableRecipientNameCount: number;
  clientReviewedVersionId: string | null;
  currentVersionId: string | null;
  inbox: SendingInboxReadiness | null;
  memberCounts: OutreachMemberCounts;
  /**
   * Whether the current version holds the least that can be sent: two steps
   * with a body each and a subject on the first. It is loaded rather than
   * derived here because the same answer has to come from
   * `private.campaign_sequence_is_sendable`, which is what
   * `private.launch_campaign` reads. A version pointer that resolves is not
   * the same fact and was never a safe stand-in for it.
   */
  sequenceIsSendable: boolean;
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

  if (!input.sequenceIsSendable) unmet.push("sequence_version");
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
    if (input.inbox.inbox.identityStatus !== "verified") {
      unmet.push("sender_identity");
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
  const memberCounts = parseOutreachMemberCounts(input.memberCounts);
  if (
    memberCounts === null ||
    memberCounts.eligible === 0 ||
    input.unusableRecipientNameCount !== 0
  )
    unmet.push("published_members");

  return unmet.length === 0
    ? Object.freeze({ ok: true })
    : Object.freeze({ ok: false, unmet: Object.freeze(unmet) });
}
