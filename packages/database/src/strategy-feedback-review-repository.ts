import type {
  StrategyFeedbackReviewAgentInput,
  StrategyFeedbackReviewClaimResult,
  StrategyFeedbackReviewCommandResult,
  StrategyFeedbackReviewCommandStore,
  StrategyFeedbackReviewReadStore,
  StrategyFeedbackReviewWorkerStore,
} from "@provena/application";
import {
  parseStrategyFeedbackReviewContent,
  parseStrategyFeedbackReviewWorkspace,
  strategyPromptTemplateIsLoadable,
} from "@provena/application";

export type StrategyFeedbackReviewQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type JsonRecord = Record<string, unknown>;
type ErrorFactory = () => Error;

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksum = /^[0-9a-f]{64}$/u;
const record = (value: unknown): JsonRecord | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;

function one(rows: unknown, createError: ErrorFactory): JsonRecord {
  if (!Array.isArray(rows) || rows.length !== 1) throw createError();
  const row = record(rows[0]);
  const value = row === null ? null : record(row.result);
  if (value === null || value.schemaVersion !== 1) throw createError();
  return value;
}

function commandResult(
  value: JsonRecord,
  createError: ErrorFactory,
): StrategyFeedbackReviewCommandResult {
  const outcome = value.outcome;
  if (
    outcome === "accepted" ||
    outcome === "no_change" ||
    outcome === "queued" ||
    outcome === "rejected" ||
    outcome === "replayed"
  ) {
    if (typeof value.reviewId !== "string" || !uuid.test(value.reviewId))
      throw createError();
    const optionalIds = ["outboxEventId", "strategyVersionId"] as const;
    for (const key of optionalIds) {
      if (
        value[key] !== undefined &&
        value[key] !== null &&
        (typeof value[key] !== "string" || !uuid.test(value[key]))
      )
        throw createError();
    }
    if (
      value.proposalChecksum !== undefined &&
      value.proposalChecksum !== null &&
      (typeof value.proposalChecksum !== "string" ||
        !checksum.test(value.proposalChecksum))
    )
      throw createError();
    if (
      value.inputCount !== undefined &&
      (!Number.isSafeInteger(value.inputCount) ||
        Number(value.inputCount) < 0 ||
        Number(value.inputCount) > 50)
    )
      throw createError();
    return Object.freeze({
      outcome,
      reviewId: value.reviewId,
      ...(typeof value.outboxEventId === "string"
        ? { outboxEventId: value.outboxEventId }
        : {}),
      ...(typeof value.strategyVersionId === "string"
        ? { strategyVersionId: value.strategyVersionId }
        : {}),
      ...(typeof value.proposalChecksum === "string"
        ? { proposalChecksum: value.proposalChecksum }
        : {}),
      ...(typeof value.inputCount === "number"
        ? { inputCount: value.inputCount }
        : {}),
    });
  }
  if (
    outcome === "conflict" ||
    outcome === "forbidden" ||
    outcome === "inactive" ||
    outcome === "invalid_input" ||
    outcome === "not_eligible" ||
    outcome === "not_found" ||
    outcome === "stale" ||
    outcome === "unavailable"
  )
    return Object.freeze({ outcome });
  throw createError();
}

export type StrategyFeedbackReviewRepository =
  StrategyFeedbackReviewCommandStore &
    StrategyFeedbackReviewReadStore &
    StrategyFeedbackReviewWorkerStore;

