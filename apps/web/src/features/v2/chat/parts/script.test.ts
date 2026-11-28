// @vitest-environment node

import { describe, expect, it } from "vitest";

import { normaliseV2ChatPrompt } from "./script";

describe("normaliseV2ChatPrompt", () => {
  it("lowercases, trims and collapses whitespace", () => {
    expect(normaliseV2ChatPrompt("  Who's   waiting\n for review  ")).toBe(
      "who's waiting for review",
    );
  });

  it("strips trailing question marks, full stops and exclamation marks", () => {
    expect(normaliseV2ChatPrompt("How is this role doing?!")).toBe(
      "how is this role doing",
    );
    expect(normaliseV2ChatPrompt("Pause sourcing ... ")).toBe("pause sourcing");
  });

  it("keeps punctuation inside the prompt", () => {
    expect(normaliseV2ChatPrompt("Reject Grace, wrong background")).toBe(
      "reject grace, wrong background",
    );
  });
});
