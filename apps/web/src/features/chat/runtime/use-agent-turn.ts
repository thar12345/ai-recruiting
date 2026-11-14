"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { LiveTurn } from "./live-turn";
import {
  postTurn,
  type TurnBody,
  type TurnClientResult,
  type TurnRefusalCode,
} from "./turn-client";

/** The refusals the composer explains; the rest are redirects or a refresh. */
export type ComposerNoticeCode =
  | Exclude<TurnRefusalCode, "actor_forbidden" | "replayed" | "unauthenticated">
  | "stop_failed";

export type SendTurnRequest = Readonly<{
  conversationId: string | null;
  focus: TurnBody["focus"];
  message: string | null;
  retryOfTurnId: string | null;
}>;

export type SendTurnCallbacks = Readonly<{
  /**
   * The request ended without a turn starting: it was refused, nothing answered
   * or it was cut off first. The caller gives the Member's words back.
   */
  onNotStarted?: () => void;
}>;

export type StopOutcome = "failed" | "settled" | "stopped";

export type AgentTurnDependencies = Readonly<{
  fetch: typeof fetch;
  markViewed: (conversationId: string) => Promise<void>;
  navigate: Readonly<{
    moveTo: (path: string) => void;
    push: (path: string) => void;
    refresh: () => void;
  }>;
  newKey: () => string;
  pathname: string;
  stop: (turnId: string) => Promise<StopOutcome>;
}>;

/** The words just sent, shown before the stream has answered. */
export type OutgoingTurn = Readonly<{
  conversationId: string | null;
  message: string;
}>;

/** What one conversation, or the new chat on the home, shows of its turn. */
export type ConversationTurnState = Readonly<{
  live: LiveTurn | null;
  notice: ComposerNoticeCode | null;
  /** Set while the request is sent and nothing has come back yet. */
  outgoing: OutgoingTurn | null;
  /** The request is sent and nothing has come back yet. */
  pending: boolean;
}>;

export type AgentTurnController = Readonly<{
  clearNotice: (conversationId: string | null) => void;
  /** Drops the live view once the saved turn has replaced it. */
  dismiss: (turnId: string) => void;
  forConversation: (conversationId: string | null) => ConversationTurnState;
  send: (
    request: SendTurnRequest,
    callbacks?: SendTurnCallbacks,
  ) => Promise<void>;
  stop: (conversationId: string, turnId: string) => Promise<void>;
}>;

type Attempt = Readonly<{ key: string; signature: string }>;

const idle: ConversationTurnState = Object.freeze({
  live: null,
  notice: null,
  outgoing: null,
  pending: false,
});

/** The new chat on the home has no conversation yet. */
const newChat = "new";
const keyOf = (conversationId: string | null) => conversationId ?? newChat;

/**
 * Runs turns from this tab and keeps each one's live view under its own
 * conversation, so a turn in one chat neither blocks nor is stopped by another.
 * The server still limits how many run at once. The same request after an
 * unanswered one reuses its key, so a message that did reach the server is
 * answered with its first turn instead of being sent twice; once a turn has
 * started, the key is spent.
 */
