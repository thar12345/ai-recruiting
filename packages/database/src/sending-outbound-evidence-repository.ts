import type {
  OutboundEvidenceAcknowledgementPort,
  RetainedSendingAttributionPort,
} from "@provena/application";

export type SendingOutboundEvidenceQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export class SendingOutboundEvidenceRepositoryError extends Error {
  constructor() {
    super("Sending outbound evidence repository failure.");
    this.name = "SendingOutboundEvidenceRepositoryError";
  }
}

export interface SendingOutboundEvidenceMaintenanceStore {
  readonly redactExpiredSendingOutboundEvidence: (
    request: Readonly<{
      batchSize: number;
      now: Date;
    }>,
  ) => Promise<number>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const reasonPattern = /^[a-z][a-z0-9_]{0,119}$/u;

function validDate(value: Date): boolean {
  return value instanceof Date && Number.isFinite(value.valueOf());
}

function boundedIdentity(value: string, maximum: number): boolean {
  return value.length >= 1 && value.length <= maximum && value.trim() === value;
}

function normalizedEmail(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  return normalized.length <= 320 && emailPattern.test(normalized)
    ? normalized
    : null;
}

function exactOutcome(
  rows: unknown,
): "acknowledged" | "already_acknowledged" | "conflict" | "failed" | null {
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  const row = rows[0];
  if (
    typeof row !== "object" ||
    row === null ||
    Array.isArray(row) ||
    Object.keys(row).length !== 1 ||
    !("outcome" in row)
  )
    return null;
  return row.outcome === "acknowledged" ||
    row.outcome === "already_acknowledged" ||
    row.outcome === "conflict" ||
    row.outcome === "failed"
    ? row.outcome
    : null;
}

export function createSendingOutboundEvidenceRepository(
  execute: SendingOutboundEvidenceQueryExecutor,
): OutboundEvidenceAcknowledgementPort &
  SendingOutboundEvidenceMaintenanceStore &
  RetainedSendingAttributionPort {
  return Object.freeze({
    async listRetryableSendingAttribution(request: {
      limit: number;
      now: Date;
    }) {
      if (
        !Number.isInteger(request.limit) ||
        request.limit < 1 ||
        request.limit > 100 ||
        !validDate(request.now)
      )
        throw new SendingOutboundEvidenceRepositoryError();
      let rows: unknown;
      try {
        rows =
          await execute`select evidence_id::text as "evidenceId" from private.list_retryable_sending_attribution(${request.limit}::pg_catalog.int4, ${request.now}::pg_catalog.timestamptz)`;
      } catch {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      if (!Array.isArray(rows) || rows.length > request.limit)
        throw new SendingOutboundEvidenceRepositoryError();
      const ids = rows.map((row: unknown) => {
        if (
          typeof row !== "object" ||
          row === null ||
          Object.keys(row).length !== 1 ||
          !("evidenceId" in row) ||
          typeof row.evidenceId !== "string" ||
          !uuidPattern.test(row.evidenceId)
        )
          throw new SendingOutboundEvidenceRepositoryError();
        return row.evidenceId;
      });
      if (new Set(ids).size !== ids.length)
        throw new SendingOutboundEvidenceRepositoryError();
      return Object.freeze(ids);
    },
    async retryRetainedSendingAttribution(request: {
      evidenceId: string;
      now: Date;
    }) {
      if (!uuidPattern.test(request.evidenceId) || !validDate(request.now))
        throw new SendingOutboundEvidenceRepositoryError();
      let rows: unknown;
      try {
        rows =
          await execute`select outcome from private.retry_retained_sending_attribution(${request.evidenceId}::pg_catalog.uuid, ${request.now}::pg_catalog.timestamptz)`;
      } catch {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      if (!Array.isArray(rows) || rows.length !== 1)
        throw new SendingOutboundEvidenceRepositoryError();
      const row: unknown = rows[0];
      if (
        typeof row !== "object" ||
        row === null ||
        Object.keys(row).length !== 1 ||
        !("outcome" in row)
      )
        throw new SendingOutboundEvidenceRepositoryError();
      if (
        row.outcome !== "attributed" &&
        row.outcome !== "fulfilled" &&
        row.outcome !== "unresolved" &&
        row.outcome !== "ineligible"
      )
        throw new SendingOutboundEvidenceRepositoryError();
      return row.outcome;
    },
    async acknowledgeEvidence(
      request: Parameters<
        OutboundEvidenceAcknowledgementPort["acknowledgeEvidence"]
      >[0],
    ) {
      const evidence = request.evidence;
      const mailboxAddress = normalizedEmail(evidence.mailboxAddress);
      const recipientAddress = normalizedEmail(evidence.recipientAddress);
      const providerCampaignId =
        evidence.providerCampaignId?.trim().toLowerCase() ?? null;
      if (
        !uuidPattern.test(request.providerConnectionId) ||
        !boundedIdentity(evidence.providerResourceId, 500) ||
        !boundedIdentity(evidence.externalMessageId, 500) ||
        (providerCampaignId !== null &&
          !boundedIdentity(providerCampaignId, 200)) ||
        mailboxAddress === null ||
        recipientAddress === null ||
        (evidence.providerStep !== null &&
          !boundedIdentity(evidence.providerStep, 100)) ||
        evidence.subject.length > 1_000 ||
        (evidence.bodyText !== null && evidence.bodyText.length > 100_000) ||
        !validDate(evidence.occurredAt) ||
        !validDate(evidence.createdAt) ||
        !validDate(request.acknowledgedAt) ||
        evidence.createdAt.valueOf() > request.acknowledgedAt.valueOf() ||
        request.observationIds.length > 8 ||
        request.observationIds.some((id: string) => !uuidPattern.test(id)) ||
        new Set(request.observationIds).size !==
          request.observationIds.length ||
        (request.disposition !== "attributed" &&
          request.disposition !== "unresolved") ||
        (request.disposition === "attributed" &&
          (request.observationIds.length !== 1 ||
            request.reasonCode !== null)) ||
        (request.disposition === "unresolved" &&
          (request.reasonCode === null ||
            !reasonPattern.test(request.reasonCode)))
      ) {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      const observationIds = [...request.observationIds].sort();
      let rows: unknown;
      try {
        rows = await execute`
          select acknowledged.outcome
          from private.acknowledge_sending_outbound_evidence(
            ${request.providerConnectionId}::pg_catalog.uuid,
            ${evidence.providerResourceId}::pg_catalog.text,
            ${evidence.externalMessageId}::pg_catalog.text,
            ${providerCampaignId}::pg_catalog.text,
            ${mailboxAddress}::pg_catalog.text,
            ${recipientAddress}::pg_catalog.text,
            ${evidence.providerStep}::pg_catalog.text,
            ${evidence.subject}::pg_catalog.text,
            ${evidence.bodyText}::pg_catalog.text,
            ${evidence.occurredAt}::pg_catalog.timestamptz,
            ${evidence.createdAt}::pg_catalog.timestamptz,
            ${request.disposition}::pg_catalog.text,
            ${observationIds}::pg_catalog.uuid[],
            ${request.reasonCode}::pg_catalog.text,
            ${request.acknowledgedAt}::pg_catalog.timestamptz
          ) as acknowledged
        `;
      } catch {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      const outcome = exactOutcome(rows);
      if (outcome === null) throw new SendingOutboundEvidenceRepositoryError();
      return Object.freeze({ outcome });
    },

    async redactExpiredSendingOutboundEvidence(
      request: Parameters<
        SendingOutboundEvidenceMaintenanceStore["redactExpiredSendingOutboundEvidence"]
      >[0],
    ) {
      if (
        !Number.isInteger(request.batchSize) ||
        request.batchSize < 1 ||
        request.batchSize > 500 ||
        !validDate(request.now)
      ) {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      let rows: unknown;
      try {
        rows = await execute`
          select private.redact_sending_outbound_evidence(
            ${request.batchSize}::pg_catalog.int4,
            ${request.now}::pg_catalog.timestamptz
          ) as redacted
        `;
      } catch {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      if (
        !Array.isArray(rows) ||
        rows.length !== 1 ||
        typeof rows[0] !== "object" ||
        rows[0] === null ||
        Array.isArray(rows[0]) ||
        Object.keys(rows[0]).length !== 1 ||
        !("redacted" in rows[0]) ||
        !Number.isInteger(rows[0].redacted) ||
        (rows[0].redacted as number) < 0 ||
        (rows[0].redacted as number) > request.batchSize
      ) {
        throw new SendingOutboundEvidenceRepositoryError();
      }
      return rows[0].redacted as number;
    },
  });
}
