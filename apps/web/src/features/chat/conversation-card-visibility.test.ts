import { describe, expect, it } from "vitest";

import type { ChatPart } from "@/features/chat/chat-part-contract";
import type { ConversationBlock } from "@/features/chat/conversation-blocks";
import { turnCards } from "@/features/chat/conversation-card-visibility";
import type { SearchProposalStanding } from "@/features/chat/search-proposal-standing";

let counter = 0;

function tool(
  kind: string,
  state: Record<string, unknown>,
  key = `tool-${String((counter += 1))}`,
): ConversationBlock {
  const part = {
    call: { kind, state, toolCallId: key },
    type: "tool",
  } as unknown as ChatPart;
  return { key, part };
}

const ok = (kind: string, data: Record<string, unknown> = {}, key?: string) =>
  tool(kind, { data, status: "ok" }, key);

const text = (key: string): ConversationBlock => ({
  key,
  part: { component: { kind: "text", paragraphs: ["Done."] }, type: "display" },
});

function brief(
  items: Record<string, unknown>,
  key?: string,
  versionNumber = 1,
) {
  return ok("sourcing_brief", { brief: { items }, versionNumber }, key);
}

const open = { status: "open" };
const nyc = { answer: { places: ["New York City"] }, status: "answered" };

function proposal(proposalId: string, key: string) {
  return tool(
    "sourcing_search_proposal",
    { data: { roleId: "role" }, proposalId, status: "proposed" },
    key,
  );
}

function run(
  turns: readonly Readonly<{
    blocks: readonly ConversationBlock[];
    status?: string;
  }>[],
  standings: ReadonlyMap<string, SearchProposalStanding> = new Map(),
) {
  const cards = turnCards(
    turns.map((turn, index) => ({
      blocks: turn.blocks,
      status: turn.status ?? "succeeded",
      turnId: `turn-${String(index)}`,
    })),
    standings,
  );
  return turns.map((_, index) => {
    const entry = cards.get(`turn-${String(index)}`)!;
    return {
      checked: entry.checked.map((block) => block.key),
      shown: entry.shown.map((shown) => shown.block.key),
      updated: entry.shown.map((shown) => shown.briefUpdatedItems),
      replaced: entry.shown.map((shown) => shown.replaced),
      workingStep: entry.workingStep,
    };
  });
}

describe("which tool results the chat draws", () => {
  it("keeps the agent's steps out of a sourcing turn and draws the card the Member acts on", () => {
    const [turn] = run([
      {
        blocks: [
          ok("conversation_title", {}, "title"),
          ok("member_identity", {}, "who"),
          ok("role_detail", {}, "role"),
          ok("role_brief", {}, "brain"),
          ok("company_lookup_results", {}, "lookup"),
          ok("sourcing_question", {}, "card"),
          text("words"),
        ],
      },
    ]);
    expect(turn!.shown).toEqual(["card", "words"]);
    expect(turn!.checked).toEqual(["title", "who", "role", "brain", "lookup"]);
  });

  it("draws a Role or Role Brain read once on a turn that only answers the Member", () => {
    const [turn] = run([
      {
        blocks: [
          ok("role_brief", {}, "first"),
          ok("role_brief", {}, "second"),
          text("words"),
        ],
      },
    ]);
    expect(turn!.shown).toEqual(["second", "words"]);
    expect(turn!.checked).toEqual(["first"]);
  });

  it("draws the brief once a turn, and again only when its items change, marking what changed", () => {
    const turns = run([
      {
        blocks: [
          brief({ location: open }, "read-1"),
          brief({ location: nyc }, "save-1"),
          ok("sourcing_question", {}, "card"),
        ],
      },
      {
        blocks: [
          brief({ location: nyc }, "read-2"),
          proposal("p1", "proposal"),
        ],
      },
      {
        blocks: [
          brief({ location: nyc, seniority: nyc }, "save-3"),
          proposal("p2", "proposal-2"),
        ],
      },
    ]);
    expect(turns[0]!.shown).toEqual(["save-1", "card"]);
    expect(turns[0]!.checked).toEqual(["read-1"]);
    expect(turns[0]!.updated[0]).toEqual([]);
    expect(turns[1]!.shown).toEqual(["proposal"]);
    expect(turns[1]!.checked).toEqual(["read-2"]);
    expect(turns[2]!.shown).toEqual(["save-3", "proposal-2"]);
    expect(turns[2]!.updated[0]).toEqual(["seniority"]);
  });

  it("draws no brief while the turn runs, nor one nothing was saved to on a sourcing turn", () => {
    const turns = run([
      {
        blocks: [brief({ location: open }, "unsaved", 0)],
        status: "running",
      },
      {
        blocks: [
          brief({ location: open }, "unsaved-2", 0),
          ok("sourcing_question", {}, "card"),
        ],
      },
    ]);
    expect(turns[0]!.shown).toEqual([]);
    expect(turns[0]!.workingStep).toBeNull();
    expect(turns[1]!.shown).toEqual(["card"]);
    expect(turns[1]!.checked).toEqual(["unsaved-2"]);
  });

  it("draws an unchanged brief on a turn where the Member asked to see it", () => {
    const turns = run([
      {
        blocks: [brief({ location: nyc }, "save"), proposal("p1", "proposal")],
      },
      { blocks: [brief({ location: nyc }, "asked"), text("words")] },
    ]);
    expect(turns[1]!.shown).toEqual(["asked", "words"]);
  });

  it("keeps a refused, unavailable or conflicting call out of the transcript", () => {
    const [turn] = run([
      {
        blocks: [
          tool(
            "sourcing_brief",
            { code: "invalid_input", reason: "x", status: "refused" },
            "refused",
          ),
          tool(
            "company_lookup_results",
            { retryable: true, status: "unavailable" },
            "unavailable",
          ),
          ok("sourcing_question", {}, "card"),
        ],
      },
    ]);
    expect(turn!.shown).toEqual(["card"]);
    expect(turn!.checked).toEqual(["refused", "unavailable"]);
  });

  it("marks a search proposal a newer one replaced", () => {
    const turns = run(
      [
        { blocks: [proposal("p1", "old")] },
        { blocks: [proposal("p2", "new")] },
      ],
      new Map([
        ["p1", { previousPromptText: null, replaced: true }],
        ["p2", { previousPromptText: "x", replaced: false }],
      ]),
    );
    expect(turns[0]!.replaced).toEqual([true]);
    expect(turns[1]!.replaced).toEqual([false]);
  });

  it("names the step a running turn is on and draws no card for it", () => {
    const [turn] = run([
      {
        blocks: [
          ok("role_brief", {}, "brain"),
          tool("company_lookup_results", { status: "running" }, "lookup"),
        ],
        status: "running",
      },
    ]);
    expect(turn!.shown).toEqual([]);
    expect(turn!.workingStep).toBe("companies");
  });

  it("draws a running action card as it loads and names no step once the turn settles", () => {
    const turns = run([
      {
        blocks: [tool("sourcing_search_proposal", { status: "running" }, "p")],
        status: "running",
      },
      { blocks: [ok("role_brief", {}, "brain")] },
    ]);
    expect(turns[0]!.shown).toEqual(["p"]);
    expect(turns[0]!.workingStep).toBe("search");
    expect(turns[1]!.workingStep).toBeNull();
  });
});
