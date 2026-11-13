import { replyClassificationOutputSchema } from "@provena/contracts";
import type {
  AiRunCost,
  ModelUsage,
  ReplyClassificationInput,
  ReplyClassificationTriggerKind,
  ReplyLabel,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "../ai-run-cost.ts";
import type { TriageActor } from "./ports.ts";

/**
 * Every code a classification job may carry. The provider codes are campaign
 * copy's taxonomy, so one OpenAI failure mapping serves both capabilities and
 * the six named states read the same on every card.
 *
 * The SQL column constraint holds this whole set and the fail guard holds it
 * less the two codes no attempt records; adding one needs a migration, so this
 * list and the SQL move together or not at all.
 */
export const replyClassificationErrorCodes = Object.freeze([
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "prompt_unavailable",
  "reply_classification_output_invalid",
  "workflow_retries_exhausted",
] as const);

export type ReplyClassificationErrorCode =
  (typeof replyClassificationErrorCodes)[number];

/**
 * The retry budget is spent by the workflow, not by an attempt, and an
 * unactivated prompt is recorded by the request that refused to create a job,
 * so no attempt can record either.
 */
export type ReplyClassificationFailureCode = Exclude<
  ReplyClassificationErrorCode,
  "prompt_unavailable" | "workflow_retries_exhausted"
>;

/** The lease `claim_reply_classification` grants, in seconds. */
export const replyClassificationLeaseSeconds = 120;

/**
 * What the classifier adapter is asked for. The input carries no profile,
 * Brain, address or header, so the adapter cannot leak what it was never
 * given.
 */
export type ReplyClassificationRequest = Readonly<{
  input: ReplyClassificationInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
}>;

/**
 * `output` is unknown because the adapter is not trusted to have validated it:
 * the worker parses it with the contracts schema, and a rejection is
 * `reply_classification_output_invalid`.
 */
export type ReplyClassifierOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the command prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: ReplyClassificationFailureCode;
      outcome: "failed";
      retryable: boolean;
    }>;

export interface ReplyClassifierPort {
  readonly classify: (
    request: ReplyClassificationRequest,
  ) => Promise<ReplyClassifierOutcome>;
}

export type ReplyClassificationClaim = Readonly<{
  aiRunId: string;
  claimToken: string;
  companyId: string;
  /** Reloaded from the thread inside the claim, never carried in the event. */
  input: ReplyClassificationInput;
  jobId: string;
  jsonSchema: unknown;
  leaseExpiresAt: string;
  messageId: string;
  model: string;
  promptTemplate: string;
  promptVersionId: string;
}>;

export type ClaimReplyClassificationPortResult =
  | Readonly<{ outcome: "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ claim: ReplyClassificationClaim; outcome: "claimed" }>;

/**
 * A completed job never overwrites a label a Member set; the store writes the
 * prediction and leaves `current_label` alone, and the outcome is still
 * `completed`.
 */
export type CompleteReplyClassificationCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  cost: AiRunCost;
  inputTokenCount: number;
  jobId: string;
  label: ReplyLabel;
  outputTokenCount: number;
  rationale: string;
}>;

export type CompleteReplyClassificationPortResult =
  | Readonly<{
      /** False when a Member's label was preserved (I7). */
      labelApplied: boolean;
      outcome: "completed";
    }>
  | Readonly<{ outcome: "not_found" | "recoverable" | "replayed" | "stale" }>;

export type FailReplyClassificationCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  errorCode: ReplyClassificationFailureCode;
  jobId: string;
  retryable: boolean;
}>;

export type FailReplyClassificationPortResult = Readonly<{
  outcome: "failed" | "not_found" | "recoverable" | "replayed" | "stale";
}>;

export type DeadLetterReplyClassificationPortResult =
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>;

/**
 * `private.request_reply_classification`. `content_arrived` acts for no Member;
 * a Member's `retry` ("Classify again") must name one. `intake` is absent
 * because accepting a reply handoff requests it inside that transaction, so no
 * caller can ask for it separately. The classifier gate is passed because the
 * database cannot read it.
 */
export type RequestReplyClassificationCommand = Readonly<{
  classifierEnabled: boolean;
  correlationId: string;
  messageId: string;
}> &
  (
    | Readonly<{
        actor: TriageActor;
        triggerKind: Extract<ReplyClassificationTriggerKind, "retry">;
      }>
    | Readonly<{
        triggerKind: Extract<ReplyClassificationTriggerKind, "content_arrived">;
      }>
  );

