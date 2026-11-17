"use client";

import { useMemo } from "react";

import { ProposedActionCard } from "@/features/chat/components/proposed-action-card";
import { SourcingSearchProposalSummary } from "@/features/chat/components/sourcing-search-proposal-summary";
import { searchPromptChanges } from "@/features/chat/search-prompt-changes";
import { useSearchProposalStanding } from "@/features/chat/search-proposal-standing-context";
import type { SourcingSearchProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * The search proposal as the Member decides on it: the prompt, approved as it
 * stands or sent back with a request for changes. Where the chat drew an earlier
 * proposal for the same Role, this card marks what changed since it, and that
 * earlier card says it was replaced.
 */
export function SourcingSearchProposalCard({
  model,
  onSend,
  proposalId,
  sendDisabled,
}: Readonly<{
  model: SourcingSearchProposalModel;
  onSend: (message: string) => void;
  proposalId: string;
  sendDisabled: boolean;
}>) {
  const { messageMaximumCharacters, standing } =
    useSearchProposalStanding(proposalId);
  const text = model.prompt?.text ?? null;
  const changes = useMemo(
    () =>
      text === null || standing.previousPromptText === null
        ? []
        : searchPromptChanges(standing.previousPromptText, text),
    [standing.previousPromptText, text],
  );

  return (
    <ProposedActionCard
      onSend={onSend}
      outcomeKind="search"
      proposalId={proposalId}
      searchApproval={{
        requestChanges:
          messageMaximumCharacters === null
            ? null
            : { maxLength: messageMaximumCharacters, onSubmit: onSend },
        superseded: standing.replaced,
      }}
      sendDisabled={sendDisabled}
    >
      {({ expires, replaced }) => (
        <SourcingSearchProposalSummary
          changes={changes}
          expires={expires}
          model={model}
          replaced={replaced}
        />
      )}
    </ProposedActionCard>
  );
}
