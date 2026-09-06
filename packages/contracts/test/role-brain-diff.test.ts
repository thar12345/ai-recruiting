import { describe, expect, it } from "vitest";

import {
  roleBrainDiffJsonSchema,
  roleBrainDiffOutputSchema,
} from "../src/index.ts";

describe("Role Brain weekly diff contract", () => {
  it("accepts strict grounded-by-position operations", () => {
    expect(
      roleBrainDiffOutputSchema.safeParse({
        proposals: [
          {
            evidenceLineNumbers: [1],
            operation: "change",
            proposedDisplayText: "Seven years",
            section: "must_have",
            targetOrdinal: 1,
          },
          {
            evidenceLineNumbers: [2],
            operation: "add",
            proposedDisplayText: "Toronto based",
            section: "location_rule",
            targetOrdinal: null,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it.each([
    {
      evidenceLineNumbers: [1],
      operation: "add",
      proposedDisplayText: "New",
      section: "must_have",
      targetOrdinal: 1,
    },
    {
      evidenceLineNumbers: [1],
      operation: "remove",
      proposedDisplayText: "Removed",
      section: "must_have",
      targetOrdinal: 1,
    },
    {
      evidenceLineNumbers: [],
      operation: "remove",
      proposedDisplayText: null,
      section: "must_have",
      targetOrdinal: 1,
    },
  ])("rejects invalid operation relationships", (proposal) => {
    expect(
      roleBrainDiffOutputSchema.safeParse({ proposals: [proposal] }).success,
    ).toBe(false);
  });

  it("publishes a closed schema with no provider-supplied durable IDs", () => {
    expect(roleBrainDiffJsonSchema).not.toHaveProperty("properties.id");
    expect(
      roleBrainDiffJsonSchema.properties.proposals.items.properties,
    ).not.toHaveProperty("stableKey");
    expect(roleBrainDiffJsonSchema.properties.proposals.maxItems).toBe(100);
  });

  it("accepts an empty no-change result", () => {
    expect(roleBrainDiffOutputSchema.safeParse({ proposals: [] })).toEqual({
      data: { proposals: [] },
      success: true,
    });
  });

  it.each([
    {
      name: "duplicate evidence",
      proposals: [
        {
          evidenceLineNumbers: [1, 1],
          operation: "change",
          proposedDisplayText: "Seven years",
          section: "must_have",
          targetOrdinal: 1,
        },
      ],
    },
    {
      name: "duplicate target",
      proposals: [
        {
          evidenceLineNumbers: [1],
          operation: "change",
          proposedDisplayText: "Seven years",
          section: "must_have",
          targetOrdinal: 1,
        },
        {
          evidenceLineNumbers: [2],
          operation: "remove",
          proposedDisplayText: null,
          section: "must_have",
          targetOrdinal: 1,
        },
      ],
    },
    {
      name: "canonically equivalent addition",
      proposals: [
        {
          evidenceLineNumbers: [1],
          operation: "add",
          proposedDisplayText: "Toronto based",
          section: "location_rule",
          targetOrdinal: null,
        },
        {
          evidenceLineNumbers: [2],
          operation: "add",
          proposedDisplayText: "Ｔｏｒｏｎｔｏ ｂａｓｅｄ",
          section: "location_rule",
          targetOrdinal: null,
        },
      ],
    },
  ])("rejects $name before application", ({ proposals }) => {
    expect(roleBrainDiffOutputSchema.safeParse({ proposals }).success).toBe(
      false,
    );
  });
});
