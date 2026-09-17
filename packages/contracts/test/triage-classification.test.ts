import { describe, expect, it } from "vitest";

import {
  replyClassificationJsonSchema,
  replyClassificationOutputSchema,
} from "../src/index.js";

describe("reply classification output", () => {
  it.each(["interested", "not_interested", "other"])(
    "accepts the %s label with a rationale",
    (label) => {
      expect(
        replyClassificationOutputSchema.safeParse({
          label,
          rationale: "Asked to talk next week.",
        }).success,
      ).toBe(true);
    },
  );

  it("refuses a label outside the closed set", () => {
    expect(
      replyClassificationOutputSchema.safeParse({
        label: "out_of_office",
        rationale: "Auto-reply.",
      }).success,
    ).toBe(false);
  });

  it("normalises whitespace before it measures the rationale", () => {
    const padded = `${"a".repeat(100)}\n\n   ${"b".repeat(99)}`;
    const parsed = replyClassificationOutputSchema.safeParse({
      label: "other",
      rationale: `  ${padded}  `,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.rationale).toBe(
        `${"a".repeat(100)} ${"b".repeat(99)}`,
      );
    }
  });

  it("refuses a rationale that is empty or too long after normalisation rather than truncating it", () => {
    for (const rationale of ["", " \n\t ", "a".repeat(201)]) {
      expect(
        replyClassificationOutputSchema.safeParse({
          label: "interested",
          rationale,
        }).success,
      ).toBe(false);
    }
    expect(
      replyClassificationOutputSchema.safeParse({
        label: "interested",
        rationale: "a".repeat(200),
      }).success,
    ).toBe(true);
  });

  it("refuses a missing or extra key", () => {
    expect(
      replyClassificationOutputSchema.safeParse({ label: "interested" })
        .success,
    ).toBe(false);
    expect(
      replyClassificationOutputSchema.safeParse({
        confidence: 0.9,
        label: "interested",
        rationale: "Keen.",
      }).success,
    ).toBe(false);
  });

  it("sends a frozen strict JSON Schema matching the runtime boundary", () => {
    expect(Object.isFrozen(replyClassificationJsonSchema)).toBe(true);
    expect(replyClassificationJsonSchema).toEqual({
      additionalProperties: false,
      properties: {
        label: {
          enum: ["interested", "not_interested", "other"],
          type: "string",
        },
        rationale: { maxLength: 200, minLength: 1, type: "string" },
      },
      required: ["label", "rationale"],
      type: "object",
    });
  });
});
