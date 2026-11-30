"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { V2ScriptedProposal } from "@/features/v2/chat/parts/script";
import { v2ChatProposals } from "@/features/v2/sample-data/chat";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import {
  chatReducer,
  confirmationEntry,
  confirmationKey,
  currentConversation,
  initialChatState,
  outcomeForAttempt,
  reduceConfirmation,
  type ChatAction,
  type ChatState,
} from "./chat-engine";
import type { ChatFocus } from "./chat-focus";

function findProposal(proposalId: string): V2ScriptedProposal | undefined {
  return v2ChatProposals.find(({ id }) => id === proposalId);
}

/**
 * The chat's state and its two simulated waits: the answer to a question, and
 * a confirmation running. State is read back through a ref after each
 * dispatch, so a second click in the same event loop sees the first one.
 */
export function useChatEngine(initialFocus: ChatFocus) {
  const { showToast } = useV2Shell();
  const [state, setState] = useState(() => initialChatState(initialFocus));
  const stateRef = useRef(state);
  const tokenRef = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dispatch = useCallback((action: ChatAction): ChatState => {
    const next = chatReducer(stateRef.current, action);

    stateRef.current = next;
    setState(next);

    return next;
  }, []);

  const send = useCallback(
    (text: string): boolean => {
      if (stateRef.current.working !== null || text.trim() === "") return false;

      tokenRef.current += 1;
      const token = tokenRef.current;

      dispatch({ type: "sent", text, token });
      void simulateSampleRequest(null).then(() => {
        if (mountedRef.current) dispatch({ type: "answered", token });
      });

      return true;
    },
    [dispatch],
  );

  const confirm = useCallback(
    (conversationId: string, messageId: string, proposalId: string) => {
      const proposal = findProposal(proposalId);
      const key = confirmationKey(messageId, proposalId);
      const entry = confirmationEntry(stateRef.current, conversationId, key);

      if (
        proposal === undefined ||
        reduceConfirmation(entry.state, { type: "confirm" }) === entry.state
      ) {
        return;
      }

      const outcome = outcomeForAttempt(proposal, entry.attempts);

      dispatch({
        type: "confirmationEvent",
        conversationId,
        key,
        event: { type: "confirm" },
      });
      void simulateSampleRequest(outcome).then((settled) => {
        if (!mountedRef.current) return;
        dispatch({
          type: "confirmationEvent",
          conversationId,
          key,
          event: { type: "settle", outcome: settled },
        });
        if (settled.status === "done" && settled.toast !== undefined) {
          showToast(settled.toast);
        }
      });
    },
    [dispatch, showToast],
  );

  const cancel = useCallback(
    (conversationId: string, messageId: string, proposalId: string) => {
      dispatch({
        type: "confirmationEvent",
        conversationId,
        key: confirmationKey(messageId, proposalId),
        event: { type: "cancel" },
      });
    },
    [dispatch],
  );

  const openConfirmation = useCallback(
    (
      conversationId: string,
      proposalId: string,
      override?: Readonly<{ changes: readonly string[] }>,
    ) => {
      const proposal = findProposal(proposalId);

      if (proposal === undefined) return;
      dispatch({
        type: "confirmationOpened",
        conversationId,
        proposal,
        changes: override?.changes,
      });
    },
    [dispatch],
  );

  return {
    state,
    conversation: currentConversation(state),
    busy: state.working !== null,
    send,
    confirm,
    cancel,
    openConfirmation,
    newChat: useCallback(() => dispatch({ type: "newChat" }), [dispatch]),
    openChat: useCallback(
      (id: string) => dispatch({ type: "openChat", id }),
      [dispatch],
    ),
    changeFocus: useCallback(
      (focus: ChatFocus) => dispatch({ type: "focusChanged", focus }),
      [dispatch],
    ),
    showToast,
  };
}
