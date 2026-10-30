import type { DomainOrderRequest } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  context,
  createHarness,
  DOMAIN,
  fixture,
  fixtureWith,
  installNetworkGuard,
  jsonResponse,
  type RecordedRequest,
} from "./support.ts";

installNetworkGuard();

const ORDER: DomainOrderRequest = Object.freeze({
  domainName: DOMAIN,
  forwardingDomain: "northwind.io",
  mailboxes: Object.freeze([
    Object.freeze({ firstName: "Sarah", lastName: "Chen", localPart: "sarah" }),
    Object.freeze({
      firstName: "Sample",
      lastName: "Sender",
      localPart: "sample",
    }),
    Object.freeze({
      firstName: "Fixture",
      lastName: "Person",
      localPart: "fixture",
    }),
  ]),
  orderType: "dfy",
  product: "google",
});

function orderedDomainRow(overrides: Record<string, unknown> = {}) {
  return {
    domain: DOMAIN,
    forwarding_domain: null,
    forwarding_mode: null,
    is_pre_warmed_up: false,
    timestamp_cancelled: null,
    timestamp_created: "2026-09-02T12:00:00.000Z",
    workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ...overrides,
  };
}

function orderedAccountRow(overrides: Record<string, unknown> = {}) {
  return {
    domain: DOMAIN,
    email: `sarah@${DOMAIN}`,
    email_provider: 1,
    first_name: "Sarah",
    id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    is_pre_warmed_up: false,
    last_name: "Chen",
    timestamp_cancelled: "",
    timestamp_created: "2026-09-02T12:00:00.000Z",
    ...overrides,
  };
}

describe("checkDomainAvailability", () => {
  it("maps an available domain and sends only that domain", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("domain-check-available.json")),
    );

    const outcome = await harness.adapter.checkDomainAvailability(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { available: true, domainName: DOMAIN },
    });
    expect(harness.requests).toHaveLength(1);
    expect(harness.requests[0]?.method).toBe("POST");
    expect(harness.requests[0]?.url.pathname).toBe(
      "/api/v2/dfy-email-account-orders/domains/check",
    );
    expect(harness.requests[0]?.body).toEqual({ domains: [DOMAIN] });
    expect(harness.events).toEqual([
      expect.objectContaining({
        code: null,
        method: "check_domain_availability",
        outcome: "accepted",
        provider: "instantly",
        statusBucket: "http_2xx",
        unknownEnumCount: 0,
      }),
    ]);
  });

  it("maps a registered domain to taken", async () => {
    const harness = createHarness(() =>
      jsonResponse({ results: [{ available: false, domain: DOMAIN }] }),
    );

    const outcome = await harness.adapter.checkDomainAvailability(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { available: false, domainName: DOMAIN, reason: "taken" },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(0);
  });

  it("maps a trademark block to restricted", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        results: [
          {
            available: false,
            domain: DOMAIN,
            restricted_keyword: "provena",
            unavailable_reason: "restricted",
          },
        ],
      }),
    );

    const outcome = await harness.adapter.checkDomainAvailability(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { available: false, domainName: DOMAIN, reason: "restricted" },
    });
  });

  it("folds an undocumented unavailability reason to taken and counts it", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        results: [
          { available: false, domain: DOMAIN, unavailable_reason: "premium" },
        ],
      }),
    );

    const outcome = await harness.adapter.checkDomainAvailability(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { available: false, domainName: DOMAIN, reason: "taken" },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(1);
  });

  it("rejects a result set that does not answer for the asked domain", async () => {
    const harness = createHarness(() =>
      jsonResponse({ results: [{ available: true, domain: "other.com" }] }),
    );

    const outcome = await harness.adapter.checkDomainAvailability(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome).toEqual({
      errorCode: "provider_response_malformed",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
    assertNoPersonalData("outcome", outcome);
  });
});

describe("suggestSimilarDomains", () => {
  it("returns the provider's list unchanged", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        domains: ["provenacareers-hq.com", "provenacareers.org"],
      }),
    );

    const outcome = await harness.adapter.suggestSimilarDomains(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: ["provenacareers-hq.com", "provenacareers.org"],
    });
    expect(harness.requests[0]?.url.pathname).toBe(
      "/api/v2/dfy-email-account-orders/domains/similar",
    );
    expect(harness.requests[0]?.body).toEqual({ domain: DOMAIN });
  });
});

