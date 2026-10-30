// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadWebServerConfig: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));

vi.mock("@/observability", () => ({
  webLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: mocks.warn,
  },
}));

import type { SendingOrderRequest } from "@provena/contracts";

import {
  requestSendingOrderCheck,
  sendingOrdersTimeoutMs,
  sendingSuggestionsTimeoutMs,
  type SendingOrdersClientDependencies,
} from "./sending-orders-client";

const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const internalServiceToken = "test-only-internal-service-token-long-enough";
const domainName = "northwindcareers.com";
const domainRequest: SendingOrderRequest = { domainName, mode: "domain" };
const simulateRequest: SendingOrderRequest = {
  domainName,
  forwardingDomain: "northwind.example.test",
  mailboxes: [
    { firstName: "Synthetic", lastName: "Recruiter", localPart: "recruiting" },
  ],
  mode: "simulate",
  product: "google",
};
const unverified = {
  outcome: "unverified",
  reason: "provider_unavailable",
} as const;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

function dependencies(
  fetchApi: SendingOrdersClientDependencies["fetchApi"],
  overrides: Partial<SendingOrdersClientDependencies> = {},
): SendingOrdersClientDependencies {
  return {
    fetchApi,
    loadConnection: () => ({
      internalServiceToken,
      workflowsInternalBaseUrl: "http://127.0.0.1:3001/",
    }),
    timeoutMs: sendingOrdersTimeoutMs,
    suggestionsTimeoutMs: sendingSuggestionsTimeoutMs,
    ...overrides,
  };
}

function loggedFailureCodes(): readonly unknown[] {
  return mocks.warn.mock.calls.map(
    ([record]) => (record as { failure_code: unknown }).failure_code,
  );
}

