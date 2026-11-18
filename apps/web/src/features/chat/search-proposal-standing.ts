import type { ChatPart } from "@/features/chat/chat-part-contract";

/** Where one search proposal stands among the ones drawn for its Role. */
export type SearchProposalStanding = Readonly<{
  /** The prompt of the proposal before this one for the Role, when it had one. */
  previousPromptText: string | null;
  /** A newer proposal for the same Role is drawn after this one. */
  replaced: boolean;
}>;

type Proposal = Readonly<{ promptText: string | null; proposalId: string }>;

/**
 * Reads the drawn transcript, live turn included, and says for each proposed
 * search which later proposal for the same Role replaced it and what its prompt
 * said before. A refused or running call proposes nothing, so it replaces
 * nothing. This is only what the page draws: whether a proposal can still be
 * approved is the database's answer, which the card reads itself.
 */
export function searchProposalStandings(
  turns: readonly Readonly<{
    blocks: readonly Readonly<{ part: ChatPart }>[];
  }>[],
): ReadonlyMap<string, SearchProposalStanding> {
  const byRole = new Map<string, Proposal[]>();
  const seen = new Set<string>();
  for (const turn of turns) {
    for (const { part } of turn.blocks) {
      if (part.type !== "tool") continue;
      const { call } = part;
      if (call.kind !== "sourcing_search_proposal") continue;
      if (call.state.status !== "proposed") continue;
      const { data, proposalId } = call.state;
      if (seen.has(proposalId)) continue;
      seen.add(proposalId);
      const proposals = byRole.get(data.roleId) ?? [];
      proposals.push({
        promptText: "prompt" in data ? data.prompt.promptText : null,
        proposalId,
      });
      byRole.set(data.roleId, proposals);
    }
  }

  const standings = new Map<string, SearchProposalStanding>();
  for (const proposals of byRole.values()) {
    proposals.forEach((proposal, index) => {
      standings.set(proposal.proposalId, {
        previousPromptText: proposals[index - 1]?.promptText ?? null,
        replaced: index < proposals.length - 1,
      });
    });
  }
  return standings;
}
