import { describe, expect, it } from "vitest";

import {
  candidateDecisionContextSchema,
  candidateDecisionDwellMaximumMs,
} from "../src/index.js";

const valid = {
  schemaVersion: 1,
  band: "match",
  review: "all",
  tier: "all",
  score: "all",
  company: null,
  view: "table",
  page: 2,
  pageSize: 25,
  ordinalOnPage: 1,
  dwellMs: 5321,
} as const;

function parse(overrides: Record<string, unknown>) {
  return candidateDecisionContextSchema.safeParse({ ...valid, ...overrides });
}

describe("candidate decision context", () => {
  it("accepts the version 1 shape", () => {
    expect(candidateDecisionContextSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    ["an unknown dwell", { dwellMs: null }],
    ["the longest dwell", { dwellMs: candidateDecisionDwellMaximumMs }],
    ["a legacy run with every filter off", { band: "all" }],
    ["a legacy tier filter", { band: "all", tier: "not_fully_scored" }],
    ["the cards view", { view: "cards" }],
    ["the last row of a 100-row page", { pageSize: 100, ordinalOnPage: 100 }],
    ["a company that has no name", { company: "unknown" }],
    ["a company by name", { company: "name:Acme Robotics" }],
  ])("accepts %s", (_label, overrides) => {
    expect(parse(overrides).success).toBe(true);
  });

  it.each([
    ["a later schema version", { schemaVersion: 2 }],
    ["no schema version", { schemaVersion: undefined }],
    ["a band outside the vocabulary", { band: "hidden" }],
    ["a review filter outside the vocabulary", { review: "skipped" }],
    ["a tier outside the vocabulary", { tier: "4" }],
    ["a score outside the vocabulary", { score: "90_plus" }],
    ["a view outside the vocabulary", { view: "list" }],
    ["page zero", { page: 0 }],
    ["a fractional page", { page: 1.5 }],
    ["a page beyond the cap", { page: 100_001 }],
    ["a page size outside the vocabulary", { pageSize: 30 }],
    ["an ordinal of zero", { ordinalOnPage: 0 }],
    ["an ordinal beyond the page size", { pageSize: 25, ordinalOnPage: 26 }],
    ["a negative dwell", { dwellMs: -1 }],
    [
      "a dwell beyond one day",
      { dwellMs: candidateDecisionDwellMaximumMs + 1 },
    ],
    ["a fractional dwell", { dwellMs: 1.5 }],
    ["a missing dwell", { dwellMs: undefined }],
    ["a company without the name prefix", { company: "Acme" }],
    ["an empty company name", { company: "name:" }],
    ["a company name with edge spaces", { company: "name: Acme" }],
    ["a company name with a control character", { company: "name:Ac\nme" }],
    [
      "a company name beyond 300 characters",
      { company: `name:${"a".repeat(301)}` },
    ],
  ])("refuses %s", (_label, overrides) => {
    expect(parse(overrides).success).toBe(false);
  });

  it("refuses a key the version does not define", () => {
    expect(parse({ sort: "match_rank" }).success).toBe(false);
  });

  it("refuses anything that is not an object", () => {
    expect(candidateDecisionContextSchema.safeParse(null).success).toBe(false);
    expect(candidateDecisionContextSchema.safeParse("{}").success).toBe(false);
  });
});
