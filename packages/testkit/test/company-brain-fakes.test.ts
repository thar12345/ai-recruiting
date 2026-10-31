import { describe, expect, it } from "vitest";

import { companyBrainResearchOutputSchema } from "@provena/contracts";

import { FakeCompanyBrainResearch } from "../src/index.js";

describe("Company Brain research fake", () => {
  it("returns deterministic partial research and records the request", async () => {
    const fake = new FakeCompanyBrainResearch("partial");
    const result = await fake.research({
      company: { domain: "example.test", name: "Example" },
      model: "synthetic-model",
      reasoningEffort: "low",
      outputSchema: {},
      promptTemplate: "synthetic prompt",
      requestedSections: ["what_they_do"],
      schemaVersion: 1,
    });
    expect(result.outcome).toBe("succeeded");
    expect(fake.requests).toHaveLength(1);
  });

  it("models retryable failures without throwing provider detail", async () => {
    const fake = new FakeCompanyBrainResearch({
      errorCode: "provider_timeout",
      kind: "failure",
      retryable: true,
    });
    await expect(
      fake.research({
        company: { domain: null, name: "Example" },
        model: "synthetic-model",
        reasoningEffort: "low",
        outputSchema: {},
        promptTemplate: "synthetic prompt",
        requestedSections: ["what_they_do"],
        schemaVersion: 1,
      }),
    ).resolves.toMatchObject({
      errorCode: "provider_timeout",
      outcome: "failed",
      retryable: true,
    });
  });
  it("returns complete native research for the activated V2 default and retires talent coverage", async () => {
    const fake = new FakeCompanyBrainResearch("full");
    const result = await fake.research({
      company: { domain: "example.test", name: "Example" },
      model: "synthetic-model",
      reasoningEffort: "high",
      outputSchema: {},
      promptTemplate: "synthetic prompt",
      requestedSections: [
        "what_they_do",
        "customers_and_business_model",
        "competitor",
        "technology_and_engineering",
        "stage_and_funding",
        "growth_and_momentum",
        "founders_and_team",
        "selling_point",
      ],
      schemaVersion: 3,
    });
    expect(result.outcome).toBe("succeeded");
    if (result.outcome !== "succeeded")
      throw new Error("Expected synthetic research");
    const parsed = companyBrainResearchOutputSchema.parse(result.output);
    expect(parsed.customers_and_business_model.coverage).toBe("supported");
    expect(parsed.technology_and_engineering.coverage).toBe("supported");
    expect(parsed.growth_and_momentum.coverage).toBe("supported");
    expect(parsed.founders_and_team.coverage).toBe("supported");
    expect(parsed.talent_sources).toEqual({ coverage: "unknown", items: [] });
  });
  it("leaves human-owned sections unknown when only the new V2 sections are requested", async () => {
    const fake = new FakeCompanyBrainResearch("full");
    const result = await fake.research({
      company: { domain: "example.test", name: "Example" },
      model: "synthetic-model",
      reasoningEffort: "high",
      outputSchema: {},
      promptTemplate: "synthetic prompt",
      schemaVersion: 3,
      requestedSections: [
        "customers_and_business_model",
        "technology_and_engineering",
        "growth_and_momentum",
        "founders_and_team",
      ],
    });
    if (result.outcome !== "succeeded")
      throw new Error("Expected synthetic research");
    const parsed = companyBrainResearchOutputSchema.parse(result.output);
    for (const section of [
      parsed.what_they_do,
      parsed.stage_and_funding,
      parsed.competitors,
      parsed.selling_points,
      parsed.talent_sources,
    ])
      expect(section).toEqual({ coverage: "unknown", items: [] });
    expect(parsed.founders_and_team.coverage).toBe("supported");
  });
});
