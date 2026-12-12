import {
  isSendingInboxOrigin,
  type SendingControlIntent,
} from "@provena/domain";
import type {
  SendingControlStore,
  ReleaseCampaign,
  OpenReleaseBatch,
  SendingDayAuthorizationRequest,
  SendingDayAuthorizationStore,
  SendingReleaseEffectAdmissionResult,
  PendingSendingDayCommand,
  SyncMailboxCandidate,
} from "@provena/application";

import { isDatabaseTimeout } from "./database-timeout.ts";

const scopedSendingTransitionKinds = [
  "launch",
  "join",
  "pause",
  "resume",
  "resume_sends",
  "authorize_day",
  "halt",
] as const;
type ScopedSendingTransitionKind =
  (typeof scopedSendingTransitionKinds)[number];

/** Protected identifiers, never event-controlled permission. Scope content stays
 * private to the worker; it is not a log/event payload. */
export type ScopedSendingWork =
  | Readonly<{
      outcome: "ready";
      grantId: string;
      campaignId: string;
      providerCampaignId: string;
      sendingInboxId: string;
      memberIds: readonly string[];
      currentDay: string | null;
      pendingTransitions: readonly Readonly<{
        transitionId: string;
        outboxEventId: string;
        correlationId: string;
        kind: ScopedSendingTransitionKind;
      }>[];
    }>
  | Readonly<{ outcome: "unavailable" }>;

export type ScopedSendingProviderScope =
  | Readonly<{
      outcome: "ready";
      grantId: string;
      campaignId: string;
      providerCampaignId: string;
      sendingInboxId: string;
      providerConnectionId: string;
      sourceVersionId: string;
      payloadSha256: string;
      externalCampaignId: string | null;
      mailboxEmail: string;
      members: readonly Readonly<{
        campaignMembershipId: string;
        contactMethodId: string;
        contactValue: string;
        enrollmentId: string | null;
        externalLeadId: string | null;
      }>[];
    }>
  | Readonly<{ outcome: "unavailable" }>;

export type ScopedSendingStopLoad =
  | Readonly<{
      outcome: "complete" | "blocked";
    }>
  | Readonly<{
      outcome: "control";
      intent: SendingControlIntent;
      source: Readonly<{ externalId: string; mailboxEmail: string }>;
    }>;

export interface ScopedSendingDatabaseStore {
  recordScopedSendingFailure(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      correlationId: string;
    }>,
  ): Promise<"recorded" | "replayed" | "unavailable">;
  listScopedSendingSyncMailboxes(
    input: Readonly<{ grantId: string; providerCredentialSha256: string }>,
  ): Promise<readonly SyncMailboxCandidate[]>;
  listScopedSendingDayCommands(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      limit: number;
    }>,
  ): Promise<readonly PendingSendingDayCommand[]>;
  listScopedSendingReleaseCampaigns(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      limit: number;
    }>,
  ): Promise<readonly ReleaseCampaign[]>;
  listScopedSendingOpenBatches(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      limit: number;
    }>,
  ): Promise<readonly OpenReleaseBatch[]>;
  listScopedSendingWork(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      limit: number;
    }>,
  ): Promise<ScopedSendingWork>;
  loadScopedSendingProviderScope(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
    }>,
  ): Promise<ScopedSendingProviderScope>;
  loadNextScopedSendingDayControl(
    request: SendingDayAuthorizationRequest,
    grantId: string,
    providerCredentialSha256: string,
  ): ReturnType<SendingDayAuthorizationStore["loadNext"]>;
  admitScopedSendingControl(
    input: Readonly<{
      grantId: string;
      controlRequestId: string;
      expectedClaimToken: string;
      expectedClaimGeneration: number;
      expectedEffectClaimToken: string;
      expectedEffectClaimGeneration: number;
      providerCredentialSha256: string;
      correlationId: string;
    }>,
  ): Promise<SendingReleaseEffectAdmissionResult>;
  listScopedSendingDayRenewals(
    input: Readonly<{
      grantId: string;
      providerCredentialSha256: string;
      limit: number;
    }>,
  ): Promise<
    readonly Readonly<{ providerCampaignId: string; transitionId: string }>[]
  >;
  restoreExpiredScopedSendingCalendar(
    grantId: string,
  ): Promise<"restored" | "replayed" | "not_due" | "conflict">;
  listScopedSendingStops(
    input: Readonly<{
      grantId: string;
      limit: number;
    }>,
  ): Promise<readonly Readonly<{ obligationId: string }>[]>;
  loadScopedSendingStopControl(
    input: Readonly<{
      obligationId: string;
      candidateRequestId: string;
      correlationId: string;
    }>,
  ): Promise<ScopedSendingStopLoad>;
  claimScopedSendingStopControl: SendingControlStore["claim"];
  recheckScopedSendingStopControl: SendingControlStore["recheck"];
  settleScopedSendingStopControl: SendingControlStore["settle"];
  readScopedSendingStopSettlement: SendingControlStore["readSettlement"];
}

