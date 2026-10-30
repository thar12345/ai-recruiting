import {
  deriveOutreachSetupState,
  evaluateCampaignLaunch,
  evaluateSendingInbox,
  normalizeInboxLocalPart,
  normalizeSendingDomainName,
  normalizeSendingForwardingDomain,
  isSendingForwardingDomainSelfReference,
  normalizeSendingIdentity,
  resolveRoleSendingCapacity,
  selectCampaignInbox,
  type CampaignLaunchGate,
  type SendingPolicy,
  type OutreachSetupState,
  type OutreachMemberCounts,
  type SendingDomainStatus,
  type ProposedSenderName,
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
  forwardingDomain: string | null;
  /**
   * Why the order failed, as the provisioning worker recorded it. Null while
   * the domain has not failed, and null for a failed domain the loader cannot
   * yet describe; the card then hands the failure to Provena rather than
   * naming a fix it cannot vouch for.
   */
  failureCode: string | null;
  id: string;
  orderedAt: Date | null;
  /** When the provider accepted the order; null until it has. */
  provisioningStartedAt: Date | null;
  status: SendingDomainStatus;
}>;

export type CampaignSnapshot = Readonly<{
  clientReviewedVersionId: string | null;
  currentVersionId: string | null;
  id: string;
  launchedVersionId: string | null;
  lockVersion: bigint;
  /**
   * Whether the current version holds a sendable sequence, as
   * `private.campaign_sequence_is_sendable` answers it. The launch gate reads
   * the copy rather than the pointer at it, so the card has to read the same
   * fact or it names a gate the command would not.
   */
  sequenceIsSendable: boolean;
  status: "archived" | "draft" | "launched" | "paused" | "ready";
}>;

export type RoleOutreachSetupSnapshot = Readonly<{
  campaign: CampaignSnapshot | null;
  companyId: string;
  companyName: string;
  companyPrimaryDomain: string | null;
  companySlug: string;
  domain: SendingDomainSnapshot | null;
  hiringManagerEmail: string | null;
  hiringManagerName: string | null;
  inboxes: readonly SendingInboxSnapshot[];
  policy: SendingPolicy;
  memberCounts: OutreachMemberCounts;
  unusableRecipientNameCount: number;
  roleId: string;
  roleTitle: string;
}>;

/**
 * The most mailboxes one Role may hold. Three at fifteen a day is the
 * forty-five the weekly approval target assumes; the database enforces the same
 * ceiling, and that enforcement is the authority.
 */
export const maximumRoleInboxes = 3;

/** One mailbox as the CPL described it: an address and the person behind it. */
export type SendingInboxDraft = Readonly<{
  firstName: string;
  lastName: string;
  localPart: string;
  title: string;
}>;

export type SetupRoleSendingCommand = OutreachActor &
  Readonly<{
    correlationId: string;
    domainName: string;
    forwardingDomain: string;
    idempotencyKey: string;
    inboxes: readonly SendingInboxDraft[];
    roleId: string;
  }>;

export type SetupRoleSendingPortResult =
  | Readonly<{
      campaignId: string | null;
      outboxEventId: string;
      outcome: "already_set_up" | "set_up";
      sendingDomainId: string;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "domain_already_ordered"
        | "inbox_required"
        | "invalid_request"
        | "role_already_set_up"
        | "role_not_found"
        | "too_many_inboxes";
    }>;

export type AddRoleSendingMailboxCommand = OutreachActor &
  Readonly<{
    correlationId: string;
    firstName: string;
    idempotencyKey: string;
    lastName: string;
    localPart: string;
    roleId: string;
    title: string;
  }>;

export type AddRoleSendingMailboxPortResult =
  | Readonly<{
      outboxEventId: string;
      outcome: "added" | "already_added";
      sendingInboxId: string;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "domain_not_ready"
        | "invalid_request"
        | "local_part_taken"
        | "role_not_found"
        | "too_many_inboxes";
    }>;

export type UpdateSendingInboxIdentityCommand = OutreachActor &
  Readonly<{
    correlationId: string;
    expectedFirstName: string;
    expectedLastName: string;
    expectedTitle: string;
    firstName: string;
    lastName: string;
    sendingInboxId: string;
    title: string;
  }>;

export type UpdateSendingInboxIdentityPortResult = Readonly<{
  outcome:
    | "actor_forbidden"
    | "already_sent"
    | "identity_conflict"
    | "inbox_not_found"
    | "invalid_request"
    | "updated";
}>;

