import { describe, expect, it } from "vitest";

import {
  agentChatTurnOutputJsonSchema,
  agentChatTurnOutputMaximumCharacters,
  agentChatTurnOutputSchema,
} from "../src/index.js";

describe("the agent chat turn output", () => {
  it("is a string of at most 20,000 characters", () => {
    expect(agentChatTurnOutputMaximumCharacters).toBe(20_000);
    expect(agentChatTurnOutputSchema.safeParse("An answer.").success).toBe(
      true,
    );
    expect(agentChatTurnOutputSchema.safeParse("").success).toBe(true);
    expect(
      agentChatTurnOutputSchema.safeParse("a".repeat(20_000)).success,
    ).toBe(true);
    expect(
      agentChatTurnOutputSchema.safeParse("a".repeat(20_001)).success,
    ).toBe(false);
    expect(agentChatTurnOutputSchema.safeParse({ text: "x" }).success).toBe(
      false,
    );
  });

  it("states the same limit as the provider JSON schema", () => {
    expect(Object.isFrozen(agentChatTurnOutputJsonSchema)).toBe(true);
    expect(agentChatTurnOutputJsonSchema).toEqual({
      maxLength: 20_000,
      type: "string",
    });
  });
});
