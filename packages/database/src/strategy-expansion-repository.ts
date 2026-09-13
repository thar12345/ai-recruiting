import type {
  StrategyExpansionAgentInput,
  StrategyExpansionClaimResult,
  StrategyExpansionCommandResult,
  StrategyExpansionCommandStore,
  StrategyExpansionReadStore,
  StrategyExpansionWorkerStore,
} from "@provena/application";
import {
  parseStrategyExpansionContent,
  parseStrategyExpansionWorkspace,
  strategyPromptTemplateIsLoadable,
} from "@provena/application";

export type StrategyExpansionQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type JsonRecord = Record<string, unknown>;
type ErrorFactory = () => Error;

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

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksum = /^[0-9a-f]{64}$/u;

function commandResult(
  value: JsonRecord,
  createError: ErrorFactory,
): StrategyExpansionCommandResult {
  const outcome = value.outcome;
  if (
    outcome === "queued" ||
    outcome === "evidence_limited" ||
    outcome === "confirmed" ||
    outcome === "no_change" ||
    outcome === "rejected" ||
    outcome === "replayed"
  ) {
    if (typeof value.proposalId !== "string" || !uuid.test(value.proposalId))
      throw createError();
    if (
      value.outboxEventId !== undefined &&
      value.outboxEventId !== null &&
      (typeof value.outboxEventId !== "string" ||
        !uuid.test(value.outboxEventId))
    )
      throw createError();
    if (
      value.strategyVersionId !== undefined &&
      value.strategyVersionId !== null &&
      (typeof value.strategyVersionId !== "string" ||
        !uuid.test(value.strategyVersionId))
    )
      throw createError();
    return Object.freeze({
      outcome,
      proposalId: value.proposalId,
      ...(typeof value.outboxEventId === "string"
        ? { outboxEventId: value.outboxEventId }
        : {}),
      ...(typeof value.strategyVersionId === "string"
        ? { strategyVersionId: value.strategyVersionId }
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

export type StrategyExpansionRepository = StrategyExpansionCommandStore &
  StrategyExpansionReadStore &
  StrategyExpansionWorkerStore;

export function createStrategyExpansionRepository(
  execute: StrategyExpansionQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Invalid Strategy Expansion database result."),
): StrategyExpansionRepository {
  return Object.freeze({
    async requestStrategyExpansion(
      command: Parameters<
        StrategyExpansionCommandStore["requestStrategyExpansion"]
      >[0],
    ) {
      return commandResult(
        one(
          await execute`select private.request_strategy_expansion_v2(
            ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid,${command.sourcingRunId}::uuid,
            ${command.completionRevisionId}::uuid,${command.countsChecksum}::text,
            ${command.baseStrategyVersionId}::uuid,${command.strategyRootLockVersion}::bigint,
            ${command.idempotencyKey}::uuid,${command.correlationId}::uuid,
            ${command.retry === undefined ? null : JSON.stringify(command.retry)}::jsonb
          ) as result`,
          createError,
        ),
        createError,
      );
    },

    async confirmStrategyExpansion(
      command: Parameters<
        StrategyExpansionCommandStore["confirmStrategyExpansion"]
      >[0],
    ) {
      return commandResult(
        one(
          await execute`select private.confirm_strategy_expansion(
            ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid,${command.proposalId}::uuid,
            ${command.completionRevisionId}::uuid,${command.countsChecksum}::text,
            ${command.baseStrategyVersionId}::uuid,${command.strategyRootLockVersion}::bigint,
            ${command.proposalChecksum}::text,${JSON.stringify(command.afterState)}::jsonb,
            ${command.memberReason}::text,${command.warningAcknowledged}::boolean,
            ${command.idempotencyKey}::uuid,${command.correlationId}::uuid
          ) as result`,
          createError,
        ),
        createError,
      );
    },

    async rejectStrategyExpansion(
      command: Parameters<
        StrategyExpansionCommandStore["rejectStrategyExpansion"]
      >[0],
    ) {
      return commandResult(
        one(
          await execute`select private.reject_strategy_expansion(
            ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid,${command.proposalId}::uuid,
            ${command.proposalChecksum}::text,${command.memberReason}::text,
            ${command.idempotencyKey}::uuid,${command.correlationId}::uuid
          ) as result`,
          createError,
        ),
        createError,
      );
    },

    async loadStrategyExpansion(
      command: Parameters<
        StrategyExpansionReadStore["loadStrategyExpansion"]
      >[0],
    ) {
      const value = one(
        await execute`select private.load_strategy_expansion_workspace(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,${command.roleId}::uuid
        ) as result`,
        createError,
      );
      if (
        value.outcome === "forbidden" ||
        value.outcome === "not_found" ||
        value.outcome === "unavailable"
      )
        return Object.freeze({ outcome: value.outcome });
      const workspace = parseStrategyExpansionWorkspace(value.workspace);
      if (value.outcome !== "ready" || workspace === null) throw createError();
      return Object.freeze({
        outcome: "ready" as const,
        workspace,
      });
    },

    async claimStrategyExpansion(
      input: Parameters<
        StrategyExpansionWorkerStore["claimStrategyExpansion"]
      >[0],
    ) {
      const value = one(
        await execute`select private.claim_strategy_expansion(
          ${input.proposalId}::uuid,${input.outboxEventId}::uuid,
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
      const baseContent = parseStrategyExpansionContent(
        inputValue?.baseContent,
      );
      const aggregates = record(inputValue?.aggregates);
      const aggregateKeys = [
        "eligibleCount",
        "excludedDuplicateCount",
        "excludedIdentityConflictCount",
        "excludedRecentContactCount",
        "excludedSuppressedCount",
        "medianEvidenceCoverage",
        "qualifiedCount",
        "returnedCount",
        "tier1Count",
        "tier2Count",
        "tier3Count",
      ] as const;
      // The proposal is claimed now: an input every retry would refuse is
      // settled with a closed cause instead of holding the lease until it
      // expires as a possibly dispatched call.
      if (
        typeof inputValue?.proposalId !== "string" ||
        typeof inputValue.roleId !== "string" ||
        typeof inputValue.completionRevisionId !== "string" ||
        typeof inputValue.countsChecksum !== "string" ||
        !checksum.test(inputValue.countsChecksum) ||
        typeof inputValue.strategyVersionId !== "string" ||
        baseContent === null ||
        aggregates === null ||
        aggregateKeys.some((key) => typeof aggregates[key] !== "number") ||
        metadata === null ||
        typeof metadata.model !== "string" ||
        !strategyPromptTemplateIsLoadable(metadata.promptTemplate) ||
        typeof metadata.promptSchemaHash !== "string" ||
        !checksum.test(metadata.promptSchemaHash) ||
        !Number.isSafeInteger(metadata.maximumOutputTokens) ||
        !Number.isSafeInteger(metadata.timeoutMilliseconds)
      )
        return Object.freeze({
          claimToken,
          generation: generation as number,
          outcome: "input_invalid" as const,
        });
      return Object.freeze({
        claimToken,
        generation: generation as number,
        input: Object.freeze({
          aggregates: aggregates as StrategyExpansionAgentInput["aggregates"],
          baseContent,
          companyBrain: inputValue.companyBrain,
          completionRevisionId: inputValue.completionRevisionId,
          countsChecksum: inputValue.countsChecksum,
          proposalId: inputValue.proposalId,
          roleBrain: inputValue.roleBrain,
          roleId: inputValue.roleId,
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
      }) as StrategyExpansionClaimResult;
    },

    async deadLetterStrategyExpansion(
      input: Parameters<
        StrategyExpansionWorkerStore["deadLetterStrategyExpansion"]
      >[0],
    ) {
      const value = one(
        await execute`select private.dead_letter_strategy_expansion(
          ${input.proposalId}::uuid,${input.outboxEventId}::uuid,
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

    async settleStrategyExpansion(
      input: Parameters<
        StrategyExpansionWorkerStore["settleStrategyExpansion"]
      >[0],
    ) {
      const value = one(
        await execute`select private.settle_strategy_expansion(
          ${input.proposalId}::uuid,${input.generation}::integer,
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
  });
}
