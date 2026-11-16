import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  modelOutputByteLimit,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type RuntimeGate,
  type ToolContext,
} from "@provena/agent-tools";
import {
  agentCompanyLookupFailureCodes,
  type AgentCompanyLookupResponse,
} from "@provena/contracts";

import {
  FakeToolCompanyLookup,
  agentToolContext,
  fakeLookedUpCompany,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "company_lookup",
)!;

function setup(response?: AgentCompanyLookupResponse | "throws") {
  const lookup = new FakeToolCompanyLookup(response);
  const context: ToolContext = agentToolContext({
    providers: { companyLookup: lookup },
  });
  return { context, lookup };
}

const request = { numResults: 5, query: "payments infrastructure startups" };
const run = (
  context: ToolContext,
  input: unknown,
  gates: readonly RuntimeGate[] = runtimeGates,
) => tool.execute(context, input, { openGates: gates });

describe("company_lookup", () => {
  it("is a gate-free ai_work tool that names no person and needs no focus", () => {
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "company_lookup_results",
      scope: "none",
      tier: "ai_work",
    });
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool.description).toContain("companies_search");
  });

  it("reaches the port while every runtime gate is closed", async () => {
    const { context, lookup } = setup();
    const outcome = await run(context, request, []);
    expect(outcome.result).toMatchObject({ status: "ok" });
    expect(lookup.requests).toEqual([request]);
  });

  it("returns what the lookup found, with the query, and the model reads ids and names", async () => {
    const { context, lookup } = setup({
      companies: [fakeLookedUpCompany({ domain: "northwind-synthetic.test" })],
      droppedCount: 0,
      outcome: "found",
    });
    const outcome = await run(context, request);
    expect(lookup.requests).toEqual([request]);
    expect(outcome.result).toMatchObject({
      data: {
        companies: [
          {
            domain: "northwind-synthetic.test",
            name: "Northwind Synthetic",
            providerCompanyId: "northwind-synthetic",
          },
        ],
        droppedCount: 0,
        query: request.query,
      },
      replayed: false,
      status: "ok",
    });
    expect(outcome.model).toMatchObject({
      companies: [
        {
          domain: "northwind-synthetic.test",
          headquarters: "Austin, United States",
          latestRound: "Series B",
          name: "Northwind Synthetic",
          providerCompanyId: "northwind-synthetic",
        },
      ],
      droppedCount: 0,
      truncated: false,
    });
  });

  it("keeps the model's view of ten companies with long descriptions inside 4 KiB", async () => {
    const companies = Array.from({ length: 10 }, (_, index) =>
      fakeLookedUpCompany({
        description: "d".repeat(300),
        domain: `${"d".repeat(60)}.${"e".repeat(34)}.test`,
        headquarters: { city: "C".repeat(100), country: "K".repeat(100) },
        latestRound: { amountUsd: 1, date: "2025-01", name: "R".repeat(100) },
        name: `Company ${String(index)} ${"n".repeat(180)}`,
        providerCompanyId: `id-${String(index)}-${"i".repeat(55)}`,
      }),
    );
    const { context } = setup({ companies, droppedCount: 0, outcome: "found" });
    const outcome = await run(context, {
      numResults: 10,
      query: request.query,
    });
    expect(outcome.result.status).toBe("ok");
    expect(
      new TextEncoder().encode(JSON.stringify(outcome.model)).length,
    ).toBeLessThanOrEqual(modelOutputByteLimit);
    expect(outcome.model).toMatchObject({ truncated: true });
  });

  it("gives the model a null domain for a company whose result named none, so a v1 result still reads", async () => {
    const { context } = setup();
    const outcome = await run(context, request);
    expect(outcome.model).toMatchObject({ companies: [{ domain: null }] });
  });

  it("refuses a query that asks for an age or a gender without calling the port", async () => {
    const { context, lookup } = setup();
    const outcome = await run(context, {
      numResults: 5,
      query: "founders under 30",
    });
    expect(outcome.result).toMatchObject({
      code: "invalid_input",
      reason: "query_protected_attribute",
      status: "refused",
    });
    expect(lookup.requests).toEqual([]);
  });

  it("refuses an input outside the schema without calling the port", async () => {
    const { context, lookup } = setup();
    for (const input of [
      { numResults: 0, query: "x" },
      { numResults: 11, query: "x" },
      { numResults: 5, query: "" },
      { numResults: 5, query: "a|b" },
      { numResults: 5, query: "x".repeat(201) },
      { ...request, extra: 1 },
      { query: "x" },
    ]) {
      expect((await run(context, input)).result).toMatchObject({
        code: "invalid_input",
        status: "refused",
      });
    }
    expect(lookup.requests).toEqual([]);
  });

  it("maps each closed failure of the route to a refusal or an unavailable answer", async () => {
    const expected: Record<
      (typeof agentCompanyLookupFailureCodes)[number],
      Readonly<Record<string, unknown>>
    > = {
      cap_reached: {
        code: "limit_reached",
        reason: "cap_reached",
        status: "refused",
      },
      provider_rate_limited: {
        reason: "provider_rate_limited",
        retryable: true,
        status: "unavailable",
      },
      query_protected_attribute: {
        code: "invalid_input",
        reason: "query_protected_attribute",
        status: "refused",
      },
      stale: { reason: "stale", retryable: false, status: "unavailable" },
      unavailable: {
        reason: "unavailable",
        retryable: true,
        status: "unavailable",
      },
    };
    for (const code of agentCompanyLookupFailureCodes) {
      const { context } = setup({ code, outcome: "failed" });
      expect((await run(context, request)).result, code).toEqual(
        expected[code],
      );
    }
  });

  it("answers unavailable when the port throws, naming only the error class", async () => {
    const { context } = setup("throws");
    const outcome = await run(context, request);
    expect(outcome.result).toMatchObject({
      reason: "tool_failed",
      status: "unavailable",
    });
    expect(outcome.diagnostic).toEqual({ errorClass: "Error" });
    expect(JSON.stringify(outcome)).not.toContain("synthetic lookup failure");
  });
});
