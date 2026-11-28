// @vitest-environment node

import { describe, expect, it } from "vitest";

import type { V2ChatAssistantMessage } from "@/features/v2/chat/parts/message";
import type { V2ScriptedTurn } from "@/features/v2/chat/parts/script";
import { resolveV2ChatPart } from "@/features/v2/chat/parts/validate";
import {
  v2ChatFallbackReply,
  v2ChatScriptedTurns,
} from "@/features/v2/sample-data/chat";

import messages from "../../../../../messages/en.json";
import { defaultChatFocus } from "./chat-focus";
import { matchV2ChatTurn } from "./chat-matcher";

const reply: V2ChatAssistantMessage = {
  checked: [],
  text: "",
  parts: [],
  openIn: [],
  followUps: [],
};

function turn(
  id: string,
  details: Partial<Pick<V2ScriptedTurn, "examples" | "focus" | "patterns">>,
): V2ScriptedTurn {
  return {
    id,
    examples: [`example ${id}`],
    patterns: [],
    reply,
    ...details,
  };
}

describe("matchV2ChatTurn on a small script", () => {
  const exact = turn("a.exact", {
    examples: ["Tell me about the team"],
    patterns: [],
  });
  const broad = turn("b.broad", { patterns: [/team/iu] });
  const narrow = turn("c.narrow", { patterns: [/the team/iu] });
  const northwind = turn("d.northwind", {
    patterns: [/team/iu],
    focus: { company: "northwind", role: "ae" },
  });
  const turns = [broad, narrow, northwind, exact];

  it("answers an example exactly, ahead of any pattern", () => {
    expect(matchV2ChatTurn("tell me about the TEAM?!", undefined, turns)).toBe(
      exact,
    );
  });

  it("collapses spaces and ignores trailing punctuation when comparing", () => {
    expect(
      matchV2ChatTurn("  Tell   me about the team . ", undefined, turns),
    ).toBe(exact);
  });

  it("falls to the first matching pattern in index order", () => {
    expect(matchV2ChatTurn("who is on the team", undefined, turns)).toBe(broad);
  });

  it("puts a turn focused on the current focus first", () => {
    expect(matchV2ChatTurn("who is on the team", defaultChatFocus, turns)).toBe(
      broad,
    );
    expect(
      matchV2ChatTurn(
        "who is on the team",
        { companyId: "northwind", roleId: "ae" },
        turns,
      ),
    ).toBe(northwind);
  });

  it("returns null for no match or an empty prompt", () => {
    expect(matchV2ChatTurn("hello", undefined, turns)).toBeNull();
    expect(matchV2ChatTurn("  ?? ", undefined, turns)).toBeNull();
  });

  it("is deterministic", () => {
    const results = Array.from({ length: 3 }, () =>
      matchV2ChatTurn("who is on the team", defaultChatFocus, turns),
    );

    expect(new Set(results).size).toBe(1);
  });
});

describe("matchV2ChatTurn on the scripted turns", () => {
  it("routes every example of every turn to its own turn", () => {
    for (const scripted of v2ChatScriptedTurns) {
      for (const example of scripted.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(scripted.id);
        expect(matchV2ChatTurn(example, defaultChatFocus)?.id, example).toBe(
          scripted.id,
        );
      }
    }
  });

  it("routes every fallback example to a turn", () => {
    const asks = v2ChatFallbackReply.parts.flatMap((part) => {
      const resolved = resolveV2ChatPart(part);

      return resolved.status === "ok" && "items" in resolved.data
        ? resolved.data.items.flatMap((item) =>
            "ask" in item && item.ask !== undefined ? [item.ask] : [],
          )
        : [];
    });

    expect(asks.length).toBeGreaterThan(0);
    for (const ask of asks) expect(matchV2ChatTurn(ask), ask).not.toBeNull();
  });

  it("routes the six empty-state suggestions to a turn", () => {
    for (const text of Object.values(
      messages.V2.Chat.screen.empty.suggestions,
    )) {
      expect(matchV2ChatTurn(text), text).not.toBeNull();
    }
  });

  it("answers an unknown prompt with the fallback", () => {
    expect(matchV2ChatTurn("hello there")).toBeNull();
  });
});
