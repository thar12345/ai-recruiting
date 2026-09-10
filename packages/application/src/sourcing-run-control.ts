import type { SourcingRunStatus } from "@provena/contracts";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;
const unsafeTextPattern = /[\p{Cc}\p{Cs}]/u;

function exactKeys(value: object, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return (
    actual.length === expected.length &&
    [...expected].sort().every((key, index) => actual[index] === key)
  );
}

function validActor(value: SourcingRunControlActor): boolean {
  return (
    uuidPattern.test(value.actorAuthUserId) &&
    uuidPattern.test(value.actorMemberId)
  );
}

function normalizeReason(value: string): string | null {
  const reason = value
    .normalize("NFC")
    .replace(
      /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028-\u2029\u202f\u205f\u3000]+/gu,
      " ",
    )
    .trim();
  return reason.length > 0 &&
    [...reason].length <= 500 &&
    !unsafeTextPattern.test(reason)
    ? reason
    : null;
}

export type SourcingRunControlActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type SourcingRunProgressCounts = Readonly<{
  distinctResults: number;
  eligible: number;
  exclusions: Readonly<{
    duplicate: number;
    identityConflict: number;
    recentContact: number;
    suppressed: number;
    total: number;
  }>;
  limitedEvidence: number;
  manualReview: number;
  newlySurfaced: number;
  quarantined: number;
  qualified: number;
  returned: number;
  scoring: Readonly<{
    cancelled: number;
    deadLettered: number;
    failed: number;
    pending: number;
    processing: number;
    succeeded: number;
  }>;
  tier1: number;
  tier2: number;
  tier3: number;
}>;

export type SourcingRunHistoricalCompletion = Readonly<{
  completedAt: string;
  completionRevision: number;
  counts: SourcingRunProgressCounts;
  countsChecksum: string;
  kind: "cancelled" | "completed" | "partial_results_retained";
}>;

export type SourcingRunProgress = Readonly<{
  completionRevision: number;
  counts: SourcingRunProgressCounts;
  countsProvisional: boolean;
  costs: Readonly<{
    scoring: Readonly<{
      authorizedMilliUsd: number;
      measuredMilliUsd: number;
      reservedMilliUsd: number;
      unknownMaximumMilliUsd: number;
    }>;
    search: Readonly<{
      authorizedMilliCredits: number;
      measuredMilliCredits: number;
      unknownMaximumMilliCredits: number;
    }>;
  }>;
  currentReviewable: Readonly<{
    qualified: number;
    reviewable: number;
    suppressedSinceCompletion: number;
  }>;
  expansionTrigger: "unavailable";
  generation: number;
  historicalCompletion: SourcingRunHistoricalCompletion | null;
  progressChecksum: string;
  roleId: string;
  sourcingRunId: string;
  status: SourcingRunStatus;
}>;

export type LoadSourcingRunProgressCommand = SourcingRunControlActor &
  Readonly<{
    roleId: string;
    sourcingRunId: string;
  }>;

export type LoadSourcingRunProgressPortResult =
  | Readonly<{ outcome: "available"; progress: SourcingRunProgress }>
  | Readonly<{ outcome: "forbidden" | "not_found" }>;

export interface SourcingRunProgressStore {
  readonly loadSourcingRunProgress: (
    command: LoadSourcingRunProgressCommand,
  ) => Promise<LoadSourcingRunProgressPortResult>;
}

export type LoadSourcingRunProgressResult =
  | LoadSourcingRunProgressPortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

/** Protected progress is persisted state only; transient client estimates are excluded. */
export async function loadSourcingRunProgress(
  store: SourcingRunProgressStore,
  command: LoadSourcingRunProgressCommand,
): Promise<LoadSourcingRunProgressResult> {
  if (
    !exactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "roleId",
      "sourcingRunId",
    ]) ||
    !validActor(command) ||
    !uuidPattern.test(command.roleId) ||
    !uuidPattern.test(command.sourcingRunId)
  )
    return { outcome: "invalid_request" };
  try {
    return await store.loadSourcingRunProgress(command);
  } catch {
    return { outcome: "unavailable" };
  }
}

