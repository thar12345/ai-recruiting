import type {
  ConversationThreadBindingOutcome,
  ObservationApplicationOutcome,
  ReplyCaptureStorePort,
  ReplyHandoffAcknowledgementOutcome,
  ReplyHandoffStorePort,
} from "@provena/application";

export type SendingReplyQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type UnattributedInboundOutcome =
  "not_found" | "observation_mismatch" | "recorded";

export interface SendingReplyStore
  extends ReplyCaptureStorePort, ReplyHandoffStorePort {
  readonly recordUnattributedInbound: (
    request: Readonly<{
      correlationId: string;
      observationId: string;
    }>,
  ) => Promise<UnattributedInboundOutcome>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const errorPattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function date(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.valueOf());
}

function row(value: unknown): Record<string, unknown> {
  if (
    !Array.isArray(value) ||
    value.length !== 1 ||
    typeof value[0] !== "object" ||
    value[0] === null ||
    Array.isArray(value[0])
  ) {
    throw new Error("sending_reply_invalid_result");
  }
  return value[0] as Record<string, unknown>;
}

function rows(value: unknown): readonly Record<string, unknown>[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        typeof item !== "object" || item === null || Array.isArray(item),
    )
  ) {
    throw new Error("sending_reply_invalid_result");
  }
  return value as readonly Record<string, unknown>[];
}

function requireUuid(value: unknown): string {
  const parsed = uuid(value);
  if (parsed === null) throw new Error("sending_reply_invalid_result");
  return parsed;
}

