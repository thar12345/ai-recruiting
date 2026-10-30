import { describe, expect, it } from "vitest";

import {
  companyBrainResearchJsonSchema,
  companyBrainResearchOutputSchema,
  legacyCompanyBrainResearchOutputSchema,
} from "../src/index.js";

function legacyOutput() {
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

function validOutput(): Record<
  | "customers_and_business_model"
  | "technology_and_engineering"
  | "growth_and_momentum"
  | "founders_and_team"
  | "competitors"
  | "selling_points"
  | "stage_and_funding"
  | "talent_sources"
  | "what_they_do",
  { coverage: string; items: { text: string; source_urls: string[] }[] }
> {
  return {
    ...legacyOutput(),
    customers_and_business_model: { coverage: "unknown", items: [] },
    technology_and_engineering: { coverage: "unknown", items: [] },
    growth_and_momentum: { coverage: "unknown", items: [] },
    founders_and_team: { coverage: "unknown", items: [] },
  };
}

describe("Company Brain research contract", () => {
  it("accepts the exact nine-section partial output", () => {
    expect(companyBrainResearchOutputSchema.parse(validOutput())).toEqual(
      validOutput(),
    );
    expect(companyBrainResearchJsonSchema.required).toHaveLength(9);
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

  it("retains historical singleton caps without accepting incomplete new output", () => {
    const singleton = legacyOutput();
    singleton.what_they_do.items.push({
      source_urls: ["https://research.example/other"],
      text: "Second fact",
    });
    expect(
      legacyCompanyBrainResearchOutputSchema.safeParse(singleton).success,
    ).toBe(false);
  });
  it("accepts ten distinct bullets in every current section and rejects eleven", () => {
    const output = validOutput();
    for (const section of Object.values(output)) {
      section.coverage = "supported";
      section.items = Array.from({ length: 10 }, (_, index) => ({
        text: `Fact ${index}`,
        source_urls: ["https://research.example/company"],
      }));
    }
    expect(companyBrainResearchOutputSchema.safeParse(output).success).toBe(
      true,
    );
    output.what_they_do.items.push({
      text: "Fact 11",
      source_urls: ["https://research.example/company"],
    });
    expect(companyBrainResearchOutputSchema.safeParse(output).success).toBe(
      false,
    );
    expect(
      companyBrainResearchOutputSchema.safeParse(legacyOutput()).success,
    ).toBe(false);
    expect(
      legacyCompanyBrainResearchOutputSchema.safeParse(legacyOutput()).success,
    ).toBe(true);
  });
});
