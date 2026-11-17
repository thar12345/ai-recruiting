import { describe, expect, it } from "vitest";

import type {
  AnyChatToolCall,
  ChatPart,
} from "@/features/chat/chat-part-contract";
import {
  chatFixtureIds,
  sourcingSearchProposalFixture,
  sourcingSearchProposalLegacyFixture,
  sourcingSearchProposalRevisedFixture,
} from "@/features/chat/chat-fixtures";

import { searchProposalStandings } from "./search-proposal-standing";

const guid = (n: number) =>
  `00000000-0000-4000-8000-0000000${String(n).padStart(5, "0")}`;

function proposal(
  data: typeof sourcingSearchProposalFixture,
  proposalId: string,
  roleId: string = data.roleId,
): ChatPart {
  const call: AnyChatToolCall = {
    kind: "sourcing_search_proposal",
    state: {
      data: { ...data, proposalId, roleId },
      proposalId,
      status: "proposed",
    },
    toolCallId: `call-${proposalId}`,
  };
  return { call, type: "tool" };
}

const turn = (...parts: ChatPart[]) => ({
  blocks: parts.map((part) => ({ part })),
});

describe("searchProposalStandings", () => {
  it("replaces nothing when there is one proposal", () => {
    const standings = searchProposalStandings([
      turn(proposal(sourcingSearchProposalFixture, guid(1))),
    ]);
    expect(standings.get(guid(1))).toEqual({
      previousPromptText: null,
      replaced: false,
    });
  });

  it("replaces an earlier proposal for the Role, and tells the newer one what it said", () => {
    const standings = searchProposalStandings([
      turn(proposal(sourcingSearchProposalFixture, guid(1))),
      turn(proposal(sourcingSearchProposalRevisedFixture, guid(2))),
    ]);
    expect(standings.get(guid(1))).toEqual({
      previousPromptText: null,
      replaced: true,
    });
    expect(standings.get(guid(2))).toEqual({
      previousPromptText: sourcingSearchProposalFixture.prompt.promptText,
      replaced: false,
    });
  });

  it("chains three proposals: only the last stands", () => {
    const standings = searchProposalStandings([
      turn(
        proposal(sourcingSearchProposalFixture, guid(1)),
        proposal(sourcingSearchProposalRevisedFixture, guid(2)),
      ),
      turn(proposal(sourcingSearchProposalFixture, guid(3))),
    ]);
    expect([1, 2, 3].map((n) => standings.get(guid(n))?.replaced)).toEqual([
      true,
      true,
      false,
    ]);
    expect(standings.get(guid(3))?.previousPromptText).toBe(
      sourcingSearchProposalRevisedFixture.prompt.promptText,
    );
  });

  it("keeps each Role's proposals apart", () => {
    const standings = searchProposalStandings([
      turn(
        proposal(sourcingSearchProposalFixture, guid(1)),
        proposal(sourcingSearchProposalFixture, guid(2), chatFixtureIds.roleA2),
      ),
    ]);
    expect(standings.get(guid(1))?.replaced).toBe(false);
    expect(standings.get(guid(2))?.replaced).toBe(false);
  });

  it("reads a proposal stored without a prompt as one with nothing to compare", () => {
    const legacy = {
      kind: "sourcing_search_proposal",
      state: {
        data: { ...sourcingSearchProposalLegacyFixture, proposalId: guid(1) },
        proposalId: guid(1),
        status: "proposed",
      },
      toolCallId: "call-legacy",
    } satisfies AnyChatToolCall;
    const standings = searchProposalStandings([
      turn({ call: legacy, type: "tool" }),
      turn(proposal(sourcingSearchProposalFixture, guid(2))),
    ]);
    expect(standings.get(guid(1))?.replaced).toBe(true);
    expect(standings.get(guid(2))?.previousPromptText).toBeNull();
  });

  it("ignores a refused, running or unrelated call, which proposes nothing", () => {
    const refused: ChatPart = {
      call: {
        kind: "sourcing_search_proposal",
        state: {
          code: "state_conflict",
          reason: "brief_not_ready",
          status: "refused",
        },
        toolCallId: "call-refused",
      },
      type: "tool",
    };
    const running: ChatPart = {
      call: {
        kind: "sourcing_search_proposal",
        state: { status: "running" },
        toolCallId: "call-running",
      },
      type: "tool",
    };
    const standings = searchProposalStandings([
      turn(proposal(sourcingSearchProposalFixture, guid(1))),
      turn(refused, running, { type: "unsupported" }),
    ]);
    expect(standings.get(guid(1))?.replaced).toBe(false);
    expect(standings.size).toBe(1);
  });

  it("counts a proposal that appears twice once", () => {
    const standings = searchProposalStandings([
      turn(proposal(sourcingSearchProposalFixture, guid(1))),
      turn(proposal(sourcingSearchProposalFixture, guid(1))),
    ]);
    expect(standings.get(guid(1))?.replaced).toBe(false);
  });
});
