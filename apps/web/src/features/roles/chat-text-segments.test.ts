import { describe, expect, it } from "vitest";

import { splitChatText } from "./chat-text-segments";

describe("splitChatText", () => {
  it("reads a citation as a link beside the text around it", () => {
    expect(
      splitChatText(
        "Spend management for finance teams. [ramp.com](https://ramp.com/mid-market/) Done.",
      ),
    ).toEqual([
      { kind: "text", text: "Spend management for finance teams. " },
      { href: "https://ramp.com/mid-market/", kind: "link", label: "ramp.com" },
      { kind: "text", text: " Done." },
    ]);
  });

  it("removes the provider's tracking parameter and keeps the others", () => {
    expect(splitChatText("[a](https://ramp.com/x?utm_source=openai)")).toEqual([
      { href: "https://ramp.com/x", kind: "link", label: "a" },
    ]);
    expect(
      splitChatText(
        "[a](https://ramp.com/x?ref=1&utm_source=openai&utm_medium=cpc)",
      ),
    ).toEqual([
      {
        href: "https://ramp.com/x?ref=1&utm_medium=cpc",
        kind: "link",
        label: "a",
      },
    ]);
    // Another source's value is the page's own and stays.
    expect(
      splitChatText("[a](https://ramp.com/x?utm_source=newsletter)"),
    ).toEqual([
      {
        href: "https://ramp.com/x?utm_source=newsletter",
        kind: "link",
        label: "a",
      },
    ]);
  });

  it("drops the parentheses that wrap a citation and leaves none behind", () => {
    const segments = splitChatText(
      "Likely competitors. ([ramp.com](https://ramp.com/mid-market/?utm_source=openai))",
    );
    expect(segments).toEqual([
      { kind: "text", text: "Likely competitors. " },
      {
        href: "https://ramp.com/mid-market/",
        kind: "link",
        label: "ramp.com",
      },
    ]);
    expect(
      splitChatText("([a](https://a.com/x)) Location is judged later."),
    ).toEqual([
      { href: "https://a.com/x", kind: "link", label: "a" },
      { kind: "text", text: " Location is judged later." },
    ]);
  });

  it("keeps a parenthesis that is not the citation's own wrapper", () => {
    expect(splitChatText("(see [a](https://a.com/x)) now")).toEqual([
      { kind: "text", text: "(see " },
      { href: "https://a.com/x", kind: "link", label: "a" },
      { kind: "text", text: ") now" },
    ]);
    expect(splitChatText("[a](https://a.com/x))")).toEqual([
      { href: "https://a.com/x", kind: "link", label: "a" },
      { kind: "text", text: ")" },
    ]);
  });

  it("reads each of several citations", () => {
    expect(
      splitChatText("One ([a](https://a.com/)) and two ([b](https://b.com/))."),
    ).toEqual([
      { kind: "text", text: "One " },
      { href: "https://a.com/", kind: "link", label: "a" },
      { kind: "text", text: " and two " },
      { href: "https://b.com/", kind: "link", label: "b" },
      { kind: "text", text: "." },
    ]);
  });

  it("keeps an address that holds balanced parentheses whole", () => {
    expect(
      splitChatText("[w](https://en.wikipedia.org/wiki/Ramp_(company))"),
    ).toEqual([
      {
        href: "https://en.wikipedia.org/wiki/Ramp_(company)",
        kind: "link",
        label: "w",
      },
    ]);
  });

  it.each([
    "[x](javascript:alert(1))",
    "[x](JavaScript:alert(1))",
    "[x](data:text/html,<b>hi</b>)",
    "[x](ftp://a.com/file)",
    "[x](mailto:a@b.com)",
    "[x](//a.com/path)",
    "[x](/relative/path)",
    "[x](https://user:pass@a.com/x)",
    "[x](https://)",
  ])("leaves %s as the text it is", (text) => {
    expect(splitChatText(text)).toEqual([{ kind: "text", text }]);
  });

  it("returns text with no citation unchanged", () => {
    const text =
      "Plain answer (with a note) and [a bracket] and https://a.com bare.";
    expect(splitChatText(text)).toEqual([{ kind: "text", text }]);
    expect(splitChatText("")).toEqual([]);
  });
});
