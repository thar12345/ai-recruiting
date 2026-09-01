import {
  deriveOutreachSetupState,
  evaluateCampaignLaunch,
  evaluateInboxDailyCapChange,
  evaluateSendingInbox,
  normalizeInboxLocalPart,
  normalizeSendingDomainName,
  normalizeSendingIdentity,
  resolveRoleSendingCapacity,
  selectCampaignInbox,
  selectRoleInboxes,
  type CampaignLaunchGate,
  type InboxWarmupPolicy,
  type OutreachSetupState,
  type SendingIdentity,
  type SendingInboxReadiness,
  type SendingInboxSnapshot,
} from "@provena/domain";

/**
 * The Role Outreach tab's sending half: read the setup, order the lookalike
 * domain, lower an inbox cap, and refuse a launch that has not cleared every
 * gate.
 *
 * These use cases own the decisions; the port carries them to the guarded
 * database doors, which enforce the same rules a second time. Nothing here
 * calls a provider — PRD V1-OUT-1's confirmation writes durable intent and an
 * outbox row and stops there.
 */

export type OutreachActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type SendingDomainSnapshot = Readonly<{
  domainName: string;
  id: string;
  orderedAt: Date | null;
  status:
    "failed" | "provisioning" | "ready" | "requested" | "retired" | "warming";
}>;

export type CampaignSnapshot = Readonly<{
  clientReviewedVersionId: string | null;
  currentVersionId: string | null;
  dailyCapOverride: number | null;
  id: string;
  launchedVersionId: string | null;
  lockVersion: bigint;
  sendingInboxId: string | null;
  senderDisplayName: string | null;
  signatureText: string | null;
  status: "archived" | "draft" | "launched" | "paused" | "ready";
}>;

export type RoleOutreachSetupSnapshot = Readonly<{
  campaign: CampaignSnapshot | null;
  companyId: string;
  companyName: string;
  companySlug: string;
  domain: SendingDomainSnapshot | null;
  hiringManagerEmail: string | null;
  hiringManagerName: string | null;
  inboxes: readonly SendingInboxSnapshot[];
  policy: InboxWarmupPolicy;
  publishedMemberCount: number;
  roleId: string;
  roleTitle: string;
}>;

export type OrderSendingDomainCommand = OutreachActor &
  Readonly<{
    correlationId: string;
    domainName: string;
    idempotencyKey: string;
    localParts: readonly string[];
    roleId: string;
    senderDisplayName: string;
    signatureText: string;
  }>;

export type OrderSendingDomainPortResult =
  | Readonly<{
      campaignId: string | null;
      outboxEventId: string;
      outcome: "already_ordered" | "ordered";
      sendingDomainId: string;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "domain_already_ordered"
        | "inbox_not_function_named"
        | "inbox_required"
        | "invalid_request"
        | "role_not_found";
    }>;

export type AssignSendingInboxCommand = OutreachActor &
  Readonly<{ roleId: string; sendingInboxId: string }>;

export type AssignSendingInboxPortResult = Readonly<{
  heldByRoleId: string | null;
  outcome:
    | "actor_forbidden"
    | "already_assigned"
    | "assigned"
    | "inbox_held"
    | "inbox_not_found"
    | "inbox_other_company"
    | "role_not_found";
}>;

export type ClaimSendingInboxResult =
  | Readonly<{ ok: true; outcome: "already_assigned" | "assigned" }>
  | Readonly<{
      error:
        | Readonly<{
            code: "sending_inbox_held" | "sending_inbox_not_found";
            heldByRoleId: string | null;
            kind: "conflict" | "not_found";
          }>
        | typeof outreachForbidden;
      ok: false;
    }>;

export type ConfigureInboxDailyCapCommand = OutreachActor &
  Readonly<{ dailyCap: number; sendingInboxId: string }>;

export type ConfigureInboxDailyCapPortResult = Readonly<{
  dailyCap: number | null;
  dailyCapCeiling: number | null;
  outcome:
    | "account_type_unknown"
    | "actor_forbidden"
    | "cap_above_ceiling"
    | "cap_out_of_range"
    | "cap_raise_forbidden"
    | "configured"
    | "inbox_not_found"
    | "unchanged";
}>;

