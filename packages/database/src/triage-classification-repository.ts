import type {
  ClaimReplyClassificationPortResult,
  CompleteReplyClassificationCommand,
  CompleteReplyClassificationPortResult,
  DeadLetterReplyClassificationPortResult,
  FailReplyClassificationCommand,
  FailReplyClassificationPortResult,
  ListRepliesDueForClassificationQuery,
  ReplyClassificationDuePort,
  ReplyClassificationFailureCode,
  ReplyClassificationJobStorePort,
  RequestReplyClassificationCommand,
  RequestReplyClassificationPortResult,
  RequestReplyClassificationRefusal,
} from "@provena/application";
import {
  isReplyLabel,
  normalizeReplyClassificationRationale,
  replyClassificationRationaleMaxLength,
  replyMessageDirections,
  replyMessageSenderKinds,
  type ReplyClassificationInput,
  type ReplyClassificationInputMessage,
} from "@provena/domain";

import {
  fail,
  isRecord,
  normalizeUuidInput,
  readBoolean,
  readDate,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableString,
  readRecord,
  readRows,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type TriageClassificationQueryExecutor = TriageQueryExecutor;

export type TriageClassificationRepository = ReplyClassificationDuePort &
  ReplyClassificationJobStorePort;

/** `list_replies_due_for_classification` answers nothing outside this range. */
const maximumDueLimit = 50;

/**
 * The failure allow-list, restated where a value is sent rather than trusted
 * from a caller's type. `fail_reply_classification` raises `22023` on anything
 * else, including the two codes no attempt records.
 */
const failureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "reply_classification_output_invalid",
] as const satisfies readonly ReplyClassificationFailureCode[];

const requestRefusals = [
  "actor_forbidden",
  "already_labelled",
  "classification_in_progress",
  "content_unavailable",
  "label_set_by_member",
  "not_enabled",
  "not_found",
  "prompt_unavailable",
  "publication_failed",
  "reply_unmatched",
  "retry_limit_reached",
] as const satisfies readonly RequestReplyClassificationRefusal[];

const requestKeys = [
  "aiRunId",
  "attemptNumber",
  "jobId",
  "outboxEventId",
  "outcome",
] as const;

function mapRequest(value: unknown): RequestReplyClassificationPortResult {
  const row = readSingleRow(value, requestKeys);
  if (row.outcome !== "requested") {
    const outcome = readMember(row.outcome, requestRefusals);
    if (
      row.aiRunId !== null ||
      row.attemptNumber !== null ||
      row.jobId !== null ||
      row.outboxEventId !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome });
  }
  return Object.freeze({
    aiRunId: readUuid(row.aiRunId),
    attemptNumber: readInteger(row.attemptNumber, 1),
    jobId: readUuid(row.jobId),
    outboxEventId: readUuid(row.outboxEventId),
    outcome: "requested",
  });
}

const claimKeys = [
  "aiRunId",
  "claimToken",
  "companyId",
  "input",
  "jobId",
  "leaseExpiresAt",
  "messageId",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
] as const;

const inputKeys = ["companyName", "messages", "roleTitle"] as const;

const inputMessageKeys = [
  "body",
  "direction",
  "isLatestReply",
  "occurredAt",
  "senderKind",
] as const;

/**
 * The classifier is handed exactly what the claim reloaded: the thread up to
 * and including the reply being labelled, which is last, inbound and the only
 * message marked latest.
 */
function readClassificationInput(value: unknown): ReplyClassificationInput {
  const input = readRecord(value, inputKeys);
  if (!Array.isArray(input.messages) || input.messages.length === 0) fail();
  const messages = input.messages.map(
    (candidate): ReplyClassificationInputMessage => {
      const message = readRecord(candidate, inputMessageKeys);
      return Object.freeze({
        body: readNullableString(message.body),
        direction: readMember(message.direction, replyMessageDirections),
        isLatestReply: readBoolean(message.isLatestReply),
        occurredAt: readTimestampText(message.occurredAt),
        senderKind: readMember(message.senderKind, replyMessageSenderKinds),
      });
    },
  );
  const latest = messages.at(-1)!;
  if (
    messages.filter((message) => message.isLatestReply).length !== 1 ||
    !latest.isLatestReply ||
    latest.direction !== "inbound" ||
    latest.senderKind !== "candidate"
  ) {
    fail();
  }
  return Object.freeze({
    companyName: readString(input.companyName),
    messages: Object.freeze(messages),
    roleTitle: readString(input.roleTitle),
  });
}

