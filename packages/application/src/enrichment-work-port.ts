import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import type {
  ClaimEnrichmentAttemptCommand,
  CompleteEnrichmentAttemptCommand,
  EnrichmentAttemptFence,
  FailEnrichmentAttemptCommand,
  FailUnadmittedEnrichmentWorkCommand,
  HaltEnrichmentBatchCommand,
  RegisterEnrichmentWorkCommand,
  RetryEnrichmentBatchCommand,
} from "./enrichment-work-commands.ts";
import { parseEnrichmentAttemptFence } from "./enrichment-work-commands.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";
import {
  parseEnrichmentWorkState,
  type EnrichmentPolicy,
  type EnrichmentWorkState,
} from "./enrichment-work.ts";

export type RegisterEnrichmentWorkResult =
  | Readonly<{
      outcome: "registered" | "replayed";
      batchId: string;
      requestOutboxId: string;
      generation: number;
      workItemCount: number;
      /** A no-call hint; child admission must still recheck every contact. */
      allContactsReusable?: boolean;
    }>
  | Readonly<{ outcome: "stale_generation" | "unavailable" | "not_found" }>;

export function parseRegisterEnrichmentWorkResult(
  input: unknown,
): RegisterEnrichmentWorkResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "stale_generation",
      "unavailable",
      "not_found",
    ])
  )
    return { outcome: input.outcome };
  const keys = [
    "outcome",
    "batchId",
    "requestOutboxId",
    "generation",
    "workItemCount",
  ] as const;
  const withReuse = enrichmentRecord(input, [...keys, "allContactsReusable"]);
  return (enrichmentRecord(input, keys) || withReuse) &&
    (!withReuse || typeof input.allContactsReusable === "boolean") &&
    enrichmentEnum(input.outcome, ["registered", "replayed"]) &&
    enrichmentUuid(input.batchId) &&
    enrichmentUuid(input.requestOutboxId) &&
    enrichmentNatural(input.generation) &&
    enrichmentNatural(input.workItemCount)
    ? {
        outcome: input.outcome,
        batchId: input.batchId,
        requestOutboxId: input.requestOutboxId,
        generation: input.generation,
        workItemCount: input.workItemCount,
        ...(withReuse
          ? { allContactsReusable: input.allContactsReusable as boolean }
          : {}),
      }
    : null;
}

export type EnrichmentCallPermit = Readonly<{
  permitId: string;
  acquiredAt: string;
  expiresAt: string;
}>;

export type EnrichmentSettledWorkState = Exclude<
  EnrichmentWorkState,
  { state: "processing" }
>;

export type ClaimEnrichmentAttemptResult =
  | Readonly<{
      /** Only a newly admitted attempt with a freshly claimed effect may dispatch. */
      outcome: "admitted";
      workItemId: string;
      fence: EnrichmentAttemptFence;
      permit: EnrichmentCallPermit;
      /** Sensitive; loaded and consumed inside the same worker step, never its output. */
      profileUrl: string;
    }>
  | Readonly<{
      /** Existing effect evidence is not permission to call. No Crust lookup is assumed. */
      outcome: "reconciliation_required";
      workItemId: string;
      fence: EnrichmentAttemptFence;
    }>
  | Readonly<{ outcome: "resolved"; workState: EnrichmentSettledWorkState }>
  | Readonly<{ outcome: "stale" | "not_found" | "unavailable" }>;

