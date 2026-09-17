import type {
  ReplyClassificationInput,
  ReplyClassificationTriggerKind,
  ReplyLabel,
} from "@provena/domain";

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
      costMinor: number;
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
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
  costMinor: number;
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
 * `awaiting_content`, and `not_enabled` once the gate is on. Oldest first.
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