describe("the sending-orders client", () => {
  beforeEach(() => {
    mocks.warn.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("gives optional suggestions their provider budget without extending availability checks", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetchApi = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ outcome: "suggestions", suggestions: [] }),
      );
    await requestSendingOrderCheck(
      { domainName, mode: "suggestions" },
      correlationId,
      dependencies(fetchApi),
    );
    expect(timeout).toHaveBeenLastCalledWith(12_000);
    await requestSendingOrderCheck(
      domainRequest,
      correlationId,
      dependencies(fetchApi),
    );
    expect(timeout).toHaveBeenLastCalledWith(4_000);
  });

  it("posts the request with the bearer token and returns the parsed answer", async () => {
    const fetchApi = vi
      .fn<SendingOrdersClientDependencies["fetchApi"]>()
      .mockResolvedValue(
        jsonResponse({
          outcome: "taken",
          suggestions: ["northwindhiring.com"],
        }),
      );

    const result = await requestSendingOrderCheck(
      domainRequest,
      correlationId,
      dependencies(fetchApi),
    );

    expect(result).toEqual({
      outcome: "taken",
      suggestions: ["northwindhiring.com"],
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:3001/api/internal/sending-orders");
    expect(init?.method).toBe("POST");
    expect(init?.cache).toBe("no-store");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toEqual({
      authorization: `Bearer ${internalServiceToken}`,
      "content-type": "application/json",
      "x-correlation-id": correlationId,
    });
    expect(JSON.parse(String(init?.body))).toEqual(domainRequest);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("reads the token and base URL from the server config by default", async () => {
    mocks.loadWebServerConfig.mockReturnValue({
      internalServiceToken,
      workflowsInternalBaseUrl: "http://127.0.0.1:3001",
    });
    const fetchApi = vi
      .fn<SendingOrdersClientDependencies["fetchApi"]>()
      .mockResolvedValue(jsonResponse({ outcome: "available" }));
    vi.stubGlobal("fetch", fetchApi);

    const result = await requestSendingOrderCheck(domainRequest, correlationId);

    expect(result).toEqual({ outcome: "available" });
    expect(fetchApi).toHaveBeenCalledWith(
      "http://127.0.0.1:3001/api/internal/sending-orders",
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: `Bearer ${internalServiceToken}`,
        }),
      }),
    );
  });

  it("answers unverified when the network call fails", async () => {
    const result = await requestSendingOrderCheck(
      simulateRequest,
      correlationId,
      dependencies(vi.fn().mockRejectedValue(new TypeError("fetch failed"))),
    );

    expect(result).toEqual(unverified);
    expect(loggedFailureCodes()).toEqual(["network_error"]);
  });

  it("answers unverified when the route does not answer in time", async () => {
    const fetchApi: SendingOrdersClientDependencies["fetchApi"] = (_, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason);
        });
      });

    const result = await requestSendingOrderCheck(
      domainRequest,
      correlationId,
      dependencies(fetchApi, { timeoutMs: 10 }),
    );

    expect(result).toEqual(unverified);
    expect(loggedFailureCodes()).toEqual(["timeout"]);
  });

  it.each([401, 500, 503])(
    "answers unverified on a %i status",
    async (status) => {
      const result = await requestSendingOrderCheck(
        domainRequest,
        correlationId,
        dependencies(
          vi.fn().mockResolvedValue(jsonResponse({ status: "error" }, status)),
        ),
      );

      expect(result).toEqual(unverified);
      expect(mocks.warn).toHaveBeenCalledWith(
        expect.objectContaining({ failure_code: "unexpected_status", status }),
        "sending_orders_check_unverified",
      );
    },
  );

  it("answers unverified when the body is not JSON", async () => {
    const result = await requestSendingOrderCheck(
      domainRequest,
      correlationId,
      dependencies(
        vi.fn().mockResolvedValue(new Response("<html>", { status: 200 })),
      ),
    );

    expect(result).toEqual(unverified);
    expect(loggedFailureCodes()).toEqual(["invalid_response"]);
  });

  it("answers unverified when the body is not a known outcome", async () => {
    const result = await requestSendingOrderCheck(
      domainRequest,
      correlationId,
      dependencies(vi.fn().mockResolvedValue(jsonResponse({ outcome: "yes" }))),
    );

    expect(result).toEqual(unverified);
    expect(loggedFailureCodes()).toEqual(["invalid_response"]);
  });

  // The only guarantee that a quote never reaches the web app is that the
  // schema has nowhere to put one, so a body carrying a price is not an
  // answer at all.
  it("refuses a valid answer that carries a price", async () => {
    const result = await requestSendingOrderCheck(
      simulateRequest,
      correlationId,
      dependencies(
        vi
          .fn()
          .mockResolvedValue(
            jsonResponse({ outcome: "valid", total_price: 1500 }),
          ),
      ),
    );

    expect(result).toEqual(unverified);
    expect(JSON.stringify(result)).not.toMatch(/price/iu);
    expect(loggedFailureCodes()).toEqual(["invalid_response"]);
  });

  it("answers unverified when the web config cannot be loaded", async () => {
    const fetchApi = vi.fn();

    const result = await requestSendingOrderCheck(
      domainRequest,
      correlationId,
      dependencies(fetchApi, {
        loadConnection: () => {
          throw new Error("INTERNAL_SERVICE_TOKEN is required");
        },
      }),
    );

    expect(result).toEqual(unverified);
    expect(fetchApi).not.toHaveBeenCalled();
    expect(loggedFailureCodes()).toEqual(["configuration_unavailable"]);
  });

  it("never writes the domain, the people or the token to the log", async () => {
    await requestSendingOrderCheck(
      simulateRequest,
      correlationId,
      dependencies(
        vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")),
      ),
    );

    const logged = JSON.stringify(mocks.warn.mock.calls);
    expect(logged).not.toContain(domainName);
    expect(logged).not.toContain("Recruiter");
    expect(logged).not.toContain("recruiting");
    expect(logged).not.toContain(internalServiceToken);
  });
});
