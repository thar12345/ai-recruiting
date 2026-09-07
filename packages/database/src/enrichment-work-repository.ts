import {
  parseClaimEnrichmentAttemptCommand,
  parseClaimEnrichmentAttemptResult,
  parseCompleteEnrichmentAttemptCommand,
  parseEnrichmentPolicy,
  parseFailEnrichmentAttemptCommand,
  parseFailUnadmittedEnrichmentWorkCommand,
  parseFailUnadmittedEnrichmentWorkResult,
  parseHaltEnrichmentBatchCommand,
  parseHaltEnrichmentBatchResult,
  parseRegisterEnrichmentWorkCommand,
  parseRegisterEnrichmentWorkResult,
  parseRetryEnrichmentBatchCommand,
  parseRetryEnrichmentBatchResult,
  parseSettleEnrichmentAttemptResult,
  type EnrichmentWorkPort,
  type RetryEnrichmentBatchPort,
} from "@provena/application";
import {
  enrichmentInput,
  enrichmentResult,
  type EnrichmentQueryExecutor,
} from "./enrichment-repository-values.ts";

/** No generic effect completion is exposed: each SQL command owns atomic business settlement. */
export function createEnrichmentWorkRepository(
  execute: EnrichmentQueryExecutor,
): EnrichmentWorkPort {
  return Object.freeze({
    async registerEnrichmentWork(input) {
      const command = enrichmentInput(
        parseRegisterEnrichmentWorkCommand,
        input,
      );
      return enrichmentResult(
        () => execute`select private.register_enrichment_work(
          ${command.batchId}::uuid, ${command.requestOutboxId}::uuid,
          ${command.generation}::bigint) as result`,
        parseRegisterEnrichmentWorkResult,
        (result) =>
          !("batchId" in result) ||
          (result.batchId === command.batchId &&
            result.requestOutboxId === command.requestOutboxId &&
            result.generation === command.generation),
      );
    },
    async claimEnrichmentAttempt(input) {
      const command = enrichmentInput(
        parseClaimEnrichmentAttemptCommand,
        input,
      );
      return enrichmentResult(
        () => execute`select private.claim_enrichment_attempt(
          ${command.workItemId}::uuid, ${command.expectedGeneration}::bigint,
          ${command.expectedDeliveryOrdinal}::bigint, ${command.expectedClaimToken}::uuid, ${command.correlationId}::uuid) as result`,
        parseClaimEnrichmentAttemptResult,
        (result) =>
          !("fence" in result) ||
          (result.workItemId === command.workItemId &&
            result.fence.expectedGeneration === command.expectedGeneration),
      );
    },
    async completeEnrichmentAttempt(input) {
      const command = enrichmentInput(
        parseCompleteEnrichmentAttemptCommand,
        input,
      );
      return enrichmentResult(
        () => execute`select private.complete_enrichment_attempt(
          ${command.fence.attemptId}::uuid, ${command.fence.expectedGeneration}::bigint,
          ${command.fence.claimToken}::uuid, ${JSON.stringify(command.result)}::jsonb,
          ${command.correlationId}::uuid) as result`,
        parseSettleEnrichmentAttemptResult,
      );
    },
    async failEnrichmentAttempt(input) {
      const command = enrichmentInput(parseFailEnrichmentAttemptCommand, input);
      return enrichmentResult(
        () => execute`select private.fail_enrichment_attempt(
          ${command.fence.attemptId}::uuid, ${command.fence.expectedGeneration}::bigint,
          ${command.fence.claimToken}::uuid, ${JSON.stringify(command.result)}::jsonb,
          ${command.correlationId}::uuid) as result`,
        parseSettleEnrichmentAttemptResult,
      );
    },
    async failUnadmittedEnrichmentWork(input) {
      const command = enrichmentInput(
        parseFailUnadmittedEnrichmentWorkCommand,
        input,
      );
      return enrichmentResult(
        () => execute`select private.fail_unadmitted_enrichment_work(
          ${command.workItemId}::uuid, ${command.expectedGeneration}::bigint,
          ${command.expectedClaimToken}::uuid, ${command.requestOutboxId}::uuid,
          ${command.expectedDeliveryOrdinal}::bigint, ${command.errorCode}::text,
          ${command.correlationId}::uuid) as result`,
        parseFailUnadmittedEnrichmentWorkResult,
      );
    },
    async haltEnrichmentBatch(input) {
      const command = enrichmentInput(parseHaltEnrichmentBatchCommand, input);
      return enrichmentResult(
        () => execute`select private.halt_enrichment_batch(
          ${command.batchId}::uuid, ${command.expectedGeneration}::bigint,
          ${command.errorCode}::text, ${command.correlationId}::uuid) as result`,
        parseHaltEnrichmentBatchResult,
      );
    },
    async currentEnrichmentPolicy() {
      const result = await enrichmentResult(
        () => execute`select private.current_enrichment_policy() as result`,
        (value) => {
          if (value === null) return { policy: null };
          const policy = parseEnrichmentPolicy(value);
          return policy === null ? null : { policy };
        },
      );
      return result.policy;
    },
  } satisfies EnrichmentWorkPort);
}

/** A separate web-authorized door; the worker store cannot manufacture a Member Retry. */
export function createRetryEnrichmentBatchRepository(
  execute: EnrichmentQueryExecutor,
): RetryEnrichmentBatchPort {
  return Object.freeze({
    async retryEnrichmentBatch(input) {
      const command = enrichmentInput(parseRetryEnrichmentBatchCommand, input);
      return enrichmentResult(
        () => execute`select private.retry_enrichment_batch(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
          ${command.batchId}::uuid, ${command.expectedGeneration}::bigint,
          ${command.idempotencyKey}::text, ${command.correlationId}::uuid) as result`,
        parseRetryEnrichmentBatchResult,
        (result) =>
          !("batchId" in result) ||
          (result.batchId === command.batchId &&
            result.generation === command.expectedGeneration + 1),
      );
    },
  } satisfies RetryEnrichmentBatchPort);
}
