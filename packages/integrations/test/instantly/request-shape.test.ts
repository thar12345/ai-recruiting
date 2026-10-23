import type { DomainOrderRequest } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  API_KEY,
  context,
  createHarness,
  DOMAIN,
  fixture,
  installNetworkGuard,
  jsonResponse,
} from "./support.ts";

installNetworkGuard();

const GOOGLE_ORDER: DomainOrderRequest = Object.freeze({
  domainName: DOMAIN,
  forwardingDomain: "northwind.io",
  mailboxes: Object.freeze([
    Object.freeze({ firstName: "Sarah", lastName: "Chen", localPart: "sarah" }),
    Object.freeze({
      firstName: "Sample",
      lastName: "Sender",
      localPart: "sample",
    }),
  ]),
  orderType: "dfy",
  product: "google",
});

const AIRMAIL_EXTRA_ORDER: DomainOrderRequest = Object.freeze({
  domainName: DOMAIN,
  mailboxes: Object.freeze([
    Object.freeze({
      firstName: "Fixture",
      lastName: "Person",
      localPart: "fixture",
    }),
  ]),
  orderType: "extra_accounts",
  product: "airmail",
});

const EXPECTED_GOOGLE_ITEMS = [
  {
    accounts: [
      { email_address_prefix: "sarah", first_name: "Sarah", last_name: "Chen" },
      {
        email_address_prefix: "sample",
        first_name: "Sample",
        last_name: "Sender",
      },
    ],
    domain: DOMAIN,
    email_provider: 1,
    forwarding_domain: "northwind.io",
  },
];