function mapClaim(value: unknown): ClaimReplyClassificationPortResult {
  const row = readSingleRow(value, claimKeys);
  if (row.outcome === "not_found" || row.outcome === "stale") {
    if (row.leaseExpiresAt !== null || row.claimToken !== null) fail();
    return Object.freeze({ outcome: row.outcome });
  }
  if (row.outcome === "busy") {
    if (row.claimToken !== null) fail();
    return Object.freeze({
      outcome: "busy",
      retryAt: readDate(row.leaseExpiresAt).toISOString(),
    });
  }
  if (row.outcome !== "claimed" || !isRecord(row.outputSchema)) fail();
  return Object.freeze({
    claim: Object.freeze({
      aiRunId: readUuid(row.aiRunId),
      claimToken: readUuid(row.claimToken),
      companyId: readUuid(row.companyId),
      input: readClassificationInput(row.input),
      jobId: readUuid(row.jobId),
      jsonSchema: row.outputSchema,
      leaseExpiresAt: readDate(row.leaseExpiresAt).toISOString(),
      messageId: readUuid(row.messageId),
      model: readNonEmptyString(row.model),
      promptTemplate: readNonEmptyString(row.promptTemplate),
      promptVersionId: readUuid(row.promptVersionId),
    }),
    outcome: "claimed",
  });
}

function mapComplete(value: unknown): CompleteReplyClassificationPortResult {
  const row = readSingleRow(value, ["labelApplied", "outcome"]);
  if (row.outcome === "completed") {
    return Object.freeze({
      labelApplied: readBoolean(row.labelApplied),
      outcome: "completed",
    });
  }
  const outcome = readMember(row.outcome, [
    "not_found",
    "recoverable",
    "replayed",
    "stale",
  ] as const);
  if (row.labelApplied !== null) fail();
  return Object.freeze({ outcome });
}