export type RetireRoleSendingCommand = OutreachActor &
  Readonly<{
    correlationId: string;
    roleId: string;
  }>;

/** One mailbox as it was described before its domain was retired. */
export type RetiredSendingMailbox = Readonly<{
  firstName: string;
  lastName: string;
  localPart: string;
  title: string;
}>;

export type RetireRoleSendingPortResult =
  | Readonly<{
      mailboxes: readonly RetiredSendingMailbox[];
      outcome: "retired";
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "campaign_live"
        | "has_sent"
        | "nothing_to_retire"
        | "role_not_found";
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
  readonly addRoleSendingMailbox: (
    command: AddRoleSendingMailboxCommand,
  ) => Promise<AddRoleSendingMailboxPortResult>;
  readonly checkSendingDomainAvailability: (
    actor: OutreachActor,
    domainName: string,
  ) => Promise<SendingDomainAvailability>;
  readonly launchCampaign: (
    command: LaunchCampaignCommand,
  ) => Promise<LaunchCampaignPortResult>;
  readonly loadRoleOutreachSetup: (
    actor: OutreachActor,
    roleId: string,
  ) => Promise<RoleOutreachSetupSnapshot | null>;
  readonly retireRoleSending: (
    command: RetireRoleSendingCommand,
  ) => Promise<RetireRoleSendingPortResult>;
  readonly setupRoleSending: (
    command: SetupRoleSendingCommand,
  ) => Promise<SetupRoleSendingPortResult>;
  readonly updateSendingInboxIdentity: (
    command: UpdateSendingInboxIdentityCommand,
  ) => Promise<UpdateSendingInboxIdentityPortResult>;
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
  companyPrimaryDomain: string | null;
  companySlug: string;
  domain: SendingDomainSnapshot | null;
  hiringManagerName: string | null;
  /** Every inbox on the domain, including those other Roles hold. */
  inboxes: readonly SendingInboxReadiness[];
  launchGates: readonly CampaignLaunchGate[];
  policy: SendingPolicy;
  proposedSenderName: ProposedSenderName | null;
  memberCounts: OutreachMemberCounts;
  unusableRecipientNameCount: number;
  roleId: string;
  /** The inboxes this Role holds. Capacity and the gate read these. */
  /**
   * Warmed inboxes on the domain that no Role holds. A second Role claims one
   * of these rather than ordering another mailbox and waiting out its warm-up.
   */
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
  proposedSenderName: ProposedSenderName | null,
): RoleOutreachSetup {
  const inboxes = Object.freeze(
    snapshot.inboxes.map((inbox) =>
      evaluateSendingInbox(inbox, snapshot.policy, now),
    ),
  );
  // Only the inboxes this Role holds. An inbox another Role is sending from is
  // not available to this one: its daily cap is already spoken for.
  // Every mailbox loaded belongs to this Role: they sit on the Role's own
  // domain, so there is nothing to filter and no spare to exclude.
  const campaignInbox = selectCampaignInbox(inboxes);
  const sendingCapacity = resolveRoleSendingCapacity(inboxes, snapshot.policy);
  const state = deriveOutreachSetupState({
    campaignStatus: snapshot.campaign?.status ?? null,
    domainStatus: snapshot.domain?.status ?? null,
    inboxes,
    memberCounts: snapshot.memberCounts,
  });
  const launch = evaluateCampaignLaunch({
    unusableRecipientNameCount: snapshot.unusableRecipientNameCount,
    clientReviewedVersionId: snapshot.campaign?.clientReviewedVersionId ?? null,
    currentVersionId: snapshot.campaign?.currentVersionId ?? null,
    inbox: campaignInbox,
    memberCounts: snapshot.memberCounts,
    sequenceIsSendable: snapshot.campaign?.sequenceIsSendable ?? false,
  });

  return Object.freeze({
    campaign: snapshot.campaign,
    campaignInbox,
    companyName: snapshot.companyName,
    companyPrimaryDomain: snapshot.companyPrimaryDomain,
    companySlug: snapshot.companySlug,
    domain: snapshot.domain,
    hiringManagerName: snapshot.hiringManagerName,
    inboxes,
    launchGates: launch.ok ? Object.freeze([]) : launch.unmet,
    policy: snapshot.policy,
    proposedSenderName,
    unusableRecipientNameCount: snapshot.unusableRecipientNameCount,
    memberCounts: snapshot.memberCounts,
    roleId: snapshot.roleId,
    roleTitle: snapshot.roleTitle,
    sendingCapacity,
    state,
  });
}

