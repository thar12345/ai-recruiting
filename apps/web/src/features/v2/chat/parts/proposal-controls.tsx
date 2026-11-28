"use client";

import { V2PillButton } from "../../kit/v2-pill-button";
import type { V2ChatPartActions } from "./actions";
import { V2ChatTargetLink } from "./target-link";
import { useResultFocus } from "./use-result-focus";

export type V2ChatProposalLabels = Readonly<{
  cancel: string;
  cancelled: string;
  confirm: string;
  done: string;
  failed: string;
  running: string;
  tryAgain: string;
}>;

/**
 * The buttons and result note for a proposal, driven only by
 * `confirmationState` and the three write actions. The chat screen owns the
 * state machine; this never decides a transition.
 */
export function V2ChatProposalControls({
  actions,
  labels,
  proposalId,
}: Readonly<{
  actions: V2ChatPartActions;
  labels: V2ChatProposalLabels;
  proposalId: string;
}>) {
  const state = actions.confirmationState(proposalId);
  const noteRef = useResultFocus(state.status);

  if (state.status === "pending" || state.status === "running") {
    const running = state.status === "running";

    return (
      <div className="flex flex-wrap items-center gap-2">
        <V2PillButton
          size="compact"
          disabled={running}
          focusableWhenDisabled
          className="data-[disabled]:cursor-progress data-[disabled]:opacity-75"
          onClick={() => actions.confirm(proposalId)}
        >
          {labels.confirm}
        </V2PillButton>
        <V2PillButton
          size="compact"
          variant="secondary"
          disabled={running}
          focusableWhenDisabled
          className="data-[disabled]:cursor-progress data-[disabled]:opacity-75"
          onClick={() => actions.cancel(proposalId)}
        >
          {labels.cancel}
        </V2PillButton>
        {running ? (
          <span
            role="status"
            className="type-v2-small text-v2-muted-foreground"
          >
            {labels.running}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <p
        ref={noteRef}
        tabIndex={-1}
        role="status"
        data-slot="chat-result"
        className="rounded-sm type-v2-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
      >
        {state.status === "done" ? (
          <>
            <span className="font-semibold">{labels.done}</span> {state.summary}
          </>
        ) : null}
        {state.status === "failed" ? (
          <>
            <span className="font-semibold">{labels.failed}</span>{" "}
            {state.reason}
          </>
        ) : null}
        {state.status === "cancelled" ? labels.cancelled : null}
      </p>
      {state.status === "done" && state.openIn !== undefined ? (
        <V2ChatTargetLink actions={actions} target={state.openIn} withPrefix />
      ) : null}
      {state.status === "failed" ? (
        <div className="flex flex-wrap items-center gap-2">
          <V2PillButton
            size="compact"
            onClick={() => actions.confirm(proposalId)}
          >
            {labels.tryAgain}
          </V2PillButton>
          <V2PillButton
            size="compact"
            variant="secondary"
            onClick={() => actions.cancel(proposalId)}
          >
            {labels.cancel}
          </V2PillButton>
        </div>
      ) : null}
    </div>
  );
}
