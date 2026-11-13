import { describe, expect, it } from "vitest";

import { toolResultKinds } from "../src/index.js";

describe("tool result kinds", () => {
  it("is a frozen list of unique lowercase tokens", () => {
    expect(Object.isFrozen(toolResultKinds)).toBe(true);
    expect(new Set(toolResultKinds).size).toBe(toolResultKinds.length);
    for (const kind of toolResultKinds) {
      expect(kind).toMatch(/^[a-z][a-z0-9_]*$/u);
    }
  });
});
