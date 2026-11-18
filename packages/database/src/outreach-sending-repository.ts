import type {
  AddRoleSendingMailboxPortResult,
  CampaignSnapshot,
  LaunchCampaignPortResult,
  SetupRoleSendingPortResult,
  OutreachActor,
  OutreachSendingPort,
  RetiredSendingMailbox,
  RetireRoleSendingPortResult,
  RoleOutreachSetupSnapshot,
  SendingDomainAvailability,
  SendingDomainSnapshot,
  UpdateSendingInboxIdentityPortResult,
} from "@provena/application";
import {
  inboxWarmupStatuses,
  isCampaignLaunchGate,
  isSendingInboxOrigin,
  parseOutreachMemberCounts,
  sendingDomainStatuses,
  normalizeSendingForwardingDomain,
  isSendingForwardingDomainSelfReference,
  type CampaignLaunchGate,
  type InboxWarmupStatus,
  type SendingInboxSnapshot,
} from "@provena/domain";

/**
 * Adapt the guarded sending doors in `private` to the application port. The
 * functions are the authority; this adapter refuses to send a command it cannot
 * describe and refuses to believe a result it cannot verify.
 */

export type OutreachSendingQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type OutreachSendingErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumInboxesPerDomain = 50;
// PostgreSQL's integer ceiling: the sample counts are `integer` columns.
const maximumInteger = 2_147_483_647;
const maximumIdempotencyKeyLength = 200;
const maximumLocalPartLength = 64;
const maximumTextLength = 2_000;
const maximumPersonNameLength = 60;
const maximumTitleLength = 60;
const failureMessage = "Invalid outreach sending result.";

const domainStatuses: ReadonlySet<string> = new Set(sendingDomainStatuses);
// `private.record_sending_inbox_observation` accepts exactly this shape for a
// health status, so a row carrying anything else was not written by the sync.
const healthStatusPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const campaignStatuses: ReadonlySet<string> = new Set([
  "draft",
  "ready",
  "launched",
  "paused",
  "archived",
]);
const warmupStatuses: ReadonlySet<string> = new Set(inboxWarmupStatuses);

const summaryKeys = Object.freeze([
  "campaignId",
  "campaignLockVersion",
  "campaignSequenceSendable",
  "campaignStatus",
  "clientReviewedVersionId",
  "companyId",
  "companyName",
  "companyPrimaryDomain",
  "companySlug",
  "currentVersionId",
  "domainFailureCode",
  "domainName",
  "domainForwardingDomain",
  "domainOrderedAt",
  "domainProvisioningStartedAt",
  "domainStatus",
  "hiringManagerEmail",
  "hiringManagerName",
  "launchedVersionId",
  "policyInboxDailySendCap",
  "policyMinimumHealthScore",
  "policyMinimumWarmupHours",
  "memberCounts",
  "unusableRecipientNameCount",
  "roleId",
  "roleTitle",
  "sendingDomainId",
] as const);

const inboxKeys = Object.freeze([
  "inboxOrigin",
  "inboxClientConnectionStatus",
  "inboxHaltedAt",
  "inboxEmail",
  "inboxFirstName",
  "inboxHasSent",
  "inboxHealthStatus",
  "inboxIdentityStatus",
  "inboxId",
  "inboxLastHealthSyncAt",
  "inboxLastName",
  "inboxLocalPart",
  "inboxProviderReportedDailyCap",
  "inboxRetiredAt",
  "inboxSafeToSendAt",
  "inboxSlowRampEnabled",
  "inboxWarmupEnabled",
  "inboxWarmupHealthScore",
  "inboxWarmupInboxCount",
  "inboxWarmupSentCount",
  "inboxTitle",
  "inboxWarmupStartedAt",
  "inboxWarmupStatus",
] as const);

const orderKeys = Object.freeze([
  "orderedCampaignId",
  "orderedOutboxEventId",
  "orderedSendingDomainId",
  "outcome",
] as const);

const mailboxKeys = Object.freeze([
  "addedOutboxEventId",
  "addedSendingInboxId",
  "outcome",
] as const);

