"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * What a transcript card needs to know about the chat it sits in. Only the
 * owner of a live chat adds a transcript; a teammate reading a shared chat, and
 * anyone reading an archived one, sees the card and cannot submit it. The last
 * message the Member sent is offered as the text to start from, and is only
 * ever copied into the box for them to check: it is read in the browser and
 * never sent anywhere by the card.
 */
export type RoleTranscriptContextValue = Readonly<{
  access: "archived" | "not_owner" | "owner";
  conversationId: string;
  latestMemberText: string | null;
}>;

// No provider is a surface that is not a chat: nothing can be submitted.
const RoleTranscriptContext = createContext<RoleTranscriptContextValue | null>(
  null,
);

export function RoleTranscriptProvider({
  children,
  value,
}: Readonly<{ children: ReactNode; value: RoleTranscriptContextValue }>) {
  return (
    <RoleTranscriptContext.Provider value={value}>
      {children}
    </RoleTranscriptContext.Provider>
  );
}

export function useRoleTranscriptContext(): RoleTranscriptContextValue | null {
  return useContext(RoleTranscriptContext);
}
