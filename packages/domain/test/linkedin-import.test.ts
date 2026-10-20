import { describe, expect, it } from "vitest";

import {
  linkedInImportMaximumUrls,
  parseLinkedInImportUrls,
} from "../src/index.js";

describe("LinkedIn import URL parsing", () => {
  it("canonicalizes the shapes a profile URL arrives in", () => {
    const parsed = parseLinkedInImportUrls(
      [
        "https://www.linkedin.com/in/Sophia-Armitano/",
        "linkedin.com/in/jane-doe?utm_source=share",
        "http://uk.linkedin.com/in/john-roe/details/experience",
      ].join("\n"),
    );
    expect(parsed.rejected).toEqual([]);
    expect(parsed.accepted.map((entry) => entry.canonical)).toEqual([
      "https://www.linkedin.com/in/sophia-armitano",
      "https://www.linkedin.com/in/jane-doe",
      "https://www.linkedin.com/in/john-roe",
    ]);
  });

  it("splits on newlines, commas, semicolons and spaces", () => {
    const parsed = parseLinkedInImportUrls(
      "linkedin.com/in/a1, linkedin.com/in/b2;linkedin.com/in/c3 linkedin.com/in/d4\r\nlinkedin.com/in/e5",
    );
    expect(parsed.accepted).toHaveLength(5);
    expect(parsed.rejected).toEqual([]);
  });

  it("collapses a repeated profile to its first occurrence and counts it", () => {
    const parsed = parseLinkedInImportUrls(
      "linkedin.com/in/same\nhttps://www.linkedin.com/in/SAME/\nlinkedin.com/in/other",
    );
    expect(parsed.accepted.map((entry) => entry.canonical)).toEqual([
      "https://www.linkedin.com/in/same",
      "https://www.linkedin.com/in/other",
    ]);
    expect(parsed.duplicateCount).toBe(1);
  });

  it("rejects what is not a profile URL with its line and guesses nothing", () => {
    const parsed = parseLinkedInImportUrls(
      "linkedin.com/in/good\njane-doe\nhttps://example.com/in/jane\nlinkedin.com/company/acme",
    );
    expect(parsed.accepted).toHaveLength(1);
    expect(parsed.rejected).toEqual([
      { line: 2, reason: "invalid_url" },
      { line: 3, reason: "invalid_url" },
      { line: 4, reason: "invalid_url" },
    ]);
  });

  it("rejects everything past the limit", () => {
    const text = Array.from(
      { length: linkedInImportMaximumUrls + 2 },
      (_, index) => `linkedin.com/in/person-${index}`,
    ).join("\n");
    const parsed = parseLinkedInImportUrls(text);
    expect(parsed.accepted).toHaveLength(linkedInImportMaximumUrls);
    expect(parsed.rejected).toEqual([
      { line: linkedInImportMaximumUrls + 1, reason: "over_limit" },
      { line: linkedInImportMaximumUrls + 2, reason: "over_limit" },
    ]);
  });

  it("returns nothing for blank input", () => {
    expect(parseLinkedInImportUrls("  \n\t ,, ")).toEqual({
      accepted: [],
      duplicateCount: 0,
      rejected: [],
    });
  });
});