const identityKeys = Object.freeze(["outcome"] as const);

const retireKeys = Object.freeze(["outcome", "retiredMailboxes"] as const);

const launchKeys = Object.freeze([
  "effectiveDailyCap",
  "inboxWarmupHealthScore",
  "inboxWarmupStartedAt",
  "launchedCampaignStatus",
  "launchedLockVersion",
  "outcome",
  "policyMinimumHealthScore",
  "policyMinimumWarmupHours",
  "projectedSafeToSendAt",
  "unmetGates",
] as const);

const orderOutcomes: ReadonlySet<string> = new Set([
  "set_up",
  "already_set_up",
  "actor_forbidden",
  "role_not_found",
  "role_already_set_up",
  "domain_already_ordered",
  "inbox_required",
  "too_many_inboxes",
  "invalid_request",
]);
const mailboxOutcomes: ReadonlySet<string> = new Set([
  "added",
  "already_added",
  "actor_forbidden",
  "role_not_found",
  "domain_not_ready",
  "too_many_inboxes",
  "local_part_taken",
  "invalid_request",
]);
const identityOutcomes: ReadonlySet<string> = new Set([
  "updated",
  "actor_forbidden",
  "inbox_not_found",
  "already_sent",
  "identity_conflict",
  "invalid_request",
]);
const retireOutcomes: ReadonlySet<string> = new Set([
  "retired",
  "actor_forbidden",
  "role_not_found",
  "nothing_to_retire",
  "has_sent",
  "campaign_live",
]);
const launchOutcomes: ReadonlySet<string> = new Set([
  "launched",
  "already_launched",
  "blocked",
  "actor_forbidden",
  "campaign_not_found",
  "campaign_archived",
  "conflict",
]);
const availabilityOutcomes: ReadonlySet<string> = new Set([
  "unclaimed",
  "already_ordered",
  "actor_forbidden",
]);

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function normalizeUuidInput(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) fail();
  return value;
}

function readNullableUuid(value: unknown): string | null {
  if (value === null) return null;
  return readUuid(value);
}

function readText(value: unknown): string {
  if (typeof value !== "string" || value.length > maximumTextLength) fail();
  return value;
}

function readNullableText(value: unknown): string | null {
  if (value === null) return null;
  return readText(value);
}

function readForwardingDomain(value: unknown): string | null {
  if (value === null) return null;
  const domain = normalizeSendingForwardingDomain(value);
  if (domain === null || domain !== value) fail();
  return domain;
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) fail();
  return value;
}

function readNullableDate(value: unknown): Date | null {
  if (value === null) return null;
  return readDate(value);
}

function readSmallInt(
  value: unknown,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail();
  }
  return value;
}

function readNullableSmallInt(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  if (value === null) return null;
  return readSmallInt(value, minimum, maximum);
}

function readBigInt(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  fail();
}

function readNullableBigInt(value: unknown): bigint | null {
  if (value === null) return null;
  return readBigInt(value);
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") fail();
  return value;
}

function readMember<T extends string>(
  value: unknown,
  allowed: ReadonlySet<string>,
): T {
  if (typeof value !== "string" || !allowed.has(value)) fail();
  return value as T;
}

function readSingleRow(
  rows: unknown,
  expected: readonly string[],
): Readonly<Record<string, unknown>> {
  if (!Array.isArray(rows) || rows.length !== 1) fail();
  const [row] = rows;
  if (!isRecord(row) || !hasExactKeys(row, expected)) fail();
  return row;
}

function mapDomain(
  row: Readonly<Record<string, unknown>>,
): SendingDomainSnapshot | null {
  const id = readNullableUuid(row.sendingDomainId);
  if (id === null) return null;
  return Object.freeze({
    failureCode: readNullableText(row.domainFailureCode),
    domainName: readText(row.domainName),
    forwardingDomain: readForwardingDomain(row.domainForwardingDomain),
    id,
    orderedAt: readNullableDate(row.domainOrderedAt),
    provisioningStartedAt: readNullableDate(row.domainProvisioningStartedAt),
    status: readMember<SendingDomainSnapshot["status"]>(
      row.domainStatus,
      domainStatuses,
    ),
  });
}