export function parseClaimEnrichmentAttemptResult(
  input: unknown,
): ClaimEnrichmentAttemptResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, ["stale", "not_found", "unavailable"])
  )
    return { outcome: input.outcome };
  if (
    enrichmentRecord(input, ["outcome", "workState"]) &&
    input.outcome === "resolved"
  ) {
    const workState = parseEnrichmentWorkState(input.workState);
    return workState && workState.state !== "processing"
      ? { outcome: "resolved", workState }
      : null;
  }
  if (
    enrichmentRecord(input, ["outcome", "workItemId", "fence"]) &&
    input.outcome === "reconciliation_required" &&
    enrichmentUuid(input.workItemId)
  ) {
    const fence = parseEnrichmentAttemptFence(input.fence);
    return fence
      ? {
          outcome: "reconciliation_required",
          workItemId: input.workItemId,
          fence,
        }
      : null;
  }
  if (
    !enrichmentRecord(input, [
      "outcome",
      "workItemId",
      "fence",
      "permit",
      "profileUrl",
    ]) ||
    input.outcome !== "admitted" ||
    !enrichmentUuid(input.workItemId) ||
    typeof input.profileUrl !== "string" ||
    input.profileUrl.length > 4096 ||
    !normalizeSuppressionLinkedInUrl(input.profileUrl).ok ||
    !enrichmentRecord(input.permit, ["permitId", "acquiredAt", "expiresAt"]) ||
    !enrichmentUuid(input.permit.permitId) ||
    !enrichmentTimestamp(input.permit.acquiredAt) ||
    !enrichmentTimestamp(input.permit.expiresAt) ||
    Date.parse(input.permit.expiresAt) - Date.parse(input.permit.acquiredAt) <=
      30_000
  )
    return null;
  const fence = parseEnrichmentAttemptFence(input.fence);
  return fence
    ? {
        outcome: "admitted",
        workItemId: input.workItemId,
        fence,
        profileUrl: input.profileUrl,
        permit: {
          permitId: input.permit.permitId,
          acquiredAt: input.permit.acquiredAt,
          expiresAt: input.permit.expiresAt,
        },
      }
    : null;
}

export type SettleEnrichmentAttemptResult =
  | Readonly<{ outcome: "settled"; workState: EnrichmentSettledWorkState }>
  | Readonly<{ outcome: "replayed" | "stale" | "unavailable" }>;

export type FailUnadmittedEnrichmentWorkResult = Readonly<{
  outcome: "failed" | "replayed" | "stale" | "unavailable";
}>;

export function parseFailUnadmittedEnrichmentWorkResult(
  input: unknown,
): FailUnadmittedEnrichmentWorkResult | null {
  return enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "failed",
      "replayed",
      "stale",
      "unavailable",
    ])
    ? { outcome: input.outcome }
    : null;
}

export function parseSettleEnrichmentAttemptResult(
  input: unknown,
): SettleEnrichmentAttemptResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, ["replayed", "stale", "unavailable"])
  )
    return { outcome: input.outcome };
  if (
    !enrichmentRecord(input, ["outcome", "workState"]) ||
    input.outcome !== "settled"
  )
    return null;
  const workState = parseEnrichmentWorkState(input.workState);
  return workState && workState.state !== "processing"
    ? { outcome: "settled", workState }
    : null;
}

export type RetryEnrichmentBatchResult =
  | Readonly<{
      outcome: "retried" | "replayed";
      batchId: string;
      generation: number;
      requestOutboxId: string;
      retriedCount: number;
    }>
  | Readonly<{ outcome: "retry_after"; nextEligibleAt: string }>
  | Readonly<{
      outcome: "unavailable";
      reasonCode: "batch_in_progress" | "recovering";
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "not_found"
        | "stale_generation"
        | "nothing_to_retry"
        | "idempotency_conflict"
        | "invalid_request";
    }>;

