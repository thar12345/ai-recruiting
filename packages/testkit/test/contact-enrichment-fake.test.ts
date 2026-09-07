import { describe, expect, it } from "vitest";
import { FakeContactEnrichmentProvider } from "../src/index.ts";

const request = { profileUrl: "https://linkedin.com/in/synthetic" };
const context = { correlationId: "synthetic", deadline: new Date(30_000) };

describe("synthetic Crust provider", () => {
  it("defaults to unavailable entitlement and never silently invents a match", async () => {
    const fake = new FakeContactEnrichmentProvider(() => 0);
    expect(await fake.enrich(request, context)).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_entitled",
      dispatched: true,
    });
    expect(fake.requests).toHaveLength(1);
    expect(fake.dispatches).toHaveLength(1);
  });
  it("parses real wire shapes, keeping uncertain addresses out of accepted values", async () => {
    const fake = new FakeContactEnrichmentProvider(() => 0);
    fake.respondWith({
      kind: "response",
      status: 200,
      body: [
        {
          matched_on: request.profileUrl,
          match_type: "professional_network_profile_url",
          matches: [
            {
              confidence_score: 0.9,
              person_data: {
                contact: {
                  personal_emails: [
                    { email: "private@example.test", status: "catch_all" },
                  ],
                },
              },
            },
          ],
        },
      ],
    });
    const result = await fake.enrich(request, context);
    expect(result).toMatchObject({
      outcome: "accepted",
      value: { identityMatch: "uncertain", personalObservations: [] },
    });
    expect(JSON.stringify(result)).not.toContain("private@example.test");
  });
  it("rejects malformed paid fixtures through the production parser without losing cost", async () => {
    const fake = new FakeContactEnrichmentProvider(() => 0);
    fake.respondWith({
      kind: "response",
      status: 200,
      body: [],
      headers: { "x-credits-used": "0.25" },
    });
    expect(await fake.enrich(request, context)).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      metadata: { creditsUsed: 0.25 },
    });
    fake.respondWith({ kind: "lost_response" });
    expect(await fake.enrich(request, context)).toMatchObject({
      outcome: "ambiguous",
      metadata: { creditsUsed: null },
    });
    expect(fake.dispatches).toHaveLength(2);
  });
});
