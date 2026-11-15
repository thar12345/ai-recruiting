import type { RoleOutreachSetup } from "@provena/application";
import type {
  SendingInboxReadiness,
  SendingInboxOrigin,
} from "@provena/domain";
import {
  classifySendingFailure,
  isSendingFailureCode,
  projectSafeToSendAt,
  warmupTimeProgress,
  type CampaignLaunchGate,
  type InboxUnusableReason,
  type InboxWarmupStatus,
  type OutreachSetupState,
  type OutreachMemberCounts,
  type SendingDomainStatus,
  type SendingFailureCode,
  type SendingFailureKind,
} from "@provena/domain";

/**
 * The serialisable shape the Outreach tab renders. Everything the four cards
 * need is decided on the server; the client component chooses copy and layout
 * from it and never re-derives a gate.
 *
 * Two things are deliberate. Dates cross as ISO strings and the campaign lock
 * version as a decimal string, because a Server Component cannot hand a bigint
 * to a Client Component. And the whole state machine arrives as one `state`
 * field, so the tab renders every state by changing data rather than by
 * routing somewhere else.
 */

export type OutreachInboxGateCode =
  "health_below_threshold" | "health_unknown" | "not_started" | "time_floor";

/**
 * How old a provider report may be before the card says when it was taken.
 * The sync runs on a fifteen-minute cadence, so two missed intervals is the
 * point at which a score stops describing the present.
 */
export const healthSyncStaleAfterMs = 30 * 60_000;

export type OutreachInboxView = Readonly<{
  origin: SendingInboxOrigin;
  /** "First Last": the From name the provider composes from the two names. */
  sendsAs: string;
  /** The two parts the provider stores, so a correction can edit each one. */
  firstName: string;
  lastName: string;
  /** What the sender does, which the composed closing puts beside the Company. */
  title: string;
  effectiveDailyCap: number;
  elapsedHours: number | null;
  email: string;
  /**
   * True once mail has gone out from this mailbox. The person it sends as is
   * then a matter of record, so the card offers no correction and says why.
   */
  hasSent: boolean;
  identityStatus: "pending" | "verified" | "mismatch";
  healthScore: number | null;
  /** True when the last provider report is older than the staleness window. */
  healthSyncStale: boolean;
  id: string;
  isCampaignInbox: boolean;
  lastHealthSyncAt: string | null;
  localPart: string;
  /** The provider's own cap, shown beside Provena's when the two differ. */
  providerReportedDailyCap: number | null;
  safeToSendAt: string | null;
  sendable: boolean;
  slowRampEnabled: boolean;
  /** 0 to 1 through the time floor, or null before warm-up starts. */
  timeProgress: number | null;
  unmet: readonly OutreachInboxGateCode[];
  unusableReason: InboxUnusableReason | null;
  warmupStatus: InboxWarmupStatus;
}>;

export function connectedInboxReadinessKey(inbox: OutreachInboxView) {
  if (inbox.sendable) return "connectedInbox.readyDescription";
  switch (inbox.unusableReason) {
    case "account_unavailable":
    case "warmup_disabled":
      return "connectedInbox.unavailable";
    case "provider_capacity_unknown":
      return "connectedInbox.capacityUnknown";
    case "halted":
    case "warmup_paused":
      return "connectedInbox.paused";
    case "retired":
      return "connectedInbox.retired";
    case "warmup_failed":
      return "connectedInbox.failed";
    case null:
      return inbox.identityStatus === "mismatch"
        ? "inbox.gates.identityMismatch"
        : "inbox.gates.identityPending";
  }
}

/**
 * A failed order, already split by who can act. `unknown` covers a failure
 * whose code the loader did not carry or the card does not recognise; both are
 * Provena's to look at.
 */
export type OutreachDomainFailure = Readonly<{
  code: SendingFailureCode | "unknown";
  kind: SendingFailureKind;
}>;

export type OutreachDomainView = Readonly<{
  failure: OutreachDomainFailure | null;
  failureCode: string | null;
  forwardingDomain: string | null;
  name: string;
  orderedAt: string | null;
  provisioningStartedAt: string | null;
  status: SendingDomainStatus;
}>;

export type OutreachAttentionReason =
  OutreachDomainFailure["code"] | "no_inbox";

/**
 * The one line the collapsed card reads: the next fact a CPL acts on, decided
 * here so the card and the register cannot phrase the same state differently.
 */
export type OutreachSummaryLine =
  | Readonly<{ kind: "ordering" }>
  | Readonly<{ kind: "provisioning" }>
  | Readonly<{ firstReadyAt: string | null; kind: "warming" }>
  | Readonly<{ capacity: number; kind: "ready"; mailboxCount: number }>
  | Readonly<{ kind: "paused" }>
  | Readonly<{ kind: "stopped" }>
  | Readonly<{ kind: "needs_attention"; reason: OutreachAttentionReason }>;