export function parseRetryEnrichmentBatchResult(
  input: unknown,
): RetryEnrichmentBatchResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "actor_forbidden",
      "not_found",
      "stale_generation",
      "nothing_to_retry",
      "idempotency_conflict",
      "invalid_request",
    ])
  )
    return { outcome: input.outcome };
  if (
    enrichmentRecord(input, ["outcome", "nextEligibleAt"]) &&
    input.outcome === "retry_after" &&
    enrichmentTimestamp(input.nextEligibleAt)
  )
    return { outcome: "retry_after", nextEligibleAt: input.nextEligibleAt };
  if (
    enrichmentRecord(input, ["outcome", "reasonCode"]) &&
    input.outcome === "unavailable" &&
    enrichmentEnum(input.reasonCode, ["batch_in_progress", "recovering"])
  )
    return { outcome: "unavailable", reasonCode: input.reasonCode };
  return enrichmentRecord(input, [
    "outcome",
    "batchId",
    "generation",
    "requestOutboxId",
    "retriedCount",
  ]) &&
    enrichmentEnum(input.outcome, ["retried", "replayed"]) &&
    enrichmentUuid(input.batchId) &&
    enrichmentNatural(input.generation) &&
    input.generation > 0 &&
    enrichmentUuid(input.requestOutboxId) &&
    enrichmentNatural(input.retriedCount) &&
    input.retriedCount > 0
    ? {
        outcome: input.outcome,
        batchId: input.batchId,
        generation: input.generation,
        requestOutboxId: input.requestOutboxId,
        retriedCount: input.retriedCount,
      }
    : null;
}

export type HaltEnrichmentBatchResult = Readonly<{
  outcome: "halted" | "replayed" | "stale_generation" | "not_found";
}>;

export function parseHaltEnrichmentBatchResult(
  input: unknown,
): HaltEnrichmentBatchResult | null {
  return enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "halted",
      "replayed",
      "stale_generation",
      "not_found",
    ])
    ? { outcome: input.outcome }
    : null;
}

/** Worker-only protected commands. Every method ends its transaction before returning. */
export interface EnrichmentWorkPort {
  /** Bind only the exact persisted M2 initial intent or current Retry subset; replay never expands it. */
  registerEnrichmentWork(
    command: RegisterEnrichmentWorkCommand,
  ): Promise<RegisterEnrichmentWorkResult>;
  /**
   * Recheck canonical intent, lifecycle, Role ordering, suppression and reuse before
   * rolling budget/Person spacing/global permit. Insert attempt and claim the
   * derived effect together. Repeated claims never return a second admission for
   * the same attempt. Recovery must inspect effects using the existing 120s lease;
   * no completed/processing claim is released on assumption. A new call always
   * needs a new admission, including after reconciliation or explicit Retry.
   */
  claimEnrichmentAttempt(
    command: ClaimEnrichmentAttemptCommand,
  ): Promise<ClaimEnrichmentAttemptResult>;
  /** Atomically settle attempt/effect/contact/member/work and owner permit; stale owners write nothing. */
  completeEnrichmentAttempt(
    command: CompleteEnrichmentAttemptCommand,
  ): Promise<SettleEnrichmentAttemptResult>;
  /** Preserve cost/ambiguity, fence exact owner, update cooldown before releasing its permit. */
  failEnrichmentAttempt(
    command: FailEnrichmentAttemptCommand,
  ): Promise<SettleEnrichmentAttemptResult>;
  /**
   * No-call onFailure only: current canonical request/generation/token/delivery
   * ordinal and no admitted/current settlement owner are rechecked under locks.
   * Close work as dispatch_failed; write no attempt/effect/cost/contact rows.
   * Old callbacks cannot close a newer delivery even when both tokens are null.
   */
  failUnadmittedEnrichmentWork(
    command: FailUnadmittedEnrichmentWorkCommand,
  ): Promise<FailUnadmittedEnrichmentWorkResult>;
  /** Hold unadmitted siblings only. An admitted call remains owned until settlement/recovery. */
  haltEnrichmentBatch(
    command: HaltEnrichmentBatchCommand,
  ): Promise<HaltEnrichmentBatchResult>;
  currentEnrichmentPolicy(): Promise<EnrichmentPolicy | null>;
}

/** Member-pair-checked command, never a worker authorization substitute. */
export interface RetryEnrichmentBatchPort {
  /** Resolve exact replay first; advance only the failed/held still-pending subset with no active settlement owner. */
  retryEnrichmentBatch(
    command: RetryEnrichmentBatchCommand,
  ): Promise<RetryEnrichmentBatchResult>;
}
