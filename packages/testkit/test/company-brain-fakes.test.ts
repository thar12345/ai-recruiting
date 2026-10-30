import { describe, expect, it } from "vitest";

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
});
