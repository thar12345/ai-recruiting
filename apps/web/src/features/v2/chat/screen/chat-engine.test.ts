// @vitest-environment node

import { describe, expect, it } from "vitest";

import type {
  V2ConfirmationState,
  V2ProposalOutcome,
  V2ScriptedProposal,
} from "@/features/v2/chat/parts/script";
import { v2ChatProposals } from "@/features/v2/sample-data/chat";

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
import { defaultChatFocus } from "./chat-focus";

function run(state: ChatState, ...actions: readonly ChatAction[]): ChatState {
  return actions.reduce(chatReducer, state);
}

function ask(state: ChatState, text: string, token = 1): ChatState {
  return run(state, { type: "sent", text, token }, { type: "answered", token });
}

const start = () => initialChatState(defaultChatFocus);
const done: V2ProposalOutcome = { status: "done", summary: "Done." };
const failed: V2ProposalOutcome = { status: "failed", reason: "Nope." };

describe("reduceConfirmation", () => {
  const pending: V2ConfirmationState = { status: "pending" };
  const running: V2ConfirmationState = { status: "running" };

  it("runs a pending confirmation and settles it", () => {
    expect(reduceConfirmation(pending, { type: "confirm" })).toEqual(running);
    expect(
      reduceConfirmation(running, { type: "settle", outcome: done }),
    ).toEqual({ status: "done", summary: "Done." });
    expect(
      reduceConfirmation(running, { type: "settle", outcome: failed }),
    ).toEqual({ status: "failed", reason: "Nope." });
  });

  it("keeps where a done outcome opens", () => {
    expect(
      reduceConfirmation(running, {
        type: "settle",
        outcome: { ...done, openIn: { screen: "clients" } },
      }),
    ).toEqual({
      status: "done",
      summary: "Done.",
      openIn: { screen: "clients" },
    });
  });

  it("runs a failed confirmation again and cancels a pending or failed one", () => {
    const failedState: V2ConfirmationState = { status: "failed", reason: "x" };

    expect(reduceConfirmation(failedState, { type: "confirm" })).toEqual(
      running,
    );
    expect(reduceConfirmation(pending, { type: "cancel" })).toEqual({
      status: "cancelled",
    });
    expect(reduceConfirmation(failedState, { type: "cancel" })).toEqual({
      status: "cancelled",
    });
  });

  it("does nothing for every other event", () => {
    const states: readonly V2ConfirmationState[] = [
      running,
      { status: "done", summary: "x" },
      { status: "cancelled" },
    ];

    for (const state of states) {
      expect(reduceConfirmation(state, { type: "confirm" })).toBe(state);
      expect(reduceConfirmation(state, { type: "cancel" })).toBe(state);
    }
    expect(reduceConfirmation(pending, { type: "settle", outcome: done })).toBe(
      pending,
    );
    expect(
      reduceConfirmation(
        { status: "done", summary: "x" },
        { type: "settle", outcome: failed },
      ),
    ).toEqual({ status: "done", summary: "x" });
  });
});

describe("outcomeForAttempt", () => {
  it("uses the outcome for the attempt and then the last one", () => {
    const proposal = v2ChatProposals.find(
      ({ id }) => id === "confirmation.approve-rahul-stale",
    ) as V2ScriptedProposal;

    expect(outcomeForAttempt(proposal, 0).status).toBe("failed");
    expect(outcomeForAttempt(proposal, 1).status).toBe("done");
    expect(outcomeForAttempt(proposal, 7).status).toBe("done");
  });
});