describe("order request shape", () => {
  it.each(["simulateDomainOrder", "placeDomainOrder"] as const)(
    "%s refuses invalid or self-forwarding destinations before dispatch",
    async (method) => {
      for (const forwardingDomain of [
        "",
        "localhost",
        DOMAIN,
        `https://${DOMAIN}/`,
        `https://${DOMAIN}/careers`,
        `http://${DOMAIN}:8080/Careers?team=Sales#Openings`,
        `${DOMAIN}/careers`,
        "https://user:password@northwind.io/careers",
        "javascript:alert(1)",
      ]) {
        const harness = createHarness(() =>
          jsonResponse(fixture("dfy-order-simulation-valid.json")),
        );

        await expect(
          harness.adapter[method](
            { ...GOOGLE_ORDER, forwardingDomain },
            context(),
          ),
        ).resolves.toEqual({
          errorCode: "provider_request_invalid",
          kind: "invalid_request",
          outcome: "rejected",
          retryable: false,
        });
        expect(harness.requests).toEqual([]);
        expect(harness.events[0]?.statusBucket).toBe("no_response");
      }
    },
  );

  it.each(["simulateDomainOrder", "placeDomainOrder"] as const)(
    "%s refuses a missing forwarding destination before dispatch",
    async (method) => {
      const harness = createHarness(() =>
        jsonResponse(fixture("dfy-order-simulation-valid.json")),
      );
      const order = {
        domainName: GOOGLE_ORDER.domainName,
        mailboxes: GOOGLE_ORDER.mailboxes,
        orderType: GOOGLE_ORDER.orderType,
        product: GOOGLE_ORDER.product,
      };

      await expect(
        // @ts-expect-error A stale caller can still omit this required field at runtime.
        harness.adapter[method](order, context()),
      ).resolves.toMatchObject({
        errorCode: "provider_request_invalid",
        outcome: "rejected",
        retryable: false,
      });
      expect(harness.requests).toEqual([]);
    },
  );

  it("simulates with simulation true, the order type, and Google as provider 1", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("dfy-order-simulation-valid.json")),
    );

    await harness.adapter.simulateDomainOrder(GOOGLE_ORDER, context());

    const request = harness.requests[0];
    expect(request?.method).toBe("POST");
    expect(request?.url.pathname).toBe("/api/v2/dfy-email-account-orders");
    expect(request?.body).toEqual({
      items: EXPECTED_GOOGLE_ITEMS,
      order_type: "dfy",
      simulation: true,
    });
  });

  it("places with simulation false and the same items", async () => {
    const harness = createHarness(() =>
      jsonResponse({
        ...(fixture("dfy-order-simulation-valid.json") as object),
        order_placed: true,
        simulation: false,
      }),
    );

    await harness.adapter.placeDomainOrder(GOOGLE_ORDER, context());

    expect(harness.requests[0]?.body).toEqual({
      items: EXPECTED_GOOGLE_ITEMS,
      order_type: "dfy",
      simulation: false,
    });
  });

  it.each([
    [" https://Northwind.io/ ", "https://northwind.io/"],
    [
      "https://Other-Company.test/Careers?team=Engineering#OpenRoles",
      "https://other-company.test/Careers?team=Engineering#OpenRoles",
    ],
    [
      "http://Other-Company.test:8080/Careers?team=Engineering#OpenRoles",
      "http://other-company.test:8080/Careers?team=Engineering#OpenRoles",
    ],
    ["Other-Company.test/Careers", "https://other-company.test/Careers"],
  ])(
    "preserves the destination %s identically in simulation and placement",
    async (forwardingDomain, expectedDestination) => {
      const harness = createHarness(() =>
        jsonResponse(fixture("dfy-order-simulation-valid.json")),
      );
      const order = { ...GOOGLE_ORDER, forwardingDomain };

      await harness.adapter.simulateDomainOrder(order, context());
      await harness.adapter.placeDomainOrder(order, context());

      expect(harness.requests.map((request) => request.body)).toEqual(
        [true, false].map((simulation) => ({
          items: EXPECTED_GOOGLE_ITEMS.map((item) => ({
            ...item,
            forwarding_domain: expectedDestination,
          })),
          order_type: "dfy",
          simulation,
        })),
      );
      const serializedEvents = JSON.stringify(harness.events);
      expect(serializedEvents).not.toContain(expectedDestination);
      expect(serializedEvents).not.toMatch(
        /northwind|other-company|Careers|Engineering|OpenRoles/u,
      );
    },
  );

  it("sends AirMail as provider 2 and passes the extra_accounts order type through", async () => {
    const harness = createHarness(() =>
      jsonResponse(
        fixture("dfy-order-simulation-extra-accounts-documented.json"),
      ),
    );

    await harness.adapter.simulateDomainOrder(AIRMAIL_EXTRA_ORDER, context());

    expect(harness.requests[0]?.body).toEqual({
      items: [
        {
          accounts: [
            {
              email_address_prefix: "fixture",
              first_name: "Fixture",
              last_name: "Person",
            },
          ],
          domain: DOMAIN,
          email_provider: 2,
        },
      ],
      order_type: "extra_accounts",
      simulation: true,
    });
  });

  it.each(["simulateDomainOrder", "placeDomainOrder"] as const)(
    "%s omits forwarding when adding mailboxes to an existing domain",
    async (method) => {
      const harness = createHarness(() =>
        jsonResponse(
          fixture("dfy-order-simulation-extra-accounts-documented.json"),
        ),
      );
      const order = {
        ...AIRMAIL_EXTRA_ORDER,
        forwardingDomain: "northwind.io",
      };

      // @ts-expect-error An extra-account caller cannot request a forwarding change.
      await harness.adapter[method](order, context());

      expect(harness.requests[0]?.body).toMatchObject({
        order_type: "extra_accounts",
      });
      expect(JSON.stringify(harness.requests[0]?.body)).not.toContain(
        "forwarding_domain",
      );
      expect(JSON.stringify(harness.requests[0]?.body)).not.toContain(
        "northwind.io",
      );
    },
  );

  it("authenticates every request with the key and keeps it out of telemetry", async () => {
    const harness = createHarness(() =>
      jsonResponse(fixture("dfy-order-simulation-valid.json")),
    );

    await harness.adapter.simulateDomainOrder(GOOGLE_ORDER, context());

    expect(harness.requests[0]?.headers.get("authorization")).toBe(
      `Bearer ${API_KEY}`,
    );
    expect(harness.requests[0]?.headers.get("content-type")).toBe(
      "application/json",
    );

    const serializedEvents = JSON.stringify(harness.events);
    expect(harness.events).toHaveLength(1);
    expect(serializedEvents).not.toContain(API_KEY);
    expect(serializedEvents).not.toMatch(/bearer|authorization/iu);
    expect(serializedEvents).not.toContain(DOMAIN);
    expect(serializedEvents).not.toContain("northwind.io");
    expect(serializedEvents).not.toMatch(/sarah|chen|sample|sender|@/iu);
  });
});