function readHealthStatus(value: unknown): string {
  if (typeof value !== "string" || !healthStatusPattern.test(value)) fail();
  return value;
}

function mapCampaign(
  row: Readonly<Record<string, unknown>>,
): CampaignSnapshot | null {
  const id = readNullableUuid(row.campaignId);
  if (id === null) return null;
  return Object.freeze({
    clientReviewedVersionId: readNullableUuid(row.clientReviewedVersionId),
    currentVersionId: readNullableUuid(row.currentVersionId),
    id,
    launchedVersionId: readNullableUuid(row.launchedVersionId),
    lockVersion: readBigInt(row.campaignLockVersion),
    sequenceIsSendable: readBoolean(row.campaignSequenceSendable),
    status: readMember<CampaignSnapshot["status"]>(
      row.campaignStatus,
      campaignStatuses,
    ),
  });
}

function mapInbox(row: unknown): SendingInboxSnapshot {
  if (
    !isRecord(row) ||
    !hasExactKeys(row, inboxKeys) ||
    !isSendingInboxOrigin(row.inboxOrigin) ||
    (row.inboxClientConnectionStatus !== null &&
      row.inboxClientConnectionStatus !== "connected" &&
      row.inboxClientConnectionStatus !== "disconnecting" &&
      row.inboxClientConnectionStatus !== "disconnected") ||
    (row.inboxOrigin === "provisioned" &&
      row.inboxClientConnectionStatus !== null)
  )
    fail();
  return Object.freeze({
    origin: row.inboxOrigin,
    clientConnectionStatus: row.inboxClientConnectionStatus,
    haltedAt: readNullableDate(row.inboxHaltedAt),
    email: readText(row.inboxEmail),
    firstName: readText(row.inboxFirstName),
    hasSent: readBoolean(row.inboxHasSent),
    healthScore: readNullableSmallInt(row.inboxWarmupHealthScore, 0, 100),
    healthStatus: readHealthStatus(row.inboxHealthStatus),
    identityStatus: readMember<SendingInboxSnapshot["identityStatus"]>(
      row.inboxIdentityStatus,
      new Set(["pending", "verified", "mismatch"]),
    ),
    id: readUuid(row.inboxId),
    lastHealthSyncAt: readNullableDate(row.inboxLastHealthSyncAt),
    lastName: readText(row.inboxLastName),
    localPart: readText(row.inboxLocalPart),
    providerReportedDailyCap: readNullableSmallInt(
      row.inboxProviderReportedDailyCap,
      1,
      32_767,
    ),
    retiredAt: readNullableDate(row.inboxRetiredAt),
    slowRampEnabled: readBoolean(row.inboxSlowRampEnabled),
    title: readText(row.inboxTitle),
    warmupEnabled: readBoolean(row.inboxWarmupEnabled),
    warmupInboxCount: readNullableSmallInt(
      row.inboxWarmupInboxCount,
      0,
      maximumInteger,
    ),
    warmupSentCount: readNullableSmallInt(
      row.inboxWarmupSentCount,
      0,
      maximumInteger,
    ),
    warmupStartedAt: readNullableDate(row.inboxWarmupStartedAt),
    warmupStatus: readMember<InboxWarmupStatus>(
      row.inboxWarmupStatus,
      warmupStatuses,
    ),
  });
}

const retiredMailboxKeys = Object.freeze([
  "firstName",
  "lastName",
  "localPart",
  "title",
] as const);

/**
 * The mailboxes a retirement returned, so the setup dialog can reopen with the
 * same people. They cross as one JSON value for the same reason the order
 * carries them that way: an address paired with a different person's name is
 * worse than no prefill at all.
 */
