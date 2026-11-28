import { rethrowLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
import type {
  ConversationThreadBindingOutcome,
  InboundObservationStorePort,
  ObservationApplicationOutcome,
  ReplyContentAttachmentOutcome,
  ReplyCaptureStorePort,
  ReplyHandoffAcknowledgementOutcome,
  ReplyHandoffAcknowledgementStorePort,
  ReplyHandoffRecoveryStorePort,
} from "@provena/application";

export type SendingReplyQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type UnattributedInboundOutcome =
  | "duplicate"
  | "not_found"
  | "observation_mismatch"
  | "owner_conflict"
  | "recorded";

export interface SendingReplyStore
  extends ReplyCaptureStorePort, ReplyHandoffAcknowledgementStorePort {
  readonly recordUnattributedInbound: (
    request: Readonly<{
      correlationId: string;
      bodyText: string;
      contentUnavailable: boolean;
      externalMessageId: string | null;
      externalThreadId: string | null;
      mailboxAddress: string | null;
      observationId: string;
      occurredAt: Date;
      senderAddress: string | null;
      subject: string | null;
      addressDiffers: boolean;
    }>,
  ) => Promise<UnattributedInboundOutcome>;
  readonly recordReplyContent: InboundObservationStorePort["recordReplyContent"];
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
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
): SendingReplyStore & ReplyHandoffRecoveryStorePort {
  const query: SendingReplyQueryExecutor = async (strings, ...values) => {
    try {
      return await execute(strings, ...values);
    } catch (error) {
      rethrowLinkedInControlInventoryIncomplete(error);
      throw new Error("sending_reply_query_failed");
    }
  };
  const repository: SendingReplyStore & ReplyHandoffRecoveryStorePort = {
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

    async markObservationApplied(inputObservationId, appliedAt) {
      const observationId = uuid(inputObservationId);
      if (observationId === null || !date(appliedAt))
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select marked.outcome
        from private.mark_sending_observation_applied(
          ${observationId}::pg_catalog.uuid,
          ${appliedAt}::pg_catalog.timestamptz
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
      const providerCampaignInternalId = uuid(input.providerCampaignInternalId);
      const providerConnectionId = uuid(input.providerConnectionId);
      const provenaEnrollmentId =
        input.provenaEnrollmentId === null
          ? null
          : uuid(input.provenaEnrollmentId);
      const deliveryId =
        input.deliveryId === null ? null : uuid(input.deliveryId);
      const correlationId = uuid(input.correlationId);
      if (
        enrollmentId === null ||
        observationId === null ||
        providerCampaignInternalId === null ||
        providerConnectionId === null ||
        (input.provenaEnrollmentId !== null && provenaEnrollmentId === null) ||
        typeof input.leadEmail !== "string" ||
        input.leadEmail.trim() === "" ||
        typeof input.mailboxAddress !== "string" ||
        input.mailboxAddress.trim() === "" ||
        (input.deliveryId !== null && deliveryId === null) ||
        correlationId === null ||
        !date(input.occurredAt) ||
        typeof input.contentUnavailable !== "boolean"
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
          ${providerConnectionId}::pg_catalog.uuid,
          ${providerCampaignInternalId}::pg_catalog.uuid,
          ${input.leadEmail}::pg_catalog.text,
          ${input.mailboxAddress}::pg_catalog.text,
          ${provenaEnrollmentId}::pg_catalog.uuid,
          ${input.externalMessageId}::pg_catalog.text,
          ${input.externalThreadId}::pg_catalog.text,
          ${input.bodyText}::pg_catalog.text,
          ${input.contentUnavailable}::pg_catalog.bool,
          ${input.subject}::pg_catalog.text,
          ${input.occurredAt}::pg_catalog.timestamptz,
          ${input.addressDiffers}::pg_catalog.bool,
          ${deliveryId}::pg_catalog.uuid,
          ${correlationId}::pg_catalog.uuid,
          ${input.replySenderAddress}::pg_catalog.text
        ) as recorded
      `,
      );
      if (
        result.outcome === "not_found" ||
        result.outcome === "observation_mismatch" ||
        result.outcome === "owner_conflict"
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
      if (
        observationId === null ||
        correlationId === null ||
        !date(input.occurredAt) ||
        typeof input.contentUnavailable !== "boolean"
      )
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select recorded.outcome
        from private.record_unattributed_inbound(
          ${observationId}::pg_catalog.uuid,
          ${input.externalMessageId}::pg_catalog.text,
          ${input.externalThreadId}::pg_catalog.text,
          ${input.bodyText}::pg_catalog.text,
          ${input.contentUnavailable}::pg_catalog.bool,
          ${input.subject}::pg_catalog.text,
          ${input.senderAddress}::pg_catalog.text,
          ${input.mailboxAddress}::pg_catalog.text,
          ${input.occurredAt}::pg_catalog.timestamptz,
          ${correlationId}::pg_catalog.uuid,
          ${input.addressDiffers}::pg_catalog.bool
        ) as recorded
      `,
      );
      if (
        ![
          "duplicate",
          "not_found",
          "observation_mismatch",
          "owner_conflict",
          "recorded",
        ].includes(String(result.outcome))
      )
        throw new Error("sending_reply_invalid_result");
      return result.outcome as UnattributedInboundOutcome;
    },

    async recordReplyContent(input) {
      const observationId = uuid(input.observationId);
      const providerConnectionId = uuid(input.providerConnectionId);
      const correlationId = uuid(input.correlationId);
      if (
        observationId === null ||
        providerConnectionId === null ||
        correlationId === null ||
        !date(input.occurredAt) ||
        typeof input.addressDiffers !== "boolean" ||
        typeof input.bodyText !== "string" ||
        !/\S/u.test(input.bodyText) ||
        typeof input.externalMessageId !== "string" ||
        input.externalMessageId.trim() === ""
      )
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select attached.outcome
        from private.record_reply_content(
          ${observationId}::pg_catalog.uuid,
          ${providerConnectionId}::pg_catalog.uuid,
          ${input.externalMessageId}::pg_catalog.text,
          ${input.externalThreadId}::pg_catalog.text,
          ${input.bodyText}::pg_catalog.text,
          ${input.subject}::pg_catalog.text,
          ${input.replySenderAddress}::pg_catalog.text,
          ${input.mailboxAddress}::pg_catalog.text,
          ${input.occurredAt}::pg_catalog.timestamptz,
          ${input.addressDiffers}::pg_catalog.bool,
          ${correlationId}::pg_catalog.uuid
        ) as attached
      `,
      );
      const outcomes: readonly ReplyContentAttachmentOutcome[] = [
        "already_available",
        "attached",
        "content_conflict",
        "not_found",
        "observation_mismatch",
        "owner_conflict",
      ];
      if (!outcomes.includes(result.outcome as ReplyContentAttachmentOutcome))
        throw new Error("sending_reply_invalid_result");
      return result.outcome as ReplyContentAttachmentOutcome;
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

    async recoverDue(input) {
      if (
        !Number.isInteger(input.batchSize) ||
        input.batchSize < 1 ||
        input.batchSize > 50 ||
        !date(input.now)
      )
        throw new Error("sending_reply_invalid_input");
      const result = rows(
        await query`
        select recovered.message_id as "messageId",
          recovered.outcome,
          recovered.outbox_event_id as "outboxEventId",
          recovered.dispatch_generation as "dispatchGeneration"
        from private.recover_reply_classification_handoffs(
          ${input.batchSize}::pg_catalog.int4,
          ${input.now}::pg_catalog.timestamptz
        ) as recovered
      `,
      );
      return Object.freeze(
        result.map((item) => {
          if (
            (item.outcome !== "queued" && item.outcome !== "exhausted") ||
            !Number.isInteger(item.dispatchGeneration)
          )
            throw new Error("sending_reply_invalid_result");
          return Object.freeze({
            dispatchGeneration: item.dispatchGeneration as number,
            messageId: requireUuid(item.messageId),
            outcome: item.outcome,
            outboxEventId:
              item.outboxEventId === null
                ? null
                : requireUuid(item.outboxEventId),
          });
        }),
      );
    },

    async backfill(input) {
      const messageId = uuid(input.messageId);
      const correlationId = uuid(input.correlationId);
      if (messageId === null || correlationId === null || !date(input.now))
        throw new Error("sending_reply_invalid_input");
      const result = row(
        await query`
        select backfilled.outcome,
          backfilled.outbox_event_id as "outboxEventId",
          backfilled.dispatch_generation as "dispatchGeneration"
        from private.backfill_reply_classification_handoff(
          ${messageId}::pg_catalog.uuid,
          ${input.now}::pg_catalog.timestamptz,
          ${correlationId}::pg_catalog.uuid
        ) as backfilled
      `,
      );
      if (
        ![
          "queued",
          "not_found",
          "not_failed",
          "backfill_budget_exhausted",
        ].includes(String(result.outcome))
      )
        throw new Error("sending_reply_invalid_result");
      return Object.freeze({
        dispatchGeneration:
          result.dispatchGeneration === null
            ? null
            : Number(result.dispatchGeneration),
        outcome: result.outcome as
          "backfill_budget_exhausted" | "not_failed" | "not_found" | "queued",
        outboxEventId:
          result.outboxEventId === null
            ? null
            : requireUuid(result.outboxEventId),
      });
    },
  };
  return Object.freeze(repository);
}
