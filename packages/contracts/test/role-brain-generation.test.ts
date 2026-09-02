import { describe, expect, it } from "vitest";

import {
  roleBrainGenerationJsonSchema,
  roleBrainGenerationOutputSchema,
  roleBrainSectionNames,
} from "../src/index.js";

function output() {
  return Object.fromEntries(
    roleBrainSectionNames.map((section) => [
      section,
      section === "salary_band"
        ? { coverage: "not_covered", items: [] }
        : {
            coverage: "covered",
            items: [
              {
                displayText: `${section} requirement`,
                evidenceLineNumbers: [1],
              },
            ],
          },
    ]),
  );
}

describe("Role Brain generation output", () => {
  it("accepts exactly nine grounded sections", () => {
    expect(roleBrainGenerationOutputSchema.safeParse(output()).success).toBe(
      true,
    );
  });

  it("exports the persisted shared-section JSON Schema contract", () => {
    expect(roleBrainGenerationJsonSchema.$defs.section.required).toEqual([
      "coverage",
      "items",
    ]);
    expect(roleBrainGenerationJsonSchema.properties.must_have).toEqual({
      $ref: "#/$defs/section",
    });
    expect(roleBrainGenerationJsonSchema.required).toEqual(
      roleBrainSectionNames,
    );
  });

  it("rejects uncovered items, duplicate text, and unknown fields", () => {
    const uncovered = output();
    uncovered.salary_band = {
      coverage: "not_covered",
      items: [{ displayText: "Guessed salary", evidenceLineNumbers: [1] }],
    };
    expect(roleBrainGenerationOutputSchema.safeParse(uncovered).success).toBe(
      false,
    );

    const duplicates = output();
    duplicates.must_have = {
      coverage: "covered",
      items: [
        { displayText: "TypeScript", evidenceLineNumbers: [1] },
        { displayText: " typescript ", evidenceLineNumbers: [2] },
      ],
    };
    expect(roleBrainGenerationOutputSchema.safeParse(duplicates).success).toBe(
      false,
    );
    expect(
      roleBrainGenerationOutputSchema.safeParse({ ...output(), extra: {} })
        .success,
    ).toBe(false);
  });
});