export type SourcingRunRetryQuote = Readonly<{
  additionalScoringMilliUsd: number;
  additionalSearchMilliCredits: number;
  evaluationReplacementCount: number;
  expectedCompletionRevision: number;
  expectedGeneration: number;
  progressChecksum: string;
  quoteChecksum: string;
  retainedUnknownScoringMilliUsd: number;
  retainedUnknownSearchMilliCredits: number;
  searchReplacementRequired: boolean;
  sourcingRunId: string;
}>;

export type LoadSourcingRunRetryQuoteCommand = SourcingRunControlActor &
  Readonly<{
    expectedCompletionRevision: number;
    expectedGeneration: number;
    expectedProgressChecksum: string;
    roleId: string;
    sourcingRunId: string;
  }>;

export type LoadSourcingRunRetryQuotePortResult =
  | Readonly<{ outcome: "available"; quote: SourcingRunRetryQuote }>
  | Readonly<{
      outcome: "forbidden" | "not_found" | "not_retryable" | "stale";
    }>;

export interface SourcingRunRetryQuoteStore {
  readonly loadSourcingRunRetryQuote: (
    command: LoadSourcingRunRetryQuoteCommand,
  ) => Promise<LoadSourcingRunRetryQuotePortResult>;
}

export type LoadSourcingRunRetryQuoteResult =
  | LoadSourcingRunRetryQuotePortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

export async function loadSourcingRunRetryQuote(
  store: SourcingRunRetryQuoteStore,
  command: LoadSourcingRunRetryQuoteCommand,
): Promise<LoadSourcingRunRetryQuoteResult> {
  if (
    !exactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "expectedCompletionRevision",
      "expectedGeneration",
      "expectedProgressChecksum",
      "roleId",
      "sourcingRunId",
    ]) ||
    !validActor(command) ||
    !uuidPattern.test(command.roleId) ||
    !uuidPattern.test(command.sourcingRunId) ||
    !Number.isSafeInteger(command.expectedCompletionRevision) ||
    command.expectedCompletionRevision < 1 ||
    !Number.isSafeInteger(command.expectedGeneration) ||
    command.expectedGeneration < 1 ||
    !checksumPattern.test(command.expectedProgressChecksum)
  )
    return { outcome: "invalid_request" };
  try {
    return await store.loadSourcingRunRetryQuote(command);
  } catch {
    return { outcome: "unavailable" };
  }
}

type SourcingRunMutationBase = SourcingRunControlActor &
  Readonly<{
    correlationId: string;
    expectedCompletionRevision: number;
    expectedGeneration: number;
    expectedProgressChecksum: string;
    idempotencyKey: string;
    reason: string;
    roleId: string;
    sourcingRunId: string;
  }>;

export type RetrySourcingRunMissingCommand = SourcingRunMutationBase &
  Readonly<{ expectedQuoteChecksum: string }>;
export type CloseSourcingRunWithFailuresCommand = SourcingRunMutationBase;
export type CancelSourcingRunCommand = SourcingRunMutationBase;

export type RetrySourcingRunMissingPortResult =
  | Readonly<{
      additionalScoringMilliUsd: number;
      additionalSearchMilliCredits: number;
      evaluationReplacementCount: number;
      generation: number;
      outcome: "authorized" | "replayed";
      searchReplacementAuthorized: boolean;
      sourcingRunId: string;
    }>
  | Readonly<{
      outcome:
        | "billing_stopped"
        | "forbidden"
        | "idempotency_conflict"
        | "insufficient_credit"
        | "not_found"
        | "not_retryable"
        | "replacement_limit"
        | "stale";
    }>;

export type CloseSourcingRunWithFailuresPortResult =
  | Readonly<{
      completionRevision: number;
      outcome: "closed" | "replayed";
      sourcingRunId: string;
      status: "failed";
    }>
  | Readonly<{
      outcome:
        | "forbidden"
        | "idempotency_conflict"
        | "not_found"
        | "not_partial"
        | "stale";
    }>;

