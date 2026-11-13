"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { Route } from "next";
import { usePathname, useRouter } from "next/navigation";

import { markConversationViewedAction } from "@/features/chat/conversation-actions";

import { stopAgentTurnAction } from "./stop-agent-turn-actions";
import {
  useAgentTurn,
  type AgentTurnController,
  type AgentTurnDependencies,
} from "./use-agent-turn";

const ChatRuntimeContext = createContext<AgentTurnController | null>(null);

/**
 * Mounted in the chat layout, so a turn started on `/chat` keeps streaming
 * while the page moves to `/chat/[id]`, and stays when the Member opens another
 * chat. The turn itself runs on the server either way.
 */
export function ChatRuntimeProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const dependencies = useMemo<AgentTurnDependencies>(
    () => ({
      fetch: (input, init) => fetch(input, init),
      markViewed: async (conversationId) => {
        const form = new FormData();
        form.set("conversationId", conversationId);
        await markConversationViewedAction(form);
      },
      navigate: {
        push: (path) => router.push(path as Route),
        refresh: () => router.refresh(),
        moveTo: (path) => router.replace(path as Route),
      },
      newKey: () => crypto.randomUUID(),
      pathname,
      stop: async (turnId) => {
        const form = new FormData();
        form.set("turnId", turnId);
        const state = await stopAgentTurnAction(form);
        if (state.status === "stopped") return "stopped";
        return state.status === "settled" ? "settled" : "failed";
      },
    }),
    [pathname, router],
  );
  const controller = useAgentTurn(dependencies);
  return (
    <ChatRuntimeContext.Provider value={controller}>
      {children}
    </ChatRuntimeContext.Provider>
  );
}

export function useChatRuntime(): AgentTurnController {
  const controller = useContext(ChatRuntimeContext);
  if (controller === null)
    throw new Error(
      "useChatRuntime must be used within a ChatRuntimeProvider.",
    );
  return controller;
}
