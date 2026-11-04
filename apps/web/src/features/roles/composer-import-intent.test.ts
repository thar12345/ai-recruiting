// @vitest-environment node

import { describe, expect, it } from "vitest";

import { composerImportIntent } from "./composer-import-intent";

const profile = (slug: string) => `https://www.linkedin.com/in/${slug}`;

describe("composerImportIntent", () => {
  it.each([
    ["one URL", profile("jane-doe"), 1],
    ["a bare address", "linkedin.com/in/jane-doe", 1],
    ["a tracking suffix", `${profile("jane-doe")}/?trk=public`, 1],
    [
      "URLs on separate lines",
      [profile("a"), profile("b"), profile("c")].join("\n"),
      3,
    ],
    [
      "URLs split by commas, semicolons and spaces",
      `${profile("a")}, ${profile("b")}; ${profile("c")} ${profile("d")}`,
      4,
    ],
    ["a repeated URL counted once", `${profile("a")}\n${profile("A")}/`, 1],
    ["surrounding blank lines", `\n\n${profile("a")}\n\n`, 1],
  ])("reads %s as an import", (_name, draft, count) => {
    expect(composerImportIntent(draft)).toEqual({ count, kind: "import" });
  });

  it.each([
    ["an empty draft", ""],
    ["whitespace", " \n "],
    ["a plain question", "Who is this person?"],
    ["a URL with a question", `Who is ${profile("jane-doe")}?`],
    ["a URL beside a word", `${profile("jane-doe")} please`],
    ["a URL on one line and words on the next", `${profile("a")}\nfind more`],
    ["a company page", "https://www.linkedin.com/company/acme"],
    ["another site", "https://example.com/in/jane-doe"],
    ["a good URL beside a malformed one", `${profile("a")}\nnot-a-url`],
  ])("reads %s as no import", (_name, draft) => {
    expect(composerImportIntent(draft)).toEqual({ kind: "none" });
  });

  it("reads exactly the maximum as an import", () => {
    const draft = Array.from({ length: 50 }, (_, index) =>
      profile(`person-${index}`),
    ).join("\n");
    expect(composerImportIntent(draft)).toEqual({ count: 50, kind: "import" });
  });

  it("names the first line past the maximum", () => {
    const draft = Array.from({ length: 52 }, (_, index) =>
      profile(`person-${index}`),
    ).join("\n");
    expect(composerImportIntent(draft)).toEqual({
      kind: "over_limit",
      line: 51,
      max: 50,
    });
  });

  it("does not let an over-limit paste hide a malformed token", () => {
    const draft = [
      ...Array.from({ length: 51 }, (_, index) => profile(`person-${index}`)),
      "words",
    ].join("\n");
    expect(composerImportIntent(draft)).toEqual({ kind: "none" });
  });
});
