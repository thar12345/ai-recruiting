import { describe, expect, it } from "vitest";

import { campaignCopyDraftOutputSchema } from "@provena/contracts";

import { FakeCampaignCopyDrafter } from "../src/index.js";

const request = Object.freeze({
  baseStepPosition: null,
  company: Object.freeze({ domain: "warp.example", name: "Warp" }),
  jobDescription: Object.freeze({
    sourceUrl: "https://warp.example/careers",
    text: "Warp is hiring.",
  }),
  model: "synthetic-model",
  outputSchema: {},
  promptTemplate: "synthetic prompt",
  redraftFeedback: null,
  requestedDayOffsets: Object.freeze([0, 3]),
  roleTitle: "Staff Platform Engineer",
  schemaVersion: 1,
  scope: "sequence" as const,
  sources: Object.freeze([]),
});

describe("campaign copy drafter fake", () => {
  it("returns deterministic grounded copy and records the request", async () => {
    const fake = new FakeCampaignCopyDrafter("grounded");
    const result = await fake.draft(request);

    expect(result.outcome).toBe("succeeded");
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toBe(request);
  });

  it.each([
    ["grounded"],
    ["grounded_three_step"],
    ["invented_link"],
    ["compensation"],
    ["recipient_knowledge"],
    ["unverified_span"],
    ["policy_refused"],
  ] as const)(
    "returns schema-valid output for %s, so the refusal comes from the policy",
    async (scenario) => {
      const fake = new FakeCampaignCopyDrafter(scenario);
      const result = await fake.draft(request);

      expect(result.outcome).toBe("succeeded");
      if (result.outcome !== "succeeded") return;
      expect(
        campaignCopyDraftOutputSchema.safeParse(result.output).success,
      ).toBe(true);
    },
  );

  it("returns output the schema rejects only for the schema-violation scenario", async () => {
    const fake = new FakeCampaignCopyDrafter("schema_violation");
    const result = await fake.draft(request);

    expect(result.outcome).toBe("succeeded");
    if (result.outcome !== "succeeded") return;
    expect(campaignCopyDraftOutputSchema.safeParse(result.output).success).toBe(
      false,
    );
  });

  it("reaches any failure state through one object scenario", async () => {
    const fake = new FakeCampaignCopyDrafter();
    fake.setScenario({
      errorCode: "provider_credits_exhausted",
      kind: "failure",
      retryable: false,
    });

    await expect(fake.draft(request)).resolves.toStrictEqual({
      errorCode: "provider_credits_exhausted",
      outcome: "failed",
      retryable: false,
    });
  });
});
