import { describe, expect, it } from "vitest";

import {
  companyBrainResearchJsonSchema,
  companyBrainResearchOutputSchema,
} from "../src/index.js";

function validOutput() {
  return {
    competitors: { coverage: "unknown", items: [] },
    selling_points: { coverage: "unknown", items: [] },
    stage_and_funding: { coverage: "unknown", items: [] },
    talent_sources: { coverage: "unknown", items: [] },
    what_they_do: {
      coverage: "supported",
      items: [
        {
          source_urls: ["https://research.example/company"],
          text: "Builds synthetic workflow software.",
        },
      ],
    },
  };
}

describe("Company Brain research contract", () => {
  it("accepts the exact five-section partial output", () => {
    expect(companyBrainResearchOutputSchema.parse(validOutput())).toEqual(
      validOutput(),
    );
    expect(companyBrainResearchJsonSchema.required).toHaveLength(5);
  });

  it("rejects placeholders, missing citations, and extra keys", () => {
    expect(
      companyBrainResearchOutputSchema.safeParse({
        ...validOutput(),
        stage_and_funding: {
          coverage: "unknown",
          items: [{ source_urls: [], text: "Unknown" }],
        },
      }).success,
    ).toBe(false);
    expect(
      companyBrainResearchOutputSchema.safeParse({
        ...validOutput(),
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("enforces singleton and list caps", () => {
    const singleton = validOutput();
    singleton.what_they_do.items.push({
      source_urls: ["https://research.example/other"],
      text: "Second fact",
    });
    expect(companyBrainResearchOutputSchema.safeParse(singleton).success).toBe(
      false,
    );
  });
});
