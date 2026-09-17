import type {
  ReplyClassificationInputMessage,
  TriageDraftComplaintStructuredFeedback,
  TriageMessageDraftKind,
} from "@provena/domain";

import type { TriageActor } from "./ports.ts";

/** `app.work_status`, the lifecycle of a message draft job. */
export const messageDraftJobStatuses = Object.freeze([
  "pending",
  "processing",
  "succeeded",
  "failed",
  "dead_lettered",
  "cancelled",
] as const);

export type MessageDraftJobStatus = (typeof messageDraftJobStatuses)[number];

export const messageDraftTriggerKinds = Object.freeze([
  "first_draft",
  "regenerate",
] as const);

export type MessageDraftTriggerKind = (typeof messageDraftTriggerKinds)[number];

/** `app.message_drafts.status`; a discarded draft is never read back. */
export const messageDraftStatuses = Object.freeze([
  "suggested",
  "edited",
  "approved",
  "sent",
  "discarded",
] as const);

export type MessageDraftStatus = (typeof messageDraftStatuses)[number];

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
  /** The source reply's thread as it stands now, after any merge or link. */
  conversationId: string;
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
  /** Recorded on the job row, never a refusal. */
  unverifiedProperNouns: readonly string[];
}>;

/**
 * The draft row is written only on completion, so `draftId` is the one a
 * completion produced: always present when `completed`, the job's produced
 * draft when `replayed`, and absent otherwise.
 */
export type CompleteMessageDraftPortResult = Readonly<{
  draftId: string | null;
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
 * and carries the complaint; a first draft carries neither. Drafting is not a
 * thread decision, so it takes no lock version. An unmatched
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
      /** The complaint's feedback event; null for a first draft. */
      feedbackEventId: string | null;
      /** `app.message_draft_jobs.id`; the draft row exists only on completion. */
      jobId: string;
      outboxEventId: string;
      outcome: "created" | "replayed";
    }>
  | Readonly<{ outcome: RequestMessageDraftRefusal }>;

export interface MessageDraftStorePort {
  /** The database clock grants and judges the lease, so no `now` is passed. */
  readonly claimMessageDraft: (
    command: Readonly<{ jobId: string }>,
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

export type MessageDraftSource = Readonly<
  | { label: "profile"; type: "profile_snapshot" }
  | { label: "reply"; type: "message" }
>;

/** The newest job for the thread's candidacy and the kind asked about. */
export type MessageDraftJobState = Readonly<{
  attemptNumber: number;
  createdAt: string;
  errorCode: MessageDraftErrorCode | null;
  jobId: string;
  status: MessageDraftJobStatus;
  triggerKind: MessageDraftTriggerKind;
}>;

/** The newest draft of that kind that was not discarded. */
export type MessageDraftView = Readonly<{
  draftId: string;
  regeneratedFromDraftId: string | null;
  sources: readonly MessageDraftSource[];
  status: Exclude<MessageDraftStatus, "discarded">;
  text: string;
  unverifiedProperNouns: readonly string[];
}>;

/** What a submission made now would carry besides the note. */
export type MessageDraftIncluded = Readonly<{
  clientReviewEnabled: boolean;
  linkedinUrl: string | null;
  profileSnapshotAvailable: boolean;
  transcriptMessageCount: number;
}>;

/**
 * `private.load_triage_message_draft_state`, read separately from the thread
 * so the Submit dialog's polling fails independently of it.
 */
export type MessageDraftStateResult =
  | Readonly<{
      draft: MessageDraftView | null;
      generatedAt: string;
      included: MessageDraftIncluded;
      job: MessageDraftJobState | null;
      outcome: "loaded";
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "thread_unmatched";
    }>;

export type LoadMessageDraftStateQuery = Readonly<{
  actor: TriageActor;
  conversationId: string;
  draftKind: TriageMessageDraftKind;
}>;

export interface MessageDraftStatePort {
  readonly loadMessageDraftState: (
    query: LoadMessageDraftStateQuery,
  ) => Promise<MessageDraftStateResult>;
}
