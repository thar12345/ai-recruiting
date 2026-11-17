// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ warn: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@/observability", () => ({
  webLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: mocks.warn,
  },
}));

import {
  agentCompanyLookupBudgetMilliseconds,
  type AgentCompanyLookupRequest,
} from "@provena/contracts";

import {
  companyLookupTimeoutMs,
  requestAgentCompanyLookup,
  type CompanyLookupClientDependencies,
} from "./company-lookup-client";

const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const token = "test-only-internal-service-token-long-enough";
const request: AgentCompanyLookupRequest = {
  numResults: 5,
  query: "synthetic payments infrastructure startups",
  toolCallId: "00000000-0000-4000-8000-000000000002",
  turnId: "00000000-0000-4000-8000-000000000001",
};
const unavailable = { code: "unavailable", outcome: "failed" } as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

function dependencies(
  fetchApi: CompanyLookupClientDependencies["fetchApi"],
  loadConnection: CompanyLookupClientDependencies["loadConnection"] = () => ({
    internalServiceToken: token,
    workflowsInternalBaseUrl: "http://127.0.0.1:3001",
  }),
): CompanyLookupClientDependencies {
  return { fetchApi, loadConnection, timeoutMs: companyLookupTimeoutMs };
}

beforeEach(() => {
  mocks.warn.mockClear();
});

describe("requestAgentCompanyLookup", () => {
  it("posts the request to the workflows route with the bearer token and returns the answer", async () => {
    const fetchApi = vi.fn(async () =>
      json({
        companies: [
          {
            description: null,
            foundedYear: null,
            fundingTotalUsd: null,
            headcount: null,
            headquarters: null,
            latestRound: null,
            name: "Northwind Synthetic",
            providerCompanyId: "northwind",
          },
        ],
        droppedCount: 0,
        outcome: "found",
      }),
    );
    const result = await requestAgentCompanyLookup(
      request,
      correlationId,
      dependencies(fetchApi),
    );
    expect(result).toMatchObject({ outcome: "found" });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://127.0.0.1:3001/api/internal/company-lookup");
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect(init.body).toBe(JSON.stringify(request));
    expect(init.headers).toMatchObject({
      authorization: `Bearer ${token}`,
      "x-correlation-id": correlationId,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("passes a closed failure from the route through", async () => {
    const result = await requestAgentCompanyLookup(
      request,
      correlationId,
      dependencies(async () =>
        json({ code: "cap_reached", outcome: "failed" }),
      ),
    );
    expect(result).toEqual({ code: "cap_reached", outcome: "failed" });
  });

  it("answers unavailable, once and without retrying, for every kind of fault", async () => {
    const timeout = Object.assign(new Error("slow"), { name: "TimeoutError" });
    const cases: readonly [string, CompanyLookupClientDependencies, string][] =
      [
        [
          "network",
          dependencies(vi.fn(async () => Promise.reject(new Error("refused")))),
          "network_error",
        ],
        [
          "timeout",
          dependencies(vi.fn(async () => Promise.reject(timeout))),
          "timeout",
        ],
        [
          "status",
          dependencies(vi.fn(async () => json({}, 503))),
          "unexpected_status",
        ],
        [
          "unauthorised",
          dependencies(vi.fn(async () => json({}, 401))),
          "unexpected_status",
        ],
        [
          "not json",
          dependencies(
            vi.fn(async () => new Response("<html>", { status: 200 })),
          ),
          "invalid_response",
        ],
        [
          "not the contract",
          dependencies(vi.fn(async () => json({ outcome: "found" }))),
          "invalid_response",
        ],
        [
          "configuration",
          dependencies(vi.fn(), () => {
            throw new Error("missing");
          }),
          "configuration_unavailable",
        ],
      ];
    for (const [name, deps, code] of cases) {
      mocks.warn.mockClear();
      expect(
        await requestAgentCompanyLookup(request, correlationId, deps),
        name,
      ).toEqual(unavailable);
      expect(
        vi.mocked(deps.fetchApi).mock.calls.length,
        name,
      ).toBeLessThanOrEqual(1);
      expect(mocks.warn, name).toHaveBeenCalledWith(
        expect.objectContaining({
          correlation_id: correlationId,
          failure_code: code,
        }),
        "agent_company_lookup_unavailable",
      );
    }
  });

  it("never logs the query, the token or a company", async () => {
    await requestAgentCompanyLookup(
      request,
      correlationId,
      dependencies(vi.fn(async () => json({}, 500))),
    );
    const logged = JSON.stringify(mocks.warn.mock.calls);
    expect(logged).not.toContain("synthetic payments");
    expect(logged).not.toContain(token);
  });

  it("waits longer than the route's whole lookup budget, gate waits and a slow provider included", () => {
    expect(companyLookupTimeoutMs).toBeGreaterThan(
      agentCompanyLookupBudgetMilliseconds,
    );
  });
});