export type LaunchCampaignCommand = OutreachActor &
  Readonly<{
    campaignId: string;
    correlationId: string;
    expectedLockVersion: bigint | null;
  }>;

export type LaunchCampaignPortResult = Readonly<{
  effectiveDailyCap: number | null;
  healthScore: number | null;
  lockVersion: bigint | null;
  minimumHealthScore: number;
  minimumWarmupHours: number;
  outcome:
    | "actor_forbidden"
    | "already_launched"
    | "blocked"
    | "campaign_archived"
    | "campaign_not_found"
    | "conflict"
    | "launched";
  safeToSendAt: Date | null;
  unmetGates: readonly CampaignLaunchGate[];
  warmupStartedAt: Date | null;
}>;

export type SendingDomainAvailability =
  "actor_forbidden" | "already_ordered" | "unclaimed";

export interface OutreachSendingPort {
  readonly checkSendingDomainAvailability: (
    actor: OutreachActor,
    domainName: string,
  ) => Promise<SendingDomainAvailability>;
  readonly assignSendingInbox: (
    command: AssignSendingInboxCommand,
  ) => Promise<AssignSendingInboxPortResult>;
  readonly configureInboxDailyCap: (
    command: ConfigureInboxDailyCapCommand,
  ) => Promise<ConfigureInboxDailyCapPortResult>;
  readonly launchCampaign: (
    command: LaunchCampaignCommand,
  ) => Promise<LaunchCampaignPortResult>;
  readonly loadRoleOutreachSetup: (
    actor: OutreachActor,
    roleId: string,
  ) => Promise<RoleOutreachSetupSnapshot | null>;
  readonly orderSendingDomain: (
    command: OrderSendingDomainCommand,
  ) => Promise<OrderSendingDomainPortResult>;
}

export type OutreachForbidden = Readonly<{
  code: "outreach_forbidden";
  kind: "forbidden";
}>;

export type OutreachRoleNotFound = Readonly<{
  code: "outreach_role_not_found";
  kind: "not_found";
}>;

const outreachForbidden = Object.freeze({
  code: "outreach_forbidden",
  kind: "forbidden",
} as const satisfies OutreachForbidden);

const outreachRoleNotFound = Object.freeze({
  code: "outreach_role_not_found",
  kind: "not_found",
} as const satisfies OutreachRoleNotFound);

/** The whole sending half of the Outreach tab, already decided. */
export type RoleOutreachSetup = Readonly<{
  campaign: CampaignSnapshot | null;
  campaignInbox: SendingInboxReadiness | null;
  companyName: string;
  companySlug: string;
  domain: SendingDomainSnapshot | null;
  hiringManagerName: string | null;
  /** Every inbox on the domain, including those other Roles hold. */
  inboxes: readonly SendingInboxReadiness[];
  launchGates: readonly CampaignLaunchGate[];
  policy: InboxWarmupPolicy;
  proposedIdentity: SendingIdentity | null;
  publishedMemberCount: number;
  roleId: string;
  /** The inboxes this Role holds. Capacity and the gate read these. */
  roleInboxes: readonly SendingInboxReadiness[];
  /**
   * Warmed inboxes on the domain that no Role holds. A second Role claims one
   * of these rather than ordering another mailbox and waiting out its warm-up.
   */
  spareInboxes: readonly SendingInboxReadiness[];
  roleTitle: string;
  /**
   * The sum of the caps of the sendable inboxes this Role holds, or null when
   * it holds none that can send. A Role's throughput is how many mailboxes it
   * has, not a fixed thirty a day.
   */
  sendingCapacity: number | null;
  state: OutreachSetupState;
}>;

export type LoadRoleOutreachSetupResult =
  | Readonly<{ ok: true; setup: RoleOutreachSetup }>
  | Readonly<{ error: OutreachRoleNotFound; ok: false }>;

