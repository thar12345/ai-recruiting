import { describe, expect, it } from "vitest";

import { searchPromptChanges } from "./search-prompt-changes";

/** The changed text of `next`, as the ranges cut it. */
function changed(previous: string, next: string): string[] {
  return searchPromptChanges(previous, next).map((range) =>
    next.slice(range.start, range.end),
  );
}

describe("searchPromptChanges", () => {
  it("marks nothing when the prompt did not change", () => {
    const text = "Senior engineers at payments companies.";
    expect(searchPromptChanges(text, text)).toEqual([]);
  });

  it("marks inserted words", () => {
    expect(
      changed(
        "Engineers at Stripe, Plaid or Ramp.",
        "Engineers at Stripe, Coinbase, Plaid or Ramp.",
      ),
    ).toEqual(["Coinbase"]);
  });

  it("joins neighbouring changed words across whitespace into one range", () => {
    expect(
      changed(
        "Engineers who built payment systems in Go, at banks.",
        "Engineers who built payment systems, ideally in Go, at banks.",
      ),
    ).toEqual(["ideally"]);
    expect(
      changed(
        "Engineers building payments platforms.",
        "Engineers building distributed payments systems.",
      ),
    ).toEqual(["distributed", "systems"]);
    expect(
      changed("Engineers in the US.", "Engineers in the US and Canada."),
    ).toEqual(["and Canada"]);
  });

  it("marks a replaced word and leaves the words around it", () => {
    expect(
      changed("Senior engineers at Stripe.", "Staff engineers at Stripe."),
    ).toEqual(["Staff"]);
  });

  it("does not mark deleted words, since there is nothing left to mark", () => {
    expect(
      changed(
        "Senior backend engineers at Stripe.",
        "Senior engineers at Stripe.",
      ),
    ).toEqual([]);
  });

  it("does not count punctuation or its spacing as a change", () => {
    expect(
      searchPromptChanges(
        "Engineers, who built payments; at Stripe.",
        "Engineers who built payments at Stripe",
      ),
    ).toEqual([]);
  });

  it("keeps a word with a dollar amount or an apostrophe whole", () => {
    expect(
      changed(
        "Startups that raised $100M or more.",
        "Startups that raised $250M or more.",
      ),
    ).toEqual(["250M"]);
    expect(
      changed(
        "Engineers who like startups.",
        "Engineers who don't like startups.",
      ),
    ).toEqual(["don't"]);
  });

  it("marks the whole prompt when nothing is shared", () => {
    expect(changed("alpha beta", "gamma delta")).toEqual(["gamma delta"]);
  });

  it("counts positions in UTF-16 code units, so a surrogate pair stays whole", () => {
    const next = "Engineers \u{1F600} at Stripe and Plaid.";
    const ranges = searchPromptChanges("Engineers \u{1F600} at Stripe.", next);
    const start = next.indexOf("and Plaid");
    expect(ranges).toEqual([{ end: start + "and Plaid".length, start }]);
    expect(start).toBe(23);
    for (const range of ranges) {
      expect(next.slice(range.start, range.end).isWellFormed()).toBe(true);
    }
    expect(
      changed("Engineers at Stripe.", "Engineers \u{1F600}\u{1F600} at Stripe"),
    ).toEqual([]);
  });

  it("reads words in other scripts", () => {
    expect(
      changed("Ingenieros en Madrid.", "Ingenieros en Madrid y Lisboa."),
    ).toEqual(["y Lisboa"]);
  });
});
