import type {
  EnqueueLeadsAddResult,
  FrozenReleaseBatch,
  FrozenReleaseMember,
  LeadsAddClaim,
  LeadsAddResolution,
  OpenReleaseBatch,
  ReleaseCampaign,
  SendingReleaseMembersResult,
  SendingReleaseEffectAdmissionResult,
  ReleaseOpening,
  ReleaseScanCursor,
  ReleaseSafetyCheck,
  ReleaseSafetyReason,
  SendingReleaseStore,
  SettleLeadsAddResult,
  SettleLeadsAddBatchResult,
  SettlePendingEnrollmentsResult,
} from "@provena/application";
import {
  sendingReleaseOpeningStates,
  type SendingReleaseOpeningState,
} from "@provena/domain";

import { isDatabaseTimeout } from "./database-timeout.ts";

/**
 * The release worker's store over M10's protected functions.
 *
 * Every result is validated before it leaves this file. The functions return
 * closed token vocabularies and the worker branches on them to decide whether a
 * paid, irreversible provider mutation happens, so a token this adapter does not
 * recognise is refused rather than passed along as an unknown string.
 *
 * The provider is never reached from here. These are reads and durable writes
 * only; the HTTP call happens between two of them, in the application layer.
 */

export type SendingReleaseQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type SendingReleaseEffectAdmissionStoreInput = Readonly<{
  controlRequestId: string;
  expectedClaimToken: string;
  expectedClaimGeneration: number;
  expectedEffectClaimToken: string;
  expectedEffectClaimGeneration: number;
  providerCredentialSha256: string;
  correlationId: string;
}>;

