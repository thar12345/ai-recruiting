import { messageDraftOutputSchema } from "@provena/contracts";
import {
  groundTriageCandidateReply,
  groundTriageSubmissionNote,
  sanitizeTriageReplyBody,
  type AiRunCost,
  type ModelUsage,
  type ReplyClassificationInputMessage,
  type TriageDraftComplaintStructuredFeedback,
  type TriageMessageDraftKind,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "../ai-run-cost.ts";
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
  "message_draft_input_unavailable",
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

/** Candidate facts come from the saved profile and replies; the approved Brain explains role fit. */
export type SubmissionNoteDraftInput = Readonly<{
  candidateMessages: readonly string[];
  companyName: string;
  draftKind: "submission_note";
  profileSnapshotText: string;
  regeneration: MessageDraftRegeneration | null;
  /** Absent on jobs pinned to the original note prompt. */
  roleBrainText?: string | null;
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
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the command prices it. Null when none. */
      usage: ModelUsage | null;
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
  | Readonly<{ outcome: "input_unavailable" | "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ claim: MessageDraftClaim; outcome: "claimed" }>;

export type CompleteMessageDraftCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  cost: AiRunCost;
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
  "content_unavailable",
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

/**
 * `private.discard_message_draft`. A draft that was sent, used by a
 * submission, or frozen on a live send answers `triage_conflict`, as does the
 * same idempotency key for another request.
 */
export type DiscardMessageDraftCommand = Readonly<{
  actor: TriageActor;
  correlationId: string;
  draftId: string;
  idempotencyKey: string;
}>;

export const discardMessageDraftOutcomes = Object.freeze([
  "actor_forbidden",
  "already_discarded",
  "discarded",
  "not_found",
  "triage_conflict",
] as const);

export type DiscardMessageDraftPortResult = Readonly<{
  outcome: (typeof discardMessageDraftOutcomes)[number];
}>;

export interface MessageDraftStorePort {
  /** The database clock grants and judges the lease, so no `now` is passed. */
  readonly claimMessageDraft: (
    command: Readonly<{ jobId: string }>,
  ) => Promise<ClaimMessageDraftPortResult>;
  readonly completeMessageDraft: (
    command: CompleteMessageDraftCommand,
  ) => Promise<CompleteMessageDraftPortResult>;
  readonly discardMessageDraft: (
    command: DiscardMessageDraftCommand,
  ) => Promise<DiscardMessageDraftPortResult>;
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

/**
 * A note is grounded in the profile and the candidate's replies; a reply draft
 * in both sides of the thread and the two Brains. The mailbox person a reply
 * is written as is kept on the AI run, not listed here.
 */
export type MessageDraftSource = Readonly<
  | { label: "profile"; type: "profile_snapshot" }
  | { label: "reply"; type: "message" }
  | { label: "thread"; type: "message" }
  | { label: "role_brain"; type: "role_brain_version" }
  | { label: "company_brain"; type: "company_brain_version" }
>;

/** The newest job for the thread's candidacy and the kind asked about. */
export type MessageDraftJobState = Readonly<{
  attemptNumber: number;
  createdAt: string;
  errorCode: MessageDraftErrorCode | null;
  jobId: string;
  /** The reply the job was requested on. */
  sourceReplyMessageId: string;
  status: MessageDraftJobStatus;
  triggerKind: MessageDraftTriggerKind;
}>;

/** The newest draft of that kind that was not discarded. */
export type MessageDraftView = Readonly<{
  draftId: string;
  regeneratedFromDraftId: string | null;
  /**
   * The reply the draft answers, so a draft written before the candidate wrote
   * again can be told apart from a current one.
   */
  sourceReplyMessageId: string;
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

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Identifiers and flags only: Inngest persists step outputs, so a run's result
 * never carries the draft, a proper noun it named, or a word of any source.
 */
export type RunMessageDraftResult = Readonly<{
  /** The draft a completion produced or a replay found; otherwise null. */
  draftId: string | null;
  jobId: string;
  outcome:
    | "completed"
    | "failed"
    | "not_found"
    | "replayed"
    | "retryable_failure"
    | "stale";
  retryAt: string | null;
}>;

function draftRunResult(
  jobId: string,
  outcome: RunMessageDraftResult["outcome"],
  details: Readonly<{ draftId?: string | null; retryAt?: string }> = {},
): RunMessageDraftResult {
  return Object.freeze({
    draftId: details.draftId ?? null,
    jobId,
    outcome,
    retryAt: details.retryAt ?? null,
  });
}

type PreparedDraft =
  | Readonly<{
      ok: true;
      text: string;
      unverifiedProperNouns: readonly string[];
    }>
  | Readonly<{
      errorCode: MessageDraftFailureCode;
      ok: false;
      retryable: boolean;
    }>;

/**
 * The same doors a Member's text passes through. The agent is not a privileged
 * writer: a reply the plain-text sanitiser refuses is invalid output, as a
 * campaign body the policy refuses is, while a draft either grounding refuses
 * is the named `draft_grounding_refused` state the CPL is told about.
 */
function prepareDraft(claim: MessageDraftClaim, output: string): PreparedDraft {
  const { input } = claim;
  if (input.draftKind === "submission_note") {
    const text = output.replaceAll(/\r\n?/gu, "\n").trim();
    if (text === "") {
      return Object.freeze({
        errorCode: "message_draft_output_invalid",
        ok: false,
        retryable: false,
      });
    }
    const grounded = groundTriageSubmissionNote(text, {
      candidateMessages: input.candidateMessages,
      profileSnapshotText: input.profileSnapshotText,
      roleBrainText: input.roleBrainText ?? null,
    });
    return grounded.ok
      ? Object.freeze({
          ok: true,
          text,
          unverifiedProperNouns: grounded.unverifiedProperNouns,
        })
      : Object.freeze({
          errorCode: "draft_grounding_refused",
          ok: false,
          retryable: grounded.violations.every(
            (violation) => violation.code === "unsupported_sentence",
          ),
        });
  }

  const sanitized = sanitizeTriageReplyBody(output);
  if (!sanitized.ok) {
    return Object.freeze({
      errorCode: "message_draft_output_invalid",
      ok: false,
      retryable: false,
    });
  }
  const grounded = groundTriageCandidateReply(sanitized.text, {
    antiPatterns: claim.antiPatterns,
    companyDomain: input.companyDomain,
    groundingText: [
      ...input.messages.flatMap((message) =>
        message.body === null ? [] : [message.body],
      ),
      ...input.roleBrainSellingPoints,
      ...(input.companyBrainSummary === null
        ? []
        : [input.companyBrainSummary]),
      input.sender.firstName,
      input.sender.lastName,
      input.sender.title,
      input.companyName,
      input.roleTitle,
    ],
    schedulingUrl: input.schedulingUrl,
  });
  return grounded.ok
    ? Object.freeze({
        ok: true,
        text: sanitized.text,
        unverifiedProperNouns: grounded.unverifiedProperNouns,
      })
    : Object.freeze({
        errorCode: "draft_grounding_refused",
        ok: false,
        retryable: false,
      });
}

/**
 * Run one message draft attempt, mirroring `runReplyClassification`.
 *
 * A stale claim -- the thread closed, or a Submit note's Role or Company no
 * longer live -- was already cancelled by the claim command, so it returns with
 * no provider call. A reply draft for an inactive Role or Company is claimed
 * without the Role's selling points or booking link. Every other exit records its reason on the job before returning, so the
 * Submit dialog shows a named state rather than one that never stops drafting.
 * A retryable failure returns `retryable_failure` and the caller throws to spend
 * an attempt; a terminal one returns having recorded its code, so no retry is
 * spent on a provider refusal, invalid output or prohibited content. Unsupported
 * submission-note sentences use the worker's bounded retry budget.
 */
export async function runMessageDraft(
  port: Pick<
    MessageDraftStorePort,
    "claimMessageDraft" | "completeMessageDraft" | "failMessageDraft"
  >,
  drafter: MessageDrafterPort,
  jobId: string,
  clock: AiRunClock = systemAiRunClock,
): Promise<RunMessageDraftResult> {
  if (!uuidPattern.test(jobId)) return draftRunResult(jobId, "not_found");
  const claimed = await port.claimMessageDraft({ jobId });
  if (claimed.outcome === "busy") {
    return draftRunResult(jobId, "retryable_failure", {
      retryAt: claimed.retryAt,
    });
  }
  if (claimed.outcome === "input_unavailable") {
    return draftRunResult(jobId, "failed");
  }
  if (claimed.outcome !== "claimed") {
    return draftRunResult(jobId, claimed.outcome);
  }

  const { claim } = claimed;
  const recordFailure = async (
    errorCode: MessageDraftFailureCode,
    retryable: boolean,
  ): Promise<RunMessageDraftResult> => {
    const settled = await port.failMessageDraft({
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
    return draftRunResult(
      jobId,
      needsRecovery || (settled.outcome === "failed" && retryable)
        ? "retryable_failure"
        : "failed",
    );
  };

  let drafted: MessageDrafterOutcome;
  try {
    drafted = await drafter.draft({
      input: claim.input,
      jsonSchema: claim.jsonSchema,
      model: claim.model,
      promptTemplate: claim.promptTemplate,
    });
  } catch {
    // The adapter is never trusted not to throw, and a thrown error is the one
    // failure whose cause is unknown, so it is retryable.
    drafted = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }

  if (drafted.outcome === "failed") {
    return recordFailure(drafted.errorCode, drafted.retryable);
  }

  const parsed = messageDraftOutputSchema.safeParse(drafted.output);
  if (!parsed.success) {
    return recordFailure("message_draft_output_invalid", false);
  }
  const prepared = prepareDraft(claim, parsed.data.text);
  if (!prepared.ok)
    return recordFailure(prepared.errorCode, prepared.retryable);

  const completed = await port.completeMessageDraft({
    aiRunId: claim.aiRunId,
    claimToken: claim.claimToken,
    cost: priceOpenAiRun(claim.model, drafted.usage, clock),
    inputTokenCount: drafted.inputTokenCount,
    jobId,
    outputTokenCount: drafted.outputTokenCount,
    text: prepared.text,
    unverifiedProperNouns: prepared.unverifiedProperNouns,
  });
  switch (completed.outcome) {
    case "completed":
    case "replayed":
      return draftRunResult(jobId, completed.outcome, {
        draftId: completed.draftId,
      });
    case "recoverable":
    case "not_found":
      return draftRunResult(jobId, "retryable_failure");
    case "stale":
      return draftRunResult(jobId, "stale");
  }
}
