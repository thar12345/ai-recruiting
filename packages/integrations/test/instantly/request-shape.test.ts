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
  },
];

describe("order request shape", () => {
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
    expect(serializedEvents).not.toMatch(/sarah|chen|sample|sender|@/iu);
  });
});
