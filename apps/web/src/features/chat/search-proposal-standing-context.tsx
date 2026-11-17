"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { SearchProposalStanding } from "@/features/chat/search-proposal-standing";

type SearchProposalStandingContextValue = Readonly<{
  /** The most characters one message may carry, which Request changes sends as. */
  messageMaximumCharacters: number;
  standings: ReadonlyMap<string, SearchProposalStanding>;
}>;

// No provider is a surface that is not a chat: nothing is replaced, and there
// is no composer for Request changes to send through.
const SearchProposalStandingContext =
  createContext<SearchProposalStandingContextValue | null>(null);

export function SearchProposalStandingProvider({
  children,
  value,
}: Readonly<{
  children: ReactNode;
  value: SearchProposalStandingContextValue;
}>) {
  return (
    <SearchProposalStandingContext.Provider value={value}>
      {children}
    </SearchProposalStandingContext.Provider>
  );
}

const standsAlone: SearchProposalStanding = {
  previousPromptText: null,
  replaced: false,
};

/** What the chat drew around one proposal, as the card needs it. */
export function useSearchProposalStanding(proposalId: string): Readonly<{
  messageMaximumCharacters: number | null;
  standing: SearchProposalStanding;
}> {
  const context = useContext(SearchProposalStandingContext);
  return {
    messageMaximumCharacters: context?.messageMaximumCharacters ?? null,
    standing: context?.standings.get(proposalId) ?? standsAlone,
  };
}
