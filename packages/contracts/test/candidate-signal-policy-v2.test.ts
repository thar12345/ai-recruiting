import { describe, expect, it } from "vitest";

import {
  candidateSignalPolicyV2 as browserPolicyV2,
  reviewedCandidateSignalPolicy as browserReviewedPolicy,
} from "../src/browser.ts";
import {
  candidateSignalPolicyContentSchema,
  candidateSignalPolicyV2,
  loadCandidateSignalInputsResultSchema,
} from "../src/index.ts";

describe("candidate signal policy v2 contracts", () => {
  it("accepts the reviewed v2 content and exports it to the browser", () => {
    expect(
      candidateSignalPolicyContentSchema.parse(candidateSignalPolicyV2.content),
    ).toEqual(candidateSignalPolicyV2.content);
    expect(browserPolicyV2).toBe(candidateSignalPolicyV2);
    expect(browserReviewedPolicy(candidateSignalPolicyV2.id)).toBe(
      candidateSignalPolicyV2,
    );
  });

  it("accepts a worker input read pinned to the active v2 policy", () => {
    expect(
      loadCandidateSignalInputsResultSchema.safeParse({
        asOfDateUtc: "2026-09-12",
        companyEvents: "unavailable",
        employerFacts: "not_requested",
        generation: 1,
        items: [],
        nextAfterResultId: null,
        outcome: "ready",
        policy: {
          checksum: candidateSignalPolicyV2.checksum,
          content: candidateSignalPolicyV2.content,
          id: candidateSignalPolicyV2.id,
          versionNumber: candidateSignalPolicyV2.versionNumber,
        },
        retrievalFlags: "not_requested",
        roleTitle: "Senior Software Engineer",
        schemaVersion: 1,
        sourcingRunId: "00000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(true);
  });
});
