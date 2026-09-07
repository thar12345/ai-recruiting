import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("imports and exercises the strict fake in plain Node while the real transport stays server-only", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `
    import assert from "node:assert/strict";
    globalThis.fetch = () => { throw new Error("Network forbidden in fake regression"); };
    const { FakeContactEnrichmentProvider } = await import("@provena/testkit");
    const fake = new FakeContactEnrichmentProvider(() => 0);
    const request = { profileUrl: "https://linkedin.com/in/synthetic" };
    const context = { correlationId: "synthetic", deadline: new Date(30000) };
    fake.respondWith({ kind: "response", status: 200, body: [{
      matched_on: request.profileUrl, match_type: "professional_network_profile_url",
      matches: [{ confidence_score: 1, person_data: { contact: {
        personal_emails: [{ email: "synthetic@example.test", status: "deliverable" }]
      } } }]
    }] });
    const accepted = await fake.enrich(request, context);
    assert.equal(accepted.outcome, "accepted");
    assert.equal(accepted.value.personalObservations[0].verification, "verified");
    fake.respondWith({ kind: "response", status: 200, body: [], headers: { "x-credits-used": "0.25" } });
    const malformed = await fake.enrich(request, context);
    assert.equal(malformed.errorCode, "provider_response_malformed");
    assert.equal(malformed.metadata.creditsUsed, 0.25);
    await assert.rejects(import("@provena/integrations/outreach/crust"), /Client Component/);
  `,
    ],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { NODE_OPTIONS: "" },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr || result.stdout).toBe(0);
});