import {
  inboxWarmupStatuses,
  parseSendingControlIntent,
} from "@provena/domain";
import {
  parsePendingSendingDayCommand,
  sendingReleaseEffectAdmissionDenials,
  type CampaignBodySanitizerPort,
  type SendingControlReadiness,
  type SendingControlReceipt,
} from "@provena/application";
import { createSendingDayAuthorizationRepository } from "./sending-day-authorization-repository.ts";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const invalid = () => new Error("scoped_sending_invalid_result");
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
}
function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw invalid();
  return value.map(object);
}
function result(value: unknown): Record<string, unknown> {
  const found = rows(value);
  if (found.length !== 1) throw invalid();
  return object(found[0]!.value);
}
function uuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  )
    throw invalid();
  return value;
}
function text(value: unknown): string {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0)
    throw invalid();
  return value;
}
function integer(value: unknown, minimum = 1): number {
  const parsed =
    typeof value === "bigint" ||
    (typeof value === "string" && /^(0|[1-9][0-9]*)$/u.test(value))
      ? Number(value)
      : value;
  if (
    typeof parsed !== "number" ||
    !Number.isSafeInteger(parsed) ||
    parsed < minimum
  )
    throw invalid();
  return parsed;
}
function timestamp(value: unknown): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.valueOf()))
    throw invalid();
  return value;
}
function inputScope(input: {
  grantId: string;
  providerCredentialSha256: string;
  limit?: number;
}) {
  uuid(input.grantId);
  if (
    !/^sha256:[a-f0-9]{64}$/u.test(input.providerCredentialSha256) ||
    (input.limit !== undefined &&
      (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100))
  )
    throw new Error("scoped_sending_invalid_input");
}
function controlReceipt(
  intent: SendingControlIntent,
  fence: SendingControlReceipt["fence"],
  value: Record<string, unknown>,
): SendingControlReceipt {
  const resolutions = [
    "confirmed",
    "absent",
    "rejected_retryable",
    "rejected_permanently",
    "ambiguous",
    "not_dispatched",
  ];
  const reasons = [
    "readback",
    "definite_rejection",
    "provider_unknown",
    "readback_unknown",
    "readback_mismatch",
    "not_dispatched",
  ];
  // Domain accepts a closed observation vocabulary. Reuse its canonical parser
  // through the already typed observation below only after exact membership.
  if (
    !resolutions.includes(String(value.resolution)) ||
    !reasons.includes(String(value.reason)) ||
    (value.externalId !== null && typeof value.externalId !== "string") ||
    (value.projection !== "current" && value.projection !== "evidence_only")
  )
    throw invalid();
  return {
    intent,
    fence,
    observation: {
      resolution:
        value.resolution as SendingControlReceipt["observation"]["resolution"],
      reason: value.reason as SendingControlReceipt["observation"]["reason"],
      externalId: value.externalId as string | null,
    },
    projection: value.projection,
  };
}

