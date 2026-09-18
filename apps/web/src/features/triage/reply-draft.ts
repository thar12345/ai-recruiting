import type { MessageDraftStateResult } from "@provena/application";

import { toSubmitNoteDraftFailureReason } from "./submit-note-draft";
import type {
  ReplyDraft,
  ReplyDraftFailureReason,
  ReplyDraftView,
} from "./triage-action-state";

type LoadedDraftState = Extract<MessageDraftStateResult, { outcome: "loaded" }>;

function toDraft(draft: LoadedDraftState["draft"]): ReplyDraft | null {
  // A sent draft already went to the candidate; offering it again as the
  // next reply would repeat it.
  if (draft === null || draft.status === "sent") return null;
  return Object.freeze({
    draftId: draft.draftId,
    sourceReplyMessageId: draft.sourceReplyMessageId,
    text: draft.text,
  });
}

function toFailureReason(
  code: NonNullable<LoadedDraftState["job"]>["errorCode"],
): ReplyDraftFailureReason {
  const reason = toSubmitNoteDraftFailureReason(code);
  // Only a note has a profile to lack.
  return reason === "no_profile" ? "could_not_finish" : reason;
}

/** The Reply composer's view of `load_triage_message_draft_state`. */
export function toReplyDraftView(state: LoadedDraftState): ReplyDraftView {
  const draft = toDraft(state.draft);
  const jobSourceReplyMessageId = state.job?.sourceReplyMessageId ?? null;
  switch (state.job?.status) {
    case "pending":
    case "processing":
      return Object.freeze({
        draft,
        jobSourceReplyMessageId,
        kind: "drafting",
      });
    case "failed":
    case "dead_lettered":
    case "cancelled":
      return Object.freeze({
        draft,
        jobSourceReplyMessageId,
        kind: "failed",
        reason:
          state.job.status === "cancelled"
            ? "could_not_finish"
            : toFailureReason(state.job.errorCode),
      });
    default:
      return Object.freeze({ draft, jobSourceReplyMessageId, kind: "idle" });
  }
}
