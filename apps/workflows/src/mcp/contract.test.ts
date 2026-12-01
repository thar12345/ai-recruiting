import { describe, expect, it } from "vitest";

import { mcpToolErrorCodes, newMcpRequestTrace } from "./contract";

describe("MCP tool contract", () => {
  it("starts every request with an empty trace", () => {
    expect(newMcpRequestTrace()).toStrictEqual({
      era: null,
      tool: null,
      toolOutcome: null,
      toolCallCount: 0,
      recordFailureCount: 0,
      sdkError: false,
    });
    expect(newMcpRequestTrace()).not.toBe(newMcpRequestTrace());
  });

  it("pins the codes a call can answer with", () => {
    expect(mcpToolErrorCodes).toStrictEqual([
      "rate_limited",
      "invalid_input",
      "not_found",
      "output_invalid",
      "tool_failed",
    ]);
    expect(Object.isFrozen(mcpToolErrorCodes)).toBe(true);
  });
});
