// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  roleBrainMustHavesSample,
  roleBrainSample,
} from "@/features/v2/sample-data/chat/role-brain";

import { roleBrainSchema } from "./schema";

const firstSection = roleBrainSample.sections[0];
const firstItem = firstSection?.items[0];

describe("roleBrainSchema", () => {
  it("accepts the full and the short sample", () => {
    expect(roleBrainSchema.safeParse(roleBrainSample).success).toBe(true);
    expect(roleBrainSchema.safeParse(roleBrainMustHavesSample).success).toBe(
      true,
    );
  });

  it("accepts an item without a quote", () => {
    const plain = { text: firstItem?.text, citation: firstItem?.citation };
    const brain = {
      ...roleBrainSample,
      sections: [{ title: "Must-haves", items: [plain] }],
    };

    expect(roleBrainSchema.safeParse(brain).success).toBe(true);
  });

  it("rejects an item without a source", () => {
    const unsourced = { text: firstItem?.text, quote: firstItem?.quote };
    const brain = {
      ...roleBrainSample,
      sections: [{ title: "Must-haves", items: [unsourced] }],
    };

    expect(roleBrainSchema.safeParse(brain).success).toBe(false);
  });

  it.each([
    ["version 0", { version: 0 }],
    ["a fractional version", { version: 1.5 }],
    ["no sections", { sections: [] }],
    [
      "a section without items",
      { sections: [{ title: "Must-haves", items: [] }] },
    ],
    ["an unknown way of updating", { updatedVia: "email" }],
    ["a negative update time", { updatedAt: -1 }],
    ["an unknown role", { roleId: "cto" }],
  ])("rejects %s", (_name, change) => {
    expect(
      roleBrainSchema.safeParse({ ...roleBrainSample, ...change }).success,
    ).toBe(false);
  });
});
