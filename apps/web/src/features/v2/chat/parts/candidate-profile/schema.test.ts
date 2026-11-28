// @vitest-environment node

import { describe, expect, it } from "vitest";

import { candidateProfileSamples } from "@/features/v2/sample-data/chat/candidate-profile";

import { candidateProfileSchema } from "./schema";

const { approved, awaiting, partlyMet, secondLook } = candidateProfileSamples;
const proposalIds = {
  approveProposalId: "candidate-profile.approve-tom",
  rejectProposalId: "candidate-profile.reject-tom",
} as const;

function accepts(value: unknown) {
  return candidateProfileSchema.safeParse(value).success;
}

describe("candidateProfileSchema", () => {
  it.each([
    ["awaiting review", awaiting],
    ["already approved", approved],
    ["partly met", partlyMet],
    ["second look", secondLook],
  ])("accepts the %s sample", (_state, sample) => {
    expect(accepts(sample)).toBe(true);
  });

  it("rejects a must-have with both a quote and a note, or neither", () => {
    const [first, ...rest] = awaiting.mustHaves;

    expect(
      accepts({ ...awaiting, mustHaves: [{ ...first, note: "Why" }, ...rest] }),
    ).toBe(false);
    expect(
      accepts({
        ...awaiting,
        mustHaves: [{ label: "Strong TypeScript", status: "unclear" }],
      }),
    ).toBe(false);
  });

  it("rejects a met must-have that has a note instead of a quote", () => {
    expect(
      accepts({
        ...awaiting,
        mustHaves: [{ label: "Strong TypeScript", status: "met", note: "No" }],
      }),
    ).toBe(false);
  });

  it("rejects a repeated contact channel", () => {
    expect(
      accepts({
        ...awaiting,
        contacts: [
          { channel: "email", status: "pending" },
          { channel: "email", status: "verified" },
        ],
      }),
    ).toBe(false);
  });

  it("rejects a link that is not an https LinkedIn address", () => {
    expect(
      accepts({
        ...awaiting,
        linkedinUrl: "http://www.linkedin.com/in/provena-sample-tom-okafor",
      }),
    ).toBe(false);
    expect(
      accepts({
        ...awaiting,
        linkedinUrl: "https://example.com/in/provena-sample-tom-okafor",
      }),
    ).toBe(false);
    expect(accepts({ ...awaiting, linkedinUrl: undefined })).toBe(true);
  });

  it("rejects contact details for an opted-out candidate", () => {
    const optedOut = {
      ...approved,
      decision: { state: "decided", stage: "optedOut" },
    };

    expect(accepts(optedOut)).toBe(false);
    expect(accepts({ ...optedOut, contacts: [] })).toBe(true);
  });

  it("rejects a proposal id that is not this kind's, and an unknown stage", () => {
    expect(
      accepts({
        ...awaiting,
        decision: {
          state: "awaiting",
          ...proposalIds,
          approveProposalId: "confirmation.approve-strong",
        },
      }),
    ).toBe(false);
    expect(
      accepts({
        ...approved,
        decision: { state: "decided", stage: "hired" },
      }),
    ).toBe(false);
  });

  it("rejects an empty or oversized must-have list", () => {
    expect(accepts({ ...awaiting, mustHaves: [] })).toBe(false);
    expect(
      accepts({
        ...awaiting,
        mustHaves: Array.from({ length: 7 }, (_, index) => ({
          label: `Must-have ${index}`,
          status: "unclear",
          note: "Not on the profile",
        })),
      }),
    ).toBe(false);
  });
});