/**
 * `already_labelled` is an AI label already present; a Member's label is
 * `label_set_by_member`. `content_unavailable` and `reply_unmatched` are the
 * command's side of what the domain's `canClassifyAgain` hides the action for,
 * and `prompt_unavailable` is the seeded prompt not yet activated.
 * `retry_limit_reached` answers only a Member's request: a reply takes at most
 * three, because each is a paid model call.
 */
export const requestReplyClassificationRefusals = Object.freeze([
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
] as const);

export type RequestReplyClassificationRefusal =
  (typeof requestReplyClassificationRefusals)[number];

export type RequestReplyClassificationPortResult =
  | Readonly<{
      aiRunId: string;
      attemptNumber: number;
      jobId: string;
      outboxEventId: string;
      outcome: "requested";
    }>
  | Readonly<{ outcome: RequestReplyClassificationRefusal }>;

export interface ReplyClassificationJobStorePort {
  /** The database clock grants and judges the lease, so no `now` is passed. */
  readonly claimReplyClassification: (
    command: Readonly<{ jobId: string }>,
  ) => Promise<ClaimReplyClassificationPortResult>;
  readonly completeReplyClassification: (
    command: CompleteReplyClassificationCommand,
  ) => Promise<CompleteReplyClassificationPortResult>;
  readonly deadLetterReplyClassification: (
    jobId: string,
  ) => Promise<DeadLetterReplyClassificationPortResult>;
  readonly failReplyClassification: (
    command: FailReplyClassificationCommand,
  ) => Promise<FailReplyClassificationPortResult>;
  readonly requestReplyClassification: (
    command: RequestReplyClassificationCommand,
  ) => Promise<RequestReplyClassificationPortResult>;
}

/**
 * `private.list_replies_due_for_classification`: accepted, matched replies
 * whose content is available and which only a new request can move --
 * `awaiting_content`, and `not_enabled` once the gate is on. Also includes exact
 * unpublished terminal classification jobs for recovery, even with the gate off.
 * That recovery returns `publication_failed` and queues no successor. Oldest first.
 */
export type ListRepliesDueForClassificationQuery = Readonly<{
  classifierEnabled: boolean;
  /** Between 1 and 50. */
  limit: number;
}>;