export function createScopedSendingRepository(
  execute: Execute,
  sanitizer: CampaignBodySanitizerPort,
): ScopedSendingDatabaseStore {
  const ordinary = createSendingDayAuthorizationRepository(execute, sanitizer);
  return Object.freeze({
    async recordScopedSendingFailure(input) {
      inputScope(input);
      uuid(input.correlationId);
      const r = rows(
        await execute`select private.record_scoped_sending_failure(${input.grantId}::uuid,${input.providerCredentialSha256},${input.correlationId}::uuid) as value`,
      );
      if (
        r.length !== 1 ||
        !["recorded", "replayed", "unavailable"].includes(String(r[0]!.value))
      )
        throw invalid();
      return r[0]!.value as "recorded" | "replayed" | "unavailable";
    },
    async listScopedSendingSyncMailboxes(input) {
      inputScope(input);
      return rows(
        await execute`select sending_inbox_id as "sendingInboxId",sending_domain_id as "sendingDomainId",origin,email,
        first_name as "firstName",last_name as "lastName",title,warmup_status as "warmupStatus",has_sent as "hasSent",
        identity_revision::text as "identityRevision",provider_mapping_id as "providerMappingId",last_health_sync_at as "lastHealthSyncAt"
        from private.list_scoped_sending_sync_mailboxes(${input.grantId}::uuid,${input.providerCredentialSha256})`,
      ).map((r) => {
        if (
          !isSendingInboxOrigin(r.origin) ||
          (r.origin === "client_connected") !== (r.sendingDomainId === null) ||
          typeof r.hasSent !== "boolean" ||
          !inboxWarmupStatuses.some((value) => value === r.warmupStatus)
        )
          throw invalid();
        return {
          origin: r.origin,
          identityRevision: text(r.identityRevision),
          sendingInboxId: uuid(r.sendingInboxId),
          sendingDomainId:
            r.sendingDomainId === null ? null : uuid(r.sendingDomainId),
          email: text(r.email),
          firstName: text(r.firstName),
          lastName: text(r.lastName),
          title: text(r.title),
          hasSent: r.hasSent,
          warmupStatus: r.warmupStatus as SyncMailboxCandidate["warmupStatus"],
          providerMappingId:
            r.providerMappingId === null ? null : uuid(r.providerMappingId),
          lastHealthSyncAt:
            r.lastHealthSyncAt === null ? null : timestamp(r.lastHealthSyncAt),
        };
      });
    },
    async listScopedSendingReleaseCampaigns(input) {
      inputScope(input);
      return rows(
        await execute`select provider_campaign_id as "providerCampaignId",sending_inbox_id as "sendingInboxId",
        desired_generation::text as "desiredGeneration",last_reconciled_at as "scanObservedAt"
        from private.list_scoped_sending_release_campaigns(${input.grantId}::uuid,${input.providerCredentialSha256},${input.limit}::integer)`,
      ).map((r) => ({
        providerCampaignId: uuid(r.providerCampaignId),
        sendingInboxId: uuid(r.sendingInboxId),
        desiredGeneration: integer(r.desiredGeneration),
        scanCursor: {
          id: uuid(r.providerCampaignId),
          observedAt:
            r.scanObservedAt === null
              ? null
              : timestamp(r.scanObservedAt).toISOString(),
        },
      }));
    },
    async listScopedSendingOpenBatches(input) {
      inputScope(input);
      return rows(
        await execute`select release_batch_id as "batchId",provider_campaign_id as "providerCampaignId",sending_inbox_id as "sendingInboxId",
        state,unsettled_count as "unsettledCount",created_at as "scanObservedAt"
        from private.list_scoped_sending_open_batches(${input.grantId}::uuid,${input.providerCredentialSha256},${input.limit}::integer)`,
      ).map((r) => {
        if (
          !["prepared", "running", "ambiguous", "partially_settled"].includes(
            String(r.state),
          )
        )
          throw invalid();
        return {
          batchId: uuid(r.batchId),
          providerCampaignId: uuid(r.providerCampaignId),
          sendingInboxId: uuid(r.sendingInboxId),
          state: r.state as OpenReleaseBatch["state"],
          unsettledCount: integer(r.unsettledCount, 0),
          scanCursor: {
            id: uuid(r.batchId),
            observedAt: timestamp(r.scanObservedAt).toISOString(),
          },
        };
      });
    },
    async listScopedSendingDayCommands(input) {
      inputScope(input);
      return rows(
        await execute`select transition_kind as "transitionKind",envelope
        from private.list_scoped_sending_day_commands(${input.grantId}::uuid,${input.providerCredentialSha256},${input.limit}::integer)`,
      ).map((r) => {
        const parsed = parsePendingSendingDayCommand(r);
        if (parsed === null) throw invalid();
        return parsed;
      });
    },
    async listScopedSendingWork(input) {
      inputScope(input);
      const r = result(
        await execute`select private.list_scoped_sending_work(${input.grantId}::uuid,${input.providerCredentialSha256},${input.limit}::integer) as value`,
      );
      if (r.outcome === "unavailable") return { outcome: "unavailable" };
      if (
        r.outcome !== "ready" ||
        r.grantId !== input.grantId ||
        !Array.isArray(r.memberIds) ||
        r.memberIds.length < 1 ||
        r.memberIds.length > 4 ||
        !Array.isArray(r.pendingTransitions) ||
        (r.currentDay !== null &&
          (typeof r.currentDay !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/u.test(r.currentDay)))
      )
        throw invalid();
      const memberIds = r.memberIds.map(uuid);
      if (new Set(memberIds).size !== memberIds.length) throw invalid();
      return {
        outcome: "ready",
        grantId: uuid(r.grantId),
        campaignId: uuid(r.campaignId),
        providerCampaignId: uuid(r.providerCampaignId),
        sendingInboxId: uuid(r.sendingInboxId),
        memberIds,
        currentDay: r.currentDay as string | null,
        pendingTransitions: r.pendingTransitions.map((v) => {
          const t = object(v);
          if (!scopedSendingTransitionKinds.some((kind) => kind === t.kind))
            throw invalid();
          return {
            transitionId: uuid(t.transitionId),
            outboxEventId: uuid(t.outboxEventId),
            correlationId: uuid(t.correlationId),
            kind: t.kind as ScopedSendingTransitionKind,
          };
        }),
      };
    },
    async loadScopedSendingProviderScope(input) {
      inputScope(input);
      const r = result(
        await execute`select private.load_scoped_sending_provider_scope(${input.grantId}::uuid,${input.providerCredentialSha256}) as value`,
      );
      if (r.outcome === "unavailable") return { outcome: "unavailable" };
      if (
        r.outcome !== "ready" ||
        r.grantId !== input.grantId ||
        typeof r.payloadSha256 !== "string" ||
        !/^[a-f0-9]{64}$/u.test(r.payloadSha256) ||
        !Array.isArray(r.members) ||
        r.members.length < 1 ||
        r.members.length > 4
      )
        throw invalid();
      const members = r.members.map((v) => {
        const m = object(v);
        return {
          campaignMembershipId: uuid(m.campaignMembershipId),
          contactMethodId: uuid(m.contactMethodId),
          contactValue: text(m.contactValue),
          enrollmentId: m.enrollmentId === null ? null : uuid(m.enrollmentId),
          externalLeadId:
            m.externalLeadId === null ? null : text(m.externalLeadId),
        };
      });
      if (
        new Set(members.map((m) => m.campaignMembershipId)).size !==
        members.length
      )
        throw invalid();
      return {
        outcome: "ready",
        grantId: uuid(r.grantId),
        campaignId: uuid(r.campaignId),
        providerCampaignId: uuid(r.providerCampaignId),
        sendingInboxId: uuid(r.sendingInboxId),
        providerConnectionId: uuid(r.providerConnectionId),
        sourceVersionId: uuid(r.sourceVersionId),
        payloadSha256: r.payloadSha256,
        externalCampaignId:
          r.externalCampaignId === null ? null : text(r.externalCampaignId),
        mailboxEmail: text(r.mailboxEmail),
        members,
      };
    },
    loadNextScopedSendingDayControl(
      request,
      grantId,
      providerCredentialSha256,
    ) {
      inputScope({ grantId, providerCredentialSha256 });
      return createSendingDayAuthorizationRepository(
        execute,
        sanitizer,
        grantId,
      ).loadNextSendingDayControl(request, providerCredentialSha256);
    },
    async admitScopedSendingControl(input) {
      inputScope(input);
      uuid(input.controlRequestId);
      uuid(input.expectedClaimToken);
      uuid(input.expectedEffectClaimToken);
      uuid(input.correlationId);
      integer(input.expectedClaimGeneration);
      integer(input.expectedEffectClaimGeneration);
      let admitted: unknown;
      try {
        admitted =
          await execute`select private.admit_scoped_sending_control(${input.grantId}::uuid,${input.controlRequestId}::uuid,
        ${input.expectedClaimToken}::uuid,${input.expectedClaimGeneration}::bigint,${input.expectedEffectClaimToken}::uuid,${input.expectedEffectClaimGeneration}::bigint,
        ${input.providerCredentialSha256},${input.correlationId}::uuid) as value`;
      } catch (error) {
        if (isDatabaseTimeout(error))
          return { outcome: "unavailable", cause: "database_timeout" };
        throw error;
      }
      const r = result(admitted);
      if (r.outcome === "admitted" || r.outcome === "replayed")
        return {
          outcome: r.outcome,
          admissionId: uuid(r.admissionId),
          validUntil: integer(r.validUntil),
        };
      if (r.outcome === "unavailable") return { outcome: "unavailable" };
      if (
        r.outcome !== "denied" ||
        !sendingReleaseEffectAdmissionDenials.some(
          (reason) => reason === r.reason,
        )
      )
        throw invalid();
      return {
        outcome: "denied",
        reason:
          r.reason as (typeof sendingReleaseEffectAdmissionDenials)[number],
      };
    },
    async listScopedSendingDayRenewals(input) {
      inputScope(input);
      return rows(
        await execute`select provider_campaign_id as "providerCampaignId",transition_id as "transitionId"
        from private.list_scoped_sending_day_renewals(${input.grantId}::uuid,${input.providerCredentialSha256},${input.limit}::integer)`,
      ).map((r) => ({
        providerCampaignId: uuid(r.providerCampaignId),
        transitionId: uuid(r.transitionId),
      }));
    },
    async restoreExpiredScopedSendingCalendar(grantId) {
      uuid(grantId);
      const r = result(
        await execute`select private.restore_expired_scoped_sending_calendar(${grantId}::uuid) as value`,
      );
      if (
        r.schemaVersion !== 1 ||
        !["restored", "replayed", "not_due", "conflict"].includes(
          String(r.outcome),
        )
      )
        throw invalid();
      return r.outcome as "restored" | "replayed" | "not_due" | "conflict";
    },
    async listScopedSendingStops(input) {
      uuid(input.grantId);
      if (
        !Number.isInteger(input.limit) ||
        input.limit < 1 ||
        input.limit > 100
      )
        throw invalid();
      return rows(
        await execute`select obligation_id as "obligationId" from private.list_scoped_sending_stops(${input.grantId}::uuid,${input.limit}::integer)`,
      ).map((r) => ({ obligationId: uuid(r.obligationId) }));
    },
    async loadScopedSendingStopControl(input) {
      uuid(input.obligationId);
      uuid(input.candidateRequestId);
      uuid(input.correlationId);
      const r = result(
        await execute`select private.load_scoped_sending_stop_control(${input.obligationId}::uuid,${input.candidateRequestId}::uuid,${input.correlationId}::uuid) as value`,
      );
      if (r.outcome === "complete" || r.outcome === "blocked")
        return { outcome: r.outcome };
      const intent = parseSendingControlIntent(r.intent);
      const source = object(r.source);
      if (
        r.outcome !== "control" ||
        intent === null ||
        intent.subject.kind !== "scoped_sending_stop" ||
        intent.subject.id !== input.obligationId ||
        intent.operation !== "pause"
      )
        throw invalid();
      return {
        outcome: "control",
        intent,
        source: {
          externalId: text(source.externalId),
          mailboxEmail: text(source.mailboxEmail),
        },
      };
    },
    claimScopedSendingStopControl: ordinary.claimSendingDayControl,
    readScopedSendingStopSettlement: ordinary.readSendingDayControlSettlement,
    async recheckScopedSendingStopControl({ intent, fence }) {
      const r = result(
        await execute`select private.recheck_scoped_sending_stop_control(${intent.requestId}::uuid,${fence.ownerToken}::uuid,${fence.ownerGeneration}::bigint,
        ${fence.effectToken}::uuid,${fence.effectGeneration}::bigint) as value`,
      );
      if (r.outcome !== "ready") {
        if (
          r.outcome !== "blocked" ||
          !["missing", "stale", "fingerprint_conflict"].includes(
            String(r.reason),
          )
        )
          throw invalid();
        return r as SendingControlReadiness;
      }
      const checkedAt = integer(r.checkedAt);
      const validUntil = integer(r.validUntil);
      if (
        validUntil <= checkedAt ||
        typeof r.predecessorUnresolved !== "boolean" ||
        r.dayControl !== null ||
        r.configurationWindow !== null
      )
        throw invalid();
      return {
        outcome: "ready",
        intent,
        fence,
        checkedAt,
        validUntil,
        headOrdinal: integer(r.headOrdinal),
        desiredGeneration: integer(r.desiredGeneration),
        predecessorUnresolved: r.predecessorUnresolved,
        dayControl: null,
        configurationWindow: null,
      };
    },
    async settleScopedSendingStopControl({ intent, fence, observation }) {
      const r = result(
        await execute`select private.settle_scoped_sending_stop_control(${intent.requestId}::uuid,${fence.ownerToken}::uuid,${fence.ownerGeneration}::bigint,
        ${fence.effectToken}::uuid,${fence.effectGeneration}::bigint,${observation.resolution},${observation.reason},${observation.externalId}) as value`,
      );
      if (r.outcome === "stale") return { outcome: "stale" };
      if (r.outcome !== "settled") throw invalid();
      return {
        outcome: "settled",
        receipt: controlReceipt(intent, fence, {
          ...observation,
          projection: r.projection,
        }),
      };
    },
  } satisfies ScopedSendingDatabaseStore);
}
