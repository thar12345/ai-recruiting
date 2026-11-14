import { describe, expect, it } from "vitest";

import type {
  AgentConversationItem,
  AgentConversationPage,
  AgentTurnSummary,
} from "@provena/application";

import { memberIdentityFixture } from "./chat-fixtures";
import { textBlock } from "./conversation-blocks";
import { toConversationView } from "./conversation-view-model";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = new Date("2026-11-13T10:00:00Z");

function turn(
  n: number,
  overrides: Partial<AgentTurnSummary> = {},
): AgentTurnSummary {
  return {
    completedAt: at,
    errorCode: null,
    id: id(100 + n),
    retryOfTurnId: null,
    sequence: n,
    startedAt: at,
    status: "succeeded",
    stepCount: 1,
    toolCallCount: 0,
    ...overrides,
  };
}

function message(
  n: number,
  turnNumber: number,
  author: "assistant" | "member" | "system",
  text: string,
): AgentConversationItem {
  return {
    author,
    createdAt: at,
    display: null,
    id: id(200 + n),
    kind: "message",
    ordinal: n,
    status: "complete",
    stepIndex: null,
    text,
    turnId: id(100 + turnNumber),
  };
}

function tool(n: number, turnNumber: number): AgentConversationItem {
  return {
    checkedPersonIds: [],
    completedAt: at,
    id: id(300 + n),
    kind: "tool_call",
    ordinal: n,
    outcomeReason: null,
    personalData: "none",
    redactedAt: null,
    result: { data: memberIdentityFixture, replayed: false, status: "ok" },
    resultKind: "member_identity",
    startedAt: at,
    status: "ok",
    suppressedPersonIds: [],
    tier: "read",
    toolName: "whoami",
    toolVersion: 1,
    turnId: id(100 + turnNumber),
  };
}

function page(
  items: readonly AgentConversationItem[],
  turns: readonly AgentTurnSummary[],
  conversation: Partial<AgentConversationPage["conversation"]> = {},
): AgentConversationPage {
  return {
    conversation: {
      archivedAt: null,
      companyId: null,
      createdAt: at,
      focusSource: null,
      id: id(1),
      isOwner: true,
      lastActivityAt: at,
      lockVersion: "4",
      roleId: null,
      title: "Acme search",
      titleSource: "member",
      visibility: "private",
      ...conversation,
    },
    hasMore: false,
    items,
    turns,
  };
}

const noNames = { company: null, role: null };

describe("textBlock", () => {
  it("splits paragraphs on blank lines and drops empty ones", () => {
    expect(textBlock("k", "One.\n\n  Two.  \n \n\nThree.")).toEqual({
      key: "k",
      part: {
        component: { kind: "text", paragraphs: ["One.", "Two.", "Three."] },
        type: "display",
      },
    });
  });

  it("gives nothing for empty text", () => {
    expect(textBlock("k", "")).toBeNull();
    expect(textBlock("k", " \n\n ")).toBeNull();
  });
});

describe("toConversationView", () => {
  it("groups items by turn in ordinal order and keeps tool calls between the words", () => {
    const view = toConversationView(
      page(
        [
          message(1, 1, "member", "Who am I?"),
          message(2, 1, "assistant", ""),
          tool(3, 1),
          message(4, 1, "assistant", "You are signed in."),
          message(5, 2, "member", "And now?"),
          message(6, 2, "assistant", "Same."),
        ],
        [turn(2), turn(1)],
      ),
      noNames,
    );

    expect(view.turns.map((entry) => entry.memberText)).toEqual([
      "Who am I?",
      "And now?",
    ]);
    expect(
      view.turns[0]?.blocks.map((block) =>
        block.part.type === "tool"
          ? `tool:${block.part.call.kind}`
          : block.part.type === "display"
            ? "text"
            : block.part.type,
      ),
    ).toEqual(["tool:member_identity", "text"]);
    expect(view.latestTurn).toEqual({ id: id(102), status: "succeeded" });
  });

  it("never draws a system message", () => {
    const view = toConversationView(
      page(
        [message(1, 1, "member", "Hi"), message(2, 1, "system", "Hidden note")],
        [turn(1)],
      ),
      noNames,
    );
    expect(JSON.stringify(view)).not.toContain("Hidden note");
  });

  it("draws a tool call this build cannot read as unsupported", () => {
    const unreadable = {
      ...tool(3, 1),
      resultKind: "sourcing_run",
    } as AgentConversationItem;
    const view = toConversationView(
      page([message(1, 1, "member", "Hi"), unreadable], [turn(1)]),
      noNames,
    );
    expect(view.turns[0]?.blocks).toEqual([
      { key: `tool-${id(303)}`, part: { type: "unsupported" } },
    ]);
  });

  it("marks a turn a later turn retried, and leaves the retry without words of its own", () => {
    const failed = turn(1, { errorCode: "provider_timeout", status: "failed" });
    const retry = turn(2, { retryOfTurnId: failed.id });
    const view = toConversationView(
      page(
        [
          message(1, 1, "member", "Find designers"),
          message(2, 2, "assistant", "Found some."),
        ],
        [failed, retry],
      ),
      noNames,
    );
    expect(
      view.turns.map((entry) => [entry.retried, entry.memberText]),
    ).toEqual([
      [true, "Find designers"],
      [false, null],
    ]);
    expect(view.turns[0]).toMatchObject({
      errorCode: "provider_timeout",
      status: "failed",
    });
  });

  it("carries the header facts: title, focus names, ownership, archive and visibility", () => {
    const view = toConversationView(
      page([], [], {
        archivedAt: at,
        companyId: id(21),
        isOwner: false,
        roleId: id(31),
        visibility: "link",
      }),
      { company: "Northwind Synthetic", role: "Staff Engineer" },
    );
    expect(view).toMatchObject({
      archived: true,
      focus: {
        companyId: id(21),
        companyName: "Northwind Synthetic",
        roleId: id(31),
        roleName: "Staff Engineer",
      },
      isOwner: false,
      latestTurn: null,
      lockVersion: "4",
      title: "Acme search",
      visibility: "link",
    });
  });

  it("says when older items exist than the page holds", () => {
    expect(
      toConversationView({ ...page([], []), hasMore: true }, noNames).hasMore,
    ).toBe(true);
  });
});