export interface ReplyClassificationDuePort {
  /** Message ids of the due replies. */
  readonly listRepliesDueForClassification: (
    query: ListRepliesDueForClassificationQuery,
  ) => Promise<readonly string[]>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export type ClassifyReplyAgainCommand = Readonly<{
  actor: TriageActor;
  classifierEnabled: boolean;
  correlationId: string;
  messageId: string;
}>;

export type ClassifyReplyAgainResult =
  | Readonly<{
      attemptNumber: number;
      jobId: string;
      ok: true;
    }>
  | Readonly<{ ok: false; refusal: RequestReplyClassificationRefusal }>;

/**
 * A Member's "Classify again". The command owns every refusal -- a live job,
 * a Member's label, the three-request cap -- and appends attempt N+1 when it
 * accepts; this only refuses malformed identifiers before asking it.
 */
export async function classifyReplyAgain(
  port: Pick<ReplyClassificationJobStorePort, "requestReplyClassification">,
  command: ClassifyReplyAgainCommand,
): Promise<ClassifyReplyAgainResult> {
  if (
    !uuidPattern.test(command.actor.actorAuthUserId) ||
    !uuidPattern.test(command.actor.actorMemberId)
  ) {
    return Object.freeze({ ok: false, refusal: "actor_forbidden" });
  }
  if (
    !uuidPattern.test(command.messageId) ||
    !uuidPattern.test(command.correlationId)
  ) {
    return Object.freeze({ ok: false, refusal: "not_found" });
  }
  const result = await port.requestReplyClassification({
    actor: command.actor,
    classifierEnabled: command.classifierEnabled,
    correlationId: command.correlationId,
    messageId: command.messageId,
    triggerKind: "retry",
  });
  if (result.outcome === "requested") {
    return Object.freeze({
      attemptNumber: result.attemptNumber,
      jobId: result.jobId,
      ok: true,
    });
  }
  return Object.freeze({ ok: false, refusal: result.outcome });
}

/**
 * Identifiers and flags only: Inngest persists step outputs, so a run's result
 * never carries the label, the rationale or a word of the thread.
 */
export type RunReplyClassificationResult = Readonly<{
  jobId: string;
  /** Null unless the job completed now; false when a Member's label was kept. */
  labelApplied: boolean | null;
  outcome:
    | "completed"
    | "failed"
    | "not_found"
    | "replayed"
    | "retryable_failure"
    | "stale";
  retryAt: string | null;
}>;

function runResult(
  jobId: string,
  outcome: RunReplyClassificationResult["outcome"],
  details: Readonly<{ labelApplied?: boolean; retryAt?: string }> = {},
): RunReplyClassificationResult {
  return Object.freeze({
    jobId,
    labelApplied: details.labelApplied ?? null,
    outcome,
    retryAt: details.retryAt ?? null,
  });
}

/**
 * Run one classification attempt.
 *
 * Every exit records its reason on the job before returning, so a thread shows
 * a named state rather than one that never stops classifying. A retryable
 * failure returns `retryable_failure` and the caller throws to spend an
 * attempt; a terminal one returns having recorded its code, so no retry is
 * spent on a refusal or invalid output.
 *
 * A Member's label set while the model ran is not a failure: the command still
 * completes the job and writes the AI entry to the label history, and leaves
 * the Member's label current (I7). `labelApplied` says which happened.
 */
export async function runReplyClassification(
  port: Pick<
    ReplyClassificationJobStorePort,
    | "claimReplyClassification"
    | "completeReplyClassification"
    | "failReplyClassification"
  >,
  classifier: ReplyClassifierPort,
  jobId: string,
  clock: AiRunClock = systemAiRunClock,
): Promise<RunReplyClassificationResult> {
  if (!uuidPattern.test(jobId)) return runResult(jobId, "not_found");
  const claimed = await port.claimReplyClassification({ jobId });
  if (claimed.outcome === "busy") {
    return runResult(jobId, "retryable_failure", {
      retryAt: claimed.retryAt,
    });
  }
  if (claimed.outcome !== "claimed") return runResult(jobId, claimed.outcome);

  const { claim } = claimed;
  const recordFailure = async (
    errorCode: ReplyClassificationFailureCode,
    retryable: boolean,
  ): Promise<RunReplyClassificationResult> => {
    const settled = await port.failReplyClassification({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode,
      jobId,
      retryable,
    });
    // A lease lost before settlement leaves the job for the next attempt to
    // claim; a job already settled or claimed by someone else is not retried.
    const needsRecovery =
      settled.outcome === "recoverable" || settled.outcome === "not_found";
    return runResult(
      jobId,
      needsRecovery || (settled.outcome === "failed" && retryable)
        ? "retryable_failure"
        : "failed",
    );
  };

  let classified: ReplyClassifierOutcome;
  try {
    classified = await classifier.classify({
      input: claim.input,
      jsonSchema: claim.jsonSchema,
      model: claim.model,
      promptTemplate: claim.promptTemplate,
    });
  } catch {
    // The adapter is never trusted not to throw, and a thrown error is the one
    // failure whose cause is unknown, so it is retryable.
    classified = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }

  if (classified.outcome === "failed") {
    return recordFailure(classified.errorCode, classified.retryable);
  }

  const parsed = replyClassificationOutputSchema.safeParse(classified.output);
  if (!parsed.success) {
    return recordFailure("reply_classification_output_invalid", false);
  }

  const completed = await port.completeReplyClassification({
    aiRunId: claim.aiRunId,
    claimToken: claim.claimToken,
    cost: priceOpenAiRun(claim.model, classified.usage, clock),
    inputTokenCount: classified.inputTokenCount,
    jobId,
    label: parsed.data.label,
    outputTokenCount: classified.outputTokenCount,
    rationale: parsed.data.rationale,
  });
  switch (completed.outcome) {
    case "completed":
      return runResult(jobId, "completed", {
        labelApplied: completed.labelApplied,
      });
    case "recoverable":
    case "not_found":
      return runResult(jobId, "retryable_failure");
    case "replayed":
    case "stale":
      return runResult(jobId, completed.outcome);
  }
}
