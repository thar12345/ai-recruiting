// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingCompanyLookupOutcome } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  agentCompanyLookupBudgetMilliseconds,
  agentCompanyLookupMaxDurationSeconds,
  agentCompanyLookupResponseSchema,
  agentCompanyLookupWebTimeoutMilliseconds,
} from "@provena/contracts";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));
vi.mock("../../../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));
vi.mock("../../../../lib/exa-sourcing-search", () => ({
  createExaSourcingPorts: vi.fn(),
}));

import { workflowsLogger } from "../../../../observability";
import {
  createCompanyLookupHandler,
  type CompanyLookupRouteDependencies,
} from "./handler";

const internalServiceToken = "fake-local-only-internal-token";
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const turnId = "00000000-0000-4000-8000-000000000001";
const toolCallId = "00000000-0000-4000-8000-000000000002";
const query = "synthetic payments infrastructure startups";
const secretName = "Northwind Synthetic";

/** The few settings the route reads, as the config the loader would return. */
function configWith(
  overrides: Readonly<{ exaApiKey?: string | undefined }> = {},
): WorkflowsConfig {
  return {
    exaApiKey: "fake-local-only-exa",
    internalServiceToken,
    workerDatabaseUrl: "postgresql://synthetic",
    ...overrides,
  } as unknown as WorkflowsConfig;
}

const config = configWith();

const accepted: SourcingCompanyLookupOutcome = {
  dispatched: true,
  metadata: { costMicroUsd: 7_000, requestId: null, retryAfterMs: null },
  outcome: "accepted",
  value: [
    {
      description: null,
      foundedYear: 2018,
      fundingTotalUsd: null,
      headcount: 120,
      headquarters: null,
      latestRound: null,
      name: secretName,
      providerCompanyId: "northwind",
      website: "https://www.northwind-synthetic.example.test/about",
    },
  ],
};

function setup(
  overrides: Partial<{
    begin: "admitted" | "cap_reached" | "stale";
    config: () => WorkflowsConfig;
    openThrows: boolean;
    outcome: SourcingCompanyLookupOutcome;
  }> = {},
) {
  const calls: string[] = [];
  const close = vi.fn(async () => {
    calls.push("close");
  });
  const lookup = vi.fn(async () => {
    calls.push("lookup");
    return overrides.outcome ?? accepted;
  });
  const openDatabase = vi.fn(() => {
    calls.push("open");
    if (overrides.openThrows === true) throw new Error("connection refused");
    return {
      admitExaCompanyLookup: async () => {
        calls.push("gate");
        return { admissionId: toolCallId, outcome: "admitted" as const };
      },
      beginAgentCompanyLookup: async () => {
        calls.push("begin");
        return { outcome: overrides.begin ?? ("admitted" as const) };
      },
      close,
      recordAgentCompanyLookupCost: async () => {
        calls.push("cost");
        return { outcome: "recorded" as const };
      },
      recordExaCompanyLookupCooldown: async () => {
        calls.push("cooldown");
      },
    };
  });
  const dependencies: CompanyLookupRouteDependencies = {
    createLookup: () => ({ lookup, provider: "exa" }),
    loadConfig: overrides.config ?? (() => config),
    newCorrelationId: () => correlationId,
    openDatabase,
  };
  return {
    calls,
    close,
    handle: createCompanyLookupHandler(dependencies),
    lookup,
    openDatabase,
  };
}

function post(
  handle: (request: Request) => Promise<Response>,
  body: string,
  authorization: string | null = `Bearer ${internalServiceToken}`,
  headers: Record<string, string> = {},
): Promise<Response> {
  return handle(
    new Request("http://127.0.0.1:3001/api/internal/company-lookup", {
      body,
      headers: {
        "content-type": "application/json",
        "x-correlation-id": correlationId,
        ...(authorization === null ? {} : { authorization }),
        ...headers,
      },
      method: "POST",
    }),
  );
}

const valid = JSON.stringify({ numResults: 5, query, toolCallId, turnId });
const logger = vi.mocked(workflowsLogger);

function loggedText(): string {
  return JSON.stringify([
    ...logger.debug.mock.calls,
    ...logger.info.mock.calls,
    ...logger.warn.mock.calls,
    ...logger.error.mock.calls,
  ]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the company lookup route", () => {
  it("answers a found lookup, closes the database and logs only counts", async () => {
    const { calls, close, handle } = setup();
    const response = await post(handle, valid);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(agentCompanyLookupResponseSchema.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      companies: [
        {
          domain: "northwind-synthetic.example.test",
          name: secretName,
          providerCompanyId: "northwind",
        },
      ],
      droppedCount: 0,
      outcome: "found",
    });
    expect(calls).toEqual(["open", "gate", "begin", "lookup", "cost", "close"]);
    expect(close).toHaveBeenCalledTimes(1);

    const logs = loggedText();
    expect(logs).toContain("agent_company_lookup_completed");
    expect(logs).not.toContain(query);
    expect(logs).not.toContain(secretName);
    expect(logs).not.toContain(internalServiceToken);
    expect(logger.info).toHaveBeenCalledWith(
      {
        company_count: 1,
        correlation_id: correlationId,
        cost_recorded: true,
        dropped_count: 0,
        outcome: "found",
        reason: null,
        status: 200,
      },
      "agent_company_lookup_completed",
    );
  });

  it("passes a closed failure through as a 200 and never retries the provider", async () => {
    for (const [begin, code] of [
      ["cap_reached", "cap_reached"],
      ["stale", "stale"],
    ] as const) {
      const { handle, lookup } = setup({ begin });
      const response = await post(handle, valid);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ code, outcome: "failed" });
      expect(lookup).not.toHaveBeenCalled();
    }
    const rateLimited = setup({
      outcome: {
        dispatched: true,
        errorCode: "provider_rate_limited",
        metadata: { costMicroUsd: null, requestId: null, retryAfterMs: 1_000 },
        outcome: "failed",
        retryable: true,
      },
    });
    expect(await (await post(rateLimited.handle, valid)).json()).toEqual({
      code: "provider_rate_limited",
      outcome: "failed",
    });
    expect(rateLimited.lookup).toHaveBeenCalledTimes(1);
  });

  it("refuses a protected query without a provider call", async () => {
    const { handle, lookup } = setup();
    const response = await post(
      handle,
      JSON.stringify({
        numResults: 5,
        query: "young founders",
        toolCallId,
        turnId,
      }),
    );
    expect(await response.json()).toEqual({
      code: "query_protected_attribute",
      outcome: "failed",
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("answers unavailable without opening the database when no provider key is set", async () => {
    const { handle, openDatabase } = setup({
      config: () => configWith({ exaApiKey: undefined }),
    });
    const response = await post(handle, valid);
    expect(await response.json()).toEqual({
      code: "unavailable",
      outcome: "failed",
    });
    expect(openDatabase).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong bearer token without reading the body", async () => {
    for (const authorization of [
      null,
      "Bearer wrong",
      internalServiceToken,
      "Basic abc",
    ]) {
      const { handle, openDatabase } = setup();
      const response = await post(handle, valid, authorization);
      expect(response.status).toBe(401);
      expect(openDatabase).not.toHaveBeenCalled();
    }
    expect(loggedText()).not.toContain(internalServiceToken);
  });

  it("refuses a body that is too large, malformed or not the contract", async () => {
    const large = await post(setup().handle, "x".repeat(5_000));
    expect(large.status).toBe(413);
    const declared = await post(setup().handle, valid, undefined, {
      "content-length": "999999",
    });
    expect(declared.status).toBe(413);
    for (const bad of [
      "not json",
      "{}",
      JSON.stringify({ numResults: 5, query, toolCallId, turnId, extra: 1 }),
      JSON.stringify({ numResults: 50, query, toolCallId, turnId }),
      JSON.stringify({ numResults: 5, query: "", toolCallId, turnId }),
    ]) {
      const { handle, openDatabase } = setup();
      const response = await post(handle, bad);
      expect(response.status).toBe(400);
      expect(openDatabase).not.toHaveBeenCalled();
    }
  });

  it("answers 503 when the configuration cannot be read", async () => {
    const { handle } = setup({
      config: () => {
        throw new Error("missing");
      },
    });
    expect((await post(handle, valid)).status).toBe(503);
  });

  it("answers 500 when the database cannot be reached, without echoing the cause", async () => {
    const { handle } = setup({ openThrows: true });
    const response = await post(handle, valid);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ status: "error" });
    expect(loggedText()).not.toContain("connection refused");
  });
});

describe("the company lookup time limits", () => {
  it("keeps the web timeout above the route budget and the budget below the route's maxDuration", () => {
    const route = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(route).toContain(
      `export const maxDuration = ${String(agentCompanyLookupMaxDurationSeconds)};`,
    );
    expect(agentCompanyLookupWebTimeoutMilliseconds).toBeGreaterThan(
      agentCompanyLookupBudgetMilliseconds,
    );
    expect(agentCompanyLookupMaxDurationSeconds * 1_000).toBeGreaterThan(
      agentCompanyLookupWebTimeoutMilliseconds,
    );
  });
});
