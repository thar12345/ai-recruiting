import type {
  ProvisionalEvidenceLookup,
  ProvisionalSendObservation,
  ProvisionalSendPort,
} from "@provena/application";

export type SendingProvisionalSendQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export class SendingProvisionalSendRepositoryError extends Error {
  constructor() {
    super("Sending provisional-send repository failure.");
    this.name = "SendingProvisionalSendRepositoryError";
  }
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exact(value: Record<string, unknown>, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function bounded(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= maximum &&
    value.trim() === value
  );
}

function date(value: unknown): Date | null {
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(parsed.valueOf()) ? parsed : null;
}

function normalizedEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length <= 320 && emailPattern.test(normalized)
    ? normalized
    : null;
}

function parseObservation(value: unknown): ProvisionalSendObservation | null {
  if (
    !record(value) ||
    !exact(value, [
      "attributionCandidates",
      "boundExternalMessageId",
      "mailboxAddress",
      "observationId",
      "occurredAt",
      "providerCampaignId",
      "providerResourceId",
      "recipientAddress",
    ]) ||
    !uuidPattern.test(String(value.observationId)) ||
    !Array.isArray(value.attributionCandidates) ||
    value.attributionCandidates.length > 50
  )
    return null;
  const occurredAt = date(value.occurredAt);
  const mailboxAddress = normalizedEmail(value.mailboxAddress);
  const recipientAddress = normalizedEmail(value.recipientAddress);
  if (
    occurredAt === null ||
    mailboxAddress === null ||
    recipientAddress === null ||
    !bounded(value.providerCampaignId, 200) ||
    (value.boundExternalMessageId !== null &&
      !bounded(value.boundExternalMessageId, 500)) ||
    (value.providerResourceId !== null &&
      !bounded(value.providerResourceId, 500))
  )
    return null;
  const candidates = value.attributionCandidates.map((candidate) => {
    if (
      !record(candidate) ||
      !exact(candidate, [
        "bodyText",
        "campaignVersionId",
        "messageId",
        "providerStep",
        "sequenceStepExecutionId",
        "subject",
      ]) ||
      typeof candidate.bodyText !== "string" ||
      candidate.bodyText.length > 100_000 ||
      !uuidPattern.test(String(candidate.campaignVersionId)) ||
      !uuidPattern.test(String(candidate.messageId)) ||
      !bounded(candidate.providerStep, 100) ||
      !uuidPattern.test(String(candidate.sequenceStepExecutionId)) ||
      typeof candidate.subject !== "string" ||
      candidate.subject.length > 1_000
    )
      return null;
    return Object.freeze({
      bodyText: candidate.bodyText,
      campaignVersionId: String(candidate.campaignVersionId).toLowerCase(),
      messageId: String(candidate.messageId).toLowerCase(),
      providerStep: candidate.providerStep,
      sequenceStepExecutionId: String(
        candidate.sequenceStepExecutionId,
      ).toLowerCase(),
      subject: candidate.subject,
    });
  });
  if (candidates.some((candidate) => candidate === null)) return null;
  return Object.freeze({
    attributionCandidates: Object.freeze(
      candidates as NonNullable<(typeof candidates)[number]>[],
    ),
    boundExternalMessageId: value.boundExternalMessageId as string | null,
    mailboxAddress,
    observationId: String(value.observationId).toLowerCase(),
    occurredAt,
    providerCampaignId: String(value.providerCampaignId).toLowerCase(),
    providerResourceId: value.providerResourceId as string | null,
    recipientAddress,
  });
}

