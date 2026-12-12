// @vitest-environment node

import { describe, expect, it } from "vitest";

import { chatReducer, initialChatState } from "./chat-engine";
import { defaultChatFocus } from "./chat-focus";
import { historyConversations } from "./chat-history";

function titles(query?: string) {
  const first = [
    { type: "sent", text: "First question", token: 1 },
    { type: "answered", token: 1 },
    { type: "newChat" },
    { type: "sent", text: "Second question", token: 2 },
    { type: "answered", token: 2 },
    { type: "newChat" },
  ] as const;
  const state = first.reduce(chatReducer, initialChatState(defaultChatFocus));

  return historyConversations(state.conversations, query).map(
    ({ title }) => title,
  );
}

describe("historyConversations", () => {
  it("lists this session's chats newest first, then the samples, and not an empty chat", () => {
    expect(titles()).toEqual([
      "Second question",
      "First question",
      "What needs me today",
      "Northwind outreach template",
      "Talent signals this week",
    ]);
  });

  it("filters titles by a case-insensitive substring after trimming", () => {
    expect(titles("  NORTH ")).toEqual(["Northwind outreach template"]);
    expect(titles("question")).toEqual(["Second question", "First question"]);
  });

  it("returns nothing for a search that matches nothing", () => {
    expect(titles("zzz")).toEqual([]);
  });
});