export type CancelSourcingRunPortResult =
  | Readonly<{
      completionRevision: number;
      outcome: "cancelled" | "replayed";
      sourcingRunId: string;
      status: "cancelled";
    }>
  | Readonly<{
      outcome:
        | "already_terminal"
        | "forbidden"
        | "idempotency_conflict"
        | "not_found"
        | "stale";
    }>;

export interface SourcingRunControlStore {
  readonly cancelSourcingRun: (
    command: CancelSourcingRunCommand,
  ) => Promise<CancelSourcingRunPortResult>;
  readonly closeSourcingRunWithFailures: (
    command: CloseSourcingRunWithFailuresCommand,
  ) => Promise<CloseSourcingRunWithFailuresPortResult>;
  readonly retrySourcingRunMissing: (
    command: RetrySourcingRunMissingCommand,
  ) => Promise<RetrySourcingRunMissingPortResult>;
}

type SourcingRunControlUnavailable = Readonly<{
  outcome: "invalid_request" | "unavailable";
}>;

function validMutation(
  value: SourcingRunMutationBase,
  expectedKeys: readonly string[],
): string | null {
  if (
    !exactKeys(value, expectedKeys) ||
    !validActor(value) ||
    !uuidPattern.test(value.correlationId) ||
    !Number.isSafeInteger(value.expectedCompletionRevision) ||
    value.expectedCompletionRevision < 1 ||
    !Number.isSafeInteger(value.expectedGeneration) ||
    value.expectedGeneration < 1 ||
    !checksumPattern.test(value.expectedProgressChecksum) ||
    !uuidPattern.test(value.idempotencyKey) ||
    !uuidPattern.test(value.roleId) ||
    !uuidPattern.test(value.sourcingRunId) ||
    typeof value.reason !== "string"
  )
    return null;
  return normalizeReason(value.reason);
}

export async function retrySourcingRunMissing(
  store: Pick<SourcingRunControlStore, "retrySourcingRunMissing">,
  command: RetrySourcingRunMissingCommand,
): Promise<RetrySourcingRunMissingPortResult | SourcingRunControlUnavailable> {
  const reason = validMutation(command, [
    "actorAuthUserId",
    "actorMemberId",
    "correlationId",
    "expectedCompletionRevision",
    "expectedGeneration",
    "expectedProgressChecksum",
    "expectedQuoteChecksum",
    "idempotencyKey",
    "reason",
    "roleId",
    "sourcingRunId",
  ]);
  if (reason === null || !checksumPattern.test(command.expectedQuoteChecksum))
    return { outcome: "invalid_request" };
  try {
    return await store.retrySourcingRunMissing({ ...command, reason });
  } catch {
    return { outcome: "unavailable" };
  }
}

export async function closeSourcingRunWithFailures(
  store: Pick<SourcingRunControlStore, "closeSourcingRunWithFailures">,
  command: CloseSourcingRunWithFailuresCommand,
): Promise<
  CloseSourcingRunWithFailuresPortResult | SourcingRunControlUnavailable
> {
  const reason = validMutation(command, [
    "actorAuthUserId",
    "actorMemberId",
    "correlationId",
    "expectedCompletionRevision",
    "expectedGeneration",
    "expectedProgressChecksum",
    "idempotencyKey",
    "reason",
    "roleId",
    "sourcingRunId",
  ]);
  if (reason === null) return { outcome: "invalid_request" };
  try {
    return await store.closeSourcingRunWithFailures({ ...command, reason });
  } catch {
    return { outcome: "unavailable" };
  }
}

export async function cancelSourcingRun(
  store: Pick<SourcingRunControlStore, "cancelSourcingRun">,
  command: CancelSourcingRunCommand,
): Promise<CancelSourcingRunPortResult | SourcingRunControlUnavailable> {
  const reason = validMutation(command, [
    "actorAuthUserId",
    "actorMemberId",
    "correlationId",
    "expectedCompletionRevision",
    "expectedGeneration",
    "expectedProgressChecksum",
    "idempotencyKey",
    "reason",
    "roleId",
    "sourcingRunId",
  ]);
  if (reason === null) return { outcome: "invalid_request" };
  try {
    return await store.cancelSourcingRun({ ...command, reason });
  } catch {
    return { outcome: "unavailable" };
  }
}
