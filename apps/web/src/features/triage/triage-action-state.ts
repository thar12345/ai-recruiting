import type { HistoricalReplyReview } from "@provena/application";
export type {
  HistoricalReplyReview,
  HistoricalReplyReviewCandidate,
} from "@provena/application";
import type {
  TriageInboxCursor,
  TriageSubmissionCardPreview,
  TriageSubmissionTranscriptPreview,
} from "@provena/application";
import type { ReplyLabel, TriageEdgeTag } from "@provena/domain";

import type {
  TriageClassificationFailureReason,
  TriageInboxView,
  TriageRegionData,
  TriageThreadConflict,
  TriageThreadViewModel,
} from "./view-model";

/**
 * What each Triage Server Action answers. It sits apart from
 * `triage-actions.ts` for the reason `campaign-review-action-state.ts` does:
 * the thread pane imports these unions without dragging that module's
 * `server-only` imports into the browser bundle.
 *
 * Every action refuses with `not_enabled` while `TRIAGE_INBOX_ENABLED` is off,
 * before any database call. `unavailable` is a thrown error, a refused actor
 * or an outcome the screen has no drawing for; the server logs it with a
 * correlation id and the screen says only that it did not save.
 */

type Refusal<Code extends string> = Readonly<{ code: Code; status: "error" }>;

type CommonRefusalCode = "not_enabled" | "not_found" | "unavailable";

/**
 * Another Member moved the thread first (TS14, TS33). The name is null when
 * the newest change was a reply rather than a Member, which reads "Changed
 * just now". Nothing was written.
 */
export type TriageConflictActionState = Readonly<{
  lastActorDisplayName: string | null;
  status: "conflict";
  triageLockVersion: number;
}>;

/**
 * The thread moved under the press in a way the read already describes, so
 * the screen refreshes and the view model re-derives what is offered. Nothing
 * was written and nothing is said.
 */
export type TriageStaleActionState = Readonly<{ status: "stale" }>;

/** Opening is not a decision: it takes no version and never conflicts. */
export type OpenTriageThreadActionState =
  | Readonly<{ status: "opened" }>
  | Readonly<{ status: "already_open" }>
  | Refusal<CommonRefusalCode>;

export type RelabelTriageThreadInput = Readonly<{
  conversationId: string;
  expectedLockVersion: number;
  /**
   * One per intent: kept while retrying `unavailable`, rotated after success,
   * a conflict or `idempotency_conflict`.
   */
  idempotencyKey: string;
  label: ReplyLabel;
}>;

export type RelabelTriageThreadActionState =
  /** TS13: `labelEventId` is what Save note attaches to. */
  | Readonly<{
      label: ReplyLabel;
      labelEventId: string;
      status: "relabelled";
      triageLockVersion: number;
    }>
  /** The label already reads this; no confirmation is drawn. */
  | Readonly<{ status: "unchanged" }>
  | TriageConflictActionState
  /** `awaiting_content` or `thread_unmatched`. */
  | TriageStaleActionState
  | Refusal<CommonRefusalCode | "idempotency_conflict" | "invalid">;

export type AnnotateReplyLabelEventInput = Readonly<{
  labelEventId: string;
  /** 1 to 500 characters after trimming. */
  note: string;
}>;

export type AnnotateReplyLabelEventActionState =
  | Readonly<{ status: "annotated" }>
  | Refusal<
      | CommonRefusalCode
      | "already_annotated"
      | "invalid"
      /** A newer correction replaced the one this note explains. */
      | "not_your_correction"
    >;

export type TagTriageThreadInput = Readonly<{
  /** Required for `alternate_email`, null for every other tag; at most 320. */
  alternateAddress: string | null;
  conversationId: string;
  /** At most 500 characters; null when blank. */
  detail: string | null;
  expectedLockVersion: number;
  idempotencyKey: string;
  type: TriageEdgeTag;
}>;

export type TagTriageThreadActionState =
  | Readonly<{ status: "tagged"; triageLockVersion: number }>
  | TriageConflictActionState
  /** `thread_unmatched`. */
  | TriageStaleActionState
  | Refusal<
      | CommonRefusalCode
      | "idempotency_conflict"
      | "invalid"
      /** The tag and address do not go together; drawn against Address. */
      | "invalid_tag"
    >;

