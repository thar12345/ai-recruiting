import type { V2ChatAssistantMessage } from "@/features/v2/chat/parts/message";
import type {
  V2ConfirmationState,
  V2ProposalOutcome,
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";
import {
  v2ChatFallbackReply,
  v2ChatScriptedTurns,
} from "@/features/v2/sample-data/chat";
import {
  v2ChatSampleConversations,
  type V2ChatSampleConversation,
} from "@/features/v2/sample-data/chat/conversations";

import { applyTurnFocus, type ChatFocus } from "./chat-focus";
import { matchV2ChatTurn } from "./chat-matcher";

const maxTitleLength = 60;

export type ChatMessage =
  | Readonly<{ kind: "user"; id: string; text: string }>
  | Readonly<{
      kind: "assistant";
      id: string;
      reply: V2ChatAssistantMessage;
      /** The pickers when the answer landed, so its links never change. */
      focus: ChatFocus;
    }>;

export type ConfirmationEntry = Readonly<{
  state: V2ConfirmationState;
  /** How many times it has run, which picks the next scripted outcome. */
  attempts: number;
}>;

export type ChatConversation = Readonly<{
  id: string;
  /** Empty until a session chat gets its first question. */
  title: string;
  source: "sample" | "session";
  /** The label a sample chat is listed under, and none for a session chat. */
  at: V2ChatSampleConversation["at"] | null;
  focus: ChatFocus;
  messages: readonly ChatMessage[];
  /** Keyed `${messageId}:${proposalId}`. A card nobody touched has no entry. */
  confirmations: Readonly<Record<string, ConfirmationEntry>>;
}>;

export type ChatWorking = Readonly<{
  conversationId: string;
  /** Makes an answer that arrives after a New chat or an open chat stale. */
  token: number;
  userMessageId: string;
  turn: V2ScriptedTurn | null;
}>;

export type ChatState = Readonly<{
  conversations: readonly ChatConversation[];
  currentId: string;
  focus: ChatFocus;
  working: ChatWorking | null;
  nextId: number;
}>;

export type ChatConfirmationEvent =
  | Readonly<{ type: "confirm" }>
  | Readonly<{ type: "cancel" }>
  | Readonly<{ type: "settle"; outcome: V2ProposalOutcome }>;

const pending: V2ConfirmationState = { status: "pending" };

/**
 * The confirmation state machine: pending to running to done or failed, a
 * failed one runs again on "Try again", and a pending or failed one can be
 * cancelled. Everything else is a no-op that returns the same state, so a
 * double click runs once.
 */
export function reduceConfirmation(
  state: V2ConfirmationState,
  event: ChatConfirmationEvent,
): V2ConfirmationState {
  switch (event.type) {
    case "confirm":
      return state.status === "pending" || state.status === "failed"
        ? { status: "running" }
        : state;
    case "cancel":
      return state.status === "pending" || state.status === "failed"
        ? { status: "cancelled" }
        : state;
    case "settle":
      if (state.status !== "running") return state;
      return event.outcome.status === "done"
        ? {
            status: "done",
            summary: event.outcome.summary,
            ...(event.outcome.openIn === undefined
              ? {}
              : { openIn: event.outcome.openIn }),
          }
        : { status: "failed", reason: event.outcome.reason };
  }
}

/** Attempt n uses `outcomes[min(n, outcomes.length - 1)]`. */
export function outcomeForAttempt(
  proposal: V2ScriptedProposal,
  attempt: number,
): V2ProposalOutcome {
  return proposal.outcomes[
    Math.min(attempt, proposal.outcomes.length - 1)
  ] as V2ProposalOutcome;
}

export function confirmationKey(messageId: string, proposalId: string): string {
  return `${messageId}:${proposalId}`;
}

export function confirmationEntry(
  state: ChatState,
  conversationId: string,
  key: string,
): ConfirmationEntry {
  return (
    state.conversations.find(({ id }) => id === conversationId)?.confirmations[
      key
    ] ?? { state: pending, attempts: 0 }
  );
}

export type ChatAction =
  | Readonly<{ type: "sent"; text: string; token: number }>
  | Readonly<{ type: "answered"; token: number }>
  | Readonly<{ type: "newChat" }>
  | Readonly<{ type: "openChat"; id: string }>
  | Readonly<{ type: "focusChanged"; focus: ChatFocus }>
  | Readonly<{
      type: "confirmationOpened";
      conversationId: string;
      proposal: V2ScriptedProposal;
      changes?: readonly string[] | undefined;
    }>
  | Readonly<{
      type: "confirmationEvent";
      conversationId: string;
      key: string;
      event: ChatConfirmationEvent;
    }>;

function sessionConversation(
  state: Pick<ChatState, "nextId">,
  focus: ChatFocus,
): ChatConversation {
  return {
    id: `session-${state.nextId}`,
    title: "",
    source: "session",
    at: null,
    focus,
    messages: [],
    confirmations: {},
  };
}

function sampleConversation(
  sample: V2ChatSampleConversation,
): ChatConversation {
  const focus = {
    companyId: sample.focus.company,
    roleId: sample.focus.role,
  } as const;

  return {
    id: sample.id,
    title: sample.title,
    source: "sample",
    at: sample.at,
    focus,
    confirmations: {},
    messages: sample.messages.map((message, index): ChatMessage => {
      const id = `${sample.id}.m${index}`;

      if (message.role === "user") {
        return { kind: "user", id, text: message.text };
      }

      const turn = v2ChatScriptedTurns.find(
        ({ id: turnId }) => turnId === message.turnId,
      );

      return {
        kind: "assistant",
        id,
        reply: turn?.reply ?? v2ChatFallbackReply,
        focus,
      };
    }),
  };
}

/** The sample history, and an empty session chat on the given focus. */
export function initialChatState(
  focus: ChatFocus,
  samples: readonly V2ChatSampleConversation[] = v2ChatSampleConversations,
): ChatState {
  const first = sessionConversation({ nextId: 0 }, focus);

  return {
    conversations: [...samples.map(sampleConversation), first],
    currentId: first.id,
    focus,
    working: null,
    nextId: 1,
  };
}

export function currentConversation(state: ChatState): ChatConversation {
  return (
    state.conversations.find(({ id }) => id === state.currentId) ??
    (state.conversations[0] as ChatConversation)
  );
}

function updateConversation(
  state: ChatState,
  id: string,
  update: (conversation: ChatConversation) => ChatConversation,
): readonly ChatConversation[] {
  return state.conversations.map((conversation) =>
    conversation.id === id ? update(conversation) : conversation,
  );
}

function dropEmptySessions(
  conversations: readonly ChatConversation[],
  keepId: string,
): readonly ChatConversation[] {
  return conversations.filter(
    ({ id, messages, source }) =>
      id === keepId || source === "sample" || messages.length > 0,
  );
}

/** Stops waiting for an answer and removes the question it will never get. */
function cancelWorking(state: ChatState): ChatState {
  const { working } = state;

  if (working === null) return state;

  return {
    ...state,
    working: null,
    conversations: updateConversation(
      state,
      working.conversationId,
      (conversation) => ({
        ...conversation,
        messages: conversation.messages.filter(
          ({ id }) => id !== working.userMessageId,
        ),
      }),
    ),
  };
}

function titleOf(text: string): string {
  return text.length <= maxTitleLength
    ? text
    : `${text.slice(0, maxTitleLength - 1).trimEnd()}…`;
}

function appendAssistant(
  state: ChatState,
  conversationId: string,
  reply: V2ChatAssistantMessage,
  focus: ChatFocus,
): ChatState {
  const id = `m${state.nextId}`;

  return {
    ...state,
    nextId: state.nextId + 1,
    conversations: updateConversation(
      state,
      conversationId,
      (conversation) => ({
        ...conversation,
        messages: [
          ...conversation.messages,
          { kind: "assistant", id, reply, focus },
        ],
      }),
    ),
  };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "sent": {
      const text = action.text.trim();

      if (text === "" || state.working !== null) return state;

      const userMessageId = `m${state.nextId}`;
      const conversation = currentConversation(state);

      return {
        ...state,
        nextId: state.nextId + 1,
        conversations: updateConversation(
          state,
          conversation.id,
          (existing) => ({
            ...existing,
            title: existing.title === "" ? titleOf(text) : existing.title,
            messages: [
              ...existing.messages,
              { kind: "user", id: userMessageId, text },
            ],
          }),
        ),
        working: {
          conversationId: conversation.id,
          token: action.token,
          userMessageId,
          turn: matchV2ChatTurn(text, state.focus),
        },
      };
    }
    case "answered": {
      const { working } = state;

      if (working === null || working.token !== action.token) return state;

      const focus = applyTurnFocus(state.focus, working.turn?.focus);
      const landed = appendAssistant(
        { ...state, working: null },
        working.conversationId,
        working.turn?.reply ?? v2ChatFallbackReply,
        focus,
      );

      return {
        ...landed,
        focus,
        conversations: updateConversation(
          landed,
          working.conversationId,
          (conversation) => ({
            ...conversation,
            focus,
          }),
        ),
      };
    }
    case "newChat": {
      const cancelled = cancelWorking(state);
      const current = currentConversation(cancelled);

      if (current.source === "session" && current.messages.length === 0) {
        return {
          ...cancelled,
          conversations: updateConversation(
            cancelled,
            current.id,
            (conversation) => ({
              ...conversation,
              focus: cancelled.focus,
            }),
          ),
        };
      }

      const created = sessionConversation(cancelled, cancelled.focus);

      return {
        ...cancelled,
        nextId: cancelled.nextId + 1,
        currentId: created.id,
        conversations: [
          ...dropEmptySessions(cancelled.conversations, created.id),
          created,
        ],
      };
    }
    case "openChat": {
      const target = state.conversations.find(({ id }) => id === action.id);

      if (target === undefined) return state;

      const cancelled = cancelWorking(state);

      return {
        ...cancelled,
        currentId: target.id,
        focus: target.focus,
        conversations: dropEmptySessions(cancelled.conversations, target.id),
      };
    }
    case "focusChanged":
      return {
        ...state,
        focus: action.focus,
        conversations: updateConversation(
          state,
          state.currentId,
          (conversation) => ({
            ...conversation,
            focus: action.focus,
          }),
        ),
      };
    case "confirmationOpened": {
      const conversation = state.conversations.find(
        ({ id }) => id === action.conversationId,
      );

      if (conversation === undefined) return state;

      const confirmation =
        action.changes === undefined
          ? action.proposal.confirmation
          : { ...action.proposal.confirmation, changes: action.changes };

      return appendAssistant(
        state,
        conversation.id,
        {
          checked: [],
          text: action.proposal.lead,
          parts: [{ kind: "confirmation", data: confirmation }],
          openIn: [],
          followUps: [],
        },
        conversation.id === state.currentId ? state.focus : conversation.focus,
      );
    }
    case "confirmationEvent": {
      const entry = confirmationEntry(state, action.conversationId, action.key);
      const next = reduceConfirmation(entry.state, action.event);

      if (next === entry.state) return state;

      return {
        ...state,
        conversations: updateConversation(
          state,
          action.conversationId,
          (conversation) => ({
            ...conversation,
            confirmations: {
              ...conversation.confirmations,
              [action.key]: {
                state: next,
                attempts: entry.attempts + (next.status === "running" ? 1 : 0),
              },
            },
          }),
        ),
      };
    }
  }
}
