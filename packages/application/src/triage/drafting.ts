import type {
  ReplyClassificationInputMessage,
  TriageDraftComplaintStructuredFeedback,
  TriageMessageDraftKind,
} from "@provena/domain";

import type { TriageActor } from "./ports.ts";

/**
 * Every code a message draft job may carry: the classification taxonomy with
 * drafting's own output-invalid code, plus the grounding refusal, which is a
 * named state because the CPL is told the draft was withheld rather than that
 * the agent broke.
 */
export const messageDraftErrorCodes = Object.freeze([
  "configuration_unavailable",
  "draft_grounding_refused",
  "message_draft_output_invalid",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "workflow_retries_exhausted",
] as const);

export type MessageDraftErrorCode = (typeof messageDraftErrorCodes)[number];

export type MessageDraftFailureCode = Exclude<
  MessageDraftErrorCode,
  "workflow_retries_exhausted"
>;

/** The lease `claim_message_draft` grants, mirroring classification. */
export const messageDraftLeaseSeconds = 120;

/**
 * The complaint a regenerate carries, as `validateTriageDraftComplaint`
 * accepted it. What the CPL wants instead is never a reason on its own.
 */
export type MessageDraftComplaint = Readonly<{
  structuredFeedback: TriageDraftComplaintStructuredFeedback;
  text: string | null;
}>;

export type MessageDraftRegeneration = Readonly<{
  complaint: MessageDraftComplaint;
  previousDraftText: string;
}>;

/** Grounded only in the profile snapshot and what the candidate wrote. */
export type SubmissionNoteDraftInput = Readonly<{
  candidateMessages: readonly string[];
  companyName: string;
  draftKind: "submission_note";
  profileSnapshotText: string;
  regeneration: MessageDraftRegeneration | null;
  roleTitle: string;
}>;

export type CandidateReplyDraftInput = Readonly<{
  companyBrainSummary: string | null;
  companyDomain: string | null;
  companyName: string;
  draftKind: "candidate_reply";
  messages: readonly ReplyClassificationInputMessage[];
  regeneration: MessageDraftRegeneration | null;
  roleBrainSellingPoints: readonly string[];
  roleTitle: string;
  schedulingUrl: string | null;
  sender: Readonly<{ firstName: string; lastName: string; title: string }>;
}>;

export type MessageDraftInput =
  CandidateReplyDraftInput | SubmissionNoteDraftInput;

/** One drafter port serves both kinds; the input's kind selects the prompt. */
export type MessageDraftRequest = Readonly<{
  input: MessageDraftInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
}>;

export type MessageDrafterOutcome =
  | Readonly<{
      costMinor: number;
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
    }>
  | Readonly<{
      errorCode: MessageDraftFailureCode;
      outcome: "failed";
      retryable: boolean;
    }>;

export interface MessageDrafterPort {
  readonly draft: (
    request: MessageDraftRequest,
  ) => Promise<MessageDrafterOutcome>;
}

export type MessageDraftClaim = Readonly<{
  aiRunId: string;
  /** Reply grounding refuses these; empty for a submission note. */
  antiPatterns: readonly string[];
  claimToken: string;
  conversationId: string;
  draftId: string;
  draftKind: TriageMessageDraftKind;
  input: MessageDraftInput;
  jobId: string;
  jsonSchema: unknown;
  leaseExpiresAt: string;
  model: string;
  promptTemplate: string;
  promptVersionId: string;
}>;

export type ClaimMessageDraftPortResult =
  | Readonly<{ outcome: "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ claim: MessageDraftClaim; outcome: "claimed" }>;

export type CompleteMessageDraftCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  costMinor: number;
  inputTokenCount: number;
  jobId: string;
  outputTokenCount: number;
  text: string;
  /** Recorded on the draft row, never a refusal. */
  unverifiedProperNouns: readonly string[];
}>;

export type CompleteMessageDraftPortResult = Readonly<{
  outcome: "completed" | "not_found" | "recoverable" | "replayed" | "stale";
}>;

export type FailMessageDraftCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  errorCode: MessageDraftFailureCode;
  jobId: string;
  retryable: boolean;
}>;

export type FailMessageDraftPortResult = Readonly<{
  outcome: "failed" | "not_found" | "recoverable" | "replayed" | "stale";
}>;

export type DeadLetterMessageDraftPortResult =
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>;

/**
 * `private.request_message_draft`. A regenerate names the draft it replaces
 * and carries the complaint; a first draft carries neither. An unmatched
 * thread is refused before any write because the event envelope requires the
 * Company, Role and Candidacy it does not yet have.
 */
export type RequestMessageDraftCommand = Readonly<{
  actor: TriageActor;
  complaint: MessageDraftComplaint | null;
  conversationId: string;
  correlationId: string;
  draftKind: TriageMessageDraftKind;
  idempotencyKey: string;
  previousDraftId: string | null;
}>;

export const requestMessageDraftRefusals = Object.freeze([
  "actor_forbidden",
  "draft_in_progress",
  "idempotency_conflict",
  "invalid_request",
  "no_profile_snapshot",
  "not_found",
  "prompt_unavailable",
  "thread_closed",
  "thread_unmatched",
] as const);

export type RequestMessageDraftRefusal =
  (typeof requestMessageDraftRefusals)[number];

export type RequestMessageDraftPortResult =
  | Readonly<{
      aiRunId: string;
      draftId: string;
      /** The complaint's feedback event; null for a first draft. */
      feedbackEventId: string | null;
      jobId: string;
      outboxEventId: string;
      outcome: "created" | "replayed";
    }>
  | Readonly<{ outcome: RequestMessageDraftRefusal }>;

export interface MessageDraftStorePort {
  readonly claimMessageDraft: (
    command: Readonly<{ jobId: string; now: Date }>,
  ) => Promise<ClaimMessageDraftPortResult>;
  readonly completeMessageDraft: (
    command: CompleteMessageDraftCommand,
  ) => Promise<CompleteMessageDraftPortResult>;
  readonly deadLetterMessageDraft: (
    jobId: string,
  ) => Promise<DeadLetterMessageDraftPortResult>;
  readonly failMessageDraft: (
    command: FailMessageDraftCommand,
  ) => Promise<FailMessageDraftPortResult>;
  readonly requestMessageDraft: (
    command: RequestMessageDraftCommand,
  ) => Promise<RequestMessageDraftPortResult>;
}