export type ClassifyAgainInput = Readonly<{
  /** `TriageThreadView.latestReplyMessageId`. */
  messageId: string;
}>;

export type ClassifyAgainActionState =
  /** TS20 after the refresh. */
  | Readonly<{ status: "requested" }>
  /**
   * The command refused for a reason the read now shows: already labelled, a
   * Member's label, a job already live, content or match missing, or the
   * classifier gate or prompt off (TS22, TS23).
   */
  | TriageStaleActionState
  | Refusal<CommonRefusalCode | "retry_limit_reached">;

/**
 * Decline and Not interested (§G, §H). Chips are the domain's closed codes; a
 * Decline may also carry the Role Brain's current anti-pattern item ids.
 */
export type TriageClosingDecisionInput = Readonly<{
  /** At most 32, each unique. */
  chips: readonly string[];
  conversationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  /** At most 2,000 characters after trimming; blank is no text. */
  text: string;
}>;

type ClosingDecisionRefusalCode =
  | CommonRefusalCode
  | "idempotency_conflict"
  /** A malformed request or a duplicate chip. */
  | "invalid"
  /** Neither a chip nor text: the client keeps the confirm off, so rare. */
  | "reason_required"
  /** Over 2,000 characters once trimmed; the text is kept. */
  | "text_too_long"
  /** An anti-pattern the Role Brain no longer carries. */
  | "stale_reason";

export type DeclineTriageThreadActionState =
  /** TS35 after the refresh. Nobody is suppressed. */
  | Readonly<{ status: "declined"; triageLockVersion: number }>
  | TriageConflictActionState
  /** `thread_closed`, `thread_unmatched`. */
  | TriageStaleActionState
  | Refusal<ClosingDecisionRefusalCode>;

export type CloseTriageThreadNotInterestedActionState =
  /** TS35 and TS27 after the refresh, until Sending's read-back settles. */
  | Readonly<{ status: "closed_not_interested"; triageLockVersion: number }>
  | TriageConflictActionState
  | TriageStaleActionState
  | Refusal<
      | "linkedin_control_incomplete"
      | ClosingDecisionRefusalCode
      /** The Person has no email or profile to suppress; nothing was written. */
      | "no_suppression_identifier"
    >;

/**
 * TRI-10's Submit (§I). The draft read is polled while the dialog is open and
 * a job is live; a first draft is requested only when there is neither a job
 * nor a draft and a stored profile exists to ground one in.
 */

/** The SQL bound on a submitted note, after trimming. */
export const submitNoteMaxLength = 4_000;

export type SubmitNoteDraftFailureReason =
  | TriageClassificationFailureReason
  /** The draft made a claim the profile and reply do not support. */
  | "grounding_refused"
  /** No stored profile to ground a draft in; there is no Try again. */
  | "no_profile";

export type SubmitNoteDraft = Readonly<{
  draftId: string;
  /** Deduplicated source labels, in the order the draft recorded them. */
  sources: readonly ("profile" | "reply")[];
  text: string;
}>;

/**
 * The newest job and the newest draft that was not discarded, for the
 * thread's candidacy. Both are per candidacy, so a sibling thread's job shows
 * here too. `draft` survives a later failed or live regeneration.
 */
export type SubmitNoteDraftView =
  /** No job yet, or the newest one finished with its draft. */
  | Readonly<{ draft: SubmitNoteDraft | null; kind: "idle" }>
  /** TS39: a job is pending or processing. */
  | Readonly<{ draft: SubmitNoteDraft | null; kind: "drafting" }>
  /** TS42. */
  | Readonly<{
      draft: SubmitNoteDraft | null;
      kind: "failed";
      reason: SubmitNoteDraftFailureReason;
    }>;

/** What a submission made now would carry besides the note. */
export type SubmitNoteIncluded = Readonly<{
  clientReviewEnabled: boolean;
  linkedinUrl: string | null;
  profileSnapshotAvailable: boolean;
  transcriptMessageCount: number;
}>;

