import { describe, expect, it } from "vitest";

import {
  messageDraftJsonSchema,
  messageDraftOutputSchema,
} from "../src/index.js";

describe("message draft output", () => {
  it("accepts plain text up to the reply body limit", () => {
    for (const text of ["Hi there, thanks for replying.", "a".repeat(4000)]) {
      expect(messageDraftOutputSchema.safeParse({ text }).success).toBe(true);
    }
  });

  it("refuses empty or oversized text, a missing field and an extra key", () => {
    for (const output of [
      { text: "" },
      { text: "a".repeat(4001) },
      {},
      { subject: "Re: role", text: "Hello." },
    ]) {
      expect(messageDraftOutputSchema.safeParse(output).success).toBe(false);
    }
  });

  it("sends a frozen strict JSON Schema matching the runtime boundary", () => {
    expect(Object.isFrozen(messageDraftJsonSchema)).toBe(true);
    expect(messageDraftJsonSchema).toEqual({
      additionalProperties: false,
      properties: {
        text: { maxLength: 4000, minLength: 1, type: "string" },
      },
      required: ["text"],
      type: "object",
    });
  });
});
