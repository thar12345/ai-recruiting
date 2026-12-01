import { describe, expect, it } from "vitest";

import {
  clientConnectionCallLimits,
  clientConnectionCallOutcomes,
  isClientConnectionCallOutcome,
  isMcpToolName,
  maximumClientConnectionCallDurationMilliseconds,
} from "../src/index.js";

describe("client connection call vocabulary", () => {
  it("pins the six outcomes the call log checks", () => {
    expect(clientConnectionCallOutcomes).toStrictEqual([
      "ok",
      "invalid_input",
      "rate_limited",
      "not_found",
      "output_invalid",
      "tool_failed",
    ]);
    expect(Object.isFrozen(clientConnectionCallOutcomes)).toBe(true);
  });

  it("knows an outcome by exact key", () => {
    expect(isClientConnectionCallOutcome("rate_limited")).toBe(true);
    expect(isClientConnectionCallOutcome("OK")).toBe(false);
    expect(isClientConnectionCallOutcome("failed")).toBe(false);
    expect(isClientConnectionCallOutcome(null)).toBe(false);
    expect(isClientConnectionCallOutcome(0)).toBe(false);
  });

  it("accepts a lower-snake tool name of at most 64 characters", () => {
    expect(isMcpToolName("provena_connection_status")).toBe(true);
    expect(isMcpToolName("a")).toBe(true);
    expect(isMcpToolName(`a${"b".repeat(63)}`)).toBe(true);
  });

  it("refuses every other tool name", () => {
    for (const value of [
      "",
      "1tool",
      "_tool",
      "Tool",
      "tool-name",
      "tool name",
      "tool\n",
      `a${"b".repeat(64)}`,
      null,
      undefined,
      7,
    ]) {
      expect(isMcpToolName(value)).toBe(false);
    }
  });

  it("pins the limits and the duration bound the database checks", () => {
    expect(clientConnectionCallLimits).toStrictEqual({
      perMinute: 30,
      perDay: 1000,
    });
    expect(Object.isFrozen(clientConnectionCallLimits)).toBe(true);
    expect(maximumClientConnectionCallDurationMilliseconds).toBe(300_000);
  });
});