export async function loadRoleOutreachSetup(
  port: OutreachSendingPort,
  actor: OutreachActor,
  roleId: string,
  now: Date,
  proposeName: (
    snapshot: RoleOutreachSetupSnapshot,
  ) => ProposedSenderName | null,
): Promise<LoadRoleOutreachSetupResult> {
  const snapshot = await port.loadRoleOutreachSetup(actor, roleId);
  if (snapshot === null) {
    return Object.freeze({ error: outreachRoleNotFound, ok: false });
  }
  return Object.freeze({
    ok: true,
    setup: projectRoleOutreachSetup(snapshot, now, proposeName(snapshot)),
  });
}

export type SetupRoleSendingError = Readonly<{
  code:
    | "domain_already_ordered"
    | "inbox_local_part_invalid"
    | "inbox_required"
    | "invalid_order_request"
    | "outreach_role_not_found"
    | "role_already_set_up"
    | "too_many_inboxes";
  kind: "conflict" | "not_found" | "validation";
}>;

export type SetupRoleSendingResult =
  | Readonly<{
      campaignId: string | null;
      ok: true;
      outboxEventId: string;
      outcome: "already_set_up" | "set_up";
      sendingDomainId: string;
    }>
  | Readonly<{ error: SetupRoleSendingError | OutreachForbidden; ok: false }>;

function orderError(
  code: SetupRoleSendingError["code"],
  kind: SetupRoleSendingError["kind"],
): SetupRoleSendingError {
  return Object.freeze({ code, kind });
}

/**
 * PRD V1-OUT-1/2/3. A Role's sending setup happens once: its domain and its
 * mailboxes are ordered together, because a domain with no mailbox cannot send.
 *
 * Each mailbox carries its own person, so the identity is normalized per
 * mailbox rather than once for the whole order. Normalizing here means the
 * command reaching the database is already in the shape the schema accepts and
 * the CPL sees a validation refusal rather than a constraint violation; the
 * database refuses the same things again, and that refusal is the authority.
 */
export async function setupRoleSending(
  port: OutreachSendingPort,
  command: SetupRoleSendingCommand,
): Promise<SetupRoleSendingResult> {
  const domainName = normalizeSendingDomainName(command.domainName);
  const forwardingDomain = normalizeSendingForwardingDomain(
    command.forwardingDomain,
  );
  if (
    !domainName.ok ||
    forwardingDomain === null ||
    isSendingForwardingDomainSelfReference(forwardingDomain, domainName.value)
  ) {
    return Object.freeze({
      error: orderError("invalid_order_request", "validation"),
      ok: false,
    });
  }

  const inboxes: SendingInboxDraft[] = [];
  for (const requested of command.inboxes) {
    const localPart = normalizeInboxLocalPart(requested.localPart);
    if (!localPart.ok) {
      return Object.freeze({
        error: orderError("inbox_local_part_invalid", "validation"),
        ok: false,
      });
    }
    const identity = normalizeSendingIdentity({
      firstName: requested.firstName,
      lastName: requested.lastName,
      title: requested.title,
    });
    if (!identity.ok) {
      return Object.freeze({
        error: orderError("invalid_order_request", "validation"),
        ok: false,
      });
    }
    // Two mailboxes at one address is one mailbox. The first entry wins, which
    // keeps the person the CPL typed first rather than silently preferring the
    // last.
    if (inboxes.some((existing) => existing.localPart === localPart.value)) {
      continue;
    }
    inboxes.push(
      Object.freeze({
        firstName: identity.value.firstName,
        lastName: identity.value.lastName,
        localPart: localPart.value,
        title: identity.value.title,
      }),
    );
  }

  if (inboxes.length === 0) {
    return Object.freeze({
      error: orderError("inbox_required", "validation"),
      ok: false,
    });
  }
  if (inboxes.length > maximumRoleInboxes) {
    return Object.freeze({
      error: orderError("too_many_inboxes", "validation"),
      ok: false,
    });
  }

  const result = await port.setupRoleSending({
    ...command,
    domainName: domainName.value,
    forwardingDomain,
    inboxes: Object.freeze(inboxes),
  });

  switch (result.outcome) {
    case "set_up":
    case "already_set_up":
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
    // A Role owns one domain, so a Role that has one has nothing to set up. A
    // conflict rather than a validation error: the request was well-formed and
    // the world had moved.
    case "role_already_set_up":
      return Object.freeze({
        error: orderError("role_already_set_up", "conflict"),
        ok: false,
      });
    case "too_many_inboxes":
      return Object.freeze({
        error: orderError("too_many_inboxes", "validation"),
        ok: false,
      });
  }
}

