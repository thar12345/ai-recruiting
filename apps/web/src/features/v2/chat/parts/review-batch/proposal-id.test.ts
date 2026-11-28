// @vitest-environment node

import { describe, expect, it } from "vitest";

import { reviewBatchProposalId } from "./proposal-id";

describe("reviewBatchProposalId", () => {
  it("names the decision, the role and the candidates in the given order", () => {
    expect(reviewBatchProposalId("fe", "approve", ["tom", "aiko"])).toBe(
      "review-batch.approve-fe-tom-aiko",
    );
    expect(reviewBatchProposalId("fe", "reject", ["grace"])).toBe(
      "review-batch.reject-fe-grace",
    );
  });

  it("gives the same set the same id and a different set a different one", () => {
    const ids = ["tom", "aiko", "rahul"];
    const picked = (selected: ReadonlySet<string>) =>
      reviewBatchProposalId(
        "fe",
        "approve",
        ids.filter((id) => selected.has(id)),
      );

    expect(picked(new Set(["rahul", "tom"]))).toBe(
      picked(new Set(["tom", "rahul"])),
    );
    expect(picked(new Set(["tom", "rahul"]))).not.toBe(
      picked(new Set(["tom", "aiko"])),
    );
  });

  it("holds only letters and hyphens after the kind, as the chat's ids do", () => {
    expect(reviewBatchProposalId("fe", "approve", ["tom", "aiko"])).toMatch(
      /^[a-z-]+\.[a-z-]+$/u,
    );
  });
});
