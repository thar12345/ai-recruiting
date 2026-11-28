import { describe, expect, it } from "vitest";

import { parseHomeScenario } from "./home-scenario";

describe("parseHomeScenario", () => {
  it.each(["loading", "empty", "error"] as const)("accepts %s", (value) => {
    expect(parseHomeScenario(value)).toBe(value);
  });

  it.each([undefined, "default", "unknown", "", ["loading"], ["a", "b"]])(
    "falls back to the default for %j",
    (value) => {
      expect(parseHomeScenario(value)).toBe("default");
    },
  );
});