export function projectRoleOutreachSetup(
  snapshot: RoleOutreachSetupSnapshot,
  now: Date,
  defaultIdentity: SendingIdentity | null,
): RoleOutreachSetup {
  const inboxes = Object.freeze(
    snapshot.inboxes.map((inbox) =>
      evaluateSendingInbox(inbox, snapshot.policy, now),
    ),
  );
  // Only the inboxes this Role holds. An inbox another Role is sending from is
  // not available to this one: its daily cap is already spoken for.
  const roleInboxes = selectRoleInboxes(inboxes, snapshot.roleId);
  const campaignInbox = selectCampaignInbox(
    inboxes,
    snapshot.campaign?.sendingInboxId ?? null,
    snapshot.roleId,
  );
  const sendingCapacity = resolveRoleSendingCapacity(roleInboxes);
  const state = deriveOutreachSetupState({
    campaignStatus: snapshot.campaign?.status ?? null,
    hasSendingDomain: snapshot.domain !== null,
    inboxes: roleInboxes,
    publishedMemberCount: snapshot.publishedMemberCount,
  });
  const launch = evaluateCampaignLaunch({
    clientReviewedVersionId: snapshot.campaign?.clientReviewedVersionId ?? null,
    currentVersionId: snapshot.campaign?.currentVersionId ?? null,
    dailyCapOverride: snapshot.campaign?.dailyCapOverride ?? null,
    inbox: campaignInbox,
    publishedMemberCount: snapshot.publishedMemberCount,
  });

  return Object.freeze({
    campaign: snapshot.campaign,
    campaignInbox,
    companyName: snapshot.companyName,
    companySlug: snapshot.companySlug,
    domain: snapshot.domain,
    hiringManagerName: snapshot.hiringManagerName,
    inboxes,
    launchGates: launch.ok ? Object.freeze([]) : launch.unmet,
    policy: snapshot.policy,
    proposedIdentity: defaultIdentity,
    publishedMemberCount: snapshot.publishedMemberCount,
    roleId: snapshot.roleId,
    roleInboxes,
    roleTitle: snapshot.roleTitle,
    spareInboxes: Object.freeze(
      inboxes.filter((candidate) => candidate.inbox.assignedRoleId === null),
    ),
    sendingCapacity,
    state,
  });
}

export async function loadRoleOutreachSetup(
  port: OutreachSendingPort,
  actor: OutreachActor,
  roleId: string,
  now: Date,
  defaultIdentity: (
    snapshot: RoleOutreachSetupSnapshot,
  ) => SendingIdentity | null,
): Promise<LoadRoleOutreachSetupResult> {
  const snapshot = await port.loadRoleOutreachSetup(actor, roleId);
  if (snapshot === null) {
    return Object.freeze({ error: outreachRoleNotFound, ok: false });
  }
  return Object.freeze({
    ok: true,
    setup: projectRoleOutreachSetup(snapshot, now, defaultIdentity(snapshot)),
  });
}

export type OrderSendingDomainError = Readonly<{
  code:
    | "domain_already_ordered"
    | "inbox_not_function_named"
    | "inbox_required"
    | "invalid_order_request"
    | "outreach_role_not_found";
  kind: "conflict" | "not_found" | "validation";
}>;

export type OrderSendingDomainResult =
  | Readonly<{
      campaignId: string | null;
      ok: true;
      outboxEventId: string;
      outcome: "already_ordered" | "ordered";
      sendingDomainId: string;
    }>
  | Readonly<{ error: OrderSendingDomainError | OutreachForbidden; ok: false }>;

function orderError(
  code: OrderSendingDomainError["code"],
  kind: OrderSendingDomainError["kind"],
): OrderSendingDomainError {
  return Object.freeze({ code, kind });
}

/**
 * PRD V1-OUT-1. Normalizing here means the command that reaches the database is
 * already in the one shape the schema accepts, and the CPL sees a validation
 * refusal rather than a foreign-key error. The database still refuses an
 * unapproved function name; that refusal, not this check, is the authority.
 */