describe("simulateDomainOrder", () => {
  it("maps a valid quote to counts and drops every price", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("dfy-order-simulation-valid.json")),
    );

    const outcome = await harness.adapter.simulateDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { accountsOrdered: 3, domainsOrdered: 1, valid: true },
    });
    expect(JSON.stringify(outcome)).not.toMatch(/price|total|payment|card/iu);
  });

  it("maps a blank last name to a mailbox rejection", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("dfy-order-simulation-invalid-accounts.json")),
    );

    const outcome = await harness.adapter.simulateDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: {
        mailboxReasons: [{ localPart: "sarah", reason: "last_name_required" }],
        reason: "mailbox_invalid",
        valid: false,
      },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(0);
  });

  it.each([
    ["unavailable_domains", "domain_unavailable"],
    ["blacklist_domains", "domain_restricted"],
    ["invalid_domains", "domain_invalid"],
    ["invalid_forwarding_domains", "domain_invalid"],
    ["payment_failed", "payment_failed"],
    ["provider_unavailable", "provider_unavailable"],
    ["unsupported_provider", "unsupported"],
  ] as const)("maps order_error %s to %s", async (orderError, reason) => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("dfy-order-simulation-invalid-accounts.json", {
          invalid_accounts: [],
          order_error: orderError,
          unavailable_domains:
            orderError === "unavailable_domains" ? [DOMAIN] : [],
        }),
      ),
    );

    const outcome = await harness.adapter.simulateDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { mailboxReasons: [], reason, valid: false },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(0);
  });

  it("folds an undocumented order_error to unsupported and counts it", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("dfy-order-simulation-invalid-accounts.json", {
          invalid_accounts: [],
          order_error: "quota_exceeded",
        }),
      ),
    );

    const outcome = await harness.adapter.simulateDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { mailboxReasons: [], reason: "unsupported", valid: false },
    });
    expect(harness.events[0]?.unknownEnumCount).toBe(1);
  });

  it("treats a quote that needs a browser checkout as a payment failure", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("dfy-order-simulation-valid.json", {
          checkout_required: true,
        }),
      ),
    );

    const outcome = await harness.adapter.simulateDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { mailboxReasons: [], reason: "payment_failed", valid: false },
    });
  });

  it("maps an unexplained prose reason to other", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("dfy-order-simulation-invalid-accounts.json", {
          invalid_accounts: [
            {
              domain: DOMAIN,
              email: "sample@example.invalid",
              first_name: "Sample",
              last_name: "Sender",
              reason: "Prefix contains an unsupported character",
            },
          ],
        }),
      ),
    );

    const outcome = await harness.adapter.simulateDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: {
        mailboxReasons: [{ localPart: "sample", reason: "other" }],
        reason: "mailbox_invalid",
        valid: false,
      },
    });
  });
});

describe("placeDomainOrder", () => {
  it.each([408, 500, 503])(
    "keeps HTTP %i after a paid order ambiguous for reconciliation",
    async (status) => {
      const harness = createHarness(() =>
        jsonResponse({ error: "unconfirmed" }, status),
      );
      await expect(
        harness.adapter.placeDomainOrder(ORDER, context()),
      ).resolves.toMatchObject({
        outcome: "ambiguous",
      });
      expect(harness.requests).toHaveLength(1);
      expect(harness.events[0]).toMatchObject({
        outcome: "ambiguous",
        statusBucket: status === 408 ? "http_4xx" : "http_5xx",
      });
    },
  );

  it.each(["missing fields", "invalid JSON"])(
    "keeps a successful paid order with %s ambiguous",
    async (shape) => {
      const harness = createHarness(() =>
        shape === "missing fields"
          ? jsonResponse({ order_placed: true })
          : new Response("{", {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
      );
      await expect(
        harness.adapter.placeDomainOrder(ORDER, context()),
      ).resolves.toMatchObject({
        outcome: "ambiguous",
      });
      expect(harness.requests).toHaveLength(1);
      expect(harness.events[0]).toMatchObject({
        outcome: "ambiguous",
        statusBucket: "http_2xx",
      });
    },
  );

  it.each([401, 402, 429])(
    "retains definite HTTP %i rejection for orders",
    async (status) => {
      const harness = createHarness(() =>
        jsonResponse({ error: "rejected" }, status),
      );
      await expect(
        harness.adapter.placeDomainOrder(ORDER, context()),
      ).resolves.toMatchObject({
        outcome: "rejected",
        errorCode: `provider_http_${String(status)}`,
      });
      expect(harness.requests).toHaveLength(1);
    },
  );

  it("does not apply order ambiguity to a failed no-charge simulation", async () => {
    const harness = createHarness(() =>
      jsonResponse({ error: "unavailable" }, 503),
    );
    await expect(
      harness.adapter.simulateDomainOrder(ORDER, context()),
    ).resolves.toMatchObject({
      outcome: "rejected",
      errorCode: "provider_http_503",
      retryable: true,
    });
  });

  it("maps a placed order to counts", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("dfy-order-simulation-valid.json", {
          order_placed: true,
          simulation: false,
        }),
      ),
    );

    const outcome = await harness.adapter.placeDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: { accountsOrdered: 3, domainsOrdered: 1, placed: true },
    });
    expect(JSON.stringify(outcome)).not.toMatch(/price|total|payment|card/iu);
  });

  it("maps an order the provider did not place to its reason", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixtureWith("dfy-order-simulation-invalid-accounts.json", {
          simulation: false,
        }),
      ),
    );

    const outcome = await harness.adapter.placeDomainOrder(ORDER, context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: {
        mailboxReasons: [{ localPart: "sarah", reason: "last_name_required" }],
        placed: false,
        reason: "mailbox_invalid",
      },
    });
  });
});

