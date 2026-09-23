import { describe, expect, it } from "vitest";

import { validateSourcingJudgementOutput } from "../src/sourcing-judgement-validation.ts";

const profile = (ref: string) => ({
  assessments: [
    { criterion: 0, explanation: "Supported by work history", verdict: "met" },
  ],
  reason: "Evidence is present",
  ref,
});

describe("partial sourcing judgement validation", () => {
  it("retains peers and leaves missing or duplicated refs unresolved", () => {
    const result = validateSourcingJudgementOutput(
      {
        profiles: [
          profile("p1"),
          profile("p2"),
          profile("p2"),
          profile("untrusted name"),
        ],
      },
      ["p1", "p2", "p3"],
      1,
    );
    expect(result.profiles.map((row) => row.ref)).toEqual(["p1"]);
    expect(result.diagnostics).toEqual({
      expectedCount: 3,
      validCount: 1,
      missingCount: 2,
      invalidCount: 1,
      reasons: {
        duplicate_profile_refs: 1,
        missing_profile_refs: 1,
        unexpected_profile_refs: 1,
      },
    });
    expect(JSON.stringify(result.diagnostics)).not.toContain("untrusted name");
  });

  it("accepts valid peers when another candidate has missing criteria", () => {
    const result = validateSourcingJudgementOutput(
      {
        profiles: [
          {
            ...profile("p1"),
            assessments: [
              ...profile("p1").assessments,
              { criterion: 1, explanation: "Evidence", verdict: "partly" },
            ],
          },
          profile("p2"),
        ],
      },
      ["p1", "p2"],
      2,
    );
    expect(result.profiles.map((row) => row.ref)).toEqual(["p1"]);
    expect(result.diagnostics.reasons.missing_criteria).toBe(1);
  });

  it("never returns malformed candidates or raw invalid text", () => {
    const result = validateSourcingJudgementOutput(
      {
        profiles: [
          profile("p1"),
          {
            ...profile("p2"),
            reason: " ",
            assessments: [
              {
                criterion: 0,
                explanation: "sensitive-canary",
                verdict: "invented",
              },
            ],
          },
        ],
      },
      ["p1", "p2"],
      1,
    );
    expect(result.profiles.map((row) => row.ref)).toEqual(["p1"]);
    expect(result.diagnostics.reasons.invalid_verdict).toBe(1);
    expect(JSON.stringify(result.diagnostics)).not.toContain(
      "sensitive-canary",
    );
  });

  it("bounds malformed envelopes with content-free diagnostics", () => {
    const result = validateSourcingJudgementOutput(
      { profiles: "sensitive-canary" },
      ["p1"],
      1,
    );
    expect(result.profiles).toEqual([]);
    expect(result.diagnostics.reasons).toEqual({ invalid_envelope: 1 });
    expect(JSON.stringify(result.diagnostics)).not.toContain(
      "sensitive-canary",
    );
  });

  it("retains all twenty-five expected profiles when an unknown extra appears", () => {
    const refs = Array.from({ length: 25 }, (_, index) => `p${index + 1}`);
    const result = validateSourcingJudgementOutput(
      {
        profiles: [...refs.map(profile), profile("untrusted extra")],
      },
      refs,
      1,
    );
    expect(result.profiles).toHaveLength(25);
    expect(result.diagnostics.missingCount).toBe(0);
    expect(result.diagnostics.reasons).toEqual({ unexpected_profile_refs: 1 });
  });
});