function readRetiredMailboxes(
  value: unknown,
): readonly RetiredSendingMailbox[] {
  if (!Array.isArray(value) || value.length > maximumInboxesPerDomain) fail();
  return Object.freeze(
    value.map((entry) => {
      if (!isRecord(entry) || !hasExactKeys(entry, retiredMailboxKeys)) fail();
      return Object.freeze({
        firstName: readText(entry.firstName),
        lastName: readText(entry.lastName),
        localPart: readText(entry.localPart),
        title: readText(entry.title),
      });
    }),
  );
}

function mapUnmetGates(value: unknown): readonly CampaignLaunchGate[] {
  if (value === null) return Object.freeze([]);
  if (!Array.isArray(value)) fail();
  const gates = value.map((gate) => {
    if (!isCampaignLaunchGate(gate)) fail();
    return gate;
  });
  return Object.freeze(gates);
}

export function createOutreachSendingRepository(
  execute: OutreachSendingQueryExecutor,
  createError: OutreachSendingErrorFactory,
): OutreachSendingPort {
  async function loadInboxes(
    actor: OutreachActor,
    actorMemberId: string,
    actorAuthUserId: string,
    roleId: string,
  ): Promise<readonly SendingInboxSnapshot[]> {
    void actor;
    const rows = await execute`
      select
        loaded.inbox_origin as "inboxOrigin",
        loaded.inbox_client_connection_status as "inboxClientConnectionStatus",
        loaded.inbox_halted_at as "inboxHaltedAt",
        loaded.inbox_id as "inboxId",
        loaded.inbox_local_part as "inboxLocalPart",
        loaded.inbox_first_name as "inboxFirstName",
        loaded.inbox_last_name as "inboxLastName",
        loaded.inbox_title as "inboxTitle",
        loaded.inbox_email as "inboxEmail",
        loaded.inbox_warmup_status as "inboxWarmupStatus",
        loaded.inbox_warmup_enabled as "inboxWarmupEnabled",
        loaded.inbox_warmup_started_at as "inboxWarmupStartedAt",
        loaded.inbox_warmup_health_score as "inboxWarmupHealthScore",
        loaded.inbox_warmup_sent_count as "inboxWarmupSentCount",
        loaded.inbox_warmup_inbox_count as "inboxWarmupInboxCount",
        loaded.inbox_slow_ramp_enabled as "inboxSlowRampEnabled",
        loaded.inbox_provider_reported_daily_cap
          as "inboxProviderReportedDailyCap",
        loaded.inbox_safe_to_send_at as "inboxSafeToSendAt",
        loaded.inbox_health_status as "inboxHealthStatus",
        loaded.inbox_identity_status as "inboxIdentityStatus",
        loaded.inbox_last_health_sync_at as "inboxLastHealthSyncAt",
        loaded.inbox_has_sent as "inboxHasSent",
        loaded.inbox_retired_at as "inboxRetiredAt"
      from private.load_role_sending_inboxes_for_activation(
        ${actorMemberId}::pg_catalog.uuid,
        ${actorAuthUserId}::pg_catalog.uuid,
        ${roleId}::pg_catalog.uuid
      ) as loaded
    `;
    if (!Array.isArray(rows) || rows.length > maximumInboxesPerDomain) fail();
    return Object.freeze(rows.map((row) => mapInbox(row)));
  }

  return Object.freeze({
    addRoleSendingMailbox: async (
      command,
    ): Promise<AddRoleSendingMailboxPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          correlationId === null ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength ||
          command.localPart.trim() === "" ||
          command.localPart.length > maximumLocalPartLength ||
          command.firstName.trim() === "" ||
          command.firstName.length > maximumPersonNameLength ||
          command.lastName.trim() === "" ||
          command.lastName.length > maximumPersonNameLength ||
          command.title.trim() === "" ||
          command.title.length > maximumTitleLength
        ) {
          fail();
        }

        const rows = await execute`
          select
            added.outcome,
            added.sending_inbox_id as "addedSendingInboxId",
            added.outbox_event_id as "addedOutboxEventId"
          from private.add_role_sending_mailbox(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.localPart}::extensions.citext,
            ${command.firstName}::pg_catalog.text,
            ${command.lastName}::pg_catalog.text,
            ${command.title}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as added
        `;
        const row = readSingleRow(rows, mailboxKeys);
        const outcome = readMember<AddRoleSendingMailboxPortResult["outcome"]>(
          row.outcome,
          mailboxOutcomes,
        );
        if (outcome !== "added" && outcome !== "already_added") {
          return Object.freeze({ outcome });
        }

        return Object.freeze({
          outboxEventId: readUuid(row.addedOutboxEventId),
          outcome,
          sendingInboxId: readUuid(row.addedSendingInboxId),
        });
      } catch {
        throw createError();
      }
    },

    checkSendingDomainAvailability: async (
      actor,
      domainName,
    ): Promise<SendingDomainAvailability> => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          domainName === "" ||
          domainName.length > maximumTextLength
        ) {
          fail();
        }

        const rows = await execute`
          select checked.outcome
          from private.check_sending_domain_availability(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${domainName}::extensions.citext
          ) as checked
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return readMember<SendingDomainAvailability>(
          row.outcome,
          availabilityOutcomes,
        );
      } catch {
        throw createError();
      }
    },

    launchCampaign: async (command): Promise<LaunchCampaignPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const campaignId = normalizeUuidInput(command.campaignId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          campaignId === null ||
          correlationId === null ||
          (command.expectedLockVersion !== null &&
            (typeof command.expectedLockVersion !== "bigint" ||
              command.expectedLockVersion < BigInt(0)))
        ) {
          fail();
        }

        const rows = await execute`
          select
            launched.outcome,
            launched.unmet_gates as "unmetGates",
            launched.launched_campaign_status as "launchedCampaignStatus",
            launched.launched_lock_version as "launchedLockVersion",
            launched.inbox_warmup_started_at as "inboxWarmupStartedAt",
            launched.inbox_warmup_health_score as "inboxWarmupHealthScore",
            launched.projected_safe_to_send_at as "projectedSafeToSendAt",
            launched.effective_daily_cap as "effectiveDailyCap",
            launched.policy_minimum_warmup_hours as "policyMinimumWarmupHours",
            launched.policy_minimum_health_score as "policyMinimumHealthScore"
          from private.launch_campaign(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${campaignId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${correlationId}::pg_catalog.uuid
          ) as launched
        `;
        const row = readSingleRow(rows, launchKeys);
        return Object.freeze({
          effectiveDailyCap: readNullableSmallInt(
            row.effectiveDailyCap,
            1,
            32_767,
          ),
          healthScore: readNullableSmallInt(row.inboxWarmupHealthScore, 0, 100),
          lockVersion: readNullableBigInt(row.launchedLockVersion),
          minimumHealthScore: readSmallInt(
            row.policyMinimumHealthScore,
            0,
            100,
          ),
          minimumWarmupHours: readSmallInt(
            row.policyMinimumWarmupHours,
            1,
            8_760,
          ),
          outcome: readMember<LaunchCampaignPortResult["outcome"]>(
            row.outcome,
            launchOutcomes,
          ),
          safeToSendAt: readNullableDate(row.projectedSafeToSendAt),
          unmetGates: mapUnmetGates(row.unmetGates),
          warmupStartedAt: readNullableDate(row.inboxWarmupStartedAt),
        });
      } catch {
        throw createError();
      }
    },

    loadRoleOutreachSetup: async (
      actor,
      roleId,
    ): Promise<RoleOutreachSetupSnapshot | null> => {
      try {
        const actorMemberId = normalizeUuidInput(actor.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (actorMemberId === null || actorAuthUserId === null) fail();
        // A Role identifier that is not a UUID cannot name a Role, so the
        // caller is told the Role is absent without spending a query.
        if (normalizedRoleId === null) return null;

        const rows = await execute`
          select
            loaded.role_id as "roleId",
            loaded.role_title as "roleTitle",
            loaded.company_id as "companyId",
            loaded.company_name as "companyName",
            loaded.company_primary_domain as "companyPrimaryDomain",
            loaded.company_slug as "companySlug",
            loaded.hiring_manager_name as "hiringManagerName",
            loaded.hiring_manager_email as "hiringManagerEmail",
            loaded.sending_domain_id as "sendingDomainId",
            loaded.domain_name as "domainName",
            loaded.forwarding_domain as "domainForwardingDomain",
            loaded.domain_status as "domainStatus",
            loaded.domain_ordered_at as "domainOrderedAt",
            loaded.domain_provisioning_started_at
              as "domainProvisioningStartedAt",
            loaded.domain_failure_code as "domainFailureCode",
            loaded.campaign_id as "campaignId",
            loaded.campaign_status as "campaignStatus",
            loaded.campaign_lock_version as "campaignLockVersion",
            loaded.current_version_id as "currentVersionId",
            loaded.launched_version_id as "launchedVersionId",
            loaded.client_reviewed_version_id as "clientReviewedVersionId",
            loaded.campaign_sequence_sendable as "campaignSequenceSendable",
            loaded.member_counts_json as "memberCounts",
            private.load_role_unusable_recipient_name_count(
              ${actorMemberId}::pg_catalog.uuid,
              ${actorAuthUserId}::pg_catalog.uuid,
              ${normalizedRoleId}::pg_catalog.uuid
            ) as "unusableRecipientNameCount",
            loaded.policy_minimum_warmup_hours as "policyMinimumWarmupHours",
            loaded.policy_minimum_health_score as "policyMinimumHealthScore",
            loaded.policy_inbox_daily_send_cap as "policyInboxDailySendCap"
          from private.load_role_outreach_summary_with_forwarding(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid
          ) as loaded
        `;
        // No row at all means the caller is not an active Member; one row with
        // a null Role identifier means the Role does not exist.
        const row = readSingleRow(rows, summaryKeys);
        if (readNullableUuid(row.roleId) === null) return null;

        const memberCounts = parseOutreachMemberCounts(row.memberCounts);
        if (memberCounts === null) fail();
        const unusableRecipientNameCount = readSmallInt(
          row.unusableRecipientNameCount,
          0,
          2_147_483_647,
        );
        const domain = mapDomain(row);
        const inboxes = await loadInboxes(
          actor,
          actorMemberId,
          actorAuthUserId,
          normalizedRoleId,
        );

        return Object.freeze({
          campaign: mapCampaign(row),
          companyId: readUuid(row.companyId),
          companyName: readText(row.companyName),
          companyPrimaryDomain: readNullableText(row.companyPrimaryDomain),
          companySlug: readText(row.companySlug),
          domain,
          hiringManagerEmail: readNullableText(row.hiringManagerEmail),
          hiringManagerName: readNullableText(row.hiringManagerName),
          inboxes,
          policy: Object.freeze({
            inboxDailySendCap: readSmallInt(
              row.policyInboxDailySendCap,
              1,
              1_000,
            ),
            minimumHealthScore: readSmallInt(
              row.policyMinimumHealthScore,
              0,
              100,
            ),
            minimumWarmupHours: readSmallInt(
              row.policyMinimumWarmupHours,
              1,
              8_760,
            ),
          }),
          memberCounts,
          unusableRecipientNameCount,
          roleId: readUuid(row.roleId),
          roleTitle: readText(row.roleTitle),
        });
      } catch {
        throw createError();
      }
    },

    retireRoleSending: async (
      command,
    ): Promise<RetireRoleSendingPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          correlationId === null
        ) {
          fail();
        }

        const rows = await execute`
          select
            retired.outcome,
            retired.retired_mailboxes as "retiredMailboxes"
          from private.retire_role_sending(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as retired
        `;
        const row = readSingleRow(rows, retireKeys);
        const outcome = readMember<RetireRoleSendingPortResult["outcome"]>(
          row.outcome,
          retireOutcomes,
        );
        if (outcome !== "retired") return Object.freeze({ outcome });

        return Object.freeze({
          mailboxes: readRetiredMailboxes(row.retiredMailboxes),
          outcome,
        });
      } catch {
        throw createError();
      }
    },

    setupRoleSending: async (command): Promise<SetupRoleSendingPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const inboxes = [...command.inboxes];
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          correlationId === null ||
          inboxes.length === 0 ||
          inboxes.length > maximumInboxesPerDomain ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength ||
          command.domainName === "" ||
          command.domainName.length > maximumTextLength ||
          command.forwardingDomain == null ||
          normalizeSendingForwardingDomain(command.forwardingDomain) !==
            command.forwardingDomain ||
          isSendingForwardingDomainSelfReference(
            command.forwardingDomain,
            command.domainName,
          ) ||
          inboxes.some(
            (inbox) =>
              inbox.localPart.trim() === "" ||
              inbox.localPart.length > maximumTextLength ||
              inbox.firstName.trim() === "" ||
              inbox.firstName.length > maximumPersonNameLength ||
              inbox.lastName.trim() === "" ||
              inbox.lastName.length > maximumPersonNameLength ||
              inbox.title.trim() === "" ||
              inbox.title.length > maximumTitleLength,
          )
        ) {
          fail();
        }

        // The mailboxes cross as one JSON value rather than parallel arrays, so
        // an address can never be paired with a different mailbox's person.
        const rows = await execute`
          select
            ordered.outcome,
            ordered.sending_domain_id as "orderedSendingDomainId",
            ordered.campaign_id as "orderedCampaignId",
            ordered.outbox_event_id as "orderedOutboxEventId"
          from private.setup_role_sending(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.domainName}::extensions.citext,
            ${command.forwardingDomain}::pg_catalog.text,
            ${JSON.stringify(inboxes)}::pg_catalog.jsonb,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as ordered
        `;
        const row = readSingleRow(rows, orderKeys);
        const outcome = readMember<SetupRoleSendingPortResult["outcome"]>(
          row.outcome,
          orderOutcomes,
        );
        if (outcome !== "set_up" && outcome !== "already_set_up") {
          return Object.freeze({ outcome });
        }

        return Object.freeze({
          campaignId: readNullableUuid(row.orderedCampaignId),
          outboxEventId: readUuid(row.orderedOutboxEventId),
          outcome,
          sendingDomainId: readUuid(row.orderedSendingDomainId),
        });
      } catch {
        throw createError();
      }
    },

    updateSendingInboxIdentity: async (
      command,
    ): Promise<UpdateSendingInboxIdentityPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const sendingInboxId = normalizeUuidInput(command.sendingInboxId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          sendingInboxId === null ||
          correlationId === null ||
          command.firstName.trim() === "" ||
          command.firstName.length > maximumPersonNameLength ||
          command.lastName.trim() === "" ||
          command.lastName.length > maximumPersonNameLength ||
          command.title.trim() === "" ||
          command.title.length > maximumTitleLength ||
          command.expectedFirstName.trim() === "" ||
          command.expectedFirstName.length > maximumPersonNameLength ||
          command.expectedLastName.trim() === "" ||
          command.expectedLastName.length > maximumPersonNameLength ||
          command.expectedTitle.trim() === "" ||
          command.expectedTitle.length > maximumTitleLength
        ) {
          fail();
        }

        const rows = await execute`
          select updated.outcome
          from private.update_sending_inbox_identity(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${sendingInboxId}::pg_catalog.uuid,
            ${command.expectedFirstName}::pg_catalog.text,
            ${command.expectedLastName}::pg_catalog.text,
            ${command.expectedTitle}::pg_catalog.text,
            ${command.firstName}::pg_catalog.text,
            ${command.lastName}::pg_catalog.text,
            ${command.title}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as updated
        `;
        const row = readSingleRow(rows, identityKeys);
        return Object.freeze({
          outcome: readMember<UpdateSendingInboxIdentityPortResult["outcome"]>(
            row.outcome,
            identityOutcomes,
          ),
        });
      } catch {
        throw createError();
      }
    },
  } satisfies OutreachSendingPort);
}
