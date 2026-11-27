import { describe, expect, it } from "vitest";

import {
  roleBrainGenerationJsonSchema,
  roleBrainGenerationOutputSchema,
  roleBrainSectionNames,
  roleBrainSeniorityBandSchema,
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

  it("retains evidence uniqueness and size bounds at the runtime boundary", () => {
    const duplicateEvidence = output();
    duplicateEvidence.must_have!.items[0]!.evidenceLineNumbers = [1, 1];
    expect(
      roleBrainGenerationOutputSchema.safeParse(duplicateEvidence).success,
    ).toBe(false);

    const missingEvidence = output();
    missingEvidence.must_have!.items[0]!.evidenceLineNumbers = [];
    expect(
      roleBrainGenerationOutputSchema.safeParse(missingEvidence).success,
    ).toBe(false);

    const excessiveEvidence = output();
    excessiveEvidence.must_have!.items[0]!.evidenceLineNumbers = Array.from(
      { length: 101 },
      (_, index) => index + 1,
    );
    expect(
      roleBrainGenerationOutputSchema.safeParse(excessiveEvidence).success,
    ).toBe(false);

    const excessiveText = output();
    excessiveText.must_have!.items[0]!.displayText = "x".repeat(5_001);
    expect(
      roleBrainGenerationOutputSchema.safeParse(excessiveText).success,
    ).toBe(false);

    const excessiveItems = output();
    excessiveItems.must_have!.items = Array.from(
      { length: 51 },
      (_, index) => ({
        displayText: `Requirement ${index}`,
        evidenceLineNumbers: [1],
      }),
    );
    expect(
      roleBrainGenerationOutputSchema.safeParse(excessiveItems).success,
    ).toBe(false);
  });
});

describe("Role Brain seniority band", () => {
  const band = {
    levelMax: "senior",
    levelMin: "mid",
    yearsMax: 10,
    yearsMin: 3,
  };

  it("accepts a complete band and nothing else", () => {
    expect(roleBrainSeniorityBandSchema.safeParse(band).success).toBe(true);
    expect(
      roleBrainSeniorityBandSchema.safeParse({ ...band, extra: true }).success,
    ).toBe(false);
    expect(
      roleBrainSeniorityBandSchema.safeParse({ ...band, yearsMax: undefined })
        .success,
    ).toBe(false);
  });

  it("rejects levels off the ladder, inverted ranges and non-integer years", () => {
    for (const invalid of [
      { ...band, levelMin: "staff" },
      { ...band, levelMax: "principal" },
      { ...band, levelMax: "junior" },
      { ...band, yearsMin: 11 },
      { ...band, yearsMax: 51 },
      { ...band, yearsMin: -1 },
      { ...band, yearsMax: 7.5 },
      { ...band, yearsMin: "3" },
    ]) {
      expect(roleBrainSeniorityBandSchema.safeParse(invalid).success).toBe(
        false,
      );
    }
  });
});