export async function orderSendingDomain(
  port: OutreachSendingPort,
  command: OrderSendingDomainCommand,
): Promise<OrderSendingDomainResult> {
  const domainName = normalizeSendingDomainName(command.domainName);
  if (!domainName.ok) {
    return Object.freeze({
      error: orderError("invalid_order_request", "validation"),
      ok: false,
    });
  }

  const identity = normalizeSendingIdentity(
    command.senderDisplayName,
    command.signatureText,
  );
  if (!identity.ok) {
    return Object.freeze({
      error: orderError("invalid_order_request", "validation"),
      ok: false,
    });
  }

  const localParts: string[] = [];
  for (const requested of command.localParts) {
    const localPart = normalizeInboxLocalPart(requested);
    if (!localPart.ok) {
      return Object.freeze({
        error: orderError("inbox_not_function_named", "validation"),
        ok: false,
      });
    }
    if (!localParts.includes(localPart.value)) localParts.push(localPart.value);
  }
  if (localParts.length === 0) {
    return Object.freeze({
      error: orderError("inbox_required", "validation"),
      ok: false,
    });
  }

  const result = await port.orderSendingDomain({
    ...command,
    domainName: domainName.value,
    localParts: Object.freeze(localParts),
    senderDisplayName: identity.value.senderDisplayName,
    signatureText: identity.value.signatureText,
  });

  switch (result.outcome) {
    case "ordered":
    case "already_ordered":
      return Object.freeze({
        campaignId: result.campaignId,
        ok: true,
        outboxEventId: result.outboxEventId,
        outcome: result.outcome,
        sendingDomainId: result.sendingDomainId,
      });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: outreachRoleNotFound, ok: false });
    case "domain_already_ordered":
      return Object.freeze({
        error: orderError("domain_already_ordered", "conflict"),
        ok: false,
      });
    case "inbox_not_function_named":
      return Object.freeze({
        error: orderError("inbox_not_function_named", "validation"),
        ok: false,
      });
    case "inbox_required":
      return Object.freeze({
        error: orderError("inbox_required", "validation"),
        ok: false,
      });
    case "invalid_request":
      return Object.freeze({
        error: orderError("invalid_order_request", "validation"),
        ok: false,
      });
  }
}

export type ConfigureInboxDailyCapError = Readonly<{
  ceiling: number | null;
  code:
    | "inbox_account_type_unknown"
    | "inbox_cap_above_ceiling"
    | "inbox_cap_out_of_range"
    | "inbox_cap_raise_forbidden"
    | "sending_inbox_not_found";
  current: number | null;
}>;

export type ConfigureInboxDailyCapResult =
  | Readonly<{
      dailyCap: number;
      ok: true;
      outcome: "configured" | "unchanged";
    }>
  | Readonly<{
      error: ConfigureInboxDailyCapError | OutreachForbidden;
      ok: false;
    }>;

/**
 * PRD V1-OUT-5. The caller passes the configuration it rendered so an obvious
 * raise is refused without a round trip; the database refuses it again from the
 * row it holds, which is the version that counts under concurrency.
 */
/**
 * Claim a warm spare for a Role (PRD V1-OUT-2, amended).
 *
 * A spare is a warmed mailbox no Role holds, and claiming one is what lets a
 * second Role start sending today rather than ordering another mailbox and
 * waiting out its warm-up. An inbox another Role holds is refused rather than
 * moved: its daily cap is already committed, and taking it would halve two
 * Roles at once with nothing saying so.
 */
export async function claimSendingInbox(
  port: Pick<OutreachSendingPort, "assignSendingInbox">,
  command: AssignSendingInboxCommand,
): Promise<ClaimSendingInboxResult> {
  const result = await port.assignSendingInbox(command);
  switch (result.outcome) {
    case "assigned":
    case "already_assigned":
      return Object.freeze({ ok: true, outcome: result.outcome });
    case "inbox_held":
      return Object.freeze({
        error: Object.freeze({
          code: "sending_inbox_held" as const,
          heldByRoleId: result.heldByRoleId,
          kind: "conflict" as const,
        }),
        ok: false,
      });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    default:
      return Object.freeze({
        error: Object.freeze({
          code: "sending_inbox_not_found" as const,
          heldByRoleId: null,
          kind: "not_found" as const,
        }),
        ok: false,
      });
  }
}

