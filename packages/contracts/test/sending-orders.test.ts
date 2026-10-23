import { describe, expect, it } from "vitest";

import {
  selectSuggestedDomains,
  sendingOrderRequestSchema,
  sendingOrderResponseSchema,
} from "../src/index.js";

const mailbox = Object.freeze({
  firstName: "Synthetic",
  lastName: "Recruiter",
  localPart: "recruiting",
});

describe("sending order request schema", () => {
  it("accepts a domain check and normalizes the domain name", () => {
    expect(
      sendingOrderRequestSchema.parse({
        domainName: " NorthwindCareers.com ",
        mode: "domain",
      }),
    ).toEqual({ domainName: "northwindcareers.com", mode: "domain" });
  });

  it("accepts an order simulation and normalizes each local part", () => {
    expect(
      sendingOrderRequestSchema.parse({
        domainName: "northwindcareers.com",
        forwardingDomain: " https://Northwind.io/ ",
        mailboxes: [{ ...mailbox, localPart: " Sarah.Chen " }],
        mode: "simulate",
        product: "google",
      }),
    ).toEqual({
      domainName: "northwindcareers.com",
      forwardingDomain: "https://northwind.io/",
      mailboxes: [{ ...mailbox, localPart: "sarah.chen" }],
      mode: "simulate",
      product: "google",
    });
  });

  it.each([
    [
      "https://Jobs.Example.test:8443/Careers?Team=Sales#Openings",
      "https://jobs.example.test:8443/Careers?Team=Sales#Openings",
    ],
    ["jobs.example.test/careers", "https://jobs.example.test/careers"],
    [
      "http://jobs.example.test:8080/Careers",
      "http://jobs.example.test:8080/Careers",
    ],
  ])(
    "preserves external website destination %s",
    (forwardingDomain, expected) => {
      expect(
        sendingOrderRequestSchema.parse({
          domainName: "northwindcareers.com",
          forwardingDomain,
          mailboxes: [mailbox],
          mode: "simulate",
          product: "google",
        }),
      ).toMatchObject({ forwardingDomain: expected });
    },
  );

  it.each([
    ["missing", undefined],
    ["null", null],
    ["blank", " "],
    ["local host", "localhost"],
    ["self-forwarding", "https://NORTHWINDCAREERS.com/"],
    ["self-forwarding path", "https://northwindcareers.com/careers"],
    ["invalid port", "https://northwind.io:65536/careers"],
    ["credentials", "https://person:password@northwind.io"],
  ])("rejects a %s forwarding destination", (_label, forwardingDomain) => {
    expect(
      sendingOrderRequestSchema.safeParse({
        domainName: "northwindcareers.com",
        forwardingDomain,
        mailboxes: [mailbox],
        mode: "simulate",
        product: "google",
      }).success,
    ).toBe(false);
  });

  it.each([
    ["an unknown mode", { domainName: "northwindcareers.com", mode: "order" }],
    ["a bare label", { domainName: "northwindcareers", mode: "domain" }],
    ["an extra key", { domainName: "a.com", mode: "domain", price: 1 }],
    [
      "no mailboxes",
      {
        domainName: "a.com",
        forwardingDomain: "northwind.io",
        mailboxes: [],
        mode: "simulate",
        product: "google",
      },
    ],
    [
      "six mailboxes",
      {
        domainName: "a.com",
        forwardingDomain: "northwind.io",
        mailboxes: Array.from({ length: 6 }, (_, index) => ({
          ...mailbox,
          localPart: `inbox${String(index)}`,
        })),
        mode: "simulate",
        product: "google",
      },
    ],
    [
      "a plus-addressed local part",
      {
        domainName: "a.com",
        forwardingDomain: "northwind.io",
        mailboxes: [{ ...mailbox, localPart: "recruiting+tag" }],
        mode: "simulate",
        product: "google",
      },
    ],
    [
      "a blank first name",
      {
        domainName: "a.com",
        forwardingDomain: "northwind.io",
        mailboxes: [{ ...mailbox, firstName: "  " }],
        mode: "simulate",
        product: "google",
      },
    ],
    [
      "an unknown product",
      {
        domainName: "a.com",
        forwardingDomain: "northwind.io",
        mailboxes: [mailbox],
        mode: "simulate",
        product: "outlook",
      },
    ],
  ])("rejects %s", (_label, request) => {
    expect(sendingOrderRequestSchema.safeParse(request).success).toBe(false);
  });
});

describe("sending order response schema", () => {
  it.each([
    { outcome: "available" },
    { outcome: "suggestions", suggestions: ["northwindhiring.com"] },
    { outcome: "taken", suggestions: ["northwind-careers.com", "nw.org"] },
    { outcome: "taken", suggestions: [] },
    { outcome: "restricted" },
    { outcome: "valid" },
    {
      mailboxReasons: [{ localPart: "sarah", reason: "prefix_invalid" }],
      outcome: "invalid",
      reason: "mailbox_invalid",
    },
    { outcome: "unverified", reason: "not_configured" },
    { outcome: "unverified", reason: "rate_limited" },
  ])("accepts %j unchanged", (response) => {
    expect(sendingOrderResponseSchema.parse(response)).toEqual(response);
  });

  it.each([
    ["a price beside a valid outcome", { outcome: "valid", price: 9.5 }],
    [
      "a price beside suggestions",
      { outcome: "suggestions", suggestions: [], price: 9.5 },
    ],
    [
      "a total beside a taken outcome",
      { outcome: "taken", suggestions: [], total: 12 },
    ],
    [
      "a sixth suggestion",
      {
        outcome: "taken",
        suggestions: ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"],
      },
    ],
    ["a .net suggestion", { outcome: "taken", suggestions: ["a.net"] }],
    [
      "an unnormalized suggestion",
      { outcome: "taken", suggestions: ["Northwind.com"] },
    ],
    [
      "provider_unavailable as an invalid reason",
      {
        mailboxReasons: [],
        outcome: "invalid",
        reason: "provider_unavailable",
      },
    ],
    ["an unknown unverified reason", { outcome: "unverified", reason: "down" }],
    ["an unknown outcome", { outcome: "priced" }],
  ])("rejects %s", (_label, response) => {
    expect(sendingOrderResponseSchema.safeParse(response).success).toBe(false);
  });
});

describe("selectSuggestedDomains", () => {
  it("keeps at most five .com or .org names in the provider's order", () => {
    expect(
      selectSuggestedDomains([
        "a.net",
        "b.com",
        "c.org",
        "D.com",
        "e.io",
        "f.com",
        "g.org",
        "h.com",
        "i.com",
      ]),
    ).toEqual(["b.com", "c.org", "f.com", "g.org", "h.com"]);
  });
});
