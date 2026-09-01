import type { RoleOutreachSetup } from "@provena/application";
import type { SendingInboxReadiness } from "@provena/domain";
import {
  projectSafeToSendAt,
  warmupTimeProgress,
  type CampaignLaunchGate,
  type InboxUnusableReason,
  type InboxWarmupStatus,
  type OutreachSetupState,
} from "@provena/domain";

/**
 * The serialisable shape the Outreach tab renders. Everything the four cards
 * need is decided on the server; the client component chooses copy and layout
 * from it and never re-derives a gate.
 *
 * Two things are deliberate. Dates cross as ISO strings and the campaign lock
 * version as a decimal string, because a Server Component cannot hand a bigint
 * to a Client Component. And the whole five-state machine arrives as one
 * `state` field, so the tab renders every state by changing data rather than by
 * routing somewhere else.
 */

export type OutreachInboxGateCode =
  "health_below_threshold" | "health_unknown" | "not_started" | "time_floor";

export type OutreachInboxView = Readonly<{
  configuredDailyCap: number | null;
  dailyCapCeiling: number | null;
  effectiveDailyCap: number | null;
  elapsedHours: number | null;
  email: string;
  healthScore: number | null;
  id: string;
  isCampaignInbox: boolean;
  localPart: string;
  safeToSendAt: string | null;
  sendable: boolean;
  slowRampEnabled: boolean;
  /** 0 to 1 through the time floor, or null before warm-up starts. */
  timeProgress: number | null;
  unmet: readonly OutreachInboxGateCode[];
  unusableReason: InboxUnusableReason | null;
  warmupStatus: InboxWarmupStatus;
}>;

export type OutreachDomainView = Readonly<{
  name: string;
  orderedAt: string | null;
  status:
    "failed" | "provisioning" | "ready" | "requested" | "retired" | "warming";
}>;

export type OutreachSendingView = Readonly<{
  campaignId: string | null;
  campaignInboxId: string | null;
  /** Decimal string: a bigint cannot cross the server/client boundary. */
  campaignLockVersion: string | null;
  companyName: string;
  domain: OutreachDomainView | null;
  hiringManagerName: string | null;
  inboxes: readonly OutreachInboxView[];
  launchGates: readonly CampaignLaunchGate[];
  minimumHealthScore: number;
  minimumWarmupHours: number;
  proposedDomainName: string | null;
  proposedInboxLocalParts: readonly string[];
  proposedSenderDisplayName: string;
  proposedSignatureText: string;
  publishedMemberCount: number;
  roleId: string;
  /**
   * The sum of the caps of the sendable inboxes this Role holds, or null when
   * it holds none that can send. Throughput is how many mailboxes a Role has,
   * so the card must show the total rather than one inbox's ceiling.
   */
  sendingCapacity: number | null;
  /** Warmed inboxes on the domain that no Role holds. */
  spareInboxes: readonly OutreachInboxView[];
  senderDisplayName: string | null;
  signatureText: string | null;
  state: OutreachSetupState;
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
  return Object.freeze({
    configuredDailyCap: readiness.inbox.dailyCap,
    dailyCapCeiling: readiness.inbox.dailyCapCeiling,
    effectiveDailyCap: readiness.effectiveDailyCap,
    elapsedHours: readiness.gate.elapsedHours,
    email: readiness.inbox.email,
    healthScore: readiness.gate.healthScore,
    id: readiness.inbox.id,
    isCampaignInbox: readiness.inbox.id === campaignInboxId,
    localPart: readiness.inbox.localPart,
    safeToSendAt: toIsoString(
      projectSafeToSendAt(readiness.inbox.warmupStartedAt, setup.policy),
    ),
    sendable: readiness.sendable,
    slowRampEnabled: readiness.inbox.slowRampEnabled,
    timeProgress: warmupTimeProgress(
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

export function toOutreachSendingView(
  setup: RoleOutreachSetup,
  proposedDomainName: string | null,
  now: Date,
): OutreachSendingView {
  const campaignInboxId = setup.campaignInbox?.inbox.id ?? null;

  return Object.freeze({
    campaignId: setup.campaign?.id ?? null,
    campaignInboxId,
    campaignLockVersion: setup.campaign?.lockVersion.toString() ?? null,
    companyName: setup.companyName,
    domain:
      setup.domain === null
        ? null
        : Object.freeze({
            name: setup.domain.domainName,
            orderedAt: toIsoString(setup.domain.orderedAt),
            status: setup.domain.status,
          }),
    hiringManagerName: setup.hiringManagerName,
    inboxes: Object.freeze(
      setup.roleInboxes.map((readiness) =>
        toInboxView(setup, readiness, campaignInboxId, now),
      ),
    ),
    launchGates: setup.launchGates,
    minimumHealthScore: setup.policy.minimumHealthScore,
    minimumWarmupHours: setup.policy.minimumWarmupHours,
    proposedDomainName,
    proposedInboxLocalParts: defaultProposedInboxLocalParts,
    proposedSenderDisplayName: setup.proposedIdentity?.senderDisplayName ?? "",
    proposedSignatureText: setup.proposedIdentity?.signatureText ?? "",
    publishedMemberCount: setup.publishedMemberCount,
    roleId: setup.roleId,
    sendingCapacity: setup.sendingCapacity,
    spareInboxes: Object.freeze(
      setup.spareInboxes.map((readiness) =>
        toInboxView(setup, readiness, campaignInboxId, now),
      ),
    ),
    senderDisplayName: setup.campaign?.senderDisplayName ?? null,
    signatureText: setup.campaign?.signatureText ?? null,
    state: setup.state,
  });
}
