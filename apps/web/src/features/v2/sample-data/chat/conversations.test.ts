// @vitest-environment node

import { describe, expect, it } from "vitest";

import { sampleRoles } from "@/features/v2/sample-data/shared";

import { v2ChatSampleConversations } from "./conversations";
import { v2ChatScriptedTurns } from "./index";

describe("the sample chat history", () => {
  it("has unique ids and titles", () => {
    const ids = v2ChatSampleConversations.map(({ id }) => id);
    const titles = v2ChatSampleConversations.map(({ title }) => title);

    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it("names only scripted turns", () => {
    const turnIds = new Set(v2ChatScriptedTurns.map(({ id }) => id));

    for (const conversation of v2ChatSampleConversations) {
      for (const message of conversation.messages) {
        if (message.role === "assistant") {
          expect(turnIds.has(message.turnId), message.turnId).toBe(true);
        }
      }
    }
  });

  it("alternates a question with its answer, starting with the question", () => {
    for (const { id, messages } of v2ChatSampleConversations) {
      messages.forEach((message, index) => {
        expect(message.role, `${id} ${index}`).toBe(
          index % 2 === 0 ? "user" : "assistant",
        );
      });
    }
  });

  it("focuses on a role of the company", () => {
    for (const { focus, id } of v2ChatSampleConversations) {
      const role = sampleRoles.find(({ id: roleId }) => roleId === focus.role);

      expect(role?.companyId, id).toBe(focus.company);
    }
  });

  it("gives each time a clock label", () => {
    for (const { at } of v2ChatSampleConversations) {
      expect(at.time).toMatch(/^\d{2}:\d{2}$/u);
    }
  });
});
