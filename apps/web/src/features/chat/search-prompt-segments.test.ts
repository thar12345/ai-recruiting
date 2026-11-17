import { describe, expect, it } from "vitest";

import { searchPromptSegments } from "./search-prompt-segments";

/** The range of the first `part` inside `text`, so no offset is counted by hand. */
function rangeOf<Source>(text: string, part: string, source: Source) {
  const start = text.indexOf(part);
  return { end: start + part.length, source, start };
}

describe("searchPromptSegments", () => {
  it("is one plain piece when nothing is marked", () => {
    expect(searchPromptSegments("Senior engineers.", [], [])).toEqual([
      { addition: null, changed: false, text: "Senior engineers." },
    ]);
  });

  it("cuts the text at every addition and says who wrote each", () => {
    const text = "Engineers in the US who own a service.";
    expect(
      searchPromptSegments(
        text,
        [
          rangeOf(text, "in the US", "role_brain" as const),
          rangeOf(text, "who own a service", "inferred" as const),
        ],
        [],
      ),
    ).toEqual([
      { addition: null, changed: false, text: "Engineers " },
      { addition: "role_brain", changed: false, text: "in the US" },
      { addition: null, changed: false, text: " " },
      { addition: "inferred", changed: false, text: "who own a service" },
      { addition: null, changed: false, text: "." },
    ]);
  });

  it("lays a change over an addition and splits where one begins inside the other", () => {
    const text = "Engineers at Stripe or Plaid.";
    const segments = searchPromptSegments(
      text,
      [rangeOf(text, "at Stripe or Plaid", "inferred" as const)],
      [rangeOf(text, "Plaid", null)],
    );
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(segments.filter((segment) => segment.changed)).toEqual([
      { addition: "inferred", changed: true, text: "Plaid" },
    ]);
    expect(
      segments.find((segment) => segment.text === "at Stripe or "),
    ).toEqual({
      addition: "inferred",
      changed: false,
      text: "at Stripe or ",
    });
  });

  it("clamps a range that runs past the text instead of trusting it", () => {
    expect(
      searchPromptSegments(
        "Short.",
        [{ end: 99, source: "inferred", start: 2 }],
        [{ end: 99, start: -4 }],
      ),
    ).toEqual([
      { addition: null, changed: true, text: "Sh" },
      { addition: "inferred", changed: true, text: "ort." },
    ]);
  });

  it("draws nothing for an empty prompt", () => {
    expect(searchPromptSegments("", [], [])).toEqual([]);
  });
});