export type AddRoleSendingMailboxError = Readonly<{
  code:
    | "domain_not_ready"
    | "inbox_local_part_invalid"
    | "invalid_order_request"
    | "local_part_taken"
    | "outreach_role_not_found"
    | "too_many_inboxes";
  kind: "conflict" | "not_found" | "validation";
}>;

export type AddRoleSendingMailboxResult =
  | Readonly<{
      ok: true;
      outboxEventId: string;
      outcome: "added" | "already_added";
      sendingInboxId: string;
    }>
  | Readonly<{
      error: AddRoleSendingMailboxError | OutreachForbidden;
      ok: false;
    }>;

function mailboxError(
  code: AddRoleSendingMailboxError["code"],
  kind: AddRoleSendingMailboxError["kind"],
): AddRoleSendingMailboxError {
  return Object.freeze({ code, kind });
}

/**
 * PRD V1-OUT-1. Setting a Role up orders its domain and its first mailboxes
 * together; wanting a second or a third one later is a different intent, and
 * this is it. The domain is already with the provider, so the mailbox is an
 * extra account on it rather than a new order, and nothing about the domain or
 * the mailboxes already on it changes.
 *
 * The refusals that matter to a CPL — a domain not far enough along, a Role
 * already at three, an address another mailbox holds — are named rather than
 * raised, and the database refuses each of them a second time. That second
 * refusal is the authority: two operators confirming at once are counted one
 * after the other there, not here.
 */
export async function addRoleSendingMailbox(
  port: OutreachSendingPort,
  command: AddRoleSendingMailboxCommand,
): Promise<AddRoleSendingMailboxResult> {
  const localPart = normalizeInboxLocalPart(command.localPart);
  if (!localPart.ok) {
    return Object.freeze({
      error: mailboxError("inbox_local_part_invalid", "validation"),
      ok: false,
    });
  }
  const identity = normalizeSendingIdentity({
    firstName: command.firstName,
    lastName: command.lastName,
    title: command.title,
  });
  if (!identity.ok) {
    return Object.freeze({
      error: mailboxError("invalid_order_request", "validation"),
      ok: false,
    });
  }

  const result = await port.addRoleSendingMailbox({
    ...command,
    firstName: identity.value.firstName,
    lastName: identity.value.lastName,
    localPart: localPart.value,
    title: identity.value.title,
  });

  switch (result.outcome) {
    case "added":
    case "already_added":
      return Object.freeze({
        ok: true,
        outboxEventId: result.outboxEventId,
        outcome: result.outcome,
        sendingInboxId: result.sendingInboxId,
      });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: outreachRoleNotFound, ok: false });
    case "invalid_request":
      return Object.freeze({
        error: mailboxError("invalid_order_request", "validation"),
        ok: false,
      });
    // The last three describe the world rather than the request: the domain is
    // not far enough along, the Role is already at three mailboxes, or another
    // mailbox holds the address. Each is a conflict the CPL resolves by
    // choosing differently or waiting, not by correcting a malformed field.
    case "domain_not_ready":
      return Object.freeze({
        error: mailboxError("domain_not_ready", "conflict"),
        ok: false,
      });
    case "too_many_inboxes":
      return Object.freeze({
        error: mailboxError("too_many_inboxes", "conflict"),
        ok: false,
      });
    case "local_part_taken":
      return Object.freeze({
        error: mailboxError("local_part_taken", "conflict"),
        ok: false,
      });
  }
}

export type UpdateSendingInboxIdentityError = Readonly<{
  code:
    | "invalid_order_request"
    | "sending_inbox_identity_conflict"
    | "sending_inbox_has_sent"
    | "sending_inbox_not_found";
  kind: "conflict" | "not_found" | "validation";
}>;

