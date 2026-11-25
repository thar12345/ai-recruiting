import { describe, expect, it } from "vitest";

import {
  autonomousSourcingChatComparabilities,
  autonomousSourcingChatComparabilityOf,
  autonomousSourcingLabelSources,
  autonomousSourcingOutcomeMetricsMinSample,
  autonomousSourcingOutcomeOrigins,
  candidacyOrigins,
  describeAutonomousSourcingCostPerApproved,
  describeAutonomousSourcingOutcomeRate,
  emptyAutonomousSourcingOutcomeCounts,
  isAutonomousSourcingOutcomeCountsValid,
  type AutonomousSourcingCostPart,
  type AutonomousSourcingOutcomeCounts,
} from "../src/index.js";

const counts = (
  overrides: Partial<AutonomousSourcingOutcomeCounts> = {},
): AutonomousSourcingOutcomeCounts => ({
  approved: 40,
  contacted: 30,
  interested: 4,
  interestedByAi: 3,
  interestedByMember: 1,
  labelledByAi: 8,
  labelledByMember: 4,
  replied: 14,
  unlabelled: 2,
  ...overrides,
});

const cost = (
  knownMicroUsd: number,
  unknownCount: number,
  chargedMicroUsd = knownMicroUsd,
): AutonomousSourcingCostPart => ({
  chargedMicroUsd,
  knownMicroUsd,
  unknownCount,
});

describe("autonomous sourcing outcome metrics vocabulary", () => {
  it("holds the constants the database and the page share", () => {
    expect(autonomousSourcingOutcomeMetricsMinSample).toBe(10);
    expect(autonomousSourcingChatComparabilities).toEqual([
      "exa_only",
      "partly_crustdata",
      "crustdata_only",
      "no_chat_runs",
    ]);
    expect(autonomousSourcingLabelSources).toEqual(["ai", "member"]);
    expect(autonomousSourcingOutcomeOrigins).toEqual(candidacyOrigins);
    expect(autonomousSourcingOutcomeOrigins).toEqual([
      "sourcing",
      "autonomous_sourcing",
    ]);
  });

  it("derives a comparability from the kinds of run", () => {
    expect(
      autonomousSourcingChatComparabilityOf({ crustRuns: 0, exaRuns: 3 }),
    ).toBe("exa_only");
    expect(
      autonomousSourcingChatComparabilityOf({ crustRuns: 1, exaRuns: 3 }),
    ).toBe("partly_crustdata");
    expect(
      autonomousSourcingChatComparabilityOf({ crustRuns: 2, exaRuns: 0 }),
    ).toBe("crustdata_only");
    expect(
      autonomousSourcingChatComparabilityOf({ crustRuns: 0, exaRuns: 0 }),
    ).toBe("no_chat_runs");
  });
});

describe("isAutonomousSourcingOutcomeCountsValid", () => {
  it("accepts a chain of subsets with exact label splits", () => {
    expect(isAutonomousSourcingOutcomeCountsValid(counts())).toBe(true);
    expect(
      isAutonomousSourcingOutcomeCountsValid(
        emptyAutonomousSourcingOutcomeCounts,
      ),
    ).toBe(true);
  });

  it.each([
    ["replied above contacted", counts({ contacted: 13 })],
    ["contacted above approved", counts({ approved: 29 })],
    ["labels not adding up to the replies", counts({ unlabelled: 3 })],
    ["an interested split not adding up", counts({ interestedByMember: 2 })],
    [
      "interested by AI above labelled by AI",
      counts({ interested: 9, interestedByAi: 9, interestedByMember: 0 }),
    ],
    ["a negative count", counts({ unlabelled: -1, labelledByAi: 11 })],
    ["a fraction", counts({ approved: 40.5 })],
    [
      "interested by a Member above labelled by a Member",
      counts({
        labelledByMember: 0,
        labelledByAi: 12,
        interestedByAi: 2,
        interestedByMember: 2,
      }),
    ],
  ])("refuses %s", (_label, broken) => {
    expect(isAutonomousSourcingOutcomeCountsValid(broken)).toBe(false);
  });
});