export type LoadSubmitNoteDraftStateActionState =
  | Readonly<{
      draft: SubmitNoteDraftView;
      included: SubmitNoteIncluded;
      status: "loaded";
    }>
  /** The thread became unmatched: the pane refreshes and the dialog goes. */
  | TriageStaleActionState
  | Refusal<CommonRefusalCode>;

/**
 * The Slack card Submit would post, before the note: what the server would
 * freeze, with the image URLs Slack would be given.
 */
export type SubmitCardPreview = TriageSubmissionCardPreview;

/** The messages Submit would freeze, and the formatter delivery would use. */
export type SubmitTranscriptPreview = TriageSubmissionTranscriptPreview;

/**
 * Whether Slack is expected to load each card image, from the image's own
 * response: a browser draws a 404 image body and SVG, so it cannot tell.
 * Null where the card has no such image.
 */
export type SubmitCardImageVerdict = "accepted" | "refused" | "unverified";

export type SubmitCardImageChecks = Readonly<{
  logo: SubmitCardImageVerdict | null;
  photo: SubmitCardImageVerdict | null;
}>;

export type LoadSubmitCardPreviewActionState =
  | Readonly<{
      card: SubmitCardPreview;
      imageChecks: SubmitCardImageChecks;
      status: "loaded";
      transcript: SubmitTranscriptPreview;
    }>
  | TriageStaleActionState
  | Refusal<CommonRefusalCode>;

export type RequestSubmitNoteDraftInput = Readonly<{
  /** Null asks for a first draft; a regeneration carries what was wrong. */
  complaint: Readonly<{
    /** `triageSubmissionNoteComplaints` codes. */
    chips: readonly string[];
    /** Anything else; blank is none. */
    text: string;
    /** What you want instead; never a reason on its own. */
    wanted: string;
  }> | null;
  conversationId: string;
  idempotencyKey: string;
  /** Required with a complaint, null without one. */
  previousDraftId: string | null;
}>;

export type RequestSubmitNoteDraftActionState =
  /** `created`, `replayed` or `draft_in_progress`: TS39 until the poll answers. */
  | Readonly<{ status: "drafting" }>
  /** `no_profile_snapshot` or `prompt_unavailable`: nothing was queued. */
  | Readonly<{ reason: SubmitNoteDraftFailureReason; status: "failed" }>
  | TriageStaleActionState
  | Refusal<
      | CommonRefusalCode
      | "idempotency_conflict"
      | "invalid"
      /** A regeneration with neither a chip nor Anything else. */
      | "reason_required"
      /** Anything else or What you want instead is over 2,000 characters. */
      | "text_too_long"
    >;

export type SubmitFromTriageInput = Readonly<{
  conversationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  /** 1 to 4,000 characters after trimming. */
  noteText: string;
  /** The draft the note started from, even when edited; null by hand. */
  sourceDraftId: string | null;
}>;

export type SubmitFromTriageActionState =
  /** TS26 and TS35 after the refresh. */
  | Readonly<{ status: "submitted"; triageLockVersion: number }>
  | TriageConflictActionState
  | TriageStaleActionState
  | Refusal<
      | CommonRefusalCode
      /** The source draft was used or retired; submit again without it. */
      | "draft_not_usable"
      | "idempotency_conflict"
      | "invalid"
      | "role_brain_unapproved"
      | "submission_in_flight"
      | "client_passed_for_role"
      | "intro_already_sent"
      /** A LinkedIn conversation: Submit is not offered from one yet. */
      | "channel_unsupported"
    >;

/**
 * TRI-16's Reply composer (§J). The reply draft is read and polled like the
 * Submit note's; the send only queues, and the thread read reports what the
 * worker made of it.
 */

export type ReplyDraftFailureReason =
  | TriageClassificationFailureReason
  /** The draft said something a reply may not say, so it was withheld. */
  | "grounding_refused";

export type ReplyDraft = Readonly<{
  draftId: string;
  /** The reply the draft answers. */
  sourceReplyMessageId: string;
  text: string;
}>;

/**
 * The newest reply draft job and draft for the thread's candidacy, which may
 * answer another thread or an older reply: the composer compares both source
 * replies with the one a send would answer. A draft that was already sent is
 * not offered again, so it reads as none.
 */
