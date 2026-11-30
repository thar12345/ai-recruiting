import {
  contextExpiredRecordBatchMaximum,
  contextRetentionBatchItemMaximum,
  parseContextDeletionRequest,
  type ContextDeletionScope,
} from "@provena/domain";

import type { OutreachActor } from "./outreach-sending.ts";

/**
 * What the deletion request door answers. A request is recorded for the worker to carry out, so
 * nothing is redacted by this call. No answer carries a title or text.
 */
export type RequestContextDeletionPortResult =
  | Readonly<{
      /** A new request is pending, or the identical one already was. */
      outcome: "recorded" | "already_pending";
      requestId: string;
    }>
  | Readonly<{
      /** The one item the request named was already redacted. */
      outcome: "already_redacted";
      itemId: string;
    }>
  | Readonly<{
      outcome:
        | "not_found"
        | "idempotency_conflict"
        | "invalid_request"
        | "actor_forbidden";
    }>;

export type RequestContextDeletionPortCommand = Readonly<{
  scope: ContextDeletionScope;
  companyId: string;
  connectionId: string | null;
  itemId: string | null;
  idempotencyKey: string;
  correlationId: string;
}>;

export type ProcessContextDeletionRequestsResult =
  | Readonly<{
      outcome: "processed";
      /** Requests that were finished by this call. */
      completedCount: number;
      /** Items redacted, or deleted while still receiving. */
      itemCount: number;
      /** Items a timed redaction emptied that lost the facts and quotes it kept. */
      purgedCount: number;
      /** More work waits, and the next call finds it. */
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type RedactExpiredContextItemsResult =
  | Readonly<{
      outcome: "redacted";
      /** Items given a retention date. */
      datedCount: number;
      /** Items whose date was cleared because a Role is open. */
      clearedCount: number;
      /** Items whose text was removed because their date passed. */
      redactedCount: number;
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type DeleteExpiredContextRecordsResult =
  | Readonly<{
      outcome: "deleted";
      receivingItemCount: number;
      refusalCount: number;
      callCount: number;
      idempotencyRecordCount: number;
      authorizationRequestCount: number;
      /** Member questions whose text was cleared 90 days after they were queued. */
      questionTextCount: number;
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type ContextRetentionBatchCommand = Readonly<{
  limit: number;
  correlationId: string;
}>;

export interface ClientContextRetentionPort {
  requestContextDeletion(
    actor: OutreachActor,
    command: RequestContextDeletionPortCommand,
  ): Promise<RequestContextDeletionPortResult>;
  processContextDeletionRequests(
    command: ContextRetentionBatchCommand,
  ): Promise<ProcessContextDeletionRequestsResult>;
  redactExpiredContextItems(
    command: ContextRetentionBatchCommand,
  ): Promise<RedactExpiredContextItemsResult>;
  deleteExpiredContextRecords(
    command: ContextRetentionBatchCommand,
  ): Promise<DeleteExpiredContextRecordsResult>;
}

const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isActor(actor: OutreachActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

function isLimit(value: unknown, maximum: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= maximum
  );
}

export type RequestClientContextDeletionCommand = Readonly<{
  actor: OutreachActor;
  scope: unknown;
  companyId: unknown;
  /** Set exactly for the connection scope. */
  connectionId: unknown;
  /** Set exactly for the item scope. */
  itemId: unknown;
  idempotencyKey: unknown;
  correlationId: unknown;
}>;

/**
 * Record a client's request to delete one item, everything one connection sent, or everything for
 * a Company. Whatever the caller can get wrong is refused here with a named outcome and without
 * calling the port: the scope, the ids it pairs with, the key and the correlation id. A screen
 * calls this; the redaction job carries the request out.
 */
export function requestClientContextDeletion(
  port: Pick<ClientContextRetentionPort, "requestContextDeletion">,
  command: RequestClientContextDeletionCommand,
): Promise<RequestContextDeletionPortResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  const parsed = parseContextDeletionRequest({
    scope: command.scope,
    companyId: command.companyId,
    connectionId: command.connectionId,
    itemId: command.itemId,
  });
  if (!parsed.ok) return Promise.resolve(invalidRequest);
  return port.requestContextDeletion(command.actor, {
    scope: parsed.value.scope,
    companyId: parsed.value.companyId,
    connectionId: parsed.value.connectionId,
    itemId: parsed.value.itemId,
    idempotencyKey: command.idempotencyKey,
    correlationId: command.correlationId,
  });
}

export type ContextRetentionBatchInput = Readonly<{
  limit: unknown;
  correlationId: unknown;
}>;

/** One pass over pending deletion requests, redacting at most `limit` items. */
export function processClientContextDeletionRequests(
  port: Pick<ClientContextRetentionPort, "processContextDeletionRequests">,
  command: ContextRetentionBatchInput,
): Promise<ProcessContextDeletionRequestsResult> {
  if (
    !isLimit(command.limit, contextRetentionBatchItemMaximum) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.processContextDeletionRequests({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}

/** One pass that keeps retention dates current and redacts at most `limit` items past theirs. */
export function redactExpiredClientContext(
  port: Pick<ClientContextRetentionPort, "redactExpiredContextItems">,
  command: ContextRetentionBatchInput,
): Promise<RedactExpiredContextItemsResult> {
  if (
    !isLimit(command.limit, contextRetentionBatchItemMaximum) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.redactExpiredContextItems({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}

/** One pass that deletes rows past their time, at most `limit` of each kind. */
export function deleteExpiredClientContextRecords(
  port: Pick<ClientContextRetentionPort, "deleteExpiredContextRecords">,
  command: ContextRetentionBatchInput,
): Promise<DeleteExpiredContextRecordsResult> {
  if (
    !isLimit(command.limit, contextExpiredRecordBatchMaximum) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.deleteExpiredContextRecords({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}
