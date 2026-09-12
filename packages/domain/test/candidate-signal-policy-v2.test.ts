import { describe, expect, it } from "vitest";

import {
  candidateSignalFlagKeys,
  candidateSignalPolicyV1,
  candidateSignalPolicyV1Content,
  candidateSignalPolicyV2,
  candidateSignalPolicyV2Content,
  canonicalStrategyJson,
  reviewedCandidateSignalPolicies,
  reviewedCandidateSignalPolicy,
  scoreCandidateReceptivity,
  type CandidateSignalFlags,
} from "../src/index.ts";

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function flagsMet(met: readonly string[]): CandidateSignalFlags {
  return Object.fromEntries(
    candidateSignalFlagKeys.map((key) => [
      key,
      met.includes(key) ? "met" : "not_met",
    ]),
  ) as CandidateSignalFlags;
}

describe("candidate signal policy v2", () => {
  it("pins the checksum shared with migration 20260912163200", async () => {
    expect(
      await sha256(canonicalStrategyJson(candidateSignalPolicyV2Content)),
    ).toBe(candidateSignalPolicyV2.checksum);
    expect(candidateSignalPolicyV2.id).toBe("candidate-signals-2026-09-12-v2");
    expect(candidateSignalPolicyV2.versionNumber).toBe(2);
  });

  it("differs from v1 only in the retired profile-updated weight", () => {
    expect(
      candidateSignalPolicyV2Content.weights.profile_updated_within_30d,
    ).toBe(0);
    expect({
      ...candidateSignalPolicyV2Content,
      weights: {
        ...candidateSignalPolicyV2Content.weights,
        profile_updated_within_30d:
          candidateSignalPolicyV1Content.weights.profile_updated_within_30d,
      },
    }).toEqual(candidateSignalPolicyV1Content);
  });

  it("no longer moves the score for a met profile-updated flag", () => {
    const flags = flagsMet(["profile_updated_within_30d"]);
    expect(
      scoreCandidateReceptivity({ flags }, candidateSignalPolicyV2Content),
    ).toBe(25);
    expect(
      scoreCandidateReceptivity({ flags }, candidateSignalPolicyV1Content),
    ).toBe(30);
    expect(
      scoreCandidateReceptivity(
        { flags: flagsMet(["profile_updated_within_30d", "between_jobs"]) },
        candidateSignalPolicyV2Content,
      ),
    ).toBe(60);
  });

  it("looks up only reviewed policies by exact id", () => {
    expect(reviewedCandidateSignalPolicies.map((policy) => policy.id)).toEqual([
      candidateSignalPolicyV1.id,
      candidateSignalPolicyV2.id,
    ]);
    expect(reviewedCandidateSignalPolicy(candidateSignalPolicyV1.id)).toBe(
      candidateSignalPolicyV1,
    );
    expect(reviewedCandidateSignalPolicy(candidateSignalPolicyV2.id)).toBe(
      candidateSignalPolicyV2,
    );
    expect(
      reviewedCandidateSignalPolicy("candidate-signals-future-v9"),
    ).toBeNull();
  });
});