describe("the chat state", () => {
  it("starts on an empty session chat with the sample history", () => {
    const state = start();
    const current = currentConversation(state);

    expect(current.source).toBe("session");
    expect(current.messages).toEqual([]);
    expect(
      state.conversations.filter(({ source }) => source === "sample"),
    ).toHaveLength(3);
    expect(state.focus).toEqual(defaultChatFocus);
  });

  it("opens the sample chat's confirmation still pending", () => {
    const state = run(start(), { type: "openChat", id: "what-needs-me" });
    const card = currentConversation(state).messages.find(
      (message) =>
        message.kind === "assistant" &&
        message.reply.parts[0]?.kind === "confirmation",
    );

    expect(card).toBeDefined();
    expect(
      confirmationEntry(
        state,
        "what-needs-me",
        confirmationKey(card?.id ?? "", "confirmation.approve-tom-aiko"),
      ).state,
    ).toEqual({ status: "pending" });
  });

  it("answers a question with its turn, keeps working until then and titles the chat", () => {
    const sent = run(start(), {
      type: "sent",
      text: "  How is this role doing?  ",
      token: 1,
    });

    expect(sent.working?.turn?.id).toBe("metric-tiles.role-health");
    expect(currentConversation(sent).messages).toHaveLength(1);

    const answered = run(sent, { type: "answered", token: 1 });
    const conversation = currentConversation(answered);

    expect(answered.working).toBeNull();
    expect(conversation.title).toBe("How is this role doing?");
    expect(conversation.messages.map(({ kind }) => kind)).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("answers an unknown question with the fallback", () => {
    const state = ask(start(), "hello there");
    const message = currentConversation(state).messages[1];

    expect(message?.kind === "assistant" && message.reply.parts[0]?.kind).toBe(
      "result-list",
    );
  });

  it("ignores an empty question and one sent while working", () => {
    const empty = start();

    expect(run(empty, { type: "sent", text: "   ", token: 1 })).toBe(empty);

    const working = run(empty, { type: "sent", text: "hello", token: 1 });

    expect(run(working, { type: "sent", text: "again", token: 2 })).toBe(
      working,
    );
  });

  it("ignores an answer with a stale token", () => {
    const sent = run(start(), { type: "sent", text: "hello", token: 3 });

    expect(run(sent, { type: "answered", token: 2 })).toBe(sent);
  });

  it("switches the pickers to a turn's focus and snapshots it on the message", () => {
    const state = ask(
      start(),
      "Is the Northwind outreach template ready to go?",
    );
    const message = currentConversation(state).messages[1];

    expect(state.focus).toEqual({ companyId: "northwind", roleId: "ae" });
    expect(currentConversation(state).focus).toEqual(state.focus);
    expect(message?.kind === "assistant" && message.focus).toEqual(state.focus);

    const later = run(state, {
      type: "focusChanged",
      focus: defaultChatFocus,
    });

    expect(currentConversation(later).messages[1]).toEqual(message);
  });

  it("matches a pattern turn by the current focus", () => {
    const state = run(start(), {
      type: "focusChanged",
      focus: { companyId: "northwind", roleId: "ae" },
    });

    expect(
      run(state, { type: "sent", text: "outreach template", token: 1 }).working
        ?.turn?.id,
    ).toBe("confirmation.approve-template");
  });

  it("starts a New chat on the current focus and reuses an empty one", () => {
    const answered = ask(start(), "hello there");
    const fresh = run(
      answered,
      {
        type: "focusChanged",
        focus: { companyId: "lumen", roleId: "hod" },
      },
      { type: "newChat" },
    );

    expect(currentConversation(fresh).messages).toEqual([]);
    expect(currentConversation(fresh).focus).toEqual({
      companyId: "lumen",
      roleId: "hod",
    });
    expect(currentConversation(fresh).id).not.toBe(
      currentConversation(answered).id,
    );
    expect(run(fresh, { type: "newChat" }).conversations).toHaveLength(
      fresh.conversations.length,
    );
  });

  it("restores a chat's focus when it opens", () => {
    const state = run(start(), { type: "openChat", id: "northwind-template" });

    expect(state.focus).toEqual({ companyId: "northwind", roleId: "ae" });
    expect(state.currentId).toBe("northwind-template");
    expect(run(state, { type: "openChat", id: "missing" })).toBe(state);
  });

  it("drops the unanswered question when a chat is left while working", () => {
    const answered = ask(start(), "hello there");
    const id = currentConversation(answered).id;
    const working = run(answered, {
      type: "sent",
      text: "and again",
      token: 2,
    });
    const left = run(working, { type: "openChat", id: "talent-signals" });

    expect(left.working).toBeNull();
    expect(
      left.conversations.find((conversation) => conversation.id === id)
        ?.messages,
    ).toHaveLength(2);
    expect(run(left, { type: "answered", token: 2 })).toBe(left);
  });

  it("removes an empty session chat once another is open", () => {
    const left = run(start(), { type: "openChat", id: "talent-signals" });

    expect(left.conversations.every(({ source }) => source === "sample")).toBe(
      true,
    );
  });

  it("keeps the focus a picker change sets on the open chat", () => {
    const focus = { companyId: "lumen", roleId: "hod" } as const;
    const state = run(start(), { type: "focusChanged", focus });

    expect(state.focus).toEqual(focus);
    expect(currentConversation(state).focus).toEqual(focus);
  });
});

describe("confirmations in the chat state", () => {
  function withCard() {
    const state = ask(start(), "Approve Rahul Mehta");
    const conversation = currentConversation(state);
    const message = conversation.messages[1];
    const key = confirmationKey(
      message?.id ?? "",
      "confirmation.approve-rahul-stale",
    );

    return { state, conversationId: conversation.id, key };
  }

  function event(
    conversationId: string,
    key: string,
    type: "confirm" | "cancel",
  ): ChatAction {
    return { type: "confirmationEvent", conversationId, key, event: { type } };
  }

  it("counts an attempt only when a run starts, so a double confirm runs once", () => {
    const { state, conversationId, key } = withCard();
    const once = run(state, event(conversationId, key, "confirm"));
    const twice = run(once, event(conversationId, key, "confirm"));

    expect(twice).toBe(once);
    expect(confirmationEntry(twice, conversationId, key)).toEqual({
      state: { status: "running" },
      attempts: 1,
    });
  });

  it("fails the stale proposal first and succeeds on Try again", () => {
    const { state, conversationId, key } = withCard();
    const proposal = v2ChatProposals.find(
      ({ id }) => id === "confirmation.approve-rahul-stale",
    ) as V2ScriptedProposal;
    const settleAttempt = (current: ChatState): ChatAction => ({
      type: "confirmationEvent",
      conversationId,
      key,
      event: {
        type: "settle",
        outcome: outcomeForAttempt(
          proposal,
          confirmationEntry(current, conversationId, key).attempts - 1,
        ),
      },
    });
    const first = run(state, event(conversationId, key, "confirm"));
    const failedRun = run(first, settleAttempt(first));

    expect(confirmationEntry(failedRun, conversationId, key).state.status).toBe(
      "failed",
    );

    const second = run(failedRun, event(conversationId, key, "confirm"));
    const doneRun = run(second, settleAttempt(second));

    expect(confirmationEntry(doneRun, conversationId, key).state.status).toBe(
      "done",
    );
    expect(confirmationEntry(doneRun, conversationId, key).attempts).toBe(2);
  });

  it("cancels only a pending or failed card", () => {
    const { state, conversationId, key } = withCard();
    const cancelled = run(state, event(conversationId, key, "cancel"));

    expect(confirmationEntry(cancelled, conversationId, key).state).toEqual({
      status: "cancelled",
    });
    expect(run(cancelled, event(conversationId, key, "confirm"))).toBe(
      cancelled,
    );
  });

  it("keeps asking the same thing apart", () => {
    const first = withCard();
    const again = ask(first.state, "Approve Rahul Mehta", 2);
    const messages = currentConversation(again).messages;
    const secondKey = confirmationKey(
      messages[3]?.id ?? "",
      "confirmation.approve-rahul-stale",
    );
    const started = run(
      again,
      event(first.conversationId, first.key, "cancel"),
    );

    expect(secondKey).not.toBe(first.key);
    expect(
      confirmationEntry(started, first.conversationId, secondKey).state,
    ).toEqual({ status: "pending" });
  });

  it("appends a confirmation card with the proposal's lead and an override", () => {
    const { state, conversationId } = withCard();
    const proposal = v2ChatProposals.find(
      ({ id }) => id === "confirmation.approve-strong",
    ) as V2ScriptedProposal;
    const opened = run(state, {
      type: "confirmationOpened",
      conversationId,
      proposal,
      changes: ["Approve one person"],
    });
    const message = currentConversation(opened).messages.at(-1);

    expect(message?.kind).toBe("assistant");
    if (message?.kind !== "assistant") return;
    expect(message.reply.text).toBe(proposal.lead);
    expect(message.reply.parts).toEqual([
      {
        kind: "confirmation",
        data: { ...proposal.confirmation, changes: ["Approve one person"] },
      },
    ]);
  });
});
