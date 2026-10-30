/**
 * What removing a filter chip tells the Member who removed it.
 *
 * It exists apart from `sourcing-actions.ts` so the client component can
 * import the union without dragging that module's `server-only` imports into
 * the browser bundle, following `sequence-action-state.ts`.
 */

export type SourcingActionErrorCode =
  | "conflict"
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "run-active"
  | "unavailable";

export type SourcingActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingActionErrorCode; status: "error" }>
  | Readonly<{
      lockVersion: string;
      status: "success";
      versionId: string;
      versionNumber: number;
    }>;

export const idleSourcingActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingActionState);

/**
 * S5a (PRO-303). What saving a checklist tuning edit (an allowance, a
 * preference weight, or a definition) tells the Member who saved it. Shares
 * `SourcingActionErrorCode` exactly, since `save_sourcing_checklist_tuning`
 * reuses `save_sourcing_strategy_edit`'s own compare-and-swap; `success`
 * additionally names whether the save also triggered a zero-cost rescore of
 * the Role's newest completed checklist run, so the card can say "re-checking
 * scanned people" only when that actually happened.
 */
export type SourcingChecklistTuningActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingActionErrorCode; status: "error" }>
  | Readonly<{
      lockVersion: string;
      rescoreTriggered: boolean;
      status: "success";
      versionId: string;
      versionNumber: number;
    }>;

export const idleSourcingChecklistTuningActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingChecklistTuningActionState);

/**
 * What approving or withdrawing approval tells the Member who acted.
 *
 * `success` carries which direction landed rather than replaying the request:
 * a stale conflict already refreshes the page before this is read, following
 * `removeSourcingStrategyFilterAction`.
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
 * PRO-467. What asking for an analysis of the current strategy tells the
 * Member who asked. Like `sent` on a chat message it carries nothing: the
 * analysis is a persisted turn that the Sourcing tab's poller follows, and its
 * progress and result appear in the analysis dialog, not in the chat.
 * `strategy-empty` is the refusal unique to an analysis: a chat with no saved
 * strategy has nothing to assess.
 */
export type SourcingAnalysisActionErrorCode =
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "strategy-empty"
  | "strategy-not-checklist"
  | "turn-in-flight"
  | "unavailable";

export type SourcingAnalysisActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingAnalysisActionErrorCode; status: "error" }>
  | Readonly<{ status: "sent" }>;

export const idleSourcingAnalysisActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingAnalysisActionState);

/**
 * PRO-467. What applying, dismissing or restoring one suggestion tells the
 * Member. `stale` is the refusal that matters: the checklist changed since the
 * analysis, the change no longer fits it, and nothing was written. The card
 * shows its status from the next page read, so success carries only what the
 * button needs to say meanwhile.
 */
export type SourcingAnalysisSuggestionActionErrorCode =
  | "applied"
  | "conflict"
  | "dismissed"
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "stale"
  | "unavailable";

export type SourcingAnalysisSuggestionActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: SourcingAnalysisSuggestionActionErrorCode;
      status: "error";
    }>
  | Readonly<{ result: "applied"; status: "success"; versionNumber: number }>
  | Readonly<{ result: "dismissed" | "restored"; status: "success" }>;

export const idleSourcingAnalysisSuggestionActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingAnalysisSuggestionActionState);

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
 * S5a (PRO-303): `continuation-unavailable` and `pool-changed` are unreachable
 * through `runSourcingSearchAction` (it never posts a `parentRunId`) but are
 * reachable through `findMoreSourcingMatchesAction`, which shares this same
 * state type and its `run.error.*` copy.
 */
export type SourcingRunActionErrorCode =
  | "conflict"
  /** S4 (PRO-304). The server's own re-projection of the chosen "Matches to
   * find" count exceeds the run's credit cap and the request carried no
   * acknowledgement -- the Run confirmation dialog exists to supply one. */
  | "credit-cap-acknowledgement-required"
  | "invalid-request"
  | "not-found"
  | "role-brain-not-approved"
  | "role-locked"
  | "run-active"
  | "strategy-not-approved"
  /** S5a (PRO-303). The named parent is no longer the Role's newest
   * completed run, has no more_available cursor, or its lineage's newest
   * paged run did not stop target_reached/credit_cap/page_cap. */
  | "continuation-unavailable"
  /** S5a (PRO-303). The compiled pool no longer matches the lineage's own
   * paged query -- a filter or requirement changed since the last scan. */
  | "pool-changed"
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