export async function configureInboxDailyCap(
  port: OutreachSendingPort,
  command: ConfigureInboxDailyCapCommand,
  observed: Readonly<{ ceiling: number | null; configured: number | null }>,
): Promise<ConfigureInboxDailyCapResult> {
  const decision = evaluateInboxDailyCapChange(observed, command.dailyCap);
  if (!decision.ok) {
    return Object.freeze({
      error: Object.freeze({
        ceiling: observed.ceiling,
        code: decision.error.code,
        current:
          decision.error.code === "inbox_cap_raise_forbidden"
            ? decision.error.current
            : null,
      }),
      ok: false,
    });
  }

  const result = await port.configureInboxDailyCap(command);
  switch (result.outcome) {
    case "configured":
    case "unchanged":
      return Object.freeze({
        dailyCap: result.dailyCap ?? command.dailyCap,
        ok: true,
        outcome: result.outcome,
      });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    case "inbox_not_found":
      return Object.freeze({
        error: Object.freeze({
          ceiling: null,
          code: "sending_inbox_not_found",
          current: null,
        }),
        ok: false,
      });
    case "account_type_unknown":
      return Object.freeze({
        error: Object.freeze({
          ceiling: null,
          code: "inbox_account_type_unknown",
          current: null,
        }),
        ok: false,
      });
    case "cap_above_ceiling":
      return Object.freeze({
        error: Object.freeze({
          ceiling: result.dailyCapCeiling,
          code: "inbox_cap_above_ceiling",
          current: result.dailyCap,
        }),
        ok: false,
      });
    case "cap_raise_forbidden":
      return Object.freeze({
        error: Object.freeze({
          ceiling: result.dailyCapCeiling,
          code: "inbox_cap_raise_forbidden",
          current: result.dailyCap,
        }),
        ok: false,
      });
    case "cap_out_of_range":
      return Object.freeze({
        error: Object.freeze({
          ceiling: result.dailyCapCeiling,
          code: "inbox_cap_out_of_range",
          current: result.dailyCap,
        }),
        ok: false,
      });
  }
}

export type CampaignLaunchBlocked = Readonly<{
  code: "campaign_launch_blocked";
  healthScore: number | null;
  kind: "blocked";
  minimumHealthScore: number;
  minimumWarmupHours: number;
  safeToSendAt: Date | null;
  unmet: readonly CampaignLaunchGate[];
}>;

export type LaunchCampaignError = Readonly<{
  code:
    "campaign_archived" | "campaign_not_found" | "campaign_version_conflict";
  kind: "conflict" | "not_found";
}>;

export type LaunchCampaignResult =
  | Readonly<{
      lockVersion: bigint | null;
      ok: true;
      outcome: "already_launched" | "launched";
    }>
  | Readonly<{
      error: CampaignLaunchBlocked | LaunchCampaignError | OutreachForbidden;
      ok: false;
    }>;

/**
 * PRD V1-OUT-4: a hard block with no override. There is deliberately no
 * argument on this use case that can skip a gate, and the refusal carries every
 * unmet gate so the operator is never told the warm-up clock is the only thing
 * standing between them and a send.
 */
export async function launchCampaign(
  port: OutreachSendingPort,
  command: LaunchCampaignCommand,
): Promise<LaunchCampaignResult> {
  const result = await port.launchCampaign(command);

  switch (result.outcome) {
    case "launched":
    case "already_launched":
      return Object.freeze({
        lockVersion: result.lockVersion,
        ok: true,
        outcome: result.outcome,
      });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    case "campaign_not_found":
      return Object.freeze({
        error: Object.freeze({
          code: "campaign_not_found",
          kind: "not_found",
        } as const),
        ok: false,
      });
    case "campaign_archived":
      return Object.freeze({
        error: Object.freeze({
          code: "campaign_archived",
          kind: "conflict",
        } as const),
        ok: false,
      });
    case "conflict":
      return Object.freeze({
        error: Object.freeze({
          code: "campaign_version_conflict",
          kind: "conflict",
        } as const),
        ok: false,
      });
    case "blocked":
      return Object.freeze({
        error: Object.freeze({
          code: "campaign_launch_blocked",
          healthScore: result.healthScore,
          kind: "blocked",
          minimumHealthScore: result.minimumHealthScore,
          minimumWarmupHours: result.minimumWarmupHours,
          safeToSendAt: result.safeToSendAt,
          unmet: result.unmetGates,
        } as const),
        ok: false,
      });
  }
}

export async function checkSendingDomainAvailability(
  port: OutreachSendingPort,
  actor: OutreachActor,
  domainName: string,
): Promise<SendingDomainAvailability | "invalid"> {
  const normalized = normalizeSendingDomainName(domainName);
  if (!normalized.ok) return "invalid";
  return port.checkSendingDomainAvailability(actor, normalized.value);
}