export function createStrategyFeedbackReviewRepository(
  execute: StrategyFeedbackReviewQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Invalid Strategy Feedback Review database result."),
): StrategyFeedbackReviewRepository {
  return Object.freeze({
    async requestStrategyFeedbackReview(
      command: Parameters<
        StrategyFeedbackReviewCommandStore["requestStrategyFeedbackReview"]
      >[0],
    ) {
      return commandResult(
        one(
          await execute`select private.request_strategy_feedback_review(
            ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid,${command.sourcingRunId}::uuid,
            ${command.completionRevisionId}::uuid,${command.countsChecksum}::text,
            ${command.baseStrategyVersionId}::uuid,${command.strategyRootLockVersion}::bigint,
            ${command.idempotencyKey}::uuid,${command.correlationId}::uuid
          ) as result`,
          createError,
        ),
        createError,
      );
    },

    async acceptStrategyFeedbackReview(
      command: Parameters<
        StrategyFeedbackReviewCommandStore["acceptStrategyFeedbackReview"]
      >[0],
    ) {
      return commandResult(
        one(
          await execute`select private.accept_strategy_feedback_review(
            ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid,${command.reviewId}::uuid,
            ${command.baseStrategyVersionId}::uuid,${command.completionRevisionId}::uuid,
            ${command.countsChecksum}::text,${command.strategyRootLockVersion}::bigint,
            ${command.reviewChecksum}::text,${command.memberReason}::text,
            ${command.warningAcknowledged}::boolean,${command.idempotencyKey}::uuid,
            ${command.correlationId}::uuid
          ) as result`,
          createError,
        ),
        createError,
      );
    },

    async rejectStrategyFeedbackReview(
      command: Parameters<
        StrategyFeedbackReviewCommandStore["rejectStrategyFeedbackReview"]
      >[0],
    ) {
      return commandResult(
        one(
          await execute`select private.reject_strategy_feedback_review(
            ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid,${command.reviewId}::uuid,
            ${command.reviewChecksum}::text,${command.memberReason}::text,
            ${command.idempotencyKey}::uuid,${command.correlationId}::uuid
          ) as result`,
          createError,
        ),
        createError,
      );
    },

    async loadStrategyFeedbackReview(
      command: Parameters<
        StrategyFeedbackReviewReadStore["loadStrategyFeedbackReview"]
      >[0],
    ) {
      const value = one(
        await execute`select private.load_strategy_feedback_review_workspace(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid
        ) as result`,
        createError,
      );
      if (
        value.outcome === "forbidden" ||
        value.outcome === "not_found" ||
        value.outcome === "unavailable"
      )
        return Object.freeze({ outcome: value.outcome });
      const workspace = parseStrategyFeedbackReviewWorkspace(value.workspace);
      if (value.outcome !== "ready" || workspace === null) throw createError();
      return Object.freeze({ outcome: "ready" as const, workspace });
    },

    async claimStrategyFeedbackReview(
      input: Parameters<
        StrategyFeedbackReviewWorkerStore["claimStrategyFeedbackReview"]
      >[0],
    ) {
      const value = one(
        await execute`select private.claim_strategy_feedback_review(
          ${input.reviewId}::uuid,${input.outboxEventId}::uuid,
          ${input.workflowRunId}::text,${input.claimToken}::uuid,
          ${input.leaseSeconds}::integer,${input.correlationId}::uuid
        ) as result`,
        createError,
      );
      if (
        value.outcome === "already_terminal" ||
        value.outcome === "claim_busy" ||
        value.outcome === "not_found" ||
        value.outcome === "stale"
      )
        return Object.freeze({ outcome: value.outcome });
      const claimToken = value.claimToken;
      const generation = value.generation;
      if (
        value.outcome !== "claimed" ||
        typeof claimToken !== "string" ||
        !uuid.test(claimToken) ||
        !Number.isSafeInteger(generation)
      )
        throw createError();
      const inputValue = record(value.input);
      const metadata = record(value.metadata);
      const baseContent = parseStrategyFeedbackReviewContent(
        inputValue?.baseContent,
      );
      // The review is claimed now: an input every retry would refuse is
      // settled with a closed cause instead of holding the lease until it
      // expires as a possibly dispatched call.
      const inputInvalid = Object.freeze({
        claimToken,
        generation: generation as number,
        outcome: "input_invalid" as const,
      });
      if (
        inputValue === null ||
        metadata === null ||
        baseContent === null ||
        typeof inputValue.reviewId !== "string" ||
        typeof inputValue.roleId !== "string" ||
        typeof inputValue.sourcingRunId !== "string" ||
        typeof inputValue.completionRevisionId !== "string" ||
        typeof inputValue.strategyVersionId !== "string" ||
        !Array.isArray(inputValue.feedbackInputs) ||
        typeof metadata.model !== "string" ||
        !strategyPromptTemplateIsLoadable(metadata.promptTemplate) ||
        typeof metadata.promptSchemaHash !== "string" ||
        !checksum.test(metadata.promptSchemaHash) ||
        !Number.isSafeInteger(metadata.maximumOutputTokens) ||
        !Number.isSafeInteger(metadata.timeoutMilliseconds)
      )
        return inputInvalid;
      const feedbackInputs: StrategyFeedbackReviewAgentInput["feedbackInputs"][number][] =
        [];
      for (const candidate of inputValue.feedbackInputs) {
        const item = record(candidate);
        if (
          item === null ||
          typeof item.feedbackEventId !== "string" ||
          !uuid.test(item.feedbackEventId) ||
          (item.kind !== "client_pass" &&
            item.kind !== "cpl_rejection" &&
            item.kind !== "strategy_edit") ||
          typeof item.occurredAt !== "string" ||
          (item.reasonCode !== null && typeof item.reasonCode !== "string") ||
          (item.reasonText !== null && typeof item.reasonText !== "string")
        )
          return inputInvalid;
        feedbackInputs.push(
          Object.freeze({
            feedbackEventId: item.feedbackEventId,
            kind: item.kind as
              "client_pass" | "cpl_rejection" | "strategy_edit",
            occurredAt: item.occurredAt,
            reasonCode: item.reasonCode as string | null,
            reasonText: item.reasonText as string | null,
            structuredFeedback: item.structuredFeedback,
          }),
        );
      }
      return Object.freeze({
        claimToken,
        generation: generation as number,
        input: Object.freeze({
          baseContent,
          completionRevisionId: inputValue.completionRevisionId,
          feedbackInputs: Object.freeze(feedbackInputs),
          reviewId: inputValue.reviewId,
          roleId: inputValue.roleId,
          sourcingRunId: inputValue.sourcingRunId,
          strategyVersionId: inputValue.strategyVersionId,
        }),
        metadata: Object.freeze({
          maximumOutputTokens: metadata.maximumOutputTokens as number,
          model: metadata.model,
          promptSchemaHash: metadata.promptSchemaHash,
          promptTemplate: metadata.promptTemplate,
          timeoutMilliseconds: metadata.timeoutMilliseconds as number,
        }),
        outcome: "claimed" as const,
      }) as StrategyFeedbackReviewClaimResult;
    },

    async settleStrategyFeedbackReview(
      input: Parameters<
        StrategyFeedbackReviewWorkerStore["settleStrategyFeedbackReview"]
      >[0],
    ) {
      const value = one(
        await execute`select private.settle_strategy_feedback_review(
          ${input.reviewId}::uuid,${input.generation}::integer,
          ${input.claimToken}::uuid,
          ${input.output === null ? null : JSON.stringify(input.output)}::jsonb,
          ${input.errorCode}::text,${input.usage?.inputTokens ?? null}::integer,
          ${input.usage?.outputTokens ?? null}::integer,
          ${input.usage?.estimatedCostMilliUsd ?? null}::bigint,
          ${input.correlationId}::uuid
        ) as result`,
        createError,
      );
      if (
        value.outcome !== "failed" &&
        value.outcome !== "no_change" &&
        value.outcome !== "proposed" &&
        value.outcome !== "stale"
      )
        throw createError();
      return Object.freeze({ outcome: value.outcome });
    },

    async deadLetterStrategyFeedbackReview(
      input: Parameters<
        StrategyFeedbackReviewWorkerStore["deadLetterStrategyFeedbackReview"]
      >[0],
    ) {
      const value = one(
        await execute`select private.dead_letter_strategy_feedback_review(
          ${input.reviewId}::uuid,${input.outboxEventId}::uuid,
          ${input.workflowRunId}::text,${input.correlationId}::uuid
        ) as result`,
        createError,
      );
      if (
        value.outcome !== "claim_lost" &&
        value.outcome !== "finalized" &&
        value.outcome !== "not_eligible" &&
        value.outcome !== "replayed"
      )
        throw createError();
      return Object.freeze({ outcome: value.outcome });
    },
  });
}
