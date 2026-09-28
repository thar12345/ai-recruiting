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
 * What approving or withdrawing approval tells the Member who acted.
 *
 * `success` carries which direction landed rather than replaying the request:
 * a stale conflict already revalidates and refreshes the page before this is
 * read, following `removeSourcingStrategyFilterAction`.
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
 * carries nothing but confirmation: the route revalidates and the Run card's
 * own poller picks up the persisted run, mirroring the chat action's `sent`.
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
  | "unavailable";

export type SourcingRunActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SourcingRunActionErrorCode; status: "error" }>
  | Readonly<{ status: "queued" }>;

export const idleSourcingRunActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingRunActionState);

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
