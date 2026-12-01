// @vitest-environment node

import { timingSafeEqual } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadWorkflowsConfig } from "@provena/config/workflows";
import { sendingOrderResponseSchema } from "@provena/contracts";
import { createInstantlySendingInfrastructure } from "@provena/integrations/outreach/instantly";
import {
  assertNoPersonalData,
  FakeSendingInfrastructureProvider,
} from "@provena/testkit";

import { workflowsLogger } from "../../../../observability";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const internalServiceToken = "fake-local-only-internal-token";
const instantlyApiKey = "fake-local-only-instantly-key";

const baseConfig = Object.freeze({
  snd06InactiveCampaignEnabled: false,
  sendingReleaseEnabled: false,
  triageClassifierEnabled: false,
  triageReplySendEnabled: false,
  autonomousSourcingRolePersonasEnabled: false,
  slackClientApprovalEnabled: false,
  heyReachConnectionEnabled: false,
  heyReachManualReplyEnabled: false,
  heyReachPreparationEnabled: false,
  heyReachInboxEnabled: false,
  heyReachControlsEnabled: false,
  heyReachDeliveryEnabled: false,
  contactEnrichmentEnabled: false,
  marketRefreshEnabled: false,
  talentIntelligenceEnabled: false,
  instantlyProviderExecutionEnabled: true,
  appEnv: "local",
  appOrigin: "http://127.0.0.1:3000",
  appVersion: "local-development",
  healthcheckToken: "fake-local-only",
  inngestBaseUrl: "http://127.0.0.1:8288",
  inngestDev: true,
  inngestEventKey: "fake-local-only",
  inngestSigningKey: "fake-local-only",
  internalServiceToken,
  logLevel: "debug",
  otelServiceName: "provena-workflows",
  workerDatabaseUrl:
    "postgresql://provena_worker_login:fake-local-only@127.0.0.1:54322/postgres?sslmode=disable",
} as const);

vi.mock("@provena/config/workflows", () => ({
  loadWorkflowsConfig: vi.fn(),
}));

vi.mock("@provena/integrations/outreach/instantly", () => ({
  createInstantlySendingInfrastructure: vi.fn(),
}));

vi.mock("../../../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { POST } from "./route";

const loadConfig = vi.mocked(loadWorkflowsConfig);
const createAdapter = vi.mocked(createInstantlySendingInfrastructure);
const logger = vi.mocked(workflowsLogger);
const compare = vi.mocked(timingSafeEqual);

const domainName = "northwindcareers.com";
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const mailboxes = [
  { firstName: "Synthetic", lastName: "Recruiter", localPart: "recruiting" },
  { firstName: "Sample", lastName: "Sourcer", localPart: "sourcing" },
];
const domainRequest = { domainName, mode: "domain" } as const;
const simulateRequest = {
  domainName,
  forwardingDomain: "northwind.io",
  mailboxes,
  mode: "simulate",
  product: "google",
} as const;

let fake: FakeSendingInfrastructureProvider;

beforeEach(() => {
  fake = new FakeSendingInfrastructureProvider();
  createAdapter.mockReturnValue(fake);
  loadConfig.mockReturnValue({ ...baseConfig, instantlyApiKey });
});

function post(
  body: string,
  options: Readonly<{ authorization?: string | null }> = {},
): Promise<Response> {
  const authorization =
    options.authorization === undefined
      ? `Bearer ${internalServiceToken}`
      : options.authorization;
  return POST(
    new NextRequest("http://127.0.0.1:3001/api/internal/sending-orders", {
      body,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
        ...(authorization === null ? {} : { authorization }),
      },
      method: "POST",
    }),
  );
}

async function completed(response: Response): Promise<unknown> {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: unknown = await response.json();
  expect(sendingOrderResponseSchema.parse(body)).toEqual(body);
  expect(JSON.stringify(body)).not.toMatch(/price|total|cost|amount/iu);
  return body;
}

function loggedRecords(): readonly unknown[] {
  return [
    ...logger.debug.mock.calls,
    ...logger.info.mock.calls,
    ...logger.warn.mock.calls,
    ...logger.error.mock.calls,
  ];
}

