import assert from "node:assert/strict";
import test from "node:test";
import type { CrustCapabilityDiscoveryOutcome } from "@provena/application";
import { validateA5CanaryCrustAccount } from "./a5-crustdata-canary-account.ts";
const available: Extract<
  CrustCapabilityDiscoveryOutcome,
  { outcome: "available" }
> = {
  outcome: "available",
  value: {
    creditsRemaining: 1,
    inventory: {
      apiVersion: "2025-11-01",
      tokenLimitRpm: null,
      endpoints: {
        search: {
          capability: "search",
          path: "/person/search",
          access: "granted",
          effectiveRateLimitRpm: 30,
          fields: [],
        },
        profileEnrich: {
          capability: "profile_enrich",
          path: "/person/enrich",
          access: "unknown",
          effectiveRateLimitRpm: null,
          fields: [],
        },
        contactEnrichment: {
          capability: "contact_enrichment",
          path: "/person/contact/enrich",
          access: "denied",
          effectiveRateLimitRpm: null,
          fields: [],
        },
      },
    },
  },
  receipts: [
    {
      endpoint: "credits",
      httpStatus: 200,
      metadata: {
        creditsUsed: null,
        requestId: null,
        rateRemaining: null,
        retryAfterMs: null,
      },
    },
  ],
};
test("positive grant and known sufficient balance retain unknown usage and aggregate rate", () => {
  assert.equal(validateA5CanaryCrustAccount(available, 150), null);
  assert.equal(
    validateA5CanaryCrustAccount(
      {
        ...available,
        value: {
          ...available.value,
          inventory: { ...available.value.inventory, tokenLimitRpm: 30 },
        },
      },
      60,
    ),
    2000,
  );
});
for (const rate of [0, null])
  test(`a granted Search endpoint with ${rate} RPM cannot authorize a canary`, () => {
    assert.throws(
      () =>
        validateA5CanaryCrustAccount(
          {
            ...available,
            value: {
              ...available.value,
              inventory: {
                ...available.value.inventory,
                endpoints: {
                  ...available.value.inventory.endpoints,
                  search: {
                    ...available.value.inventory.endpoints.search,
                    effectiveRateLimitRpm: rate,
                  },
                },
              },
            },
          },
          60,
        ),
      /preflight unavailable/u,
    );
  });
for (const metadata of [
  { rateRemaining: 0 },
  { retryAfterMs: 10000 },
  { creditsUsed: 0.001 },
])
  test(`free discovery metadata blocks paid admission: ${Object.keys(metadata)[0]}`, () => {
    assert.throws(
      () =>
        validateA5CanaryCrustAccount(
          {
            ...available,
            receipts: [
              {
                ...available.receipts[0]!,
                metadata: { ...available.receipts[0]!.metadata, ...metadata },
              },
            ],
          },
          60,
        ),
      /unavailable/u,
    );
  });
test("a reserved balance refuses a paid canary below the reserve", () => {
  const balance = (creditsRemaining: number) => ({
    ...available,
    value: { ...available.value, creditsRemaining },
  });
  assert.equal(validateA5CanaryCrustAccount(balance(200), 90, 200), null);
  assert.throws(
    () => validateA5CanaryCrustAccount(balance(199.99), 90, 200),
    /preflight unavailable/u,
  );
});
for (const creditsRemaining of [null, 0.059])
  test(`balance ${creditsRemaining} cannot authorize two import matches`, () => {
    assert.throws(
      () =>
        validateA5CanaryCrustAccount(
          { ...available, value: { ...available.value, creditsRemaining } },
          60,
        ),
      /unavailable/u,
    );
  });
