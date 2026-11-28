// @vitest-environment node

import { describe, expect, it } from "vitest";

import { matchV2ChatTurn } from "@/features/v2/chat/screen/chat-matcher";
import { sampleCandidates } from "@/features/v2/sample-data/candidates";

import {
  contactDetailsPendingSample,
  contactDetailsProposals,
  contactDetailsSample,
  contactDetailsSuppressedSample,
  contactDetailsTurns,
} from "./contact-details";

function person(id: string) {
  const found = sampleCandidates.find((candidate) => candidate.id === id);

  if (found === undefined) throw new Error(id);
  return found;
}

describe("the contact details sample", () => {
  it("reads Ben, Oliver and Marcus from the Candidates sample", () => {
    expect(contactDetailsSample.name).toBe(person("c3").name);
    expect(contactDetailsPendingSample.name).toBe(person("c4").name);
    expect(contactDetailsSuppressedSample.name).toBe(person("c8").name);
    expect(contactDetailsSample.rows.map(({ status }) => status)).toEqual([
      "risky",
      "found",
      "verified",
      "notFound",
    ]);
    expect(
      contactDetailsPendingSample.rows.map(({ status }) => status),
    ).toEqual(["pending", "pending", "verified", "pending"]);
  });

  it("carries no value for the suppressed person", () => {
    expect(contactDetailsSuppressedSample.doNotContact).toBe(true);
    expect(JSON.stringify(contactDetailsSuppressedSample)).not.toMatch(
      /marcus\.hill|555|provena-sample/iu,
    );
  });

  it("opens only a proposal that exists", () => {
    const ids = contactDetailsProposals.map(({ id }) => id);

    expect(
      !contactDetailsPendingSample.doNotContact &&
        contactDetailsPendingSample.enrichProposalId,
    ).toBe("contact-details.enrich-oliver");
    expect(ids).toContain("contact-details.enrich-oliver");
    for (const proposal of contactDetailsProposals) {
      expect(proposal.confirmation.proposalId).toBe(proposal.id);
    }
  });

  it("routes every example to its own turn through the matcher", () => {
    for (const turn of contactDetailsTurns) {
      for (const example of turn.examples) {
        expect(matchV2ChatTurn(example)?.id, example).toBe(turn.id);
      }
    }
  });

  it("matches wording about a named person and no one else", () => {
    expect(matchV2ChatTurn("Contact info for Ben Carter")?.id).toBe(
      "contact-details.ben",
    );
    expect(matchV2ChatTurn("What is Oliver's email address?")?.id).toBe(
      "contact-details.oliver",
    );
    expect(matchV2ChatTurn("Marcus Hill phone number")?.id).toBe(
      "contact-details.marcus",
    );
    expect(matchV2ChatTurn("How do I reach Priya?")?.id).toBe(
      "contact-details.priya",
    );
    expect(matchV2ChatTurn("What contact details do we have?")).toBeNull();
  });

  it("switches the pickers to the person's role", () => {
    const marcus = contactDetailsTurns.find(
      ({ id }) => id === "contact-details.marcus",
    );

    expect(marcus?.focus).toEqual({ company: "northwind", role: "ae" });
  });
});
