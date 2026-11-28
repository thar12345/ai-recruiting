// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";

import { sampleCandidates } from "../candidates";
import { sampleSourcingByRole } from "../sourcing";
import {
  candidateProfileProposals,
  candidateProfileSample,
  candidateProfileSamples,
  candidateProfileTurns,
} from "./candidate-profile";

const turnId = (prompt: string) => matchV2ChatTurn(prompt)?.id;

describe("the candidate profile sample data", () => {
  it("keeps the foundation's turn id, example and sample", () => {
    expect(candidateProfileTurns.map(({ id }) => id)).toContain(
      "candidate-profile.tom",
    );
    expect(turnId("Tell me about Tom Okafor")).toBe("candidate-profile.tom");
    expect(candidateProfileSample).toBe(candidateProfileSamples.awaiting);
  });

  it("quotes the sourcing evidence verbatim and explains every reading it has none for", () => {
    for (const profile of Object.values(candidateProfileSamples)) {
      const result = sampleSourcingByRole.fe.queue.find(
        ({ name }) => name === profile.name,
      );

      expect(result, profile.name).toBeDefined();
      expect(profile.mustHaves.map(({ label }) => label)).toEqual(
        result?.checks.map(({ mustHave }) => mustHave),
      );
      profile.mustHaves.forEach((item, index) => {
        const check = result?.checks[index];

        expect(item.status).toBe(check?.reading);
        if (check?.evidence === null) {
          expect(item.quote).toBeUndefined();
          expect(item.note).toEqual(expect.any(String));
        } else {
          expect(item.quote).toBe(check?.evidence);
        }
      });
      expect(profile.verdict).toBe(result?.verdict);
      expect(profile.linkedinUrl).toBe(result?.linkedinUrl);
    }
  });

  it("reads Aiko's stage and contact statuses from her candidate record", () => {
    const record = sampleCandidates.find(({ name }) => name === "Aiko Tanaka");
    const { decision, contacts } = candidateProfileSamples.approved;

    expect(decision).toMatchObject({ state: "decided", stage: record?.stage });
    for (const { channel, status } of contacts) {
      expect(status).toBe(record?.contacts[channel].status);
    }
  });

  it("has a proposal for every id a card can open, and each proposal names itself", () => {
    const ids = new Set(candidateProfileProposals.map(({ id }) => id));
    const opened = Object.values(candidateProfileSamples).flatMap(
      ({ decision }) =>
        decision.state === "awaiting"
          ? [decision.approveProposalId, decision.rejectProposalId]
          : [],
    );

    expect(opened).toHaveLength(6);
    for (const id of opened) expect(ids.has(id), id).toBe(true);
    for (const proposal of candidateProfileProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
  });

  it("routes every example to its own turn through the matcher", () => {
    for (const turn of candidateProfileTurns) {
      for (const example of turn.examples) {
        expect(turnId(example), example).toBe(turn.id);
      }
    }
  });

  it("routes natural phrasings, and leaves approving, rejecting and comparing to their kinds", () => {
    expect(turnId("show me the profile of Rahul")).toBe(
      "candidate-profile.rahul",
    );
    expect(turnId("Grace Liu second look")).toBe("candidate-profile.grace");
    expect(turnId("Approve Tom and Aiko")).toBe(
      "confirmation.approve-tom-aiko",
    );
    expect(turnId("Reject Grace because of her profile")).toBe(
      "confirmation.reject-grace",
    );
    expect(turnId("Compare Tom and Aiko")).toBe(
      "candidate-comparison.tom-aiko",
    );
  });

  it("offers only follow-ups that reach a scripted turn", () => {
    for (const { reply } of candidateProfileTurns) {
      expect(reply.followUps.length).toBeGreaterThan(0);
      for (const prompt of reply.followUps) {
        expect(matchV2ChatTurn(prompt), prompt).not.toBeNull();
      }
    }
  });

  it("switches the pickers to the Founding Engineer role at String", () => {
    for (const { focus } of candidateProfileTurns) {
      expect(focus).toEqual({ company: "string", role: "fe" });
    }
  });
});