function expectSanitizedLogs(): void {
  const records = loggedRecords();
  expect(records.length).toBeGreaterThan(0);
  const serialized = JSON.stringify(records);
  expect(serialized).not.toContain(domainName);
  expect(serialized).not.toContain("northwind");
  expect(serialized).not.toContain(internalServiceToken);
  expect(serialized).not.toContain(instantlyApiKey);
  for (const mailbox of mailboxes) {
    expect(serialized).not.toContain(mailbox.firstName);
    expect(serialized).not.toContain(mailbox.lastName);
    expect(serialized).not.toContain(mailbox.localPart);
  }
  for (const record of records) {
    assertNoPersonalData("sending-orders log record", record);
  }
}

describe("POST /api/internal/sending-orders", () => {
  describe("authorization", () => {
    it("refuses a missing header with an empty 401 and never builds the adapter", async () => {
      const response = await post(JSON.stringify(domainRequest), {
        authorization: null,
      });

      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(createAdapter).not.toHaveBeenCalled();
      expect(fake.calls).toEqual([]);
      expectSanitizedLogs();
    });

    it.each([
      ["a wrong token", "Bearer fake-local-only-wrong-token"],
      ["a prefix of the token", `Bearer ${internalServiceToken.slice(0, -1)}`],
      ["the token with a suffix", `Bearer ${internalServiceToken}x`],
      ["a non-bearer scheme", `Basic ${internalServiceToken}`],
      ["a bare token", internalServiceToken],
    ])("refuses %s", async (_label, authorization) => {
      const response = await post(JSON.stringify(domainRequest), {
        authorization,
      });

      expect(response.status).toBe(401);
      expect(await response.text()).toBe("");
      expect(createAdapter).not.toHaveBeenCalled();
      expect(fake.calls).toEqual([]);
    });

    it("compares SHA-256 digests in constant time", async () => {
      await post(JSON.stringify(domainRequest), {
        authorization: "Bearer fake-local-only-wrong-token",
      });

      expect(compare).toHaveBeenCalledTimes(1);
      const [expected, presented] = compare.mock.calls[0] ?? [];
      expect(expected).toBeInstanceOf(Buffer);
      expect(presented).toBeInstanceOf(Buffer);
      expect(expected).toHaveLength(32);
      expect(presented).toHaveLength(32);
    });
  });

  describe("request validation", () => {
    it("refuses a body above 8 KiB with 413 before reading it as JSON", async () => {
      const oversized = JSON.stringify({
        ...domainRequest,
        padding: "x".repeat(8 * 1024),
      });

      const response = await post(oversized);

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toEqual({ status: "too_large" });
      expect(fake.calls).toEqual([]);
    });

    it.each([
      ["malformed JSON", "{"],
      ["an unknown mode", JSON.stringify({ domainName, mode: "order" })],
      ["an extra key", JSON.stringify({ ...domainRequest, price: 1 })],
      [
        "a missing forwarding domain",
        JSON.stringify({ ...simulateRequest, forwardingDomain: undefined }),
      ],
      [
        "an invalid forwarding domain",
        JSON.stringify({ ...simulateRequest, forwardingDomain: "localhost" }),
      ],
      [
        "a self-forwarding domain",
        JSON.stringify({
          ...simulateRequest,
          forwardingDomain: `https://${domainName}`,
        }),
      ],
      [
        "a self-forwarding page URL",
        JSON.stringify({
          ...simulateRequest,
          forwardingDomain: `https://${domainName}/Careers?team=Engineering#OpenRoles`,
        }),
      ],
      [
        "an invalid local part",
        JSON.stringify({
          ...simulateRequest,
          mailboxes: [{ ...mailboxes[0], localPart: "no+plus" }],
        }),
      ],
      ["an empty body", ""],
    ])("refuses %s with 400 and no echo", async (_label, body) => {
      const response = await post(body);

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        status: "invalid_request",
      });
      expect(fake.calls).toEqual([]);
      expectSanitizedLogs();
    });
  });

  describe("without a provider key", () => {
    it("answers unverified/not_configured and never constructs the adapter", async () => {
      loadConfig.mockReturnValue(baseConfig);

      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({ outcome: "unverified", reason: "not_configured" });
      expect(createAdapter).not.toHaveBeenCalled();
      expect(fake.calls).toEqual([]);
    });
  });

  describe("with provider execution disabled", () => {
    it("answers unverified/not_configured and retains the unused key", async () => {
      loadConfig.mockReturnValue({
        ...baseConfig,
        instantlyApiKey,
        instantlyProviderExecutionEnabled: false,
      });

      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({ outcome: "unverified", reason: "not_configured" });
      expect(createAdapter).not.toHaveBeenCalled();
      expect(fake.calls).toEqual([]);
    });
  });

  describe("domain mode", () => {
    it("answers available", async () => {
      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({ outcome: "available" });
      expect(createAdapter).toHaveBeenCalledWith(
        expect.objectContaining({ apiKey: instantlyApiKey, fetchApi: fetch }),
      );
      expect(fake.calls.map((call) => call.method)).toEqual([
        "checkDomainAvailability",
      ]);
      expectSanitizedLogs();
    });

    it("carries the correlation ID and a ten-second deadline into the call", async () => {
      const before = Date.now();
      await completed(await post(JSON.stringify(domainRequest)));

      const context = fake.calls[0]?.context;
      expect(context?.correlationId).toBe(correlationId);
      expect(context?.deadline.getTime()).toBeGreaterThanOrEqual(
        before + 10_000,
      );
      expect(context?.deadline.getTime()).toBeLessThanOrEqual(
        Date.now() + 10_000,
      );
      expect(context?.idempotencyKey).toContain(correlationId);
      expect(context?.reconciliationTag).toContain(correlationId);
    });

    it("returns taken without requesting or waiting for suggestions", async () => {
      fake.script("checkDomainAvailability", {
        outcome: "accepted",
        value: { available: false, domainName, reason: "taken" },
      });

      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({ outcome: "taken", suggestions: [] });
      expect(fake.calls.map((call) => call.method)).toEqual([
        "checkDomainAvailability",
      ]);
    });

    it("fetches at most five .com or .org suggestions", async () => {
      fake.script("suggestSimilarDomains", {
        outcome: "accepted",
        value: [
          "northwindcareers.net",
          "northwind-careers.com",
          "northwindcareers.org",
          "northwindtalent.com",
          "joinnorthwind.com",
          "northwindhiring.org",
        ],
      });

      const body = await completed(
        await post(JSON.stringify({ domainName, mode: "suggestions" })),
      );

      expect(body).toEqual({
        outcome: "suggestions",
        suggestions: [
          "northwind-careers.com",
          "northwindcareers.org",
          "northwindtalent.com",
          "joinnorthwind.com",
          "northwindhiring.org",
        ],
      });
      expect(fake.calls.map((call) => call.method)).toEqual([
        "suggestSimilarDomains",
      ]);
      expectSanitizedLogs();
    });

    it("returns no alternatives when the suggestion call fails", async () => {
      fake.script("suggestSimilarDomains", {
        outcome: "ambiguous",
        reasonCode: "provider_call_deadline_exceeded",
      });

      const body = await completed(
        await post(JSON.stringify({ domainName, mode: "suggestions" })),
      );

      expect(body).toEqual({ outcome: "suggestions", suggestions: [] });
    });

    it("answers restricted without asking for suggestions", async () => {
      fake.script("checkDomainAvailability", {
        outcome: "accepted",
        value: { available: false, domainName, reason: "restricted" },
      });

      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({ outcome: "restricted" });
      expect(fake.calls.map((call) => call.method)).toEqual([
        "checkDomainAvailability",
      ]);
    });
  });

  describe("simulate mode", () => {
    it("answers valid", async () => {
      const simulate = vi.spyOn(fake, "simulateDomainOrder");
      const body = await completed(await post(JSON.stringify(simulateRequest)));

      expect(body).toEqual({ outcome: "valid" });
      expect(fake.calls).toHaveLength(1);
      expect(simulate).toHaveBeenCalledWith(
        {
          domainName,
          forwardingDomain: "northwind.io",
          mailboxes,
          orderType: "dfy",
          product: "google",
        },
        expect.objectContaining({ correlationId }),
      );
      expect(fake.calls[0]?.description).toEqual({
        call: "simulate_domain_order",
        domainNameLength: domainName.length,
        mailboxCount: 2,
      });
      expectSanitizedLogs();
    });

    it.each([
      ["https://Northwind.io/", "https://northwind.io/"],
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
      "passes the normalized destination %s to the provider",
      async (forwardingDomain, expectedDestination) => {
        const simulate = vi.spyOn(fake, "simulateDomainOrder");

        await completed(
          await post(
            JSON.stringify({
              ...simulateRequest,
              forwardingDomain,
            }),
          ),
        );

        expect(simulate).toHaveBeenCalledWith(
          expect.objectContaining({ forwardingDomain: expectedDestination }),
          expect.objectContaining({ correlationId }),
        );
        expectSanitizedLogs();
        expect(JSON.stringify(loggedRecords())).not.toMatch(
          /other-company|Careers|Engineering|OpenRoles/u,
        );
      },
    );

    it("answers invalid with the per-mailbox reasons", async () => {
      fake.behaveOnSimulate({
        outcome: "accepted",
        value: {
          mailboxReasons: [
            { localPart: "recruiting", reason: "prefix_invalid" },
            { localPart: "sourcing", reason: "last_name_required" },
          ],
          reason: "mailbox_invalid",
          valid: false,
        },
      });

      const body = await completed(await post(JSON.stringify(simulateRequest)));

      expect(body).toEqual({
        mailboxReasons: [
          { localPart: "recruiting", reason: "prefix_invalid" },
          { localPart: "sourcing", reason: "last_name_required" },
        ],
        outcome: "invalid",
        reason: "mailbox_invalid",
      });
      expectSanitizedLogs();
    });

    it("reports a provider_unavailable simulation as unverified", async () => {
      fake.behaveOnSimulate({
        outcome: "accepted",
        value: {
          mailboxReasons: [],
          reason: "provider_unavailable",
          valid: false,
        },
      });

      const body = await completed(await post(JSON.stringify(simulateRequest)));

      expect(body).toEqual({
        outcome: "unverified",
        reason: "provider_unavailable",
      });
    });
  });

  describe("provider failures", () => {
    it("maps a rate limit to unverified/rate_limited", async () => {
      fake.failNextWith({
        errorCode: "provider_http_429",
        kind: "rate_limited",
        outcome: "rejected",
        retryable: true,
      });

      const body = await completed(await post(JSON.stringify(simulateRequest)));

      expect(body).toEqual({ outcome: "unverified", reason: "rate_limited" });
      expectSanitizedLogs();
    });

    it("maps an exceeded deadline to unverified/provider_unavailable", async () => {
      fake.failNextWith({
        outcome: "ambiguous",
        reasonCode: "provider_call_deadline_exceeded",
      });

      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({
        outcome: "unverified",
        reason: "provider_unavailable",
      });
    });

    it("maps any other rejection to unverified/provider_unavailable", async () => {
      fake.failNextWith({
        errorCode: "provider_http_401",
        kind: "unauthorized",
        outcome: "rejected",
        retryable: false,
      });

      const body = await completed(await post(JSON.stringify(domainRequest)));

      expect(body).toEqual({
        outcome: "unverified",
        reason: "provider_unavailable",
      });
    });
  });

  it("returns a fixed unavailable response when runtime config is invalid", async () => {
    loadConfig.mockImplementationOnce(() => {
      throw new Error("INSTANTLY_API_KEY=secret");
    });

    const response = await post(JSON.stringify(domainRequest));

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: "unavailable" });
    expect(createAdapter).not.toHaveBeenCalled();
    expectSanitizedLogs();
  });

  it("logs only the correlation ID, mode, outcome, and status", async () => {
    await completed(await post(JSON.stringify(simulateRequest)));

    expect(logger.info).toHaveBeenCalledWith(
      {
        correlation_id: correlationId,
        mode: "simulate",
        outcome: "valid",
        status: 200,
      },
      "sending_orders_request_completed",
    );
  });
});