function mapDeadLetter(
  value: unknown,
): DeadLetterReplyClassificationPortResult {
  const row = readSingleRow(value, ["outcome", "retryAt"]);
  if (row.outcome === "busy") {
    return Object.freeze({
      outcome: "busy",
      retryAt: readDate(row.retryAt).toISOString(),
    });
  }
  const outcome = readMember(row.outcome, [
    "dead_lettered",
    "not_found",
    "replayed",
  ] as const);
  if (row.retryAt !== null) fail();
  return Object.freeze({ outcome });
}

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function createTriageClassificationRepository(
  execute: TriageClassificationQueryExecutor,
  createError: TriageErrorFactory = () =>
    new Error("Triage classification database unavailable."),
): TriageClassificationRepository {
  return Object.freeze({
    async requestReplyClassification(
      command: RequestReplyClassificationCommand,
    ) {
      try {
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          correlationId === null ||
          typeof command.classifierEnabled !== "boolean"
        ) {
          fail();
        }
        const messageId = normalizeUuidInput(command.messageId);
        if (command.triggerKind === "retry") {
          const actorMemberId = normalizeUuidInput(command.actor.actorMemberId);
          const actorAuthUserId = normalizeUuidInput(
            command.actor.actorAuthUserId,
          );
          if (actorMemberId === null || actorAuthUserId === null) {
            return Object.freeze({ outcome: "actor_forbidden" as const });
          }
          if (messageId === null) {
            return Object.freeze({ outcome: "not_found" as const });
          }
          const rows = await execute`
            select outcome, job_id as "jobId", ai_run_id as "aiRunId",
              attempt_number as "attemptNumber",
              outbox_event_id as "outboxEventId"
            from private.request_reply_classification(
              ${actorMemberId}::pg_catalog.uuid,
              ${actorAuthUserId}::pg_catalog.uuid,
              ${messageId}::pg_catalog.uuid,
              ${command.classifierEnabled}::pg_catalog.bool,
              ${correlationId}::pg_catalog.uuid
            )
          `;
          return mapRequest(rows);
        }
        if (command.triggerKind !== "content_arrived") fail();
        if (messageId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            attempt_number as "attemptNumber",
            outbox_event_id as "outboxEventId"
          from private.request_reply_classification_for_content(
            ${messageId}::pg_catalog.uuid,
            ${command.classifierEnabled}::pg_catalog.bool,
            ${correlationId}::pg_catalog.uuid
          )
        `;
        const result = mapRequest(rows);
        // The worker path has no actor to refuse and makes no Member request.
        if (
          result.outcome === "actor_forbidden" ||
          result.outcome === "retry_limit_reached"
        ) {
          fail();
        }
        return result;
      } catch {
        throw createError();
      }
    },

    async claimReplyClassification(command: Readonly<{ jobId: string }>) {
      try {
        const jobId = normalizeUuidInput(command.jobId);
        if (jobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            message_id as "messageId", company_id as "companyId",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema", input_json as "input",
            claim_token as "claimToken", lease_expires_at as "leaseExpiresAt"
          from private.claim_reply_classification(${jobId}::pg_catalog.uuid)
        `;
        const result = mapClaim(rows);
        if (result.outcome === "claimed" && result.claim.jobId !== jobId) {
          fail();
        }
        return result;
      } catch {
        throw createError();
      }
    },

    async completeReplyClassification(
      command: CompleteReplyClassificationCommand,
    ) {
      try {
        const cost = aiRunCostArguments(command.cost);
        const jobId = normalizeUuidInput(command.jobId);
        const aiRunId = normalizeUuidInput(command.aiRunId);
        const claimToken = normalizeUuidInput(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !isReplyLabel(command.label) ||
          typeof command.rationale !== "string" ||
          command.rationale === "" ||
          [...command.rationale].length >
            replyClassificationRationaleMaxLength ||
          normalizeReplyClassificationRationale(command.rationale) !==
            command.rationale ||
          !isCount(command.inputTokenCount) ||
          command.inputTokenCount > 2_147_483_647 ||
          !isCount(command.outputTokenCount) ||
          command.outputTokenCount > 2_147_483_647 ||
          cost === null
        ) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome, label_applied as "labelApplied"
          from private.complete_reply_classification(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.label}::app.reply_label,
            ${command.rationale}::pg_catalog.text,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${cost.costMicroUsd}::pg_catalog.int8,
            ${cost.status}::pg_catalog.text
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },

    async failReplyClassification(command: FailReplyClassificationCommand) {
      try {
        const jobId = normalizeUuidInput(command.jobId);
        const aiRunId = normalizeUuidInput(command.aiRunId);
        const claimToken = normalizeUuidInput(command.claimToken);
        if (
          jobId === null ||
          aiRunId === null ||
          claimToken === null ||
          !(failureCodes as readonly string[]).includes(command.errorCode) ||
          typeof command.retryable !== "boolean"
        ) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.fail_reply_classification(
            ${jobId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool
          )
        `;
        const row = readSingleRow(rows, ["outcome"]);
        return Object.freeze({
          outcome: readMember(row.outcome, [
            "failed",
            "not_found",
            "recoverable",
            "replayed",
            "stale",
          ] as const),
        } satisfies FailReplyClassificationPortResult);
      } catch {
        throw createError();
      }
    },

    async deadLetterReplyClassification(jobId: string) {
      try {
        const canonicalJobId = normalizeUuidInput(jobId);
        if (canonicalJobId === null) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome, retry_at as "retryAt"
          from private.dead_letter_reply_classification(
            ${canonicalJobId}::pg_catalog.uuid
          )
        `;
        return mapDeadLetter(rows);
      } catch {
        throw createError();
      }
    },

    async listRepliesDueForClassification(
      query: ListRepliesDueForClassificationQuery,
    ) {
      try {
        if (
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > maximumDueLimit ||
          typeof query.classifierEnabled !== "boolean"
        ) {
          fail();
        }
        const result = await execute`
          select message_id as "messageId"
          from private.list_replies_due_for_classification(
            ${query.limit}::pg_catalog.int4,
            ${query.classifierEnabled}::pg_catalog.bool
          )
        `;
        const rows = readRows(result, ["messageId"]);
        if (rows.length > query.limit) fail();
        const messageIds = rows.map((row) => readUuid(row.messageId));
        if (new Set(messageIds).size !== messageIds.length) fail();
        return Object.freeze(messageIds);
      } catch {
        throw createError();
      }
    },
  });
}