export type ReplyDraftView = Readonly<{
  draft: ReplyDraft | null;
  /** The newest job's reply; null when there is no job. */
  jobSourceReplyMessageId: string | null;
}> &
  (
    | Readonly<{ kind: "idle" }>
    | Readonly<{ kind: "drafting" }>
    | Readonly<{ kind: "failed"; reason: ReplyDraftFailureReason }>
  );

export type LoadReplyDraftStateActionState =
  | Readonly<{ draft: ReplyDraftView; status: "loaded" }>
  | TriageStaleActionState
  | Refusal<CommonRefusalCode>;

export type RequestReplyDraftInput = Readonly<{
  /** Null asks for a first draft; a regeneration carries what was wrong. */
  complaint: Readonly<{
    /** `triageReplyDraftComplaints` codes. */
    chips: readonly string[];
    text: string;
    wanted: string;
  }> | null;
  conversationId: string;
  idempotencyKey: string;
  /** Required with a complaint, null without one. */
  previousDraftId: string | null;
}>;

export type RequestReplyDraftActionState =
  | Readonly<{ status: "drafting" }>
  /** Nothing was queued: the reply prompt is not active here. */
  | Readonly<{ reason: ReplyDraftFailureReason; status: "failed" }>
  | TriageStaleActionState
  | Refusal<
      | CommonRefusalCode
      | "idempotency_conflict"
      | "invalid"
      | "reason_required"
      | "text_too_long"
    >;

export type DiscardReplyDraftInput = Readonly<{
  draftId: string;
  idempotencyKey: string;
}>;

export type DiscardReplyDraftActionState =
  /** Discarded now or already; the next open drafts afresh. */
  | Readonly<{ status: "discarded" }>
  | Refusal<
      | CommonRefusalCode
      /** Sent, submitted or frozen on a live send: it stays as it is. */
      | "conflict"
      | "invalid"
    >;

/**
 * Why a reply cannot be queued now. Each is a §F reason line as well as a
 * refusal, because the command re-checks what the read showed.
 */
export type TriageReplyBlockReason =
  | "mailbox_unusable"
  | "no_inbound_to_answer"
  | "person_suppressed"
  | "provider_disconnected"
  | "recipient_unverified"
  | "reply_send_disabled"
  | "send_in_flight"
  /** A LinkedIn thread: answered on LinkedIn, not from Provena. */
  | "channel_unsupported";

export type SendTriageReplyInput = Readonly<{
  /** Plain text; the domain reply sanitiser decides again on the server. */
  bodyText: string;
  conversationId: string;
  /** The draft the text started from, even when edited; null by hand. */
  draftId: string | null;
  expectedLockVersion: number;
  idempotencyKey: string;
}>;

export type SendTriageReplyActionState =
  /** TS57: nothing has gone out yet; the worker sends and confirms. */
  | Readonly<{ status: "queued" }>
  /**
   * The thread moved since it loaded, most often because the candidate wrote
   * again. Nothing was queued; the text is kept and the read is refreshed.
   */
  | Readonly<{ status: "changed" }>
  /** `thread_closed` or `thread_unmatched`. */
  | TriageStaleActionState
  | Readonly<{ reason: TriageReplyBlockReason; status: "blocked" }>
  | Refusal<
      | CommonRefusalCode
      | "idempotency_conflict"
      | "invalid"
      /** The reply sanitiser's refusals, drawn against Your reply. */
      | "body_empty"
      | "body_markup"
      | "body_too_long"
      | "body_variable"
    >;

/**
 * TRI-11's unmatched workspace. The search lists the published candidates on
 * the Role the receiving mailbox belongs to, same address first.
 */
export type SearchUnmatchedLinkCandidatesInput = Readonly<{
  conversationId: string;
  /** At most 200 characters; blank or null lists the Role's candidates. */
  query: string | null;
}>;

export type UnmatchedLinkCandidate = Readonly<{
  /** The address we wrote to, when the candidate has one. */
  address: string | null;
  candidacyId: string;
  currentTitle: string | null;
  name: string;
  /** The address normalises to the sender's (§K's Same address pill). */
  sameAddress: boolean;
}>;

