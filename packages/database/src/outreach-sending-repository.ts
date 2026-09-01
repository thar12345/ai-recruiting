import type {
  AssignSendingInboxCommand,
  AssignSendingInboxPortResult,
  CampaignSnapshot,
  ConfigureInboxDailyCapPortResult,
  LaunchCampaignPortResult,
  OrderSendingDomainPortResult,
  OutreachActor,
  OutreachSendingPort,
  RoleOutreachSetupSnapshot,
  SendingDomainAvailability,
  SendingDomainSnapshot,
} from "@provena/application";
import {
  inboxWarmupStatuses,
  isCampaignLaunchGate,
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
const maximumIdempotencyKeyLength = 200;
const maximumTextLength = 2_000;
const failureMessage = "Invalid outreach sending result.";
const assignOutcomes = new Set([
  "actor_forbidden",
  "already_assigned",
  "assigned",
  "inbox_held",
  "inbox_not_found",
  "inbox_other_company",
  "role_not_found",
]);

const domainStatuses: ReadonlySet<string> = new Set([
  "requested",
  "provisioning",
  "warming",
  "ready",
  "failed",
  "retired",
]);
const campaignStatuses: ReadonlySet<string> = new Set([
  "draft",
  "ready",
  "launched",
  "paused",
  "archived",
]);
const warmupStatuses: ReadonlySet<string> = new Set(inboxWarmupStatuses);

const summaryKeys = Object.freeze([
  "campaignDailyCapOverride",
  "campaignId",
  "campaignLockVersion",
  "campaignSendingInboxId",
  "campaignStatus",
  "clientReviewedVersionId",
  "companyId",
  "companyName",
  "companySlug",
  "currentVersionId",
  "domainName",
  "domainOrderedAt",
  "domainStatus",
  "hiringManagerEmail",
  "hiringManagerName",
  "launchedVersionId",
  "policyMinimumHealthScore",
  "policyMinimumWarmupHours",
  "publishedMemberCount",
  "roleId",
  "roleTitle",
  "senderDisplayName",
  "sendingDomainId",
  "signatureText",
] as const);

const inboxKeys = Object.freeze([
  "inboxDailyCap",
  "inboxAssignedRoleId",
  "inboxDailyCapCeiling",
  "inboxEmail",
  "inboxHealthStatus",
  "inboxId",
  "inboxLastHealthSyncAt",
  "inboxLocalPart",
  "inboxProviderAccountType",
  "inboxRetiredAt",
  "inboxSafeToSendAt",
  "inboxSlowRampEnabled",
  "inboxWarmupEnabled",
  "inboxWarmupHealthScore",
  "inboxWarmupStartedAt",
  "inboxWarmupStatus",
] as const);

const orderKeys = Object.freeze([
  "orderedCampaignId",
  "orderedOutboxEventId",
  "orderedSendingDomainId",
  "outcome",
] as const);

const capKeys = Object.freeze([
  "configuredDailyCap",
  "configuredDailyCapCeiling",
  "outcome",
] as const);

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
  "ordered",
  "already_ordered",
  "actor_forbidden",
  "role_not_found",
  "domain_already_ordered",
  "inbox_not_function_named",
  "inbox_required",
  "invalid_request",
]);
const capOutcomes: ReadonlySet<string> = new Set([
  "configured",
  "unchanged",
  "actor_forbidden",
  "inbox_not_found",
  "account_type_unknown",
  "cap_above_ceiling",
  "cap_raise_forbidden",
  "cap_out_of_range",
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
    domainName: readText(row.domainName),
    id,
    orderedAt: readNullableDate(row.domainOrderedAt),
    status: readMember<SendingDomainSnapshot["status"]>(
      row.domainStatus,
      domainStatuses,
    ),
  });
}

function mapCampaign(
  row: Readonly<Record<string, unknown>>,
): CampaignSnapshot | null {
  const id = readNullableUuid(row.campaignId);
  if (id === null) return null;
  return Object.freeze({
    clientReviewedVersionId: readNullableUuid(row.clientReviewedVersionId),
    currentVersionId: readNullableUuid(row.currentVersionId),
    dailyCapOverride: readNullableSmallInt(
      row.campaignDailyCapOverride,
      1,
      32_767,
    ),
    id,
    launchedVersionId: readNullableUuid(row.launchedVersionId),
    lockVersion: readBigInt(row.campaignLockVersion),
    sendingInboxId: readNullableUuid(row.campaignSendingInboxId),
    senderDisplayName: readNullableText(row.senderDisplayName),
    signatureText: readNullableText(row.signatureText),
    status: readMember<CampaignSnapshot["status"]>(
      row.campaignStatus,
      campaignStatuses,
    ),
  });
}

