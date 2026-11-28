import type { Route } from "next";

import type { V2ConfirmationState } from "./script";
import type { V2ChatTarget } from "./shared-schemas";

/**
 * Everything a part may do. A renderer calls these and keeps only local UI
 * state (a selection, an expanded row, text being edited). It never holds
 * durable state, and it writes only through `openConfirmation`, `confirm`
 * and `cancel`.
 */
export type V2ChatPartActions = Readonly<{
  /** Asks the chat something: "Ask this", an option, a follow-up chip. */
  sendPrompt: (prompt: string) => void;
  /** The link for a target. Render a real link, not a click handler. */
  linkTo: (target: V2ChatTarget) => Route;
  /** Adds the proposal's confirmation card to the chat. */
  openConfirmation: (
    proposalId: string,
    override?: Readonly<{ changes: readonly string[] }>,
  ) => void;
  /** Also "Try again" from the failed state. */
  confirm: (proposalId: string) => void;
  cancel: (proposalId: string) => void;
  /** `pending` for a proposal nobody has touched. */
  confirmationState: (proposalId: string) => V2ConfirmationState;
  showToast: (message: string) => void;
  /** A turn is in flight: disable the buttons that send a prompt. */
  busy: boolean;
}>;

export type V2ChatPartProps<T> = Readonly<{
  data: T;
  actions: V2ChatPartActions;
}>;
