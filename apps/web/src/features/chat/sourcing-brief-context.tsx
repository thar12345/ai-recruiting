"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { SourcingBriefV1 } from "@provena/contracts";

/**
 * The newest saved brief of the chat's focused Role, as the page read it, so a
 * question card knows whether it is the question the brief is waiting on and what
 * the item holds now. It is null when no brief is saved or it could not be read,
 * and the cards then draw what their own result says and offer no way to answer.
 * The design-system specimens use the explicit preview provider instead.
 */
export type SourcingBriefContextValue = Readonly<{
  brief: SourcingBriefV1;
  conversationId: string;
  /** Only the owner answers; a Member reading a shared chat only reads. */
  canAnswer: boolean;
  roleId: string;
  versionNumber: number;
}>;

type SourcingBriefContextState =
  | Readonly<{ mode: "chat"; value: SourcingBriefContextValue | null }>
  | Readonly<{ mode: "preview" }>;

// No provider is a chat page that could not read a brief: nothing can be answered.
const SourcingBriefContext = createContext<SourcingBriefContextState>({
  mode: "chat",
  value: null,
});

/** What a chat page provides: the brief it read, or null when it read none. */
export function SourcingBriefProvider({
  children,
  value,
}: Readonly<{
  children: ReactNode;
  value: SourcingBriefContextValue | null;
}>) {
  return (
    <SourcingBriefContext.Provider value={{ mode: "chat", value }}>
      {children}
    </SourcingBriefContext.Provider>
  );
}

const previewState: SourcingBriefContextState = { mode: "preview" };

/**
 * Only for the design-system specimens, which draw question cards outside any
 * chat: a card in preview mode is a live form that sends its answer as a message
 * and saves nothing. A chat page never uses it.
 */
export function SourcingBriefPreviewProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <SourcingBriefContext.Provider value={previewState}>
      {children}
    </SourcingBriefContext.Provider>
  );
}

export function useSourcingBriefContext(): SourcingBriefContextValue | null {
  const state = useContext(SourcingBriefContext);
  return state.mode === "chat" ? state.value : null;
}

/** True only under `SourcingBriefPreviewProvider`. */
export function useSourcingBriefPreview(): boolean {
  return useContext(SourcingBriefContext).mode === "preview";
}