export function useAgentTurn(
  dependencies: AgentTurnDependencies,
): AgentTurnController {
  const [states, setStates] = useState<
    Readonly<Record<string, ConversationTurnState>>
  >({});
  // The latest dependencies and path, read by the callbacks that outlive a render.
  const latest = useRef(dependencies);
  const running = useRef(new Set<string>());
  const aborts = useRef(new Map<string, AbortController>());
  const attempts = useRef(new Map<string, Attempt>());
  const turnKeys = useRef(new Map<string, string>());

  useEffect(() => {
    latest.current = dependencies;
  });
  useEffect(() => {
    const controllers = aborts.current;
    return () => {
      // Leaving the chat drops the live views; the server finishes the turns.
      for (const controller of controllers.values()) controller.abort();
    };
  }, []);

  const patch = useCallback(
    (key: string, change: Partial<ConversationTurnState>) => {
      setStates((current) => ({
        ...current,
        [key]: { ...(current[key] ?? idle), ...change },
      }));
    },
    [],
  );

  const finish = useCallback(
    async (turn: LiveTurn | null, key: string) => {
      const { markViewed, navigate, pathname } = latest.current;
      if (turn === null || turn.status === "running") {
        // The stream ended before the turn did: the saved turn is the truth.
        patch(key, { live: null });
        navigate.refresh();
        return;
      }
      if (pathname === `/chat/${turn.conversationId}`) {
        await markViewed(turn.conversationId).catch(() => undefined);
      }
      navigate.refresh();
    },
    [patch],
  );

  const send = useCallback(
    async (request: SendTurnRequest, callbacks: SendTurnCallbacks = {}) => {
      let key = keyOf(request.conversationId);
      if (running.current.has(key)) {
        callbacks.onNotStarted?.();
        return;
      }
      running.current.add(key);
      patch(key, {
        notice: null,
        outgoing:
          request.message === null
            ? null
            : {
                conversationId: request.conversationId,
                message: request.message,
              },
        pending: true,
      });
      const signature = JSON.stringify(request);
      const attempt = attempts.current.get(key);
      const idempotencyKey =
        attempt?.signature === signature
          ? attempt.key
          : latest.current.newKey();
      attempts.current.set(key, { key: idempotencyKey, signature });
      const controller = new AbortController();
      aborts.current.set(key, controller);
      let started = false;

      let result: TurnClientResult;
      try {
        result = await postTurn({
          body: {
            conversationId: request.conversationId,
            focus: request.focus,
            idempotencyKey,
            message: request.message,
            retryOfTurnId: request.retryOfTurnId,
          },
          fetch: latest.current.fetch,
          onTurn: (turn) => {
            if (!started) {
              started = true;
              // The server has the request now, so its key is spent: sending
              // the same words again, even after Stop, is a new message.
              attempts.current.delete(key);
              turnKeys.current.set(turn.turnId, turn.conversationId);
              if (request.conversationId === null) {
                // The new chat now has its own address and its own state.
                const from = key;
                const to = turn.conversationId;
                running.current.delete(from);
                running.current.add(to);
                const own = aborts.current.get(from);
                aborts.current.delete(from);
                if (own !== undefined) aborts.current.set(to, own);
                key = to;
                setStates((current) => {
                  const next = { ...current, [to]: current[to] ?? idle };
                  delete next[from];
                  return next;
                });
                latest.current.navigate.moveTo(`/chat/${to}`);
              }
            }
            patch(key, {
              live: { ...turn, memberText: request.message },
              outgoing: null,
              pending: false,
            });
          },
          signal: controller.signal,
        });
      } finally {
        running.current.delete(key);
        aborts.current.delete(key);
        patch(key, { outgoing: null, pending: false });
      }

      const { navigate } = latest.current;
      switch (result.kind) {
        case "aborted":
          if (!started) callbacks.onNotStarted?.();
          return;
        case "unavailable":
          patch(key, { notice: "unavailable" });
          callbacks.onNotStarted?.();
          return;
        case "finished":
          attempts.current.delete(key);
          if (!started && result.turn === null) callbacks.onNotStarted?.();
          await finish(result.turn, key);
          return;
        case "refused":
          if (result.code === "unavailable") {
            patch(key, { notice: "unavailable" });
            callbacks.onNotStarted?.();
            return;
          }
          attempts.current.delete(key);
          if (result.code === "replayed") {
            // The first request did start a turn; the page shows it.
            if (
              request.conversationId === null &&
              result.conversationId !== null
            )
              navigate.moveTo(`/chat/${result.conversationId}`);
            navigate.refresh();
            return;
          }
          callbacks.onNotStarted?.();
          if (result.code === "unauthenticated") navigate.push("/login");
          else if (result.code === "actor_forbidden")
            navigate.push("/not-authorized");
          else patch(key, { notice: result.code });
      }
    },
    [finish, patch],
  );

  const stop = useCallback(
    async (conversationId: string, turnId: string) => {
      const key = keyOf(conversationId);
      let outcome: StopOutcome;
      try {
        outcome = await latest.current.stop(turnId);
      } catch {
        outcome = "failed";
      }
      if (outcome === "failed") {
        patch(key, { notice: "stop_failed" });
        return;
      }
      if (outcome === "stopped") {
        // Only the stream that belongs to this turn is cut; another chat's is not.
        if (turnKeys.current.get(turnId) === conversationId)
          aborts.current.get(key)?.abort();
        setStates((current) => {
          const state = current[key];
          return state?.live?.turnId === turnId
            ? {
                ...current,
                [key]: {
                  ...state,
                  live: { ...state.live, status: "cancelled" },
                },
              }
            : current;
        });
      }
      latest.current.navigate.refresh();
    },
    [patch],
  );

  const dismiss = useCallback((turnId: string) => {
    setStates((current) => {
      const entry = Object.entries(current).find(
        ([, state]) => state.live?.turnId === turnId,
      );
      if (entry === undefined) return current;
      return { ...current, [entry[0]]: { ...entry[1], live: null } };
    });
    turnKeys.current.delete(turnId);
  }, []);

  const clearNotice = useCallback((conversationId: string | null) => {
    const key = keyOf(conversationId);
    setStates((current) =>
      current[key]?.notice == null
        ? current
        : { ...current, [key]: { ...current[key], notice: null } },
    );
  }, []);

  const forConversation = useCallback(
    (conversationId: string | null) => states[keyOf(conversationId)] ?? idle,
    [states],
  );

  return { clearNotice, dismiss, forConversation, send, stop };
}
