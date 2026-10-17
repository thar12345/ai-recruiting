import { describe, expect, it, vi } from "vitest";
import { createCrustAccountDiscovery } from "@provena/integrations/outreach/crust";
import { FakeContactEnrichmentDiscovery } from "../src/index.ts";
import type { FakeCrustContactResponse } from "../src/contact-enrichment-fake.ts";

vi.mock("server-only", () => ({}));

const allowed: FakeCrustContactResponse = {
  kind: "response",
  status: 200,
  body: {
    api_version: "2025-11-01",
    token_limit_rpm: null,
    endpoints: [
      {
        path: "/person/contact/enrich",
        category: "Person",
        status: "enabled",
        effective_rate_limit_rpm: 15,
        fields: {
          enabled: [
            "contact.personal_emails.email",
            "contact.personal_emails.status",
          ],
          disabled: ["contact.business_emails.email"],
        },
      },
    ],
  },
};
const context = {
  correlationId: "synthetic",
  deadline: new Date(30_000),
  tokenLimitRpm: null,
};

describe("strict network-free discovery fake", () => {
  it("defaults to disabled contact access and never dispatches a credit read", async () => {
    const fake = new FakeContactEnrichmentDiscovery(() => 0);
    expect(await fake.discover(context)).toMatchObject({
      errorCode: "provider_not_entitled",
    });
    expect(fake.dispatches).toEqual(["permissions"]);
  });

  it.each([
    {
      kind: "response",
      status: 200,
      body: { account: { credits: 9.25, wallets: [{ credits: 12 }] } },
    },
    { kind: "response", status: 200, body: { account: {} } },
    { kind: "response", status: 200, body: { account: { credits: 0 } } },
    { kind: "response", status: 200, body: { unrelated: "malformed" } },
    {
      kind: "response",
      status: 401,
      body: { message: "synthetic revoked key" },
    },
    {
      kind: "response",
      status: 403,
      body: { error: { type: "insufficient_credits" } },
    },
    {
      kind: "response",
      status: 429,
      body: {},
      headers: {
        "x-ratelimit-reset": "2.5",
        "x-request-id": "synthetic-request",
      },
    },
    {
      kind: "response",
      status: 200,
      body: {},
      headers: { "x-credits-used": "0.125" },
    },
    {
      kind: "response",
      status: 200,
      body: { account: { credits: 9.25 } },
      headers: { "x-ratelimit-remaining": "29", "x-ratelimit-reset": "60" },
    },
    {
      kind: "response",
      status: 200,
      body: { account: { credits: 9.25 } },
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "60" },
    },
    { kind: "response", status: 200, body: { oversized: "x".repeat(262145) } },
    { kind: "lost_response" },
  ] satisfies FakeCrustContactResponse[])(
    "matches real adapter validation for the credit response %#",
    async (credits) => {
      const fake = new FakeContactEnrichmentDiscovery(() => 0);
      fake.respondWith("permissions", allowed);
      fake.respondWith("credits", credits);
      const replies = [allowed, credits];
      const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
        const next = replies.shift();
        if (!next || next.kind === "lost_response")
          throw new Error("synthetic response lost");
        return new Response(JSON.stringify(next.body), {
          status: next.status,
          ...(next.headers === undefined ? {} : { headers: next.headers }),
        });
      });
      const real = createCrustAccountDiscovery({
        apiKey: "synthetic",
        fetchApi,
        now: () => 0,
        random: () => 0,
      });
      expect(await fake.discover(context)).toEqual(
        await real.discover(context),
      );
      expect(fake.dispatches).toEqual(["permissions", "credits"]);
      expect(fetchApi).toHaveBeenCalledTimes(2);
    },
  );

  it("matches real adapter cooldowns for a permissions reply while requests remain", async () => {
    const open: FakeCrustContactResponse = {
      ...allowed,
      headers: { "x-ratelimit-remaining": "29", "x-ratelimit-reset": "60" },
    };
    const credits: FakeCrustContactResponse = {
      kind: "response",
      status: 200,
      body: { account: { credits: 9.25 } },
    };
    const fake = new FakeContactEnrichmentDiscovery(() => 0);
    fake.respondWith("permissions", open);
    fake.respondWith("credits", credits);
    const replies = [open, credits];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(async () => {
      const next = replies.shift();
      if (!next) throw new Error("unexpected extra dispatch");
      return new Response(JSON.stringify(next.body), {
        status: next.status,
        ...(next.headers === undefined ? {} : { headers: next.headers }),
      });
    });
    const observed = await fake.discover(context);
    expect(observed.receipts[0]?.metadata.retryAfterMs).toBeNull();
    expect(observed).toEqual(
      await createCrustAccountDiscovery({
        apiKey: "synthetic",
        fetchApi,
        now: () => 0,
        random: () => 0,
      }).discover(context),
    );
  });

  it("does not dispatch with an expired deadline", async () => {
    const fake = new FakeContactEnrichmentDiscovery(() => 0);
    expect(await fake.discover({ ...context, deadline: new Date(0) })).toEqual({
      outcome: "failed",
      errorCode: "provider_timeout",
      observedAccess: null,
      creditsRemaining: null,
      receipts: [],
    });
    expect(fake.dispatches).toEqual([]);
  });
});
