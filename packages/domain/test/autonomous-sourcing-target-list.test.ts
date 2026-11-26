import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPersonaSourceGroups,
  autonomousSourcingTargetSourceGroups,
} from "../src/index.js";

describe("autonomous sourcing target source groups", () => {
  it("lists the groups in rank order", () => {
    expect([...autonomousSourcingTargetSourceGroups]).toEqual([
      "mentioned",
      "member",
      "recommended",
      "market",
    ]);
  });

  it("is the one list the persona stage reads", () => {
    expect(autonomousSourcingPersonaSourceGroups).toBe(
      autonomousSourcingTargetSourceGroups,
    );
  });
});
