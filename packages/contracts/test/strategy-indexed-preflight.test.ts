import { expect, it } from "vitest";
import { strategyIndexedValueCheckSchema } from "../src/strategy-indexed-preflight.ts";
const check = {
  field: "current_company_type",
  filterId: "type",
  requestedValue: "public",
  status: "exact",
  suggestions: [],
};
it("uses the Strategy 200-code-point limit for exact literals and suggestions", () => {
  const value = "\u{1F680}".repeat(200);
  expect(
    strategyIndexedValueCheckSchema.safeParse({
      ...check,
      requestedValue: value,
      suggestions: [value],
    }).success,
  ).toBe(true);
  expect(
    strategyIndexedValueCheckSchema.safeParse({
      ...check,
      requestedValue: value + "x",
    }).success,
  ).toBe(false);
  for (const invalid of [" public", "public\n", "e\u0301", "\ud800"])
    expect(
      strategyIndexedValueCheckSchema.safeParse({
        ...check,
        requestedValue: invalid,
      }).success,
    ).toBe(false);
});
