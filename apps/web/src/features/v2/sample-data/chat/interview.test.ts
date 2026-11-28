// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { v2ChatProposals } from "@/features/v2/sample-data/chat";

import {
  interviewProposals,
  interviewSample,
  interviewTurns,
  interviewWaitingSample,
} from "./interview";

describe("the interview sample data", () => {
  it("routes every example and the plain-language questions to its turn", () => {
    for (const turn of interviewTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
    expect(matchV2ChatTurn("When are the interviews?")?.id).toBe(
      "interview.upcoming",
    );
    expect(matchV2ChatTurn("when is lena's interview")?.id).toBe(
      "interview.upcoming",
    );
    expect(matchV2ChatTurn("Is Aiko's interview booked?")?.id).toBe(
      "interview.aiko",
    );
  });

  it("shows the booked and the waiting interview in one answer", () => {
    const upcoming = interviewTurns.find(
      ({ id }) => id === "interview.upcoming",
    );

    expect(upcoming?.reply.parts).toEqual([
      { kind: "interview", data: interviewSample },
      { kind: "interview", data: interviewWaitingSample },
    ]);
  });

  it("has a registered proposal for every reminder a card can open", () => {
    const registered = new Set(v2ChatProposals.map(({ id }) => id));
    const opened = interviewTurns
      .flatMap(({ reply }) => reply.parts)
      .flatMap(({ data }) =>
        typeof data === "object" &&
        data !== null &&
        "reminderProposalId" in data &&
        typeof data.reminderProposalId === "string"
          ? [data.reminderProposalId]
          : [],
      );

    expect(opened.length).toBeGreaterThan(0);
    for (const id of opened) expect(registered.has(id), id).toBe(true);
    for (const proposal of interviewProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
      expect(proposal.outcomes[0].status).toBe("done");
    }
  });
});
