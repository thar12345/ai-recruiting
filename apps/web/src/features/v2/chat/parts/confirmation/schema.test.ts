// @vitest-environment node

import { describe, expect, it } from "vitest";

import { confirmationSchema } from "./schema";

const valid = {
  proposalId: "confirmation.approve-tom-aiko",
  title: "Approve Tom Okafor and Aiko Tanaka",
  changes: ["Approve Tom Okafor"],
};

describe("confirmationSchema", () => {
  it("accepts the four contract fields", () => {
    expect(confirmationSchema.safeParse(valid).success).toBe(true);
    expect(
      confirmationSchema.safeParse({ ...valid, quote: "Wrong background" })
        .success,
    ).toBe(true);
  });

  it("accepts the id form of every kind's proposals", () => {
    for (const proposalId of [
      "reply-draft.held-priya",
      "sourcing-settings.approvals-16",
      "contact-details.enrich-oliver",
    ]) {
      expect(
        confirmationSchema.safeParse({ ...valid, proposalId }).success,
        proposalId,
      ).toBe(true);
    }
  });

  it("rejects an empty list of changes, a blank change and a missing title", () => {
    expect(
      confirmationSchema.safeParse({ ...valid, changes: [] }).success,
    ).toBe(false);
    expect(
      confirmationSchema.safeParse({ ...valid, changes: ["  "] }).success,
    ).toBe(false);
    expect(
      confirmationSchema.safeParse({ ...valid, title: undefined }).success,
    ).toBe(false);
    expect(confirmationSchema.safeParse({ ...valid, title: " " }).success).toBe(
      false,
    );
  });

  it("rejects a blank quote", () => {
    expect(confirmationSchema.safeParse({ ...valid, quote: "" }).success).toBe(
      false,
    );
  });

  it("rejects a proposal id that is not <slug>.<name>", () => {
    for (const proposalId of [
      "",
      "approve",
      "Confirmation.Approve",
      "confirmation.",
      ".approve",
      "confirmation.approve tom",
      "confirmation.approve.tom",
    ]) {
      expect(
        confirmationSchema.safeParse({ ...valid, proposalId }).success,
        proposalId,
      ).toBe(false);
    }
  });
});