export function createSendingReplyRepository(
  execute: SendingReplyQueryExecutor,
): SendingReplyStore {
  const query: SendingReplyQueryExecutor = async (strings, ...values) => {
    try {
      return await execute(strings, ...values);
    } catch {
      throw new Error("sending_reply_query_failed");
    }
  };
  const repository: SendingReplyStore = {
    async ensureConversation(input) {
      const enrollmentId = uuid(input.sequenceEnrollmentId);
      const correlationId = uuid(input.correlationId);
      if (enrollmentId === null || correlationId === null)
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select ensured.outcome,
          ensured.conversation_id as "conversationId"
        from private.ensure_enrollment_conversation(
          ${enrollmentId}::pg_catalog.uuid,
          ${correlationId}::pg_catalog.uuid
        ) as ensured
      `,
      );
      if (result.outcome === "not_found")
        return Object.freeze({ outcome: "not_found" as const });
      if (result.outcome !== "created" && result.outcome !== "existing")
        throw new Error("sending_reply_invalid_result");
      return Object.freeze({
        conversationId: requireUuid(result.conversationId),
        outcome: result.outcome,
      });
    },

    async bindConversationThread(input) {
      const conversationId = uuid(input.conversationId);
      const connectionId = uuid(input.providerConnectionId);
      const threadId = input.externalThreadId.trim();
      if (conversationId === null || connectionId === null || threadId === "")
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select bound.outcome
        from private.bind_sending_conversation_thread(
          ${conversationId}::pg_catalog.uuid,
          ${threadId}::pg_catalog.text,
          ${connectionId}::pg_catalog.uuid
        ) as bound
      `,
      );
      const outcomes: readonly ConversationThreadBindingOutcome[] = [
        "already_bound",
        "bound",
        "conflict",
        "invalid_thread_id",
        "merged",
        "not_found",
      ];
      if (
        !outcomes.includes(result.outcome as ConversationThreadBindingOutcome)
      )
        throw new Error("sending_reply_invalid_result");
      return result.outcome as ConversationThreadBindingOutcome;
    },

    async markObservationApplied(input) {
      const observationId = uuid(input.observationId);
      if (observationId === null || !date(input.now))
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select marked.outcome
        from private.mark_sending_observation_applied(
          ${observationId}::pg_catalog.uuid,
          ${input.now}::pg_catalog.timestamptz
        ) as marked
      `,
      );
      const outcomes: readonly ObservationApplicationOutcome[] = [
        "already_applied",
        "applied",
        "not_applicable",
        "not_found",
      ];
      if (!outcomes.includes(result.outcome as ObservationApplicationOutcome))
        throw new Error("sending_reply_invalid_result");
      return result.outcome as ObservationApplicationOutcome;
    },

    async recordReply(input) {
      const enrollmentId = uuid(input.sequenceEnrollmentId);
      const observationId = uuid(input.observationId);
      const deliveryId = uuid(input.deliveryId);
      const correlationId = uuid(input.correlationId);
      if (
        enrollmentId === null ||
        observationId === null ||
        deliveryId === null ||
        correlationId === null ||
        !date(input.occurredAt)
      )
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select recorded.outcome,
          recorded.message_id as "messageId",
          recorded.handoff_state as "handoffState",
          recorded.outbox_event_id as "outboxEventId",
          recorded.queued_control_count as "queuedControlCount",
          recorded.held_without_control_count as "heldWithoutControlCount"
        from private.record_reply(
          ${enrollmentId}::pg_catalog.uuid,
          ${observationId}::pg_catalog.uuid,
          ${input.externalMessageId}::pg_catalog.text,
          ${input.bodyText}::pg_catalog.text,
          ${input.subject}::pg_catalog.text,
          ${input.occurredAt}::pg_catalog.timestamptz,
          ${input.addressDiffers}::pg_catalog.boolean,
          ${deliveryId}::pg_catalog.uuid,
          ${correlationId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      if (
        result.outcome === "not_found" ||
        result.outcome === "observation_mismatch"
      )
        return { outcome: result.outcome };
      const messageId = requireUuid(result.messageId);
      if (result.outcome === "duplicate") {
        if (
          result.handoffState !== null &&
          typeof result.handoffState !== "string"
        )
          throw new Error("sending_reply_invalid_result");
        return Object.freeze({
          handoffState: result.handoffState as string | null,
          messageId,
          outcome: "duplicate" as const,
        });
      }
      if (
        result.outcome !== "recorded" ||
        typeof result.handoffState !== "string" ||
        !Number.isInteger(result.queuedControlCount) ||
        !Number.isInteger(result.heldWithoutControlCount)
      )
        throw new Error("sending_reply_invalid_result");
      return Object.freeze({
        handoffState: result.handoffState,
        messageId,
        outboxEventId: requireUuid(result.outboxEventId),
        outcome: "recorded" as const,
        stop: {
          heldWithoutControlCount: result.heldWithoutControlCount as number,
          queuedControlCount: result.queuedControlCount as number,
        },
      });
    },

    async recordUnattributedInbound(input) {
      const observationId = uuid(input.observationId);
      const correlationId = uuid(input.correlationId);
      if (observationId === null || correlationId === null)
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select recorded.outcome
        from private.record_unattributed_inbound(
          ${observationId}::pg_catalog.uuid,
          ${correlationId}::pg_catalog.uuid
        ) as recorded
      `,
      );
      if (
        !["not_found", "observation_mismatch", "recorded"].includes(
          String(result.outcome),
        )
      )
        throw new Error("sending_reply_invalid_result");
      return result.outcome as UnattributedInboundOutcome;
    },

    async claimDue(input) {
      if (
        !Number.isInteger(input.batchSize) ||
        input.batchSize < 1 ||
        input.batchSize > 50 ||
        !date(input.now)
      )
        throw new Error("sending_reply_invalid_input");
      const result = rows(
        await query`
        select claimed.message_id as "messageId",
          claimed.company_id as "companyId",
          claimed.role_id as "roleId",
          claimed.candidacy_id as "candidacyId",
          claimed.correlation_id as "correlationId",
          claimed.dispatch_generation as "dispatchGeneration",
          claimed.dispatch_attempt as "dispatchAttempt"
        from private.claim_reply_classification_handoffs(
          ${input.batchSize}::pg_catalog.int4,
          ${input.now}::pg_catalog.timestamptz
        ) as claimed
      `,
      );
      if (result.length > input.batchSize)
        throw new Error("sending_reply_invalid_result");
      return Object.freeze(
        result.map((item) => {
          if (
            !Number.isInteger(item.dispatchGeneration) ||
            !Number.isInteger(item.dispatchAttempt)
          )
            throw new Error("sending_reply_invalid_result");
          return Object.freeze({
            candidacyId: requireUuid(item.candidacyId),
            companyId: requireUuid(item.companyId),
            correlationId: requireUuid(item.correlationId),
            dispatchAttempt: item.dispatchAttempt as number,
            dispatchGeneration: item.dispatchGeneration as number,
            messageId: requireUuid(item.messageId),
            roleId: requireUuid(item.roleId),
          });
        }),
      );
    },

    async settle(input) {
      const messageId = uuid(input.messageId);
      if (
        messageId === null ||
        !date(input.now) ||
        !Number.isInteger(input.dispatchGeneration) ||
        input.dispatchGeneration < 1
      )
        throw new Error("sending_reply_invalid_input");
      const errorCode = input.outcome === "announced" ? null : input.errorCode;
      const nextRetryAt =
        input.outcome === "retry_scheduled" ? input.nextRetryAt : null;
      if (
        (errorCode !== null && !errorPattern.test(errorCode)) ||
        (nextRetryAt !== null && !date(nextRetryAt))
      )
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select settled.outcome
        from private.settle_reply_classification_dispatch(
          ${messageId}::pg_catalog.uuid,
          ${input.dispatchGeneration}::pg_catalog.int4,
          ${errorCode}::pg_catalog.text,
          ${nextRetryAt}::pg_catalog.timestamptz,
          ${input.now}::pg_catalog.timestamptz
        ) as settled
      `,
      );
      if (
        ![
          "published",
          "deferred",
          "already_accepted",
          "stale_generation",
          "not_found",
        ].includes(String(result.outcome))
      )
        throw new Error("sending_reply_invalid_result");
    },

    async acknowledge(input) {
      const messageId = uuid(input.messageId);
      if (
        messageId === null ||
        !date(input.now) ||
        !Number.isInteger(input.dispatchGeneration) ||
        input.dispatchGeneration < 1
      )
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select acknowledged.outcome
        from private.acknowledge_reply_handoff(
          ${messageId}::pg_catalog.uuid,
          ${input.dispatchGeneration}::pg_catalog.int4,
          ${input.now}::pg_catalog.timestamptz
        ) as acknowledged
      `,
      );
      if (
        ![
          "accepted",
          "already_accepted",
          "not_found",
          "stale_generation",
        ].includes(String(result.outcome))
      )
        throw new Error("sending_reply_invalid_result");
      return result.outcome as ReplyHandoffAcknowledgementOutcome;
    },
  };
  return Object.freeze(repository);
}
