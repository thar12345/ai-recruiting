// @vitest-environment node

import { describe, expect, it } from "vitest";

import { sequenceParagraphs, sequenceTiming } from "./sequence-timing";

describe("sequenceTiming", () => {
  it("sends the first step first, whatever its delay", () => {
    expect(sequenceTiming(0, 0)).toEqual({ kind: "first" });
  });

  it("sends a later step after the step before it", () => {
    expect(sequenceTiming(1, 4)).toEqual({ kind: "after", days: 4, step: 1 });
    expect(sequenceTiming(2, 6)).toEqual({ kind: "after", days: 6, step: 2 });
  });
});

describe("sequenceParagraphs", () => {
  it("splits on blank lines and drops empty paragraphs", () => {
    expect(
      sequenceParagraphs("Hi,\n\n\nBody line\nsecond line\n\nBye"),
    ).toEqual(["Hi,", "Body line\nsecond line", "Bye"]);
  });
});
