import { describe, expect, it } from "vitest";

import { textContainsContactDetails } from "../src/index.js";

describe("textContainsContactDetails", () => {
  it.each([
    "Write to jane.doe@example.test for details",
    "Call +44 20 7946 0958 today",
    "Reach the team on (415) 555-0132",
    "See https://www.linkedin.com/in/someone for the profile",
    "See http://linkedin.com/in/someone",
  ])("flags %s", (text) => {
    expect(textContainsContactDetails(text)).toBe(true);
  });

  it.each([
    "Series B in 2024 with 5+ years of experience",
    "The team grew from 40 to 120 people",
    "Founded in 1998, revenue of 12,000,000",
    "See https://www.linkedin.com/company/example for the company page",
  ])("passes %s", (text) => {
    expect(textContainsContactDetails(text)).toBe(false);
  });
});