export type SendingReleaseRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class SendingReleaseRepositoryError extends Error {
  readonly code: SendingReleaseRepositoryErrorCode;

  constructor(code: SendingReleaseRepositoryErrorCode) {
    super(`Sending release repository failure: ${code}.`);
    this.name = "SendingReleaseRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: SendingReleaseRepositoryErrorCode) => Error;

const defaultErrorFactory: ErrorFactory = (code) =>
  new SendingReleaseRepositoryError(code);

/** The store's members under names unambiguous on the runtime `Database`
 * handle, where several ports meet. `sendingReleaseStoreFor` maps them back. */
export interface SendingReleaseDatabaseStore {
  readonly admitSendingReleaseEffect: (
    input: SendingReleaseEffectAdmissionStoreInput,
  ) => Promise<SendingReleaseEffectAdmissionResult>;
  readonly listReleaseCampaigns: SendingReleaseStore["listReleaseCampaigns"];
  readonly listOpenReleaseBatches: SendingReleaseStore["listOpenReleaseBatches"];
  readonly loadReleaseBatch: SendingReleaseStore["loadReleaseBatch"];
  readonly loadReleaseOpening: SendingReleaseStore["loadReleaseOpening"];
  readonly checkReleaseSafety: SendingReleaseStore["checkReleaseSafety"];
  readonly releaseMembers: SendingReleaseStore["releaseMembers"];
  readonly requestReleaseDayAuthorization: SendingReleaseStore["requestDayAuthorization"];
  readonly enqueueLeadsAddControl: SendingReleaseStore["enqueueLeadsAddControl"];
  readonly claimLeadsAddControl: SendingReleaseStore["claimLeadsAddControl"];
  readonly recoverPreDispatchLeadsAddControl: SendingReleaseStore["recoverPreDispatchLeadsAddControl"];
  readonly markLeadsAddDispatched: SendingReleaseStore["markLeadsAddDispatched"];
  readonly settleLeadsAddControl: SendingReleaseStore["settleLeadsAddControl"];
  readonly retryLeadsAddControl: SendingReleaseStore["retryLeadsAddControl"];
  readonly settleNotDispatchedLeadsAdd: SendingReleaseStore["settleNotDispatchedLeadsAdd"];
  readonly settleTerminalLeadsAddFailure: SendingReleaseStore["settleTerminalLeadsAddFailure"];
  readonly settleLeadsAddBatch: SendingReleaseStore["settleLeadsAddBatch"];
  readonly settlePendingEnrollments: SendingReleaseStore["settlePendingEnrollments"];
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
const hashPattern = /^[a-f0-9]{64}$/u;
const credentialHashPattern = /^sha256:[a-f0-9]{64}$/u;

const releaseOutcomes: ReadonlySet<string> = new Set([
  "released",
  "replayed",
  "nothing_released",
  "invalid_request",
  "not_found",
  "role_not_found",
  "role_brain_not_approved",
  "campaign_not_live",
  "client_review_required",
  "copy_not_serialized",
  "mailbox_not_releasable",
  "day_not_authorized",
  "day_evidence_incomplete",
  "outside_window",
  "no_capacity",
  "request_conflict",
  "send_check_unavailable",
]);
const batchStates: ReadonlySet<string> = new Set([
  "prepared",
  "running",
  "ambiguous",
  "partially_settled",
  "settled",
  "failed",
]);
const openStates: ReadonlySet<string> = new Set([
  "prepared",
  "running",
  "ambiguous",
  "partially_settled",
]);
const memberOutcomes: ReadonlySet<string> = new Set([
  "not_observed",
  "accepted",
  "definitely_refused",
  "not_dispatched",
]);
const safetyReasons: ReadonlySet<string> = new Set([
  "clear",
  "invalid_request",
  "batch_not_found",
  "batch_terminal",
  "nothing_unsettled",
  "role_not_found",
  "campaign_not_live",
  "mailbox_not_releasable",
  "day_not_authorized",
  "outside_window",
  "suppression_found",
  "prior_role_contact",
  "concurrent_outreach",
  "outcome_uncertain",
  "connection_unavailable",
]);
const enqueueOutcomes: ReadonlySet<string> = new Set([
  "enqueued",
  "replayed",
  "fingerprint_conflict",
  "not_found",
]);
const claimOutcomes: ReadonlySet<string> = new Set([
  "claimed",
  "missing",
  "stale",
  "in_flight",
  "predecessor_unresolved",
  "fingerprint_conflict",
  "completed",
]);
const leadsAddResolutions: ReadonlySet<string> = new Set([
  "confirmed",
  "absent",
  "rejected_retryable",
  "rejected_permanently",
  "ambiguous",
  "not_dispatched",
]);
const settleOutcomes: ReadonlySet<string> = new Set([
  "settled",
  "stale",
  "missing",
]);
const settlementOutcomes: ReadonlySet<string> = new Set([
  "accepted",
  "definitely_refused",
  "pending_evidence",
  "already_settled",
  "not_found",
]);
const openingStates: ReadonlySet<string> = new Set(sendingReleaseOpeningStates);
const dayOutcomes: ReadonlySet<string> = new Set([
  "requested",
  "replayed",
  "stale",
  "not_found",
  "no_ledger_day",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

async function runQuery(
  createError: ErrorFactory,
  query: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await query();
  } catch {
    throw createError("query_failed");
  }
}

function rows(
  createError: ErrorFactory,
  value: unknown,
): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) throw createError("invalid_result");
  return value.map((row: unknown) => {
    if (!isRecord(row)) throw createError("invalid_result");
    return row;
  });
}

function optionalRow(
  createError: ErrorFactory,
  value: unknown,
): Record<string, unknown> | null {
  const read = rows(createError, value);
  if (read.length === 0) return null;
  if (read.length !== 1) throw createError("invalid_result");
  return read[0] ?? null;
}

function token<T extends string>(
  createError: ErrorFactory,
  value: unknown,
  allowed: ReadonlySet<string>,
): T {
  if (typeof value !== "string" || !allowed.has(value))
    throw createError("invalid_result");
  return value as T;
}

function uuid(createError: ErrorFactory, value: unknown): string {
  if (!isUuid(value)) throw createError("invalid_result");
  return value;
}

function hash(createError: ErrorFactory, value: unknown): string {
  if (typeof value !== "string" || !hashPattern.test(value))
    throw createError("invalid_result");
  return value;
}

function nullableUuid(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  return value === null ? null : uuid(createError, value);
}

function count(createError: ErrorFactory, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw createError("invalid_result");
  return value;
}

function positive(createError: ErrorFactory, value: unknown): number {
  const read = count(createError, value);
  if (read < 1) throw createError("invalid_result");
  return read;
}

/** PostgreSQL bigint values cross the driver as decimal text. Keep that
 * representation until the application boundary, then refuse anything that
 * cannot be represented exactly by JavaScript. */
function positiveBigint(createError: ErrorFactory, value: unknown): number {
  if (typeof value === "number") return positive(createError, value);
  if (typeof value !== "string" || !/^[1-9][0-9]*$/u.test(value))
    throw createError("invalid_result");
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw createError("invalid_result");
  return parsed;
}

/** A `date` column arrives as a Date or an ISO day depending on the driver
 * path; both are reduced to the stored day, never to a local calendar date. */
function day(createError: ErrorFactory, value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString().slice(0, 10);
  if (typeof value === "string" && dayPattern.test(value)) return value;
  throw createError("invalid_result");
}

function nullableDay(createError: ErrorFactory, value: unknown): string | null {
  return value === null ? null : day(createError, value);
}

function text(createError: ErrorFactory, value: unknown): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > 2_000)
    throw createError("invalid_result");
  return value;
}

