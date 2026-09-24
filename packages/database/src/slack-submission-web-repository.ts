import {
  parseLoadSubmissionDeliveryStateInput,
  parseLoadSubmissionDeliveryStateOutcome,
  parseRetrySubmissionDeliveryInput,
  parseRetrySubmissionDeliveryOutcome,
  parseWithdrawSubmissionInput,
  parseWithdrawSubmissionOutcome,
  type SubmissionDeliveryReadPort,
  type SubmissionDeliveryCommandPort,
} from "@provena/application";
import type { SlackChannelQueryExecutor } from "./slack-channel-repository.ts";

/** Protected Member reads and commands; driver errors never disclose query values. */
export function createSlackSubmissionWebRepository(
  execute: SlackChannelQueryExecutor,
  createError: () => Error,
): SubmissionDeliveryReadPort & SubmissionDeliveryCommandPort {
  const fail = (): never => {
    throw createError();
  };
  async function row(run: () => Promise<unknown>, keys: readonly string[]) {
    let result: unknown;
    try {
      result = await run();
    } catch {
      return fail();
    }
    if (!Array.isArray(result) || result.length !== 1) return fail();
    const value: unknown = result[0];
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      Object.keys(value).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(value, key))
    )
      return fail();
    return value as Record<string, unknown>;
  }
  function lockVersion(value: unknown): number | null {
    if (value === null) return null;
    const parsed =
      (typeof value === "string" && /^(0|[1-9][0-9]*)$/u.test(value)) ||
      typeof value === "bigint"
        ? Number(value)
        : value;
    return typeof parsed === "number" &&
      Number.isSafeInteger(parsed) &&
      parsed >= 0
      ? parsed
      : fail();
  }
  return {
    async loadSubmissionDeliveryState(input) {
      const parsed = parseLoadSubmissionDeliveryStateInput(input);
      if (parsed === null) return fail();
      const result = await row(
        () => execute`select private.load_submission_delivery_state(
        ${parsed.actorMemberId}::uuid, ${parsed.actorAuthUserId}::uuid,
        ${parsed.conversationId}::uuid) as loaded`,
        ["loaded"],
      );
      return parseLoadSubmissionDeliveryStateOutcome(result.loaded) ?? fail();
    },
    async withdrawSubmission(input) {
      const parsed = parseWithdrawSubmissionInput(input);
      if (parsed === null) return fail();
      const result = await row(
        () => execute`select outcome, lock_version as "lockVersion",
        outbox_event_id as "outboxEventId", was_replayed as "wasReplayed"
        from private.withdraw_submission(${parsed.actorMemberId}::uuid, ${parsed.actorAuthUserId}::uuid,
        ${parsed.submissionId}::uuid, ${parsed.expectedLockVersion}::bigint,
        ${parsed.idempotencyKey}::uuid, ${parsed.correlationId}::uuid)`,
        ["outcome", "lockVersion", "outboxEventId", "wasReplayed"],
      );
      const value =
        result.outcome === "withdrawn"
          ? { ...result, lockVersion: lockVersion(result.lockVersion) }
          : {
              outcome: result.outcome,
              lockVersion: lockVersion(result.lockVersion),
            };
      return parseWithdrawSubmissionOutcome(value) ?? fail();
    },
    async retrySubmissionDelivery(input) {
      const parsed = parseRetrySubmissionDeliveryInput(input);
      if (parsed === null) return fail();
      const result = await row(
        () => execute`select outcome, outbox_event_id as "outboxEventId",
        was_replayed as "wasReplayed", refusal_reason as "refusalReason"
        from private.retry_submission_delivery(${parsed.actorMemberId}::uuid, ${parsed.actorAuthUserId}::uuid,
        ${parsed.submissionId}::uuid, ${parsed.idempotencyKey}::uuid, ${parsed.correlationId}::uuid)`,
        ["outcome", "outboxEventId", "wasReplayed", "refusalReason"],
      );
      const value =
        result.outcome === "requested"
          ? {
              outcome: result.outcome,
              outboxEventId: result.outboxEventId,
              wasReplayed: result.wasReplayed,
            }
          : result.outcome === "channel_unhealthy"
            ? { outcome: result.outcome, refusalReason: result.refusalReason }
            : { outcome: result.outcome };
      return parseRetrySubmissionDeliveryOutcome(value) ?? fail();
    },
  };
}