function parseLookup(value: unknown): ProvisionalEvidenceLookup | null {
  if (!record(value) || !bounded(value.providerResourceId, 500)) return null;
  if (
    value.state === "evidence_conflict" &&
    exact(value, ["providerResourceId", "state"])
  )
    return Object.freeze({
      providerResourceId: value.providerResourceId,
      state: "evidence_conflict",
    });
  if (
    value.state === "unobserved" &&
    exact(value, ["providerResourceId", "state"])
  )
    return Object.freeze({
      providerResourceId: value.providerResourceId,
      state: "unobserved",
    });
  if (
    value.state === "already_consumed" &&
    exact(value, [
      "externalMessageId",
      "observationId",
      "providerResourceId",
      "state",
    ]) &&
    bounded(value.externalMessageId, 500) &&
    uuidPattern.test(String(value.observationId))
  )
    return Object.freeze({
      externalMessageId: value.externalMessageId,
      observationId: String(value.observationId).toLowerCase(),
      providerResourceId: value.providerResourceId,
      state: "already_consumed",
    });
  if (
    value.state === "ambiguous" &&
    exact(value, ["observationIds", "providerResourceId", "state"]) &&
    Array.isArray(value.observationIds) &&
    value.observationIds.length >= 2 &&
    value.observationIds.length <= 8 &&
    value.observationIds.every((id) => uuidPattern.test(String(id))) &&
    new Set(value.observationIds).size === value.observationIds.length
  )
    return Object.freeze({
      observationIds: Object.freeze(
        value.observationIds.map((id) => String(id).toLowerCase()),
      ),
      providerResourceId: value.providerResourceId,
      state: "ambiguous",
    });
  if (
    value.state === "overflow" &&
    exact(value, ["matchedCountAtLeast", "providerResourceId", "state"]) &&
    Number.isSafeInteger(value.matchedCountAtLeast) &&
    Number(value.matchedCountAtLeast) > 8
  )
    return Object.freeze({
      matchedCountAtLeast: Number(value.matchedCountAtLeast),
      providerResourceId: value.providerResourceId,
      state: "overflow",
    });
  if (
    value.state === "candidate" &&
    exact(value, ["observation", "providerResourceId", "state"])
  ) {
    const observation = parseObservation(value.observation);
    if (observation !== null)
      return Object.freeze({
        observation,
        providerResourceId: value.providerResourceId,
        state: "candidate",
      });
  }
  return null;
}

export function createSendingProvisionalSendRepository(
  execute: SendingProvisionalSendQueryExecutor,
): ProvisionalSendPort {
  return Object.freeze({
    async listRelevant(
      request: Parameters<ProvisionalSendPort["listRelevant"]>[0],
    ) {
      if (
        !uuidPattern.test(request.providerConnectionId) ||
        request.evidence.length > 50 ||
        request.maxCandidatesPerEvidence !== 8 ||
        request.maxAttributionCandidatesPerObservation !== 50 ||
        request.occurrenceToleranceMs !== 60_000 ||
        new Set(request.evidence.map((item) => item.providerResourceId))
          .size !== request.evidence.length ||
        request.evidence.some(
          (item) =>
            !bounded(item.providerResourceId, 500) ||
            !bounded(item.externalMessageId, 500) ||
            (item.providerCampaignId !== null &&
              !bounded(item.providerCampaignId, 200)) ||
            normalizedEmail(item.mailboxAddress) === null ||
            normalizedEmail(item.recipientAddress) === null ||
            (item.providerStep !== null && !bounded(item.providerStep, 100)) ||
            typeof item.subject !== "string" ||
            item.subject.length > 1_000 ||
            (item.bodyText !== null &&
              (typeof item.bodyText !== "string" ||
                item.bodyText.length > 100_000)) ||
            date(item.createdAt) === null ||
            date(item.occurredAt) === null,
        )
      )
        throw new SendingProvisionalSendRepositoryError();
      const evidence = request.evidence.map((item) => ({
        bodyText: item.bodyText,
        createdAt: item.createdAt.toISOString(),
        externalMessageId: item.externalMessageId,
        mailboxAddress: normalizedEmail(item.mailboxAddress),
        occurredAt: item.occurredAt.toISOString(),
        providerCampaignId:
          item.providerCampaignId?.trim().toLowerCase() ?? null,
        providerResourceId: item.providerResourceId,
        providerStep: item.providerStep,
        recipientAddress: normalizedEmail(item.recipientAddress),
        subject: item.subject,
      }));
      let rows: unknown;
      try {
        rows = await execute`
          select value from private.list_relevant_provisional_sends_with_resource(
            ${request.providerConnectionId}::pg_catalog.uuid,
            ${JSON.stringify(evidence)}::pg_catalog.jsonb,
            ${request.maxCandidatesPerEvidence}::pg_catalog.int4,
            ${request.maxAttributionCandidatesPerObservation}::pg_catalog.int4,
            ${request.occurrenceToleranceMs}::pg_catalog.int8)
        `;
      } catch {
        throw new SendingProvisionalSendRepositoryError();
      }
      if (!Array.isArray(rows) || rows.length !== evidence.length)
        throw new SendingProvisionalSendRepositoryError();
      const lookups = rows.map((row) =>
        record(row) && exact(row, ["value"]) ? parseLookup(row.value) : null,
      );
      if (
        lookups.some((lookup) => lookup === null) ||
        new Set(lookups.map((lookup) => lookup?.providerResourceId)).size !==
          evidence.length ||
        lookups.some(
          (lookup, index) =>
            lookup?.providerResourceId !== evidence[index]?.providerResourceId,
        )
      )
        throw new SendingProvisionalSendRepositoryError();
      return Object.freeze(lookups as NonNullable<(typeof lookups)[number]>[]);
    },
  });
}
