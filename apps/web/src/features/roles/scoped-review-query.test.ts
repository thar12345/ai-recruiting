import { describe, expect, it } from "vitest";
import {
  candidateReviewHref,
  parseCandidateReviewQuery,
  parseScopedId,
} from "./scoped-review-query";

describe("parseScopedId", () => {
  it("distinguishes an absent id from a valid id", () => {
    expect(parseScopedId(undefined)).toEqual({ kind: "absent" });
    expect(parseScopedId("8A9C5A20-62E8-4B65-8DDB-646A271A2A83")).toEqual({
      kind: "valid",
      value: "8a9c5a20-62e8-4b65-8ddb-646a271a2a83",
    });
  });
  it("rejects malformed and duplicate query values", () => {
    expect(parseScopedId("not-an-id")).toEqual({ kind: "invalid" });
    expect(
      parseScopedId([
        "8a9c5a20-62e8-4b65-8ddb-646a271a2a83",
        "8a9c5a20-62e8-4b65-8ddb-646a271a2a83",
      ]),
    ).toEqual({ kind: "invalid" });
  });
});

describe("candidate review query", () => {
  const run = "8a9c5a20-62e8-4b65-8ddb-646a271a2a83";
  const candidate = "11111111-1111-4111-8111-111111111111";
  it("defaults old links to pending and builds a canonical scoped URL", () => {
    expect(parseCandidateReviewQuery({ run, candidate })).toEqual({
      runId: run,
      pass: "pending",
      candidateId: candidate,
      afterResultId: null,
    });
    expect(
      candidateReviewHref("role", {
        runId: run,
        pass: "skipped",
        candidateId: null,
        afterResultId: candidate,
      }),
    ).toBe(`/roles/role/review?run=${run}&pass=skipped&after=${candidate}`);
  });

  it.each([
    { run, pass: ["pending", "skipped"] },
    { run, pass: "pending", after: candidate },
    { run, pass: "invented" },
    { run, pass: "skipped", after: "invalid" },
  ])("refuses malformed, duplicate and incompatible context %#", (query) => {
    expect(parseCandidateReviewQuery(query)).toBeNull();
  });
});
