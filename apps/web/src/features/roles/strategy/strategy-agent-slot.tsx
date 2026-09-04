import { randomUUID } from "node:crypto";

import { notFound } from "next/navigation";

import {
  confirmStrategyChangeProposalAction,
  loadOlderStrategyAgentMessagesAction,
  rejectStrategyChangeProposalAction,
  retryStrategyAgentTurnAction,
  submitStrategyAgentMessageAction,
} from "@/features/roles/strategy/strategy-agent-actions";
import { loadStrategyAgentData } from "@/features/roles/strategy/strategy-agent-data";
import { StrategyAgentPanel } from "@/features/roles/strategy/strategy-agent-panel";
import { SourcingLoadFailure } from "@/features/roles/strategy/sourcing-boundaries";

export async function StrategyAgentSlot({
  roleId,
}: Readonly<{ roleId: string }>) {
  const state = await loadStrategyAgentData(roleId);
  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    return (
      <SourcingLoadFailure correlationId={state.correlationId} kind="agent" />
    );
  }

  const proposal = Object.fromEntries(
    state.conversation.unavailableReason === "inactive"
      ? []
      : state.conversation.messages.flatMap((message) =>
          message.proposal?.status === "pending"
            ? [
                [
                  message.proposal.id,
                  Object.freeze({
                    confirm: randomUUID(),
                    reject: randomUUID(),
                  }),
                ],
              ]
            : [],
        ),
  );

  return (
    <StrategyAgentPanel
      actionKeys={Object.freeze({
        proposal: Object.freeze(proposal),
        retry: randomUUID(),
        submit: randomUUID(),
      })}
      confirmAction={confirmStrategyChangeProposalAction}
      conversation={state.conversation}
      loadOlderAction={loadOlderStrategyAgentMessagesAction}
      rejectAction={rejectStrategyChangeProposalAction}
      retryAction={retryStrategyAgentTurnAction}
      submitAction={submitStrategyAgentMessageAction}
    />
  );
}
