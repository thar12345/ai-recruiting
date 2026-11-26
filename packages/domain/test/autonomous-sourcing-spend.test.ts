import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/spend.vectors.json" with { type: "json" };
import {
  addAutonomousSourcingCostParts,
  autonomousSourcingCostPerApproved,
  autonomousSourcingMonthlyCapBoundsUsd,
  autonomousSourcingMonthlyCapOutcomes,
  autonomousSourcingOutsideCycleSpendKinds,
  autonomousSourcingSpendSources,
  describeAutonomousSourcingCost,
  emptyAutonomousSourcingCostPart,
  parseAutonomousSourcingMonthlyCapUsd,
  usdToMicroUsd,
} from "../src/index.js";

describe("autonomous sourcing spend catalogue", () => {
  it("names the four sources of a month's spend", () => {
    expect([...autonomousSourcingSpendSources]).toEqual([
      "cycles",
      "target_list_builds",
      "company_checks",
      "learning_runs",
    ]);
  });

  it("names the three kinds of spend outside cycles", () => {
    expect([...autonomousSourcingOutsideCycleSpendKinds]).toEqual([
      "target_list_build",
      "company_check",
      "learning_run",
    ]);
  });

  it("names the eleven answers of the cap door", () => {
    expect([...autonomousSourcingMonthlyCapOutcomes]).toEqual([
      "saved",
      "paused",
      "unpaused",
      "unchanged",
      "replayed",
      "not_switched_on",
      "state_conflict",
      "idempotency_conflict",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
    ]);
  });

  it("bounds a Role's cap at 1 to 10,000 whole dollars", () => {
    expect(autonomousSourcingMonthlyCapBoundsUsd).toEqual({
      max: 10_000,
      min: 1,
    });
  });
});

describe("shared autonomous sourcing spend vectors", () => {
  it("carries the cases of every table", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.describe).toHaveLength(6);
    expect(vectors.perApproved).toHaveLength(4);
    expect(vectors.capInput).toHaveLength(17);
  });

  for (const vector of vectors.describe) {
    it(`describes: ${vector.name}`, () => {
      expect(describeAutonomousSourcingCost(vector.part)).toEqual(
        vector.expected,
      );
    });
  }

  for (const vector of vectors.perApproved) {
    it(`prices an approval: ${vector.name}`, () => {
      expect(
        autonomousSourcingCostPerApproved(vector.part, vector.approved),
      ).toEqual(vector.expected);
    });
  }

  for (const vector of vectors.capInput) {
    it(`reads a cap: ${vector.name}`, () => {
      expect(parseAutonomousSourcingMonthlyCapUsd(vector.input)).toEqual(
        vector.expected,
      );
    });
  }

  it("never shows an unknown cost as an exact amount or as nothing", () => {
    for (const vector of vectors.describe) {
      const description = describeAutonomousSourcingCost(vector.part);
      if (vector.part.unknownCount > 0) {
        expect(["partly_unknown", "unknown"]).toContain(description.kind);
      }
    }
  });
});

describe("autonomous sourcing cost arithmetic", () => {
  it("adds the three numbers of two parts", () => {
    expect(
      addAutonomousSourcingCostParts(
        { chargedMicroUsd: 5, knownMicroUsd: 3, unknownCount: 1 },
        { chargedMicroUsd: 7, knownMicroUsd: 7, unknownCount: 0 },
      ),
    ).toEqual({ chargedMicroUsd: 12, knownMicroUsd: 10, unknownCount: 1 });
  });

  it("starts from an empty part", () => {
    expect(
      addAutonomousSourcingCostParts(emptyAutonomousSourcingCostPart, {
        chargedMicroUsd: 9,
        knownMicroUsd: 9,
        unknownCount: 0,
      }),
    ).toEqual({ chargedMicroUsd: 9, knownMicroUsd: 9, unknownCount: 0 });
  });

  it("converts whole dollars to micro-dollars and refuses anything else", () => {
    expect(usdToMicroUsd(0)).toBe(0);
    expect(usdToMicroUsd(500)).toBe(500_000_000);
    expect(() => usdToMicroUsd(1.5)).toThrow(RangeError);
    expect(() => usdToMicroUsd(-1)).toThrow(RangeError);
  });

  it("refuses a negative or fractional approval count", () => {
    const part = { chargedMicroUsd: 1, knownMicroUsd: 1, unknownCount: 0 };
    expect(() => autonomousSourcingCostPerApproved(part, -1)).toThrow(
      RangeError,
    );
    expect(() => autonomousSourcingCostPerApproved(part, 1.5)).toThrow(
      RangeError,
    );
  });
});
