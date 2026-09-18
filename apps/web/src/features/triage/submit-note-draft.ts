import type {
  MessageDraftErrorCode,
  MessageDraftStateResult,
} from "@provena/application";

import type {
  SubmitNoteDraft,
  SubmitNoteDraftFailureReason,
  SubmitNoteDraftView,
  SubmitNoteIncluded,
} from "./triage-action-state";

/**
 * TS42's reason for a failed note draft job. The seven TS22 phrases serve
 * drafting as they serve classification; a grounding refusal is its own
 * sentence because the draft was withheld rather than the assistant broken.
 */
export function toSubmitNoteDraftFailureReason(
  code: MessageDraftErrorCode | null,
): SubmitNoteDraftFailureReason {
  switch (code) {
    case "configuration_unavailable":
      return "not_configured";
    case "provider_credits_exhausted":
      return "out_of_credit";
    case "provider_refused":
      return "declined";
    case "provider_timeout":
      return "timed_out";
    case "message_draft_output_invalid":
      return "output_unusable";
    case "workflow_retries_exhausted":
      return "retries_exhausted";
    case "draft_grounding_refused":
      return "grounding_refused";
    case "provider_authentication_failed":
    case "provider_permission_denied":
    case "provider_rate_limited":
    case "provider_unavailable":
    case "provider_unknown_failure":
    case null:
      return "could_not_finish";
    default:
      // A code a newer database writes reads as the generic phrase.
      return "could_not_finish";
  }
}

type LoadedDraftState = Extract<MessageDraftStateResult, { outcome: "loaded" }>;

function toDraft(draft: LoadedDraftState["draft"]): SubmitNoteDraft | null {
  if (draft === null) return null;
  const sources: ("profile" | "reply")[] = [];
  for (const source of draft.sources) {
    // A submission note is grounded in the profile and the candidate's replies
    // alone; a reply draft's thread and Brain sources are named by its own
    // composer, not here.
    if (source.label !== "profile" && source.label !== "reply") continue;
    if (!sources.includes(source.label)) sources.push(source.label);
  }
  return Object.freeze({
    draftId: draft.draftId,
    sources: Object.freeze(sources),
    text: draft.text,
  });
}

/** The Submit dialog's view of `load_triage_message_draft_state`. */
export function toSubmitNoteDraftState(state: LoadedDraftState): Readonly<{
  draft: SubmitNoteDraftView;
  included: SubmitNoteIncluded;
}> {
  const draft = toDraft(state.draft);
  let view: SubmitNoteDraftView;
  switch (state.job?.status) {
    case "pending":
    case "processing":
      view = { draft, kind: "drafting" };
      break;
    case "failed":
    case "dead_lettered":
    case "cancelled":
      view = {
        draft,
        kind: "failed",
        reason:
          state.job.status === "cancelled"
            ? "could_not_finish"
            : toSubmitNoteDraftFailureReason(state.job.errorCode),
      };
      break;
    default:
      view = { draft, kind: "idle" };
  }
  return Object.freeze({
    draft: Object.freeze(view),
    included: Object.freeze({
      clientReviewEnabled: state.included.clientReviewEnabled,
      linkedinUrl: state.included.linkedinUrl,
      profileSnapshotAvailable: state.included.profileSnapshotAvailable,
      transcriptMessageCount: state.included.transcriptMessageCount,
    }),
  });
}
