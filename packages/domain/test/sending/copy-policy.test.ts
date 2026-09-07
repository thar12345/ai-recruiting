import { describe, expect, it } from "vitest";
import {
  deriveSendingStepGapDelays,
  normalizeSendingRecipientFirstName,
} from "../../src/index.js";

describe("sending copy day offsets", () => {
  it.each([
    [
      [0, 3, 7],
      [3, 4],
    ],
    [[0, 5], [5]],
    [
      [0, 1, 14],
      [1, 13],
    ],
  ])("converts %j to next-email gaps %j", (offsets, gaps) => {
    expect(deriveSendingStepGapDelays(offsets)).toEqual({ ok: true, gaps });
  });
  it.each(
    [
      [],
      [0],
      [0, 1, 2, 3],
      [1, 3],
      [0, 0],
      [0, 3, 2],
      [0, 15],
      [0, 1.5],
      [0, Number.NaN],
    ].map((offsets) => ({ offsets })),
  )("refuses invalid offsets $offsets", ({ offsets }) => {
    expect(deriveSendingStepGapDelays(offsets)).toEqual({
      ok: false,
      code: "invalid_day_offsets",
    });
  });
  it("reconstructs every valid two/three-step sequence without mutating its offsets", () => {
    for (let second = 1; second <= 14; second += 1) {
      for (let third = second + 1; third <= 14; third += 1) {
        const source = Object.freeze([0, second, third]);
        const result = deriveSendingStepGapDelays(source);
        if (!result.ok) throw new Error("Valid synthetic offsets were refused");
        expect(result.gaps.reduce((sum, gap) => sum + gap, 0)).toBe(third);
        expect(source).toEqual([0, second, third]);
        expect(Object.isFrozen(result.gaps)).toBe(true);
      }
    }
  });
});

describe("usable recipient first name before a future release", () => {
  it.each([
    null,
    undefined,
    1,
    "",
    "   ",
    "A",
    " A ",
    ".",
    "...",
    "--",
    "42",
    "李",
    "{first_name}",
    "{{firstName}}",
    "A\u0000B",
    "A\u200bB",
  ])("refuses %j without inventing a greeting", (input) => {
    expect(normalizeSendingRecipientFirstName(input)).toBeNull();
  });
  it.each([
    ["  Jo  ", "Jo"],
    ["Élodie", "Élodie"],
    ["李雷", "李雷"],
    ["Ｏｌｉｖｉａ", "Olivia"],
    ["Mary\tJane", "Mary Jane"],
    ["O’Neil", "O’Neil"],
  ])("normalizes %j as %j", (input, expected) => {
    expect(normalizeSendingRecipientFirstName(input)).toBe(expected);
  });
});