export type OutreachSendingView = Readonly<{
  campaignId: string | null;
  campaignInboxId: string | null;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  campaignLockVersion: string | null;
  companyName: string;
  companyPrimaryDomain: string | null;
  domain: OutreachDomainView | null;
  /**
   * When the view was projected. Relative times on the card are formatted
   * against this rather than the client's clock, so the server render and the
   * hydrated render agree.
   */
  generatedAt: string;
  hiringManagerName: string | null;
  inboxes: readonly OutreachInboxView[];
  launchGates: readonly CampaignLaunchGate[];
  minimumHealthScore: number;
  minimumWarmupHours: number;
  proposedDomainName: string | null;
  proposedInboxLocalParts: readonly string[];
  proposedFirstName: string;
  proposedLastName: string;
  memberCounts: OutreachMemberCounts;
  unusableRecipientNameCount: number;
  roleId: string;
  /**
   * The sum of the caps of the sendable inboxes this Role holds, or null when
   * it holds none that can send. Throughput is how many mailboxes a Role has,
   * so the card must show the total rather than one inbox's ceiling.
   */
  sendingCapacity: number | null;
  state: OutreachSetupState;
  /** Null only while the Role has no domain and the card offers setup. */
  summaryLine: OutreachSummaryLine | null;
}>;

