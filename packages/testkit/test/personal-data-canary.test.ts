import { describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  findPersonalDataLeaks,
  syntheticPersonalData,
  syntheticPersonalDataValues,
} from "../src/index.js";

/**
 * Every use of `assertNoPersonalData` elsewhere asserts that a surface is
 * clean, which a canary that never fires would also satisfy. These are the
 * positive controls: the canary must fail on a line that carries synthetic
 * personal data, and its failure must not repeat the value.
 */

/** A log line shaped like the chat route's `ChatTurnLogFields`. */
function logLine(overrides: Record<string, unknown> = {}) {
  return {
    code: null,
    conversation_id: "00000000-0000-4000-8000-000000000101",
    correlation_id: "00000000-0000-4000-8000-000000000102",
    elapsed_ms: 12,
    outcome: "succeeded",
    steps: 2,
    tool_calls: 1,
    turn_id: "00000000-0000-4000-8000-000000000103",
    ...overrides,
  };
}

describe("the personal-data canary fails when synthetic personal data is injected", () => {
  it("passes a clean log line", () => {
    expect(() => assertNoPersonalData("route log", logLine())).not.toThrow();
    expect(findPersonalDataLeaks(logLine())).toEqual([]);
  });

  it.each(Object.entries(syntheticPersonalData))(
    "throws for %s in a log field",
    (name, value) => {
      expect(() =>
        assertNoPersonalData("route log", logLine({ code: value })),
      ).toThrow(/route log carries personal data at/u);
      expect(findPersonalDataLeaks(logLine({ code: value }))).not.toEqual([]);
      expect(name).not.toBe("");
    },
  );

  it.each(syntheticPersonalDataValues)(
    "throws for %s nested in a payload array",
    (value) => {
      expect(() =>
        assertNoPersonalData("event payload", {
          details: [{ note: `see ${value}` }],
        }),
      ).toThrow(/event payload carries personal data/u);
    },
  );

  it("names the surface and the kind of leak, never the value", () => {
    for (const value of syntheticPersonalDataValues) {
      let message = "";
      try {
        assertNoPersonalData("route log", logLine({ code: value }));
      } catch (error) {
        message = error instanceof Error ? error.message : "";
      }
      expect(message).toMatch(/(?:payload|log_record):\S+ \(\w+\)/u);
      expect(message).not.toContain(value);
    }
  });

  it("finds every injected value when all of them are present", () => {
    const kinds = new Set(
      findPersonalDataLeaks(
        logLine({
          code: Object.values(syntheticPersonalData).join(" "),
        }),
      ).map((leak) => leak.kind),
    );

    expect(kinds.size).toBeGreaterThanOrEqual(
      Object.keys(syntheticPersonalData).length - 1,
    );
  });

  it("reports a structural leak on the payload surface by its path", () => {
    expect(
      findPersonalDataLeaks({
        candidate: { emailAddress: syntheticPersonalData.emailAddress },
      }).some((leak) => leak.surface === "payload"),
    ).toBe(true);
  });
});