function nullableText(
  createError: ErrorFactory,
  value: unknown,
): string | null {
  return value === null ? null : text(createError, value);
}

function timestamp(createError: ErrorFactory, value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString();
  if (typeof value === "string" && !Number.isNaN(Date.parse(value)))
    return new Date(value).toISOString();
  throw createError("invalid_result");
}

export function createSendingReleaseRepository(
  execute: SendingReleaseQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): SendingReleaseDatabaseStore {
  return Object.freeze({
    async admitSendingReleaseEffect(
      input: SendingReleaseEffectAdmissionStoreInput,
    ) {
      if (
        !isUuid(input.controlRequestId) ||
        !isUuid(input.expectedClaimToken) ||
        !Number.isSafeInteger(input.expectedClaimGeneration) ||
        input.expectedClaimGeneration < 1 ||
        !isUuid(input.expectedEffectClaimToken) ||
        !Number.isSafeInteger(input.expectedEffectClaimGeneration) ||
        input.expectedEffectClaimGeneration < 1 ||
        !credentialHashPattern.test(input.providerCredentialSha256) ||
        !isUuid(input.correlationId)
      )
        throw createError("invalid_input");
      let result: unknown;
      try {
        result = await execute`
          select private.admit_sending_release_effect(
            ${input.controlRequestId}::uuid,
            ${input.expectedClaimToken}::uuid,
            ${input.expectedClaimGeneration}::bigint,
            ${input.expectedEffectClaimToken}::uuid,
            ${input.expectedEffectClaimGeneration}::bigint,
            ${input.providerCredentialSha256}::text,
            ${input.correlationId}::uuid
          ) as result
        `;
      } catch (error) {
        if (isDatabaseTimeout(error))
          return Object.freeze({
            outcome: "unavailable" as const,
            cause: "database_timeout" as const,
          });
        throw createError("query_failed");
      }
      const row = optionalRow(createError, result);
      if (row === null || !isRecord(row.result))
        throw createError("invalid_result");
      const value = row.result;
      if (
        (value.outcome === "admitted" || value.outcome === "replayed") &&
        isUuid(value.admissionId)
      )
        return Object.freeze({
          outcome: value.outcome,
          admissionId: value.admissionId,
        });
      const contactPolicyReason = [
        "prior_role_contact",
        "concurrent_outreach",
        "outcome_uncertain",
      ] as const;
      const policyDenial = contactPolicyReason.find(
        (reason) => value.outcome === "denied" && value.reason === reason,
      );
      if (policyDenial !== undefined)
        return { outcome: "denied" as const, reason: policyDenial };
      const denied = new Map<string, SendingReleaseEffectAdmissionResult>([
        [
          "authorization_missing",
          { outcome: "denied", reason: "authorization_missing" },
        ],
        [
          "authorization_expired",
          { outcome: "denied", reason: "authorization_expired" },
        ],
        [
          "authorization_revoked",
          { outcome: "denied", reason: "authorization_revoked" },
        ],
        [
          "capability_evidence_expired",
          { outcome: "denied", reason: "capability_evidence_expired" },
        ],
        [
          "provider_connection_unavailable",
          { outcome: "denied", reason: "provider_connection_unavailable" },
        ],
        [
          "provider_binding_mismatch",
          { outcome: "denied", reason: "provider_binding_mismatch" },
        ],
        [
          "operation_not_admitted",
          { outcome: "denied", reason: "control_unavailable" },
        ],
        [
          "scope_mismatch",
          { outcome: "denied", reason: "control_unavailable" },
        ],
        ["stale_control", { outcome: "denied", reason: "stale_control" }],
        ["conflict", { outcome: "denied", reason: "conflict" }],
      ]);
      return (
        denied.get(String(value.outcome)) ??
        Object.freeze({ outcome: "unavailable" })
      );
    },
    async listReleaseCampaigns(
      limit: number,
      after: ReleaseScanCursor | null = null,
    ): Promise<readonly ReleaseCampaign[]> {
      if (!Number.isSafeInteger(limit) || limit < 1)
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            listed.provider_campaign_id as "providerCampaignId",
            listed.sending_inbox_id as "sendingInboxId",
            listed.desired_generation::text as "desiredGeneration"
            , listed.last_reconciled_at as "scanObservedAt"
          from private.list_release_campaigns_page(
            ${limit},
            ${after?.observedAt ?? null}::timestamptz,
            ${after?.id ?? null}::uuid
          ) as listed
        `,
      );
      return rows(createError, result).map((row) => ({
        providerCampaignId: uuid(createError, row.providerCampaignId),
        sendingInboxId: uuid(createError, row.sendingInboxId),
        desiredGeneration: positiveBigint(createError, row.desiredGeneration),
        scanCursor: {
          observedAt:
            row.scanObservedAt === null
              ? null
              : timestamp(createError, row.scanObservedAt),
          id: uuid(createError, row.providerCampaignId),
        },
      }));
    },

    async listOpenReleaseBatches(
      limit: number,
      after: ReleaseScanCursor | null = null,
    ): Promise<readonly OpenReleaseBatch[]> {
      if (!Number.isSafeInteger(limit) || limit < 1)
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            listed.release_batch_id as "batchId",
            listed.provider_campaign_id as "providerCampaignId",
            listed.sending_inbox_id as "sendingInboxId",
            listed.state as "state",
            listed.unsettled_count as "unsettledCount"
            , listed.created_at as "scanObservedAt"
          from private.list_unfinished_release_batches_page(
            ${limit},
            ${after?.observedAt ?? null}::timestamptz,
            ${after?.id ?? null}::uuid
          ) as listed
        `,
      );
      return rows(createError, result).map((row) => ({
        batchId: uuid(createError, row.batchId),
        providerCampaignId: uuid(createError, row.providerCampaignId),
        sendingInboxId: uuid(createError, row.sendingInboxId),
        state: token<OpenReleaseBatch["state"]>(
          createError,
          row.state,
          openStates,
        ),
        unsettledCount: count(createError, row.unsettledCount),
        scanCursor: {
          observedAt: timestamp(createError, row.scanObservedAt),
          id: uuid(createError, row.batchId),
        },
      }));
    },

    async loadReleaseBatch(
      batchId: string,
    ): Promise<FrozenReleaseBatch | null> {
      if (!isUuid(batchId)) throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            payload.release_batch_id as "batchId",
            payload.request_hash as "requestHash",
            payload.state as "state",
            payload.provider_campaign_id as "providerCampaignId",
            payload.provider_campaign_external_id as "providerCampaignExternalId",
            payload.provider_connection_id as "providerConnectionId",
            payload.desired_generation::text as "desiredGeneration",
            payload.sending_inbox_id as "sendingInboxId",
            payload.ledger_day as "ledgerDay",
            payload.sequence_enrollment_id as "sequenceEnrollmentId",
            payload.campaign_membership_id as "campaignMembershipId",
            payload.normalized_email as "normalizedEmail",
            payload.frozen_first_name as "frozenFirstName",
            payload.frozen_last_name as "frozenLastName",
            payload.outcome as "outcome"
          from private.load_release_batch_payload(${batchId}::uuid) as payload
        `,
      );
      const read = rows(createError, result);
      const [first] = read;
      if (first === undefined) return null;
      const members: FrozenReleaseMember[] = read.map((row) => ({
        sequenceEnrollmentId: uuid(createError, row.sequenceEnrollmentId),
        campaignMembershipId: uuid(createError, row.campaignMembershipId),
        normalizedEmail: text(createError, row.normalizedEmail),
        frozenFirstName: nullableText(createError, row.frozenFirstName),
        frozenLastName: nullableText(createError, row.frozenLastName),
        outcome: token<FrozenReleaseMember["outcome"]>(
          createError,
          row.outcome,
          memberOutcomes,
        ),
      }));
      return {
        batchId: uuid(createError, first.batchId),
        requestHash: hash(createError, first.requestHash),
        providerCampaignId: uuid(createError, first.providerCampaignId),
        providerCampaignExternalId: nullableText(
          createError,
          first.providerCampaignExternalId,
        ),
        providerConnectionId: uuid(createError, first.providerConnectionId),
        sendingInboxId: uuid(createError, first.sendingInboxId),
        ledgerDay: day(createError, first.ledgerDay),
        state: token<FrozenReleaseBatch["state"]>(
          createError,
          first.state,
          batchStates,
        ),
        desiredGeneration: positiveBigint(createError, first.desiredGeneration),
        members,
      };
    },

    /**
     * One opening, assembled from the two reads that own its halves:
     * `load_release_opening` for the day, window, capacity and verdict, and
     * `list_releasable_members` for the candidates. No arithmetic happens here
     * -- the day policy lives in SQL and re-deriving any of it in TypeScript
     * would put it in a second place.
     */
    async loadReleaseOpening(
      providerCampaignId: string,
    ): Promise<ReleaseOpening | null> {
      if (!isUuid(providerCampaignId)) throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            opening.provider_campaign_id as "providerCampaignId",
            opening.sending_inbox_id as "sendingInboxId",
            opening.ledger_day as "ledgerDay",
            opening.outstanding_count as "outstandingCount",
            opening.queued_count as "queuedCount",
            opening.remaining_capacity as "remainingCapacity",
            opening.authorization_state as "authorizationState",
            opening.opening_state as "openingState"
          from private.load_release_opening(${providerCampaignId}::uuid) as opening
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) return null;
      const candidates = await runQuery(
        createError,
        () => execute`
          select listed.campaign_membership_id as "campaignMembershipId"
          from private.list_releasable_members(${providerCampaignId}::uuid, 500) as listed
        `,
      );
      if (typeof row.authorizationState !== "string")
        throw createError("invalid_result");
      return {
        providerCampaignId: uuid(createError, row.providerCampaignId),
        sendingInboxId: uuid(createError, row.sendingInboxId),
        outstandingFollowUps: count(createError, row.outstandingCount),
        queuedEligible: count(createError, row.queuedCount),
        // Null stays null. Collapsing it to zero would be safe; collapsing it
        // the other way would plan an unmeasured day as an empty one.
        remainingCapacity:
          row.remainingCapacity === null
            ? null
            : count(createError, row.remainingCapacity),
        currentLedgerDay: nullableDay(createError, row.ledgerDay),
        dayAuthorized: row.authorizationState === "confirmed",
        openingState: token<SendingReleaseOpeningState>(
          createError,
          row.openingState,
          openingStates,
        ),
        candidateMemberIds: rows(createError, candidates).map((candidate) =>
          uuid(createError, candidate.campaignMembershipId),
        ),
      };
    },

    async checkReleaseSafety(
      input: Readonly<{ batchId: string }>,
    ): Promise<ReleaseSafetyCheck> {
      if (!isRecord(input) || !isUuid(input.batchId))
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select private.recheck_release_before_dispatch(${input.batchId}::uuid) as "reason"
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        reason: token<ReleaseSafetyReason>(
          createError,
          row.reason,
          safetyReasons,
        ),
      };
    },

    async releaseMembers(
      command: Parameters<SendingReleaseStore["releaseMembers"]>[0],
    ): Promise<SendingReleaseMembersResult> {
      if (
        !isRecord(command) ||
        !isUuid(command.sendingInboxId) ||
        !isUuid(command.providerCampaignId) ||
        !isUuid(command.runId) ||
        !isUuid(command.correlationId) ||
        typeof command.slotKey !== "string" ||
        command.slotKey.trim() === "" ||
        command.slotKey.length > 64 ||
        !Array.isArray(command.candidateMemberIds) ||
        !command.candidateMemberIds.every(isUuid)
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            released.outcome as "outcome",
            released.batch_id as "batchId",
            released.released_count as "releasedCount",
            released.ledger_day as "ledgerDay"
          from private.release_members(
            ${command.sendingInboxId}::uuid,
            ${command.providerCampaignId}::uuid,
            ${command.candidateMemberIds}::uuid[],
            ${command.runId}::uuid,
            ${command.slotKey},
            ${command.correlationId}::uuid
          ) as released
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<SendingReleaseMembersResult["outcome"]>(
          createError,
          row.outcome,
          releaseOutcomes,
        ),
        batchId: nullableUuid(createError, row.batchId),
        releasedCount:
          row.releasedCount === null
            ? 0
            : count(createError, row.releasedCount),
        ledgerDay: nullableDay(createError, row.ledgerDay),
      };
    },

    async requestReleaseDayAuthorization(
      input: Parameters<SendingReleaseStore["requestDayAuthorization"]>[0],
    ) {
      if (
        !isRecord(input) ||
        !isUuid(input.providerCampaignId) ||
        typeof input.ledgerDay !== "string" ||
        !dayPattern.test(input.ledgerDay) ||
        !Number.isSafeInteger(input.desiredGeneration) ||
        (input.desiredGeneration as number) < 1
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            requested.outcome as "outcome",
            requested.transition_id as "transitionId"
          from private.request_provider_campaign_day_authorization(
            ${input.providerCampaignId}::uuid,
            ${input.ledgerDay}::date,
            ${input.desiredGeneration}::bigint
          ) as requested
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<
          "requested" | "replayed" | "stale" | "not_found" | "no_ledger_day"
        >(createError, row.outcome, dayOutcomes),
        transitionId: nullableUuid(createError, row.transitionId),
      };
    },

    async enqueueLeadsAddControl(
      input: Parameters<SendingReleaseStore["enqueueLeadsAddControl"]>[0],
    ): Promise<EnqueueLeadsAddResult> {
      if (
        !isRecord(input) ||
        !isUuid(input.requestId) ||
        !isUuid(input.providerCampaignId) ||
        !isUuid(input.batchId) ||
        typeof input.requestHash !== "string" ||
        !hashPattern.test(input.requestHash) ||
        !Number.isSafeInteger(input.desiredGeneration) ||
        (input.desiredGeneration as number) < 1
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            enqueued.outcome as "outcome",
            enqueued.control_ordinal::text as "controlOrdinal"
          from private.enqueue_provider_campaign_control(
            ${input.requestId}::uuid,
            ${input.providerCampaignId}::uuid,
            'send_release_batch',
            ${input.batchId}::uuid,
            'leads_add',
            ${input.requestHash},
            ${input.desiredGeneration}::bigint
          ) as enqueued
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<EnqueueLeadsAddResult["outcome"]>(
          createError,
          row.outcome,
          enqueueOutcomes,
        ),
        controlOrdinal:
          row.controlOrdinal === null
            ? null
            : positiveBigint(createError, row.controlOrdinal),
      };
    },

    async claimLeadsAddControl(
      input: Parameters<SendingReleaseStore["claimLeadsAddControl"]>[0],
    ): Promise<LeadsAddClaim> {
      if (
        !isRecord(input) ||
        !isUuid(input.requestId) ||
        !isUuid(input.ownerToken) ||
        !isUuid(input.effectToken) ||
        !Number.isSafeInteger(input.leaseSeconds) ||
        (input.leaseSeconds as number) < 30 ||
        (input.leaseSeconds as number) > 3_600
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            claimed.outcome as "outcome",
            claimed.owner_token as "ownerToken",
            claimed.owner_generation::text as "ownerGeneration",
            claimed.effect_token as "effectToken",
            claimed.effect_generation::text as "effectGeneration",
            claimed.expires_at as "expiresAt",
            claimed.mode as "mode",
            claimed.resolution as "resolution"
          from private.claim_provider_campaign_control(
            ${input.requestId}::uuid,
            ${input.ownerToken}::uuid,
            ${input.effectToken}::uuid,
            ${input.leaseSeconds}
          ) as claimed
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      const outcome = token<Exclude<LeadsAddClaim["outcome"], "unavailable">>(
        createError,
        row.outcome,
        claimOutcomes,
      );
      if (outcome === "completed")
        return {
          outcome,
          resolution: token<LeadsAddResolution>(
            createError,
            row.resolution,
            leadsAddResolutions,
          ),
        };
      if (outcome !== "claimed") return { outcome };
      // A claim without its fence is not a claim. Refusing here rather than
      // passing a partial one on is what stops a call being made under a fence
      // the settlement could never present.
      if (row.mode !== "perform" && row.mode !== "reconcile")
        throw createError("invalid_result");
      return {
        outcome: "claimed",
        mode: row.mode,
        ownerToken: uuid(createError, row.ownerToken),
        ownerGeneration: positiveBigint(createError, row.ownerGeneration),
        effectToken: uuid(createError, row.effectToken),
        effectGeneration: positiveBigint(createError, row.effectGeneration),
        expiresAt: timestamp(createError, row.expiresAt),
      };
    },

    async recoverPreDispatchLeadsAddControl(
      input: Parameters<
        SendingReleaseStore["recoverPreDispatchLeadsAddControl"]
      >[0],
    ) {
      if (!isRecord(input) || !isUuid(input.requestId))
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
        select private.recover_pre_dispatch_release_control(
          ${input.requestId}::uuid
        ) as "outcome"
      `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<"recovered" | "not_recoverable" | "stale" | "missing">(
          createError,
          row.outcome,
          new Set(["recovered", "not_recoverable", "stale", "missing"]),
        ),
      };
    },

    async markLeadsAddDispatched(
      input: Parameters<SendingReleaseStore["markLeadsAddDispatched"]>[0],
    ) {
      if (
        !isRecord(input) ||
        !isUuid(input.requestId) ||
        !isUuid(input.ownerToken) ||
        !Number.isSafeInteger(input.ownerGeneration) ||
        (input.ownerGeneration as number) < 1
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
        select private.mark_release_control_dispatched(
          ${input.requestId}::uuid,
          ${input.ownerToken}::uuid,
          ${input.ownerGeneration}::bigint
        ) as "outcome"
      `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<"marked" | "already_marked" | "stale">(
          createError,
          row.outcome,
          new Set(["marked", "already_marked", "stale"]),
        ),
      };
    },

    async settleLeadsAddControl(
      command: Parameters<SendingReleaseStore["settleLeadsAddControl"]>[0],
    ): Promise<SettleLeadsAddResult> {
      if (
        !isRecord(command) ||
        !isUuid(command.requestId) ||
        !isUuid(command.ownerToken) ||
        !isUuid(command.effectToken) ||
        !Number.isSafeInteger(command.ownerGeneration) ||
        !Number.isSafeInteger(command.effectGeneration) ||
        typeof command.resolution !== "string" ||
        typeof command.reason !== "string"
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            settled.outcome as "outcome",
            settled.projection as "projection"
          from private.settle_provider_campaign_control(
            ${command.requestId}::uuid,
            ${command.ownerToken}::uuid,
            ${command.ownerGeneration}::bigint,
            ${command.effectToken}::uuid,
            ${command.effectGeneration}::bigint,
            ${command.resolution},
            ${command.reason},
            ${command.externalId}
          ) as settled
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      const outcome = token<"settled" | "stale" | "missing">(
        createError,
        row.outcome,
        settleOutcomes,
      );
      if (
        row.projection !== null &&
        row.projection !== "current" &&
        row.projection !== "evidence_only"
      )
        throw createError("invalid_result");
      return { outcome, projection: row.projection };
    },

    async retryLeadsAddControl(
      command: Parameters<SendingReleaseStore["retryLeadsAddControl"]>[0],
    ) {
      if (
        !isRecord(command) ||
        !isUuid(command.requestId) ||
        !isUuid(command.ownerToken) ||
        !isUuid(command.effectToken) ||
        !Number.isSafeInteger(command.ownerGeneration) ||
        !Number.isSafeInteger(command.effectGeneration)
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select private.retry_provider_campaign_control(
            ${command.requestId}::uuid,
            ${command.ownerToken}::uuid,
            ${command.ownerGeneration}::bigint,
            ${command.effectToken}::uuid,
            ${command.effectGeneration}::bigint
          ) as "outcome"
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<"released" | "stale" | "missing">(
          createError,
          row.outcome,
          new Set(["released", "stale", "missing"]),
        ),
      };
    },

    async settleLeadsAddBatch(
      command: Parameters<SendingReleaseStore["settleLeadsAddBatch"]>[0],
    ): Promise<SettleLeadsAddBatchResult> {
      if (
        !isRecord(command) ||
        !isUuid(command.requestId) ||
        !isUuid(command.ownerToken) ||
        !isUuid(command.effectToken) ||
        !isUuid(command.releaseBatchId) ||
        !isUuid(command.correlationId) ||
        !Number.isSafeInteger(command.ownerGeneration) ||
        !Number.isSafeInteger(command.effectGeneration) ||
        !Array.isArray(command.items)
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select settled.outcome as "outcome",
            settled.projection as "projection",
            settled.settlements as "settlements"
          from private.settle_release_leads_add(
            ${command.requestId}::uuid,
            ${command.ownerToken}::uuid,
            ${command.ownerGeneration}::bigint,
            ${command.effectToken}::uuid,
            ${command.effectGeneration}::bigint,
            ${command.resolution}, ${command.reason}, ${command.externalId},
            ${command.releaseBatchId}::uuid, ${command.evidenceKind},
            ${command.listingComplete},
            ${JSON.stringify(command.items)}::jsonb,
            ${command.correlationId}::uuid
          ) as settled
        `,
      );
      const row = optionalRow(createError, result);
      if (row === null || !Array.isArray(row.settlements))
        throw createError("invalid_result");
      const outcome = token<"settled" | "stale" | "missing">(
        createError,
        row.outcome,
        settleOutcomes,
      );
      if (
        row.projection !== null &&
        row.projection !== "current" &&
        row.projection !== "evidence_only"
      )
        throw createError("invalid_result");
      return {
        outcome,
        projection: row.projection,
        settled: row.settlements.map((entry) => {
          if (!isRecord(entry)) throw createError("invalid_result");
          return {
            sequenceEnrollmentId: uuid(createError, entry.sequenceEnrollmentId),
            outcome: token<
              SettlePendingEnrollmentsResult["settled"][number]["outcome"]
            >(createError, entry.outcome, settlementOutcomes),
          };
        }),
      };
    },

    async settleNotDispatchedLeadsAdd(
      command: Parameters<
        SendingReleaseStore["settleNotDispatchedLeadsAdd"]
      >[0],
    ) {
      if (
        !isRecord(command) ||
        !isUuid(command.requestId) ||
        !isUuid(command.ownerToken) ||
        !isUuid(command.effectToken) ||
        !isUuid(command.releaseBatchId) ||
        !Number.isSafeInteger(command.ownerGeneration) ||
        !Number.isSafeInteger(command.effectGeneration)
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
        select private.settle_release_not_dispatched(
          ${command.requestId}::uuid,
          ${command.ownerToken}::uuid,
          ${command.ownerGeneration}::bigint,
          ${command.effectToken}::uuid,
          ${command.effectGeneration}::bigint,
          ${command.releaseBatchId}::uuid
        ) as "outcome"
      `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<"settled" | "stale" | "missing">(
          createError,
          row.outcome,
          settleOutcomes,
        ),
      };
    },

    async settleTerminalLeadsAddFailure(
      command: Parameters<
        SendingReleaseStore["settleTerminalLeadsAddFailure"]
      >[0],
    ) {
      if (
        !isRecord(command) ||
        !isUuid(command.requestId) ||
        !isUuid(command.ownerToken) ||
        !isUuid(command.effectToken) ||
        !isUuid(command.releaseBatchId) ||
        !Number.isSafeInteger(command.ownerGeneration) ||
        !Number.isSafeInteger(command.effectGeneration) ||
        ![
          "conflict",
          "invalid_request",
          "permanent",
          "unauthorized",
          "unknown",
        ].includes(command.kind) ||
        typeof command.errorCode !== "string" ||
        !/^[a-z0-9][a-z0-9_]{0,63}$/u.test(command.errorCode)
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
        select private.settle_release_provider_failure(
          ${command.requestId}::uuid,
          ${command.ownerToken}::uuid,
          ${command.ownerGeneration}::bigint,
          ${command.effectToken}::uuid,
          ${command.effectGeneration}::bigint,
          ${command.releaseBatchId}::uuid,
          ${command.kind}, ${command.errorCode}
        ) as "outcome"
      `,
      );
      const row = optionalRow(createError, result);
      if (row === null) throw createError("invalid_result");
      return {
        outcome: token<"settled" | "stale" | "missing">(
          createError,
          row.outcome,
          settleOutcomes,
        ),
      };
    },

    async settlePendingEnrollments(
      command: Parameters<SendingReleaseStore["settlePendingEnrollments"]>[0],
    ): Promise<SettlePendingEnrollmentsResult> {
      if (
        !isRecord(command) ||
        !isUuid(command.releaseBatchId) ||
        !isUuid(command.correlationId) ||
        (command.evidenceKind !== "per_item_response" &&
          command.evidenceKind !== "complete_listing") ||
        typeof command.listingComplete !== "boolean" ||
        !Array.isArray(command.items)
      )
        throw createError("invalid_input");
      const result = await runQuery(
        createError,
        () => execute`
          select
            settled.sequence_enrollment_id as "sequenceEnrollmentId",
            settled.outcome as "outcome"
          from private.settle_pending_enrollments(
            ${command.releaseBatchId}::uuid,
            ${command.evidenceKind},
            ${command.listingComplete},
            ${JSON.stringify(command.items)}::jsonb,
            ${command.correlationId}::uuid
          ) as settled
        `,
      );
      return {
        settled: rows(createError, result).map((row) => ({
          sequenceEnrollmentId: uuid(createError, row.sequenceEnrollmentId),
          outcome: token<
            SettlePendingEnrollmentsResult["settled"][number]["outcome"]
          >(createError, row.outcome, settlementOutcomes),
        })),
      };
    },
  });
}