export type OutreachSendingData =
  | Readonly<{ status: "ready"; view: OutreachSendingView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * PRD V1-OUT-1: one function-named inbox by default, with "+ Add another" for a
 * client running more than one Role at a time. The second name is only a
 * suggestion the CPL may remove.
 */
export const defaultProposedInboxLocalParts = Object.freeze([
  "recruiting",
] as const);

export const additionalProposedInboxLocalParts = Object.freeze([
  "talent",
  "careers",
  "hiring",
  "jobs",
  "people",
  "team",
] as const);

function toIsoString(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function gateCodes(
  setup: RoleOutreachSetup,
  inboxId: string,
): readonly OutreachInboxGateCode[] {
  const readiness = setup.inboxes.find(
    (candidate) => candidate.inbox.id === inboxId,
  );
  if (readiness === undefined) return Object.freeze([]);

  return Object.freeze(
    readiness.gate.unmet.map((failure): OutreachInboxGateCode => {
      switch (failure.code) {
        case "inbox_warmup_not_started":
          return "not_started";
        case "inbox_warmup_time_floor_unmet":
          return "time_floor";
        case "inbox_warmup_health_unknown":
          return "health_unknown";
        case "inbox_warmup_health_below_threshold":
          return "health_below_threshold";
      }
    }),
  );
}

function toInboxView(
  setup: RoleOutreachSetup,
  readiness: SendingInboxReadiness,
  campaignInboxId: string | null,
  now: Date,
): OutreachInboxView {
  const lastHealthSyncAt = readiness.inbox.lastHealthSyncAt;
  return Object.freeze({
    origin: readiness.inbox.origin,
    sendsAs: `${readiness.inbox.firstName} ${readiness.inbox.lastName}`,
    firstName: readiness.inbox.firstName,
    lastName: readiness.inbox.lastName,
    title: readiness.inbox.title,
    effectiveDailyCap: readiness.effectiveDailyCap,
    elapsedHours: readiness.gate.elapsedHours,
    email: readiness.inbox.email,
    hasSent: readiness.inbox.hasSent,
    identityStatus: readiness.inbox.identityStatus,
    healthScore: readiness.gate.healthScore,
    // A mailbox never reported on is not stale: there is no report to age.
    healthSyncStale:
      lastHealthSyncAt !== null &&
      now.getTime() - lastHealthSyncAt.getTime() > healthSyncStaleAfterMs,
    id: readiness.inbox.id,
    isCampaignInbox: readiness.inbox.id === campaignInboxId,
    lastHealthSyncAt: toIsoString(lastHealthSyncAt),
    localPart: readiness.inbox.localPart,
    providerReportedDailyCap: readiness.inbox.providerReportedDailyCap,
    safeToSendAt: toIsoString(
      readiness.inbox.origin === "client_connected"
        ? null
        : projectSafeToSendAt(readiness.inbox.warmupStartedAt, setup.policy),
    ),
    sendable: readiness.sendable,
    slowRampEnabled: readiness.inbox.slowRampEnabled,
    timeProgress:
      readiness.inbox.origin === "client_connected"
        ? null
        : warmupTimeProgress(
            {
              healthScore: readiness.inbox.healthScore,
              warmupStartedAt: readiness.inbox.warmupStartedAt,
            },
            setup.policy,
            now,
          ),
    unmet: gateCodes(setup, readiness.inbox.id),
    unusableReason: readiness.unusableReason,
    warmupStatus: readiness.inbox.warmupStatus,
  } satisfies OutreachInboxView);
}

function toDomainFailure(
  status: SendingDomainStatus,
  failureCode: string | null,
): OutreachDomainFailure | null {
  if (status !== "failed") return null;
  return Object.freeze({
    code: isSendingFailureCode(failureCode) ? failureCode : "unknown",
    kind: classifySendingFailure(failureCode),
  });
}

/**
 * The earliest date a still-warming mailbox is projected to clear the time
 * floor. A mailbox that is unusable never clears it, and one with no clock has
 * no date yet, so neither contributes.
 */
function firstProjectedReadyAt(
  inboxes: readonly OutreachInboxView[],
): string | null {
  const candidates = inboxes
    .filter(
      (inbox) =>
        !inbox.sendable &&
        inbox.unusableReason === null &&
        inbox.safeToSendAt !== null,
    )
    .map((inbox) => inbox.safeToSendAt ?? "")
    .sort();
  return candidates[0] ?? null;
}

function toSummaryLine(
  state: OutreachSetupState,
  failure: OutreachDomainFailure | null,
  inboxes: readonly OutreachInboxView[],
  sendingCapacity: number | null,
): OutreachSummaryLine | null {
  switch (state) {
    case "no_domain":
      return null;
    case "ordering":
      return Object.freeze({ kind: "ordering" });
    case "provisioning":
      return Object.freeze({ kind: "provisioning" });
    case "order_failed":
      return Object.freeze({
        kind: "needs_attention",
        reason: failure?.code ?? "unknown",
      });
    case "no_inbox":
      return Object.freeze({ kind: "needs_attention", reason: "no_inbox" });
    case "warming":
      return Object.freeze({
        firstReadyAt: firstProjectedReadyAt(inboxes),
        kind: "warming",
      });
    case "paused":
      return Object.freeze({ kind: "paused" });
    case "stopped":
      return Object.freeze({ kind: "stopped" });
    case "ready":
    case "published":
    case "live":
      // Capacity counts only the mailboxes that can send, so the count beside
      // it is the same set: three mailboxes at fifteen a day is forty-five.
      return Object.freeze({
        capacity: sendingCapacity ?? 0,
        kind: "ready",
        mailboxCount: inboxes.filter((inbox) => inbox.sendable).length,
      });
  }
}

export function toOutreachSendingView(
  setup: RoleOutreachSetup,
  proposedDomainName: string | null,
  now: Date,
): OutreachSendingView {
  const campaignInboxId = setup.campaignInbox?.inbox.id ?? null;
  const domain =
    setup.domain === null
      ? null
      : Object.freeze({
          failure: toDomainFailure(
            setup.domain.status,
            setup.domain.failureCode,
          ),
          failureCode: setup.domain.failureCode,
          forwardingDomain: setup.domain.forwardingDomain,
          name: setup.domain.domainName,
          orderedAt: toIsoString(setup.domain.orderedAt),
          provisioningStartedAt: toIsoString(
            setup.domain.provisioningStartedAt,
          ),
          status: setup.domain.status,
        });
  const inboxes = Object.freeze(
    setup.inboxes.map((readiness) =>
      toInboxView(setup, readiness, campaignInboxId, now),
    ),
  );

  return Object.freeze({
    campaignId: setup.campaign?.id ?? null,
    campaignInboxId,
    campaignLockVersion: setup.campaign?.lockVersion.toString() ?? null,
    companyName: setup.companyName,
    companyPrimaryDomain: setup.companyPrimaryDomain,
    domain,
    generatedAt: now.toISOString(),
    hiringManagerName: setup.hiringManagerName,
    inboxes,
    launchGates: setup.launchGates,
    minimumHealthScore: setup.policy.minimumHealthScore,
    minimumWarmupHours: setup.policy.minimumWarmupHours,
    proposedDomainName,
    proposedInboxLocalParts: defaultProposedInboxLocalParts,
    proposedFirstName: setup.proposedSenderName?.firstName ?? "",
    proposedLastName: setup.proposedSenderName?.lastName ?? "",
    memberCounts: setup.memberCounts,
    unusableRecipientNameCount: setup.unusableRecipientNameCount,
    roleId: setup.roleId,
    sendingCapacity: setup.sendingCapacity,
    state: setup.state,
    summaryLine: toSummaryLine(
      setup.state,
      domain?.failure ?? null,
      inboxes,
      setup.sendingCapacity,
    ),
  });
}
