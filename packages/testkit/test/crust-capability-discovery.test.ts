import { describe, expect, it, vi } from "vitest";
import {
  crustContactCapabilityFields,
  crustKnownResponseFields,
  crustSearchCapabilityFields,
} from "@provena/application";
import { createCrustCapabilityDiscovery } from "@provena/integrations/crust";
import { FakeCrustCapabilityDiscovery } from "../src/crust-capability-discovery-fake.ts";
import type { FakeCrustContactResponse } from "../src/contact-enrichment-fake.ts";

vi.mock("server-only", () => ({}));

function endpoint(
  path: string,
  effectiveRateLimitRpm: number,
  enabled: readonly string[],
) {
  return {
    path,
    status: "enabled",
    effective_rate_limit_rpm: effectiveRateLimitRpm,
    fields: { enabled: [...enabled], disabled: [] },
  };
}
const inventory: FakeCrustContactResponse = {
  kind: "response",
  status: 200,
  body: {
    api_version: "2025-11-01",
    token_limit_rpm: null,
    endpoints: [
      endpoint(
        "/person/search",
        30,
        crustSearchCapabilityFields.map((field) =>
          field === "professional_network.profile_picture_permalink"
            ? "basic_profile.profile_picture_permalink"
            : field,
        ),
      ),
      endpoint("/person/enrich", 15, crustKnownResponseFields),
      endpoint("/person/contact/enrich", 10, crustContactCapabilityFields),
    ],
  },
};
const context = {
  correlationId: "synthetic",
  deadline: new Date(30_000),
  tokenLimitRpm: null,
};
const credits = { account: { credits: 350 } };

// Receipts only: the fake does not project the company endpoint grants the real
// adapter adds to its value, which is outside what these cases cover.
describe("sourcing capability discovery fake", () => {
  it.each([
    {
      name: "requests remain in the window",
      status: 200,
      headers: { "x-ratelimit-remaining": "29", "x-ratelimit-reset": "60" },
      retryAfterMs: null,
    },
    {
      name: "the window is spent",
      status: 200,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "60" },
      retryAfterMs: 60_000,
    },
  ])(
    "reports the real receipt cooldown on the credits reply when $name",
    async ({ status, headers, retryAfterMs }) => {
      const reply: FakeCrustContactResponse = {
        kind: "response",
        status,
        body: credits,
        headers,
      };
      const fake = new FakeCrustCapabilityDiscovery(() => 0);
      fake.respondWith("permissions", inventory);
      fake.respondWith("credits", reply);
      const replies = [inventory, reply];
      const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
        const next = replies.shift();
        if (!next) throw new Error("unexpected extra dispatch");
        return new Response(JSON.stringify(next.body), {
          status: next.status,
          ...(next.headers === undefined ? {} : { headers: next.headers }),
        });
      });
      const real = createCrustCapabilityDiscovery({
        apiKey: "synthetic",
        fetchApi,
        now: () => 0,
        random: () => 0,
      });
      const observed = await fake.discover(context);
      expect(observed.receipts[1]?.metadata.retryAfterMs).toBe(retryAfterMs);
      expect(observed.receipts).toEqual(
        (await real.discover(context)).receipts,
      );
    },
  );

  it("reports no cooldown on a permissions reply while requests remain", async () => {
    const reply: FakeCrustContactResponse = {
      ...(inventory as Extract<FakeCrustContactResponse, { kind: "response" }>),
      headers: { "x-ratelimit-remaining": "29", "x-ratelimit-reset": "60" },
    };
    const fake = new FakeCrustCapabilityDiscovery(() => 0);
    fake.respondWith("permissions", reply);
    fake.respondWith("credits", {
      kind: "response",
      status: 200,
      body: credits,
    });
    const replies = [
      reply,
      { kind: "response" as const, status: 200, body: credits },
    ];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      const next = replies.shift();
      if (!next) throw new Error("unexpected extra dispatch");
      return new Response(JSON.stringify(next.body), {
        status: next.status,
        ...("headers" in next ? { headers: next.headers } : {}),
      });
    });
    const real = createCrustCapabilityDiscovery({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
      random: () => 0,
    });
    const observed = await fake.discover(context);
    expect(observed.receipts[0]?.metadata.retryAfterMs).toBeNull();
    expect(observed.receipts).toEqual((await real.discover(context)).receipts);
  });
});