export type SearchUnmatchedLinkCandidatesActionState =
  | Readonly<{
      candidates: readonly UnmatchedLinkCandidate[];
      status: "loaded";
    }>
  /** The receiving mailbox belongs to no Role, so nobody can be linked. */
  | Readonly<{ status: "role_unresolved" }>
  | Refusal<CommonRefusalCode | "invalid">;

export type LinkUnmatchedReplyInput = Readonly<{
  candidacyId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  /** `TriageThreadView.latestReplyMessageId`. */
  replyMessageId: string;
}>;

export type LinkUnmatchedReplyActionState =
  /**
   * The reply now lives on the candidate's thread under `conversationId`, and
   * the unmatched thread it left may no longer exist. A retry or a second
   * Member's link to the same candidate answers the same way.
   */
  | Readonly<{ conversationId: string; status: "linked" }>
  /** Includes a link that lost the scope lock and rolled back (`40001`). */
  | TriageConflictActionState
  /** Already matched elsewhere, closed, or gone: the refresh draws it. */
  | TriageStaleActionState
  | Refusal<
      | "linkedin_control_incomplete"
      | CommonRefusalCode
      /** The candidacy belongs to another Role than the reply's mailbox. */
      | "candidate_not_on_role"
      /** On the Role, but no longer published there. */
      | "candidate_not_published"
      | "idempotency_conflict"
      | "invalid"
      | "provider_connection_mismatch"
    >;

export type DismissUnmatchedReplyInput = Readonly<{
  conversationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  /** Why (optional); blank is no note, at most 2,000 once trimmed. */
  note: string;
}>;

export type DismissUnmatchedReplyActionState =
  /** Closed as Dismissed, listed under Show closed. */
  | Readonly<{ status: "dismissed"; triageLockVersion: number }>
  | TriageConflictActionState
  /** Already dismissed, or no longer unmatched. */
  | TriageStaleActionState
  | Refusal<
      | "linkedin_control_incomplete"
      | CommonRefusalCode
      | "idempotency_conflict"
      | "invalid"
      /** Over 2,000 characters once trimmed; the note is kept. */
      | "note_too_long"
    >;

export type LoadMoreTriageInboxInput = Readonly<{
  companyId: string | null;
  /** The previous page's `nextCursor`; the server parses it as untrusted. */
  cursor: TriageInboxCursor;
  includeClosed: boolean;
  roleId: string | null;
  /** The scope the first page resolved to, never null. */
  scope: TriageInboxView["scope"];
  search: string | null;
  tab: TriageInboxView["tab"];
}>;

export type LoadMoreTriageInboxActionState =
  TriageRegionData<TriageInboxView> | Readonly<{ status: "not_enabled" }>;

export type RefreshTriageThreadActionState =
  TriageRegionData<TriageThreadViewModel> | Readonly<{ status: "not_enabled" }>;

/** The view model's conflict input, from a refused command's answer. */
export function toTriageThreadConflict(
  state: TriageConflictActionState,
): TriageThreadConflict {
  return Object.freeze({ changedByDisplayName: state.lastActorDisplayName });
}

export type HistoricalReplyReviewsState =
  | Readonly<{
      status: "ready";
      triageLockVersion: number;
      replies: readonly HistoricalReplyReview[];
    }>
  | Readonly<{ status: "unavailable" }>;

export type ReviewHistoricalReplyInput = Readonly<{
  conversationId: string;
  replyMessageId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  decision:
    | Readonly<{ kind: "link"; enrollmentId: string }>
    | Readonly<{ kind: "dismiss"; note: string | null }>;
}>;

export type ReviewHistoricalReplyActionState =
  | Readonly<{
      status: "reviewed";
      conversationId: string;
      triageLockVersion: number;
      decision: "link" | "dismiss";
    }>
  | TriageConflictActionState
  | TriageStaleActionState
  | Refusal<
      | "linkedin_control_incomplete"
      | CommonRefusalCode
      | "invalid"
      | "candidate_not_eligible"
      | "owner_inactive"
      | "idempotency_conflict"
    >;