export type UpdateSendingInboxIdentityResult =
  | Readonly<{ ok: true }>
  | Readonly<{
      error: OutreachForbidden | UpdateSendingInboxIdentityError;
      ok: false;
    }>;

function identityError(
  code: UpdateSendingInboxIdentityError["code"],
  kind: UpdateSendingInboxIdentityError["kind"],
): UpdateSendingInboxIdentityError {
  return Object.freeze({ code, kind });
}

/**
 * PRD V1-OUT-3. Until a mailbox has sent, the person behind it is still a
 * draft a CPL may correct; afterwards it is a matter of record, because
 * `app.messages` points at the mailbox rather than storing the name the mail
 * went out under. The database refuses a sent mailbox twice — by name in the
 * command and by the freeze trigger behind it — and that refusal is the
 * authority.
 *
 * The address never changes here: it is what the provider ordered and what
 * recipients replied to. Only who signs the mail moves, and the warm-up sync
 * carries the change to the provider afterwards.
 */
export async function updateSendingInboxIdentity(
  port: OutreachSendingPort,
  command: UpdateSendingInboxIdentityCommand,
): Promise<UpdateSendingInboxIdentityResult> {
  const identity = normalizeSendingIdentity({
    firstName: command.firstName,
    lastName: command.lastName,
    title: command.title,
  });
  if (!identity.ok) {
    return Object.freeze({
      error: identityError("invalid_order_request", "validation"),
      ok: false,
    });
  }

  const result = await port.updateSendingInboxIdentity({
    ...command,
    firstName: identity.value.firstName,
    lastName: identity.value.lastName,
    title: identity.value.title,
  });

  switch (result.outcome) {
    case "updated":
      return Object.freeze({ ok: true });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    case "inbox_not_found":
      return Object.freeze({
        error: identityError("sending_inbox_not_found", "not_found"),
        ok: false,
      });
    case "already_sent":
      return Object.freeze({
        error: identityError("sending_inbox_has_sent", "conflict"),
        ok: false,
      });
    case "identity_conflict":
      return Object.freeze({
        error: identityError("sending_inbox_identity_conflict", "conflict"),
        ok: false,
      });
    case "invalid_request":
      return Object.freeze({
        error: identityError("invalid_order_request", "validation"),
        ok: false,
      });
  }
}

export type RetireRoleSendingError = Readonly<{
  code:
    | "nothing_to_retire"
    | "outreach_role_not_found"
    | "role_campaign_live"
    | "role_sending_has_sent";
  kind: "conflict" | "not_found";
}>;

export type RetireRoleSendingResult =
  | Readonly<{ mailboxes: readonly RetiredSendingMailbox[]; ok: true }>
  | Readonly<{
      error: OutreachForbidden | RetireRoleSendingError;
      ok: false;
    }>;

/**
 * PRD V1-OUT-1. An order the provider refused for a reason a CPL can fix — a
 * domain someone else owns, a name it will not register — is fixed by choosing
 * a different domain. Retiring is what makes room for the replacement: the
 * refused domain keeps its row so its name stays claimed, and the mailboxes it
 * carried come back so the setup dialog can reopen with the same people.
 *
 * A domain whose mailboxes have sent is not retired, because sent mail is
 * attributed to the mailbox rather than to the address it left from. Neither is
 * one whose Role has a live campaign, which would otherwise be left pointing at
 * infrastructure that no longer exists. Both refusals are the database's; this
 * only names them, and the card never offers the control in either position.
 */
export async function retireRoleSending(
  port: OutreachSendingPort,
  command: RetireRoleSendingCommand,
): Promise<RetireRoleSendingResult> {
  const result = await port.retireRoleSending(command);

  switch (result.outcome) {
    case "retired":
      return Object.freeze({ mailboxes: result.mailboxes, ok: true });
    case "actor_forbidden":
      return Object.freeze({ error: outreachForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: outreachRoleNotFound, ok: false });
    case "nothing_to_retire":
      return Object.freeze({
        error: Object.freeze({
          code: "nothing_to_retire",
          kind: "conflict",
        } as const),
        ok: false,
      });
    case "has_sent":
      return Object.freeze({
        error: Object.freeze({
          code: "role_sending_has_sent",
          kind: "conflict",
        } as const),
        ok: false,
      });
    case "campaign_live":
      return Object.freeze({
        error: Object.freeze({
          code: "role_campaign_live",
          kind: "conflict",
        } as const),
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
