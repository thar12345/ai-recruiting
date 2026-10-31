/**
 * What each Sourcing action tells the Member who ran it.
 *
 * It exists apart from `sourcing-actions.ts` so a client component can import
 * the unions without dragging that module's `server-only` imports into the
 * browser bundle, following `sequence-action-state.ts`.
 */

/**
 * What approving or withdrawing approval tells the Member who acted.
 *
 * `success` carries which direction landed rather than replaying the request:
 * a stale conflict already refreshes the page before this is read.
 */
export type SourcingApprovalActionErrorCode =
  | "conflict"
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "run-active"
  | "strategy-empty"
  | "unavailable";

export type SourcingApprovalActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingApprovalActionErrorCode; status: "error" }>
  | Readonly<{ approved: boolean; status: "success" }>;

export const idleSourcingApprovalActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingApprovalActionState);

/**
 * What sending a chat message tells the Member who sent it. `sent` carries
 * nothing but a fresh key: the route revalidates and the chat's own poller
 * picks up the persisted turn, so the message text never round-trips through
 * this state.
 */
export type SourcingChatActionErrorCode =
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "turn-in-flight"
  | "unavailable";

export type SourcingChatActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingChatActionErrorCode; status: "error" }>
  | Readonly<{ status: "sent" }>;

export const idleSourcingChatActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingChatActionState);

/**
 * PRO-454. What stopping a chat message tells the Member who pressed Stop.
 * `stopped` hands back the words they sent, so the composer can restore them:
 * a stopped message leaves the conversation as if it was never sent.
 * `already-finished` means the agent answered first; the answer is then
 * already in the conversation and nothing was undone.
 */
export type SourcingChatStopActionErrorCode =
  | "already-finished"
  | "invalid-request"
  | "not-found"
  | "role-locked"
  | "unavailable";

export type SourcingChatStopActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingChatStopActionErrorCode; status: "error" }>
  | Readonly<{ memberMessage: string | null; status: "stopped" }>;

export const idleSourcingChatStopActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingChatStopActionState);

/**
 * S4 (PRO-304). What answering a bundled clarifying question tells the
 * Member who answered it. `question-turn-stale` and `answers-invalid` are the
 * two refusals unique to `private.request_sourcing_chat_turn`'s answering
 * overload; every other code mirrors `sendSourcingMessageAction`'s own.
 */
export type SourcingChatAnswerActionErrorCode =
  | "answers-invalid"
  | "invalid-request"
  | "not-found"
  | "question-turn-stale"
  | "role-brain-not-approved"
  | "role-locked"
  | "turn-in-flight"
  | "unavailable";

export type SourcingChatAnswerActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingChatAnswerActionErrorCode; status: "error" }>
  | Readonly<{ status: "sent" }>;

export const idleSourcingChatAnswerActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingChatAnswerActionState);

/**
 * What requesting a search tells the Member who requested it. `queued`
 * carries nothing but confirmation: the route revalidates and the workspace
 * shell's poller picks up the persisted run, mirroring the chat action's `sent`.
 *
 * `plan-exhausted` and `continuation-unavailable` are the two ways Find more
 * is refused: every query variant of the search plan has been issued, or the
 * parent run can no longer be continued. `plan-missing` is a version that has
 * no query plan to search with.
 */
export type SourcingRunActionErrorCode =
  | "conflict"
  | "continuation-unavailable"
  | "invalid-request"
  | "not-found"
  | "plan-exhausted"
  | "plan-missing"
  | "role-brain-not-approved"
  | "role-locked"
  | "run-active"
  | "strategy-not-approved"
  | "unavailable";

export type SourcingRunActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingRunActionErrorCode; status: "error" }>
  | Readonly<{ status: "queued" }>;

export const idleSourcingRunActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingRunActionState);

/**
 * PRO-454. What stopping a search tells the Member who pressed Stop. `stopped`
 * carries nothing: the refresh that follows shows the Role as it was before
 * the search, and credits already spent stay on the stopped run. `already-
 * finished` means the search completed first; its results are then already in
 * the Review step and nothing was undone.
 */
export type SourcingRunStopActionErrorCode =
  | "already-finished"
  | "invalid-request"
  | "not-found"
  | "not-stoppable"
  | "role-locked"
  | "unavailable";

export type SourcingRunStopActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingRunStopActionErrorCode; status: "error" }>
  | Readonly<{ status: "stopped" }>;

export const idleSourcingRunStopActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingRunStopActionState);

export type SourcingRescoreActionState =
  | Readonly<{ status: "idle" | "complete" }>
  | Readonly<{
      status: "queued";
      jobId: string;
      runId: string;
      expectedEvaluationJobId: string | null;
    }>
  | Readonly<{
      code:
        | "invalid-request"
        | "not-found"
        | "conflict"
        | "run-active"
        | "source-unavailable"
        | "not-repairable"
        | "unavailable";
      status: "error";
    }>;

export const idleSourcingRescoreActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingRescoreActionState);

/**
 * What approving a proposal card tells the Member who pressed Approve. One
 * action approves the version, activates a draft Role and requests the search,
 * and each step can be refused after the one before it landed, so an error can
 * leave the version approved: the card reads that from the refreshed page, not
 * from this state.
 *
 * `activation-failed` names the activation door's refusal in `reason`;
 * `other-thread-run-active` is the Role's one active search belonging to a
 * different chat.
 */
export type SourcingProposalActivationFailureReason =
  | "company-inactive"
  | "conflict"
  | "role-brain-not-approved"
  | "role-inactive"
  | "strategy-not-approved"
  | "time-zone-missing";

export type SourcingProposalApproveActionErrorCode =
  | "invalid-request"
  | "not-current-version"
  | "not-found"
  | "other-thread-run-active"
  | "plan-missing"
  | "role-brain-not-approved"
  | "role-locked"
  | "run-active"
  | "unavailable";

export type SourcingProposalApproveActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: SourcingProposalApproveActionErrorCode;
      status: "error";
    }>
  | Readonly<{
      code: "activation-failed";
      reason: SourcingProposalActivationFailureReason;
      status: "error";
    }>
  | Readonly<{ status: "success" }>;

export const idleSourcingProposalApproveActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingProposalApproveActionState);

export type SourcingActivationActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success" }>
  | Readonly<{
      status: "error";
      code:
        | "invalid-request"
        | "conflict"
        | "not-found"
        | "role-inactive"
        | "company-inactive"
        | "time-zone-missing"
        | "role-brain-not-approved"
        | "strategy-not-approved"
        | "strategy-empty"
        | "unavailable";
    }>;

export const idleSourcingActivationActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingActivationActionState);

/**
 * PRO-327. What opening, renaming, archiving or restoring a chat tells the
 * Member who did it. Creating and restoring navigate to the chat they land on,
 * so only a refusal reaches the client for those; renaming and archiving
 * report their outcome. `turn-in-flight` and `run-active` are archive's two
 * refusals: archiving never cancels work. `thread-limit` is the ten-open-chats
 * ceiling, which New chat and Restore both meet.
 */
export type SourcingThreadActionErrorCode =
  | "conflict"
  | "invalid-request"
  | "not-found"
  | "role-locked"
  | "run-active"
  | "thread-limit"
  | "turn-in-flight"
  | "unavailable";

export type SourcingThreadActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingThreadActionErrorCode; status: "error" }>
  | Readonly<{ status: "success" }>;

export const idleSourcingThreadActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingThreadActionState);
