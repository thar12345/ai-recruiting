import type {
  HardBounceEvidenceStore,
  SendingIdentityResolution,
  SendingObservationKind,
  SendingObservationMarkerStore,
} from "@provena/application";

export type SendingWebhookQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type AcceptedSendingWebhook =
  | Readonly<{
      outboxEventId: string;
      outcome: "accepted";
      webhookInboxId: string;
    }>
  | Readonly<{
      outcome: "connection_not_found";
    }>
  | Readonly<{
      outcome: "duplicate";
      webhookInboxId: string;
    }>;

export type ClaimedSendingWebhook = Readonly<{
  attemptCount: number;
  claimToken: string;
  correlationId: string;
  eventType: string;
  id: string;
  payload: unknown;
  provider: string;
  providerConnectionId: string;
  providerWorkspaceId: string | null;
  receivedAt: Date;
}>;

export type SendingWebhookFinalizationOutcome = "claim_lost" | "finalized";

export interface SendingWebhookStore
  extends HardBounceEvidenceStore, SendingObservationMarkerStore {
  readonly acceptInstantlyWebhook: (
    request: Readonly<{
      authenticatedAt: Date;
      connectionPublicId: string;
      correlationId: string;
      dedupeKey: string;
      eventType: string;
      payload: unknown;
      payloadSha256: string;
      receivedAt: Date;
    }>,
  ) => Promise<AcceptedSendingWebhook>;
  readonly claimSendingWebhooks: (
    request: Readonly<{
      batchSize: number;
      claimToken: string;
      leaseSeconds: number;
      now: Date;
      workerId: string;
    }>,
  ) => Promise<readonly ClaimedSendingWebhook[]>;
  readonly finalizeSendingWebhook: (
    request: Readonly<{
      claimToken: string;
      id: string;
      now: Date;
      outcome: "applied" | "informational" | "unknown_event" | "unmatched";
    }>,
  ) => Promise<SendingWebhookFinalizationOutcome>;
  readonly findSendingEnrollment: (
    request: Readonly<{
      leadEmail: string | null;
      mailboxAddress: string | null;
      providerCampaignId: string | null;
      providerConnectionId: string;
      provenaEnrollmentId: string | null;
      workspaceId: string | null;
    }>,
  ) => Promise<SendingIdentityResolution>;
  readonly hasInstantlyWebhookConnection: (
    connectionPublicId: string,
  ) => Promise<boolean>;
  readonly recordSendingObservation: (
    request: Readonly<{
      conflictReason: string | null;
      correlationId: string;
      evidenceSha256: string;
      kind: SendingObservationKind;
      observedLeadEmail: string | null;
      observedMailboxAddress: string | null;
      observedProviderCampaignId: string | null;
      observedProvenaEnrollmentId: string | null;
      occurredAt: Date;
      providerConnectionId: string;
      providerResourceId: string | null;
      providerResourceType: "campaign" | "email" | null;
      sequenceEnrollmentId: string | null;
      stepOrdinal: number | null;
      webhookInboxId: string;
    }>,
  ) => Promise<
    Readonly<{
      applicationState: "applied" | "not_applicable" | "pending";
      observationId: string;
      outcome: "attribution_pending" | "conflict" | "duplicate" | "recorded";
    }>
  >;
  readonly recordSendingWebhookFailure: (
    request: Readonly<{
      claimToken: string;
      deadLetter: boolean;
      errorCode: string;
      id: string;
      nextAttemptAt: Date | null;
      now: Date;
    }>,
  ) => Promise<"claim_lost" | "recorded">;
}

export interface SendingWebhookMaintenanceStore {
  readonly redactExpiredSendingWebhookPayloads: (
    request: Readonly<{ batchSize: number; now: Date }>,
  ) => Promise<number>;
}

export type SendingWebhookRepositoryErrorCode =
  "invalid_input" | "invalid_result" | "query_failed";

export class SendingWebhookRepositoryError extends Error {
  readonly code: SendingWebhookRepositoryErrorCode;

  constructor(code: SendingWebhookRepositoryErrorCode) {
    super(`Sending webhook repository failure: ${code}.`);
    this.name = "SendingWebhookRepositoryError";
    this.code = code;
  }
}

type ErrorFactory = (code: SendingWebhookRepositoryErrorCode) => Error;
const defaultErrorFactory: ErrorFactory = (code) =>
  new SendingWebhookRepositoryError(code);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const shaPattern = /^[0-9a-f]{64}$/u;
const workerPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u;
const errorPattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function externalId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length >= 1 && normalized.length <= 200 ? normalized : null;
}

function observedEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length >= 3 && normalized.length <= 320 ? normalized : null;
}

function date(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.valueOf());
}

async function query(
  execute: SendingWebhookQueryExecutor,
  createError: ErrorFactory,
  run: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return await run();
  } catch {
    throw createError("query_failed");
  }
}

function oneRow(
  rows: unknown,
  createError: ErrorFactory,
): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1 || !record(rows[0])) {
    throw createError("invalid_result");
  }
  return rows[0];
}

export function createSendingWebhookRepository(
  execute: SendingWebhookQueryExecutor,
  createError: ErrorFactory = defaultErrorFactory,
): SendingWebhookStore & SendingWebhookMaintenanceStore {
  return Object.freeze({
    async hasInstantlyWebhookConnection(
      connectionPublicId: Parameters<
        SendingWebhookStore["hasInstantlyWebhookConnection"]
      >[0],
    ) {
      const publicId = uuid(connectionPublicId);
      if (publicId === null) return false;
      const rows = await query(
        execute,
        createError,
        () => execute`
        select private.has_instantly_webhook_connection(
          ${publicId}::pg_catalog.uuid
        ) as "exists"
      `,
      );
      const row = oneRow(rows, createError);
      if (typeof row.exists !== "boolean") throw createError("invalid_result");
      return row.exists;
    },

    async acceptInstantlyWebhook(
      input: Parameters<SendingWebhookStore["acceptInstantlyWebhook"]>[0],
    ) {
      const publicId = uuid(input.connectionPublicId);
      const correlationId = uuid(input.correlationId);
      if (
        publicId === null ||
        correlationId === null ||
        !date(input.authenticatedAt) ||
        !date(input.receivedAt) ||
        !shaPattern.test(input.dedupeKey) ||
        !shaPattern.test(input.payloadSha256) ||
        !/^[a-z][a-z0-9_]{0,119}$/u.test(input.eventType)
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select
          accepted.outcome,
          accepted.webhook_inbox_id::text as "webhookInboxId",
          accepted.outbox_event_id::text as "outboxEventId"
        from private.accept_webhook_event(
          'instantly'::pg_catalog.text,
          ${publicId}::pg_catalog.uuid,
          ${input.eventType}::pg_catalog.text,
          ${input.payload}::pg_catalog.jsonb,
          ${input.payloadSha256}::pg_catalog.text,
          ${input.dedupeKey}::pg_catalog.text,
          ${input.authenticatedAt}::pg_catalog.timestamptz,
          ${input.receivedAt}::pg_catalog.timestamptz,
          ${correlationId}::pg_catalog.uuid
        ) as accepted
      `,
      );
      const row = oneRow(rows, createError);
      if (row.outcome === "connection_not_found") {
        return Object.freeze({ outcome: "connection_not_found" as const });
      }
      const webhookInboxId = uuid(row.webhookInboxId);
      if (webhookInboxId === null) throw createError("invalid_result");
      if (row.outcome === "duplicate") {
        return Object.freeze({ outcome: "duplicate" as const, webhookInboxId });
      }
      const outboxEventId = uuid(row.outboxEventId);
      if (row.outcome !== "accepted" || outboxEventId === null) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        outcome: "accepted" as const,
        outboxEventId,
        webhookInboxId,
      });
    },

    async claimSendingWebhooks(
      input: Parameters<SendingWebhookStore["claimSendingWebhooks"]>[0],
    ) {
      const claimToken = uuid(input.claimToken);
      if (
        claimToken === null ||
        !Number.isInteger(input.batchSize) ||
        input.batchSize < 1 ||
        input.batchSize > 25 ||
        input.leaseSeconds !== 300 ||
        !workerPattern.test(input.workerId) ||
        !date(input.now)
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select
          claimed.webhook_inbox_id::text as "id",
          claimed.provider_connection_id::text as "providerConnectionId",
          claimed.provider,
          claimed.event_type as "eventType",
          claimed.payload_json as "payload",
          claimed.attempt_count as "attemptCount",
          claimed.correlation_id::text as "correlationId",
          claimed.received_at as "receivedAt",
          claimed.provider_workspace_id as "providerWorkspaceId"
        from private.claim_webhook_deliveries(
            ${input.workerId}::pg_catalog.text,
            ${input.batchSize}::pg_catalog.int4,
            ${input.leaseSeconds}::pg_catalog.int4,
            ${claimToken}::pg_catalog.uuid,
            ${input.now}::pg_catalog.timestamptz
          ) as claimed
      `,
      );
      if (!Array.isArray(rows) || rows.length > input.batchSize) {
        throw createError("invalid_result");
      }
      return Object.freeze(
        rows.map((value) => {
          if (!record(value)) throw createError("invalid_result");
          const id = uuid(value.id);
          const providerConnectionId = uuid(value.providerConnectionId);
          const correlationId = uuid(value.correlationId);
          if (
            id === null ||
            providerConnectionId === null ||
            correlationId === null ||
            value.provider !== "instantly" ||
            typeof value.eventType !== "string" ||
            !Number.isInteger(value.attemptCount) ||
            (value.attemptCount as number) < 1 ||
            !date(value.receivedAt) ||
            (value.providerWorkspaceId !== null &&
              typeof value.providerWorkspaceId !== "string")
          ) {
            throw createError("invalid_result");
          }
          return Object.freeze({
            attemptCount: value.attemptCount as number,
            claimToken,
            correlationId,
            eventType: value.eventType,
            id,
            payload: value.payload,
            provider: "instantly",
            providerConnectionId,
            providerWorkspaceId: value.providerWorkspaceId as string | null,
            receivedAt: new Date(value.receivedAt.getTime()),
          });
        }),
      );
    },

    async redactExpiredSendingWebhookPayloads(
      input: Parameters<
        SendingWebhookMaintenanceStore["redactExpiredSendingWebhookPayloads"]
      >[0],
    ) {
      if (
        !Number.isInteger(input.batchSize) ||
        input.batchSize < 1 ||
        input.batchSize > 250 ||
        !date(input.now)
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select redacted.redacted_count as "redactedCount"
        from private.redact_expired_webhook_payloads(
          ${input.batchSize}::pg_catalog.int4,
          ${input.now}::pg_catalog.timestamptz
        ) as redacted
      `,
      );
      const row = oneRow(rows, createError);
      if (
        !Number.isInteger(row.redactedCount) ||
        (row.redactedCount as number) < 0 ||
        (row.redactedCount as number) > input.batchSize
      ) {
        throw createError("invalid_result");
      }
      return row.redactedCount as number;
    },

    async findSendingEnrollment(
      input: Parameters<SendingWebhookStore["findSendingEnrollment"]>[0],
    ) {
      const connectionId = uuid(input.providerConnectionId);
      const campaignExternalId =
        input.providerCampaignId === null
          ? null
          : externalId(input.providerCampaignId);
      const enrollmentId =
        input.provenaEnrollmentId === null
          ? null
          : uuid(input.provenaEnrollmentId);
      if (
        connectionId === null ||
        (input.providerCampaignId !== null && campaignExternalId === null) ||
        (input.provenaEnrollmentId !== null && enrollmentId === null)
      ) {
        return Object.freeze({
          reasonCode: "invalid_identity",
          state: "conflict" as const,
        });
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select
          matched.outcome,
          matched.sequence_enrollment_id::text as "sequenceEnrollmentId",
          matched.campaign_membership_id::text as "campaignMembershipId",
          matched.company_id::text as "companyId",
          matched.person_id::text as "personId",
          matched.sending_inbox_id::text as "sendingInboxId",
          matched.channel,
          matched.mailbox_address as "mailboxAddress",
          matched.provider_lead_id as "providerLeadId"
        from private.find_enrollment_for_webhook(
          ${connectionId}::pg_catalog.uuid,
          ${campaignExternalId}::pg_catalog.text,
          ${input.leadEmail}::pg_catalog.text,
          ${enrollmentId}::pg_catalog.uuid
        ) as matched
      `,
      );
      const row = oneRow(rows, createError);
      if (row.outcome === "unmatched")
        return Object.freeze({ state: "unmatched" as const });
      if (row.outcome === "conflict") {
        return Object.freeze({
          reasonCode: "database_identity_conflict",
          state: "conflict" as const,
        });
      }
      const ids = {
        campaignMembershipId: uuid(row.campaignMembershipId),
        companyId: uuid(row.companyId),
        personId: uuid(row.personId),
        sendingInboxId: uuid(row.sendingInboxId),
        sequenceEnrollmentId: uuid(row.sequenceEnrollmentId),
      };
      if (
        row.outcome !== "matched" ||
        Object.values(ids).some((value) => value === null) ||
        typeof row.channel !== "string" ||
        typeof row.mailboxAddress !== "string" ||
        (row.providerLeadId !== null &&
          typeof row.providerLeadId !== "string") ||
        input.leadEmail === null ||
        campaignExternalId === null
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        state: "matched" as const,
        match: Object.freeze({
          campaignMembershipId: ids.campaignMembershipId!,
          channel: row.channel,
          companyId: ids.companyId!,
          leadEmail: input.leadEmail,
          mailboxAddress: row.mailboxAddress,
          personId: ids.personId!,
          providerCampaignId: campaignExternalId,
          providerConnectionId: connectionId,
          providerLeadId: row.providerLeadId as string | null,
          sendingInboxId: ids.sendingInboxId!,
          sequenceEnrollmentId: ids.sequenceEnrollmentId!,
        }),
      });
    },

    async recordSendingObservation(
      input: Parameters<SendingWebhookStore["recordSendingObservation"]>[0],
    ) {
      const connectionId = uuid(input.providerConnectionId);
      const inboxId = uuid(input.webhookInboxId);
      const correlationId = uuid(input.correlationId);
      const enrollmentId =
        input.sequenceEnrollmentId === null
          ? null
          : uuid(input.sequenceEnrollmentId);
      const observedEnrollmentId =
        input.observedProvenaEnrollmentId === null
          ? null
          : uuid(input.observedProvenaEnrollmentId);
      const observedCampaignExternalId =
        input.observedProviderCampaignId === null
          ? null
          : externalId(input.observedProviderCampaignId);
      const observedMailboxAddress =
        input.observedMailboxAddress === null
          ? null
          : observedEmail(input.observedMailboxAddress);
      const observedLeadEmail =
        input.observedLeadEmail === null
          ? null
          : observedEmail(input.observedLeadEmail);
      if (
        connectionId === null ||
        inboxId === null ||
        correlationId === null ||
        (input.sequenceEnrollmentId !== null && enrollmentId === null) ||
        (input.observedProvenaEnrollmentId !== null &&
          observedEnrollmentId === null) ||
        (input.observedProviderCampaignId !== null &&
          observedCampaignExternalId === null) ||
        (input.observedMailboxAddress !== null &&
          observedMailboxAddress === null) ||
        (input.observedLeadEmail !== null && observedLeadEmail === null) ||
        !shaPattern.test(input.evidenceSha256) ||
        !date(input.occurredAt) ||
        (input.conflictReason !== null &&
          input.conflictReason !== "sending_identity_conflict") ||
        (input.providerResourceType === null) !==
          (input.providerResourceId === null) ||
        (input.stepOrdinal !== null &&
          (!Number.isInteger(input.stepOrdinal) ||
            input.stepOrdinal < 0 ||
            input.stepOrdinal > 10_000))
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select
          recorded.outcome,
          recorded.observation_id::text as "observationId",
          recorded.application_state as "applicationState"
        from private.record_sending_observation(
          ${connectionId}::pg_catalog.uuid,
          ${input.kind}::pg_catalog.text,
          'webhook'::pg_catalog.text,
          ${inboxId}::pg_catalog.uuid,
          ${input.providerResourceType}::pg_catalog.text,
          ${input.providerResourceId}::pg_catalog.text,
          ${input.occurredAt}::pg_catalog.timestamptz,
          ${null}::pg_catalog.timestamptz,
          ${input.evidenceSha256}::pg_catalog.text,
          ${enrollmentId}::pg_catalog.uuid,
          ${input.conflictReason}::pg_catalog.text,
          ${correlationId}::pg_catalog.uuid,
          ${input.stepOrdinal}::pg_catalog.int4,
          ${observedCampaignExternalId}::pg_catalog.text,
          ${observedMailboxAddress}::pg_catalog.text,
          ${observedLeadEmail}::pg_catalog.text,
          ${observedEnrollmentId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      const row = oneRow(rows, createError);
      const observationId = uuid(row.observationId);
      const outcomes = new Set([
        "attribution_pending",
        "conflict",
        "duplicate",
        "recorded",
      ]);
      const states = new Set(["applied", "not_applicable", "pending"]);
      if (
        observationId === null ||
        typeof row.outcome !== "string" ||
        !outcomes.has(row.outcome) ||
        typeof row.applicationState !== "string" ||
        !states.has(row.applicationState)
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        applicationState: row.applicationState as
          "applied" | "not_applicable" | "pending",
        observationId,
        outcome: row.outcome as
          "attribution_pending" | "conflict" | "duplicate" | "recorded",
      });
    },

    async recordHardBounceEvidence(
      input: Parameters<SendingWebhookStore["recordHardBounceEvidence"]>[0],
    ) {
      const observationId = uuid(input.observationId);
      const correlationId = uuid(input.correlationId);
      if (observationId === null || correlationId === null) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select
          recorded.outcome,
          recorded.delivery_event_id::text as "deliveryEventId",
          recorded.contact_method_id::text as "contactMethodId",
          recorded.campaign_membership_id::text as "campaignMembershipId",
          recorded.sequence_enrollment_id::text as "sequenceEnrollmentId",
          to_char(recorded.observed_at at time zone 'UTC',
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "observedAt"
        from private.record_hard_bounce(
          ${observationId}::pg_catalog.uuid,
          ${correlationId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      const row = oneRow(rows, createError);
      if (
        row.outcome === "execution_unresolved" ||
        row.outcome === "message_unresolved" ||
        row.outcome === "not_found" ||
        row.outcome === "observation_mismatch" ||
        row.outcome === "severity_unestablished"
      ) {
        return Object.freeze({ outcome: row.outcome });
      }
      const deliveryEventId = uuid(row.deliveryEventId);
      const contactMethodId = uuid(row.contactMethodId);
      const campaignMembershipId = uuid(row.campaignMembershipId);
      const sequenceEnrollmentId = uuid(row.sequenceEnrollmentId);
      const observedAt = row.observedAt;
      const observedAtDate =
        typeof observedAt === "string" ? new Date(observedAt) : null;
      if (
        (row.outcome !== "recorded" && row.outcome !== "duplicate") ||
        deliveryEventId === null ||
        contactMethodId === null ||
        campaignMembershipId === null ||
        sequenceEnrollmentId === null ||
        observedAtDate === null ||
        !date(observedAtDate) ||
        observedAtDate.toISOString() !== observedAt
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({
        campaignMembershipId,
        contactMethodId,
        deliveryEventId,
        observedAt,
        outcome: row.outcome,
        sequenceEnrollmentId,
      });
    },

    async markSendingObservationApplied(
      input: Parameters<
        SendingWebhookStore["markSendingObservationApplied"]
      >[0],
    ) {
      const observationId = uuid(input.observationId);
      const now = new Date(input.now);
      if (
        observationId === null ||
        !date(now) ||
        now.toISOString() !== input.now
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select marked.outcome
        from private.mark_sending_observation_applied(
          ${observationId}::pg_catalog.uuid,
          ${now}::pg_catalog.timestamptz
        ) as marked
      `,
      );
      const row = oneRow(rows, createError);
      if (
        row.outcome !== "applied" &&
        row.outcome !== "already_applied" &&
        row.outcome !== "not_applicable" &&
        row.outcome !== "not_found"
      ) {
        throw createError("invalid_result");
      }
      return Object.freeze({ outcome: row.outcome });
    },

    async finalizeSendingWebhook(
      input: Parameters<SendingWebhookStore["finalizeSendingWebhook"]>[0],
    ) {
      const id = uuid(input.id);
      const claimToken = uuid(input.claimToken);
      if (id === null || claimToken === null || !date(input.now)) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select finalized.outcome
        from private.finalize_webhook_delivery(
          ${id}::pg_catalog.uuid,
          ${claimToken}::pg_catalog.uuid,
          ${input.outcome}::pg_catalog.text,
          ${input.now}::pg_catalog.timestamptz
        ) as finalized
      `,
      );
      const row = oneRow(rows, createError);
      if (row.outcome !== "finalized" && row.outcome !== "claim_lost") {
        throw createError("invalid_result");
      }
      return row.outcome;
    },

    async recordSendingWebhookFailure(
      input: Parameters<SendingWebhookStore["recordSendingWebhookFailure"]>[0],
    ) {
      const id = uuid(input.id);
      const claimToken = uuid(input.claimToken);
      if (
        id === null ||
        claimToken === null ||
        !errorPattern.test(input.errorCode) ||
        !date(input.now) ||
        (input.nextAttemptAt !== null && !date(input.nextAttemptAt))
      ) {
        throw createError("invalid_input");
      }
      const rows = await query(
        execute,
        createError,
        () => execute`
        select failed.outcome
        from private.record_webhook_failure(
          ${id}::pg_catalog.uuid,
          ${claimToken}::pg_catalog.uuid,
          ${input.errorCode}::pg_catalog.text,
          ${input.deadLetter}::pg_catalog.bool,
          ${input.nextAttemptAt}::pg_catalog.timestamptz,
          ${input.now}::pg_catalog.timestamptz
        ) as failed
      `,
      );
      const row = oneRow(rows, createError);
      if (row.outcome !== "recorded" && row.outcome !== "claim_lost") {
        throw createError("invalid_result");
      }
      return row.outcome;
    },
  });
}
