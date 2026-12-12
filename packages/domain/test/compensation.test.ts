import { describe, expect, it } from "vitest";

import {
  boundCompensationConfidence,
  compareCompensation,
  compensationExceedsAnyBudget,
  compensationBases,
  compensationConfidenceLevels,
} from "../src/index.ts";
import vectors from "./compensation.vectors.json" with { type: "json" };

describe("compareCompensation", () => {
  it.each(vectors)("$name", (vector) => {
    const estimate = vector.estimate;
    const confidence = compensationConfidenceLevels.find(
      (level) => level === estimate?.confidence,
    );
    const estimateBasis = compensationBases.find(
      (basis) => basis === estimate?.basis,
    );
    const budgetBasis = compensationBases.find(
      (basis) => basis === vector.budget?.basis,
    );
    if (
      estimate !== null &&
      (confidence === undefined || estimateBasis === undefined)
    ) {
      throw new Error("Invalid estimate vector.");
    }
    if (vector.budget !== null && budgetBasis === undefined) {
      throw new Error("Invalid budget vector.");
    }
    expect(
      compareCompensation(
        estimate === null ||
          confidence === undefined ||
          estimateBasis === undefined
          ? null
          : { ...estimate, confidence, basis: estimateBasis },
        vector.budget === null || budgetBasis === undefined
          ? null
          : { ...vector.budget, basis: budgetBasis },
      ),
    ).toEqual(vector.expected);
  });

  it("compares an intersection of caps without hiding for an unknown basis", () => {
    expect(
      compensationExceedsAnyBudget([
        { status: "unknown", hideByDefault: false },
        { status: "within_band", hideByDefault: false },
      ]),
    ).toBe(false);
    expect(
      compensationExceedsAnyBudget([
        { status: "unknown", hideByDefault: false },
        { status: "above_budget", hideByDefault: true },
      ]),
    ).toBe(true);
    expect(compensationExceedsAnyBudget([])).toBe(false);
  });
});

const complete = {
  currentRoleKnown: true,
  locationKnown: true,
  scopeDescribed: true,
  historyKnown: true,
  componentsSupported: true,
};

describe("boundCompensationConfidence", () => {
  it("abstains when the current role is unknown", () => {
    expect(
      boundCompensationConfidence(5, { ...complete, currentRoleKnown: false }),
    ).toBeNull();
  });

  it("caps profile-only inference and respects a lower model score", () => {
    expect(boundCompensationConfidence(5, complete)).toBe(4);
    expect(boundCompensationConfidence(1, complete)).toBe(1);
    expect(boundCompensationConfidence(3, complete)).toBe(3);
  });

  it.each([
    ["locationKnown", 1],
    ["scopeDescribed", 2],
    ["historyKnown", 2],
    ["componentsSupported", 3],
  ] as const)("reduces confidence when %s is missing", (field, expected) => {
    expect(
      boundCompensationConfidence(5, { ...complete, [field]: false }),
    ).toBe(expected);
    expect(
      boundCompensationConfidence(1, { ...complete, [field]: false }),
    ).toBe(1);
  });
});
