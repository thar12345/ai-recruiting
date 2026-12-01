import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import type { V2ChatPartActions } from "./actions";
import type { V2ConfirmationState } from "./script";
import type { V2ChatTarget } from "./shared-schemas";

export type V2ChatActionCalls = {
  sendPrompt: string[];
  openConfirmation: {
    proposalId: string;
    override?: Readonly<{ changes: readonly string[] }> | undefined;
  }[];
  confirm: string[];
  cancel: string[];
  linkTo: V2ChatTarget[];
  showToast: string[];
};

/**
 * Actions that record what a renderer called and link as the chat screen does.
 * It lets every renderer test run without a mock library, and lets a preview
 * render a part outside the screen.
 */
export function recordingV2ChatPartActions(
  states: Readonly<Record<string, V2ConfirmationState>> = {},
  options: Readonly<{ busy?: boolean }> = {},
): Readonly<{ actions: V2ChatPartActions; calls: V2ChatActionCalls }> {
  const calls: V2ChatActionCalls = {
    sendPrompt: [],
    openConfirmation: [],
    confirm: [],
    cancel: [],
    linkTo: [],
    showToast: [],
  };

  const actions: V2ChatPartActions = {
    sendPrompt: (prompt) => calls.sendPrompt.push(prompt),
    linkTo: (target) => {
      calls.linkTo.push(target);
      return v2Href(v2Routes[target.screen], {
        company: target.company,
        role: target.role,
        view: target.view,
      });
    },
    openConfirmation: (proposalId, override) =>
      calls.openConfirmation.push({ proposalId, override }),
    confirm: (proposalId) => calls.confirm.push(proposalId),
    cancel: (proposalId) => calls.cancel.push(proposalId),
    confirmationState: (proposalId) =>
      states[proposalId] ?? { status: "pending" },
    showToast: (message) => calls.showToast.push(message),
    busy: options.busy ?? false,
  };

  return { actions, calls };
}