describe("describeAutonomousSourcingOutcomeRate", () => {
  it("shows counts only below the minimum sample and a rate from it", () => {
    expect(describeAutonomousSourcingOutcomeRate(4, 9)).toEqual({
      denominator: 9,
      kind: "too_few",
      needed: 10,
      numerator: 4,
    });
    expect(describeAutonomousSourcingOutcomeRate(4, 10)).toEqual({
      denominator: 10,
      kind: "rate",
      numerator: 4,
    });
    expect(describeAutonomousSourcingOutcomeRate(0, 0)).toEqual({
      denominator: 0,
      kind: "too_few",
      needed: 10,
      numerator: 0,
    });
  });

  it("never describes a numerator above its denominator", () => {
    expect(() => describeAutonomousSourcingOutcomeRate(11, 10)).toThrow(
      RangeError,
    );
    expect(() => describeAutonomousSourcingOutcomeRate(-1, 10)).toThrow(
      RangeError,
    );
    expect(() => describeAutonomousSourcingOutcomeRate(1, 10.5)).toThrow(
      RangeError,
    );
  });
});

describe("describeAutonomousSourcingCostPerApproved", () => {
  it("divides the known cost by the approvals and notes few approvals under ten", () => {
    expect(
      describeAutonomousSourcingCostPerApproved(cost(90_000, 0), 9),
    ).toEqual({
      approved: 9,
      fewApprovals: true,
      kind: "amount",
      knownMicroUsd: 90_000,
      perApprovedMicroUsd: 10_000,
      unknownCount: 0,
    });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(100_000, 0), 10),
    ).toEqual({
      approved: 10,
      fewApprovals: false,
      kind: "amount",
      knownMicroUsd: 100_000,
      perApprovedMicroUsd: 10_000,
      unknownCount: 0,
    });
  });

  it("rounds halves up and a third down", () => {
    expect(
      describeAutonomousSourcingCostPerApproved(cost(5, 0), 2),
    ).toMatchObject({ kind: "amount", perApprovedMicroUsd: 3 });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(10, 0), 3),
    ).toMatchObject({ kind: "amount", perApprovedMicroUsd: 3 });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(11, 0), 3),
    ).toMatchObject({ kind: "amount", perApprovedMicroUsd: 4 });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(1, 0), 3),
    ).toMatchObject({ kind: "amount", perApprovedMicroUsd: 0 });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(9_007_199_254_740, 0), 7),
    ).toMatchObject({ perApprovedMicroUsd: 1_286_742_750_677 });
  });

  it("keeps the unknown count beside a known amount", () => {
    expect(
      describeAutonomousSourcingCostPerApproved(cost(60_000, 4, 80_000), 6),
    ).toEqual({
      approved: 6,
      fewApprovals: true,
      kind: "amount",
      knownMicroUsd: 60_000,
      perApprovedMicroUsd: 10_000,
      unknownCount: 4,
    });
  });

  it("is never zero dollars when nothing is known and something is unknown", () => {
    expect(
      describeAutonomousSourcingCostPerApproved(cost(0, 3, 50_000), 12),
    ).toEqual({ approved: 12, kind: "unknown", unknownCount: 3 });
  });

  it("is zero dollars only when nothing was spent and nothing is unknown", () => {
    expect(
      describeAutonomousSourcingCostPerApproved(cost(0, 0), 12),
    ).toMatchObject({
      kind: "amount",
      perApprovedMicroUsd: 0,
      unknownCount: 0,
    });
  });

  it("has no figure at no approvals and is not comparable when it cannot be", () => {
    expect(
      describeAutonomousSourcingCostPerApproved(cost(80_000, 2), 0),
    ).toEqual({ kind: "no_approvals" });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(80_000, 2), 5, false),
    ).toEqual({ kind: "not_comparable" });
    expect(
      describeAutonomousSourcingCostPerApproved(cost(80_000, 2), 0, false),
    ).toEqual({ kind: "not_comparable" });
  });

  it("refuses numbers that are not counts or a known cost above the charged one", () => {
    expect(() =>
      describeAutonomousSourcingCostPerApproved(cost(10, 0), 1.5),
    ).toThrow(RangeError);
    expect(() =>
      describeAutonomousSourcingCostPerApproved(cost(10, -1), 1),
    ).toThrow(RangeError);
    expect(() =>
      describeAutonomousSourcingCostPerApproved(cost(10, 0, 9), 1),
    ).toThrow(RangeError);
  });
});
