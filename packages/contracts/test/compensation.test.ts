import { describe, expect, it } from "vitest";

import {
  candidateCompensationSchema,
  compensationBudgetSchema,
  compensationComponentSchema,
  compensationRangeSchema,
} from "../src/index.ts";

const component = {
  status: "estimated",
  confidence: 4,
  confidenceReason: "role_and_market_clear",
  range: { min: 100_000, max: 150_000 },
} as const;
const unavailable = {
  status: "unavailable",
  reason: "component_unknown",
} as const;
const estimate = {
  schemaVersion: 1,
  currency: "CAD",
  currentRole: { employer: "Example Software", title: "Software Engineer" },
  base: component,
  bonus: component,
  equity: component,
  total: { ...component, range: { min: 300_000, max: 450_000 } },
};
const budget = {
  basis: "total",
  currency: "CAD",
  period: "annual",
  min: 200_000,
  max: 250_000,
};

describe("compensation boundaries", () => {
  it("accepts an explicit zero and rejects unordered, negative and unsafe intervals", () => {
    expect(compensationRangeSchema.safeParse({ min: 0, max: 0 }).success).toBe(
      true,
    );
    for (const range of [
      { min: 2, max: 1 },
      { min: -1, max: 1 },
      { min: 1.5, max: 2 },
      { min: 1, max: Infinity },
      { min: 1, max: Number.MAX_SAFE_INTEGER },
    ]) {
      expect(compensationRangeSchema.safeParse(range).success).toBe(false);
    }
  });

  it("requires known pay basis, annual period, currency and a budget bound", () => {
    expect(compensationBudgetSchema.safeParse(budget).success).toBe(true);
    expect(
      compensationBudgetSchema.safeParse({ ...budget, min: null }).success,
    ).toBe(true);
    expect(
      compensationBudgetSchema.safeParse({ ...budget, max: null }).success,
    ).toBe(true);
    for (const change of [
      { min: null, max: null },
      { min: 300_000 },
      { currency: "$" },
      { currency: "cad" },
      { period: "monthly" },
      { basis: "salary" },
      { extra: "unvalidated" },
    ]) {
      expect(
        compensationBudgetSchema.safeParse({ ...budget, ...change }).success,
      ).toBe(false);
    }
  });

  it("preserves unavailable components without a made-up range or confidence", () => {
    expect(compensationComponentSchema.safeParse(unavailable).success).toBe(
      true,
    );
    expect(
      compensationComponentSchema.safeParse({ ...unavailable, confidence: 1 })
        .success,
    ).toBe(false);
    expect(
      candidateCompensationSchema.safeParse({
        ...estimate,
        equity: unavailable,
        total: unavailable,
      }).success,
    ).toBe(true);
    expect(
      candidateCompensationSchema.safeParse({
        ...estimate,
        equity: unavailable,
      }).success,
    ).toBe(false);
  });

  it("requires a total consistent with all components and their confidence", () => {
    expect(candidateCompensationSchema.safeParse(estimate).success).toBe(true);
    expect(
      candidateCompensationSchema.safeParse({ ...estimate, total: component })
        .success,
    ).toBe(false);
    expect(
      candidateCompensationSchema.safeParse({
        ...estimate,
        bonus: { ...component, confidence: 2 },
      }).success,
    ).toBe(false);
    expect(
      candidateCompensationSchema.safeParse({
        ...estimate,
        base: { ...component, confidence: 6 },
      }).success,
    ).toBe(false);
    expect(
      candidateCompensationSchema.safeParse({
        ...estimate,
        currentRole: { ...estimate.currentRole, title: " " },
      }).success,
    ).toBe(false);
  });
});