export function sendingReleaseStoreFor(
  store: SendingReleaseDatabaseStore,
): SendingReleaseStore {
  const port: SendingReleaseStore = {
    // Workflow composition replaces this with the credential-bound admission
    // port. A bare repository store has no provider credential and fails closed.
    admit: async () => Object.freeze({ outcome: "unavailable" as const }),
    listReleaseCampaigns: (limit, after) =>
      store.listReleaseCampaigns(limit, after),
    listOpenReleaseBatches: (limit, after) =>
      store.listOpenReleaseBatches(limit, after),
    loadReleaseBatch: (batchId) => store.loadReleaseBatch(batchId),
    loadReleaseOpening: (id) => store.loadReleaseOpening(id),
    checkReleaseSafety: (input) => store.checkReleaseSafety(input),
    releaseMembers: (command) => store.releaseMembers(command),
    requestDayAuthorization: (input) =>
      store.requestReleaseDayAuthorization(input),
    enqueueLeadsAddControl: (input) => store.enqueueLeadsAddControl(input),
    claimLeadsAddControl: (input) => store.claimLeadsAddControl(input),
    recoverPreDispatchLeadsAddControl: (input) =>
      store.recoverPreDispatchLeadsAddControl(input),
    markLeadsAddDispatched: (input) => store.markLeadsAddDispatched(input),
    settleLeadsAddControl: (command) => store.settleLeadsAddControl(command),
    retryLeadsAddControl: (command) => store.retryLeadsAddControl(command),
    settleNotDispatchedLeadsAdd: (command) =>
      store.settleNotDispatchedLeadsAdd(command),
    settleTerminalLeadsAddFailure: (command) =>
      store.settleTerminalLeadsAddFailure(command),
    settleLeadsAddBatch: (command) => store.settleLeadsAddBatch(command),
    settlePendingEnrollments: (command) =>
      store.settlePendingEnrollments(command),
  };
  return Object.freeze(port);
}