describe("listOrderedDomains", () => {
  it("preserves the complete forwarding destination for reconciliation", async () => {
    const forwardingDomain =
      "https://other-company.test/Careers?team=Engineering#OpenRoles";
    const harness = createHarness(() =>
      jsonResponse({
        items: [orderedDomainRow({ forwarding_domain: forwardingDomain })],
        next_starting_after: "",
      }),
    );

    const outcome = await harness.adapter.listOrderedDomains(context());

    expect(outcome).toMatchObject({
      outcome: "accepted",
      value: [{ forwardingDomain }],
    });
    expect(JSON.stringify(harness.events)).not.toMatch(
      /other-company|Careers|Engineering|OpenRoles/u,
    );
  });

  it("maps an empty estate", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("dfy-orders-empty.json")),
    );

    const outcome = await harness.adapter.listOrderedDomains(context());

    expect(outcome).toEqual({ outcome: "accepted", value: [] });
    expect(harness.requests[0]?.method).toBe("GET");
    expect(harness.requests[0]?.url.pathname).toBe(
      "/api/v2/dfy-email-account-orders",
    );
    expect(harness.requests[0]?.url.searchParams.get("limit")).toBe("100");
  });

  it("follows the cursor across pages and maps each row", async () => {
    const harness = createHarness((request) =>
      request.url.searchParams.get("starting_after") === null
        ? jsonResponse({
            items: [orderedDomainRow()],
            next_starting_after: "cursor-1",
          })
        : jsonResponse({
            items: [
              orderedDomainRow({
                domain: "provenacareers-retired.com",
                forwarding_domain: "provena.example",
                is_pre_warmed_up: true,
                timestamp_cancelled: "2026-09-10T09:00:00.000Z",
              }),
            ],
            next_starting_after: "",
          }),
    );

    const outcome = await harness.adapter.listOrderedDomains(context());

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        {
          cancelledAt: null,
          createdAt: new Date("2026-09-02T12:00:00.000Z"),
          domainName: DOMAIN,
          forwardingDomain: null,
          preWarmedUp: false,
        },
        {
          cancelledAt: new Date("2026-09-10T09:00:00.000Z"),
          createdAt: new Date("2026-09-02T12:00:00.000Z"),
          domainName: "provenacareers-retired.com",
          forwardingDomain: "provena.example",
          preWarmedUp: true,
        },
      ],
    });
    expect(harness.requests).toHaveLength(2);
    expect(harness.requests[1]?.url.searchParams.get("starting_after")).toBe(
      "cursor-1",
    );
    expect(harness.events).toHaveLength(1);
  });

  it("refuses a cursor that never ends instead of reading forever", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        items: [orderedDomainRow()],
        next_starting_after: "again",
      }),
    );

    const outcome = await harness.adapter.listOrderedDomains(context());

    expect(outcome).toEqual({
      errorCode: "provider_list_exceeded_page_limit",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
    expect(harness.requests).toHaveLength(20);
  });
});

describe("listOrderedAccounts", () => {
  it("keeps only the asked domain's rows and never asks for passwords", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        items: [
          orderedAccountRow(),
          orderedAccountRow({
            domain: "other-client.com",
            email: "sample@other-client.com",
          }),
          orderedAccountRow({
            email: `fixture@${DOMAIN}`,
            email_provider: 2,
            first_name: "Fixture",
            last_name: "Person",
            timestamp_cancelled: "2026-09-11T10:00:00.000Z",
          }),
        ],
        next_starting_after: "",
      }),
    );

    const outcome = await harness.adapter.listOrderedAccounts(
      { domainName: DOMAIN.toUpperCase() },
      context(),
    );

    expect(outcome).toEqual({
      outcome: "accepted",
      value: [
        {
          cancelledAt: null,
          createdAt: new Date("2026-09-02T12:00:00.000Z"),
          domainName: DOMAIN,
          email: `sarah@${DOMAIN}`,
          firstName: "Sarah",
          lastName: "Chen",
          preWarmedUp: false,
          product: "google",
        },
        {
          cancelledAt: new Date("2026-09-11T10:00:00.000Z"),
          createdAt: new Date("2026-09-02T12:00:00.000Z"),
          domainName: DOMAIN,
          email: `fixture@${DOMAIN}`,
          firstName: "Fixture",
          lastName: "Person",
          preWarmedUp: false,
          product: "airmail",
        },
      ],
    });
    const request: RecordedRequest | undefined = harness.requests[0];
    expect(request?.url.pathname).toBe(
      "/api/v2/dfy-email-account-orders/accounts",
    );
    expect(request?.url.searchParams.get("with_passwords")).toBe("false");
    expect(harness.events[0]?.unknownEnumCount).toBe(0);
  });

  it("folds a product Provena never orders to google and counts it", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        items: [orderedAccountRow({ email_provider: 3 })],
        next_starting_after: "",
      }),
    );

    const outcome = await harness.adapter.listOrderedAccounts(
      { domainName: DOMAIN },
      context(),
    );

    expect(outcome.outcome).toBe("accepted");
    expect(outcome.outcome === "accepted" && outcome.value[0]?.product).toBe(
      "google",
    );
    expect(harness.events[0]?.unknownEnumCount).toBe(1);
  });
});
