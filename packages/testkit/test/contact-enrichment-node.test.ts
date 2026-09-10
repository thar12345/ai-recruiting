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
    const { FakeContactEnrichmentProvider, FakeContactEnrichmentDiscovery } = await import("@provena/testkit");
    const fake = new FakeContactEnrichmentProvider(() => 0);
    const request = { profileUrl: "https://linkedin.com/in/synthetic" };
    const context = { correlationId: "synthetic", deadline: new Date(30000), tokenLimitRpm: null };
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
    const discovery = new FakeContactEnrichmentDiscovery(() => 0);
    assert.equal((await discovery.discover(context)).errorCode, "provider_not_entitled");
    discovery.respondWith("permissions", { kind: "response", status: 200, body: {
      api_version: "2025-11-01", token_limit_rpm: null, endpoints: [{
        path: "/person/contact/enrich", status: "enabled", effective_rate_limit_rpm: 15,
        fields: { enabled: ["contact.personal_emails.email", "contact.personal_emails.status"], disabled: [] }
      }]
    } });
    const available = await discovery.discover(context);
    assert.equal(available.outcome, "available");
    assert.equal(available.value.creditsRemaining, null);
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