function mapInbox(row: unknown): SendingInboxSnapshot {
  if (!isRecord(row) || !hasExactKeys(row, inboxKeys)) fail();
  return Object.freeze({
    assignedRoleId: readNullableUuid(row.inboxAssignedRoleId),
    dailyCap: readNullableSmallInt(row.inboxDailyCap, 1, 32_767),
    dailyCapCeiling: readNullableSmallInt(row.inboxDailyCapCeiling, 1, 32_767),
    email: readText(row.inboxEmail),
    healthScore: readNullableSmallInt(row.inboxWarmupHealthScore, 0, 100),
    id: readUuid(row.inboxId),
    localPart: readText(row.inboxLocalPart),
    providerAccountType: readNullableText(row.inboxProviderAccountType),
    retiredAt: readNullableDate(row.inboxRetiredAt),
    slowRampEnabled: readBoolean(row.inboxSlowRampEnabled),
    warmupEnabled: readBoolean(row.inboxWarmupEnabled),
    warmupStartedAt: readNullableDate(row.inboxWarmupStartedAt),
    warmupStatus: readMember<InboxWarmupStatus>(
      row.inboxWarmupStatus,
      warmupStatuses,
    ),
  });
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
    sendingDomainId: string,
  ): Promise<readonly SendingInboxSnapshot[]> {
    void actor;
    const rows = await execute`
      select
        loaded.inbox_id as "inboxId",
        loaded.inbox_local_part as "inboxLocalPart",
        loaded.inbox_email as "inboxEmail",
        loaded.inbox_warmup_status as "inboxWarmupStatus",
        loaded.inbox_warmup_enabled as "inboxWarmupEnabled",
        loaded.inbox_warmup_started_at as "inboxWarmupStartedAt",
        loaded.inbox_warmup_health_score as "inboxWarmupHealthScore",
        loaded.inbox_slow_ramp_enabled as "inboxSlowRampEnabled",
        loaded.inbox_provider_account_type as "inboxProviderAccountType",
        loaded.inbox_daily_cap as "inboxDailyCap",
        loaded.inbox_daily_cap_ceiling as "inboxDailyCapCeiling",
        loaded.inbox_safe_to_send_at as "inboxSafeToSendAt",
        loaded.inbox_health_status as "inboxHealthStatus",
        loaded.inbox_last_health_sync_at as "inboxLastHealthSyncAt",
        loaded.inbox_retired_at as "inboxRetiredAt",
        loaded.inbox_assigned_role_id as "inboxAssignedRoleId"
      from private.load_sending_inboxes(
        ${actorMemberId}::pg_catalog.uuid,
        ${actorAuthUserId}::pg_catalog.uuid,
        ${sendingDomainId}::pg_catalog.uuid
      ) as loaded
    `;
    if (!Array.isArray(rows) || rows.length > maximumInboxesPerDomain) fail();
    return Object.freeze(rows.map((row) => mapInbox(row)));
  }

  async function assignSendingInbox(
    command: AssignSendingInboxCommand,
  ): Promise<AssignSendingInboxPortResult> {
    const rows = await execute`
      select
  assigned.outcome as "outcome",
  assigned.held_by_role_id as "heldByRoleId"
      from private.assign_sending_inbox(
  ${normalizeUuidInput(command.actorMemberId)}::pg_catalog.uuid,
  ${normalizeUuidInput(command.actorAuthUserId)}::pg_catalog.uuid,
  ${normalizeUuidInput(command.sendingInboxId)}::pg_catalog.uuid,
  ${normalizeUuidInput(command.roleId)}::pg_catalog.uuid
      ) as assigned
    `;
    const row = Array.isArray(rows) ? rows.at(0) : undefined;
    if (!isRecord(row)) fail();
    const outcome = row.outcome;
    if (typeof outcome !== "string" || !assignOutcomes.has(outcome)) fail();
    return Object.freeze({
      heldByRoleId: readNullableUuid(row.heldByRoleId),
      outcome: outcome as AssignSendingInboxPortResult["outcome"],
    });
  }

  return Object.freeze({
    assignSendingInbox,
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

    configureInboxDailyCap: async (
      command,
    ): Promise<ConfigureInboxDailyCapPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const sendingInboxId = normalizeUuidInput(command.sendingInboxId);
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          sendingInboxId === null ||
          !Number.isSafeInteger(command.dailyCap) ||
          command.dailyCap < 1 ||
          command.dailyCap > 32_767
        ) {
          fail();
        }

        const rows = await execute`
          select
            configured.outcome,
            configured.configured_daily_cap as "configuredDailyCap",
            configured.configured_daily_cap_ceiling
              as "configuredDailyCapCeiling"
          from private.configure_inbox_daily_cap(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${sendingInboxId}::pg_catalog.uuid,
            ${command.dailyCap}::pg_catalog.int2
          ) as configured
        `;
        const row = readSingleRow(rows, capKeys);
        return Object.freeze({
          dailyCap: readNullableSmallInt(row.configuredDailyCap, 1, 32_767),
          dailyCapCeiling: readNullableSmallInt(
            row.configuredDailyCapCeiling,
            1,
            32_767,
          ),
          outcome: readMember<ConfigureInboxDailyCapPortResult["outcome"]>(
            row.outcome,
            capOutcomes,
          ),
        });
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
            loaded.company_slug as "companySlug",
            loaded.hiring_manager_name as "hiringManagerName",
            loaded.hiring_manager_email as "hiringManagerEmail",
            loaded.sending_domain_id as "sendingDomainId",
            loaded.domain_name as "domainName",
            loaded.domain_status as "domainStatus",
            loaded.domain_ordered_at as "domainOrderedAt",
            loaded.campaign_id as "campaignId",
            loaded.campaign_status as "campaignStatus",
            loaded.campaign_lock_version as "campaignLockVersion",
            loaded.current_version_id as "currentVersionId",
            loaded.launched_version_id as "launchedVersionId",
            loaded.client_reviewed_version_id as "clientReviewedVersionId",
            loaded.sender_display_name as "senderDisplayName",
            loaded.signature_text as "signatureText",
            loaded.campaign_sending_inbox_id as "campaignSendingInboxId",
            loaded.campaign_daily_cap_override as "campaignDailyCapOverride",
            loaded.published_member_count as "publishedMemberCount",
            loaded.policy_minimum_warmup_hours as "policyMinimumWarmupHours",
            loaded.policy_minimum_health_score as "policyMinimumHealthScore"
          from private.load_role_outreach_summary(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid
          ) as loaded
        `;
        // No row at all means the caller is not an active Member; one row with
        // a null Role identifier means the Role does not exist.
        const row = readSingleRow(rows, summaryKeys);
        if (readNullableUuid(row.roleId) === null) return null;

        const domain = mapDomain(row);
        const inboxes =
          domain === null
            ? Object.freeze([])
            : await loadInboxes(
                actor,
                actorMemberId,
                actorAuthUserId,
                domain.id,
              );

        return Object.freeze({
          campaign: mapCampaign(row),
          companyId: readUuid(row.companyId),
          companyName: readText(row.companyName),
          companySlug: readText(row.companySlug),
          domain,
          hiringManagerEmail: readNullableText(row.hiringManagerEmail),
          hiringManagerName: readNullableText(row.hiringManagerName),
          inboxes,
          policy: Object.freeze({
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
          publishedMemberCount: Number(readBigInt(row.publishedMemberCount)),
          roleId: readUuid(row.roleId),
          roleTitle: readText(row.roleTitle),
        });
      } catch {
        throw createError();
      }
    },

    orderSendingDomain: async (
      command,
    ): Promise<OrderSendingDomainPortResult> => {
      try {
        const actorMemberId = normalizeUuidInput(command.actorMemberId);
        const actorAuthUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const localParts = [...command.localParts];
        if (
          actorMemberId === null ||
          actorAuthUserId === null ||
          roleId === null ||
          correlationId === null ||
          localParts.length === 0 ||
          localParts.length > maximumInboxesPerDomain ||
          command.idempotencyKey.trim() === "" ||
          command.idempotencyKey.length > maximumIdempotencyKeyLength ||
          command.domainName === "" ||
          command.domainName.length > maximumTextLength ||
          command.senderDisplayName.trim() === "" ||
          command.signatureText.trim() === "" ||
          command.senderDisplayName.length > maximumTextLength ||
          command.signatureText.length > maximumTextLength
        ) {
          fail();
        }

        const rows = await execute`
          select
            ordered.outcome,
            ordered.ordered_sending_domain_id as "orderedSendingDomainId",
            ordered.ordered_campaign_id as "orderedCampaignId",
            ordered.ordered_outbox_event_id as "orderedOutboxEventId"
          from private.order_sending_domain(
            ${actorMemberId}::pg_catalog.uuid,
            ${actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.domainName}::extensions.citext,
            ${localParts}::pg_catalog.text[],
            ${command.senderDisplayName}::pg_catalog.text,
            ${command.signatureText}::pg_catalog.text,
            ${command.idempotencyKey}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as ordered
        `;
        const row = readSingleRow(rows, orderKeys);
        const outcome = readMember<OrderSendingDomainPortResult["outcome"]>(
          row.outcome,
          orderOutcomes,
        );
        if (outcome !== "ordered" && outcome !== "already_ordered") {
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
  } satisfies OutreachSendingPort);
}
