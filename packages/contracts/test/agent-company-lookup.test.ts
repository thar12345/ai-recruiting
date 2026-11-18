import { describe, expect, it } from "vitest";

import {
  agentCompanyLookupFailureCodes,
  agentCompanyLookupRequestSchema,
  agentCompanyLookupResponseSchema,
} from "../src/index.ts";

const guid = "00000000-0000-4000-8000-000000000001";
const request = {
  numResults: 5,
  query: "payments infrastructure startups",
  toolCallId: guid,
  turnId: guid,
};
const company = {
  description: null,
  foundedYear: 2018,
  fundingTotalUsd: 1_000_000,
  headcount: 120,
  headquarters: { city: "Austin", country: "United States" },
  latestRound: null,
  name: "Northwind Synthetic",
  providerCompanyId: "northwind-synthetic",
};

describe("the company lookup request", () => {
  it("accepts a bounded query for a turn and a call", () => {
    expect(agentCompanyLookupRequestSchema.safeParse(request).success).toBe(
      true,
    );
  });

  it("refuses an extra key, an empty, pipe-bearing or over-long query and a result count out of range", () => {
    for (const bad of [
      { ...request, extra: 1 },
      { ...request, query: "" },
      { ...request, query: "a|b" },
      { ...request, query: "q".repeat(201) },
      { ...request, numResults: 0 },
      { ...request, numResults: 11 },
      { ...request, numResults: 1.5 },
      { ...request, turnId: "not-a-uuid" },
      { ...request, toolCallId: undefined },
    ]) {
      expect(agentCompanyLookupRequestSchema.safeParse(bad).success).toBe(
        false,
      );
    }
  });
});

describe("the company lookup response", () => {
  it("accepts found companies and each closed failure", () => {
    expect(
      agentCompanyLookupResponseSchema.safeParse({
        companies: [company],
        droppedCount: 2,
        outcome: "found",
      }).success,
    ).toBe(true);
    for (const code of agentCompanyLookupFailureCodes) {
      expect(
        agentCompanyLookupResponseSchema.safeParse({ code, outcome: "failed" })
          .success,
      ).toBe(true);
    }
  });

  it("refuses a failure code or detail the contract does not name", () => {
    for (const bad of [
      { code: "provider_authentication_failed", outcome: "failed" },
      { code: "stale", detail: "text", outcome: "failed" },
      { outcome: "failed" },
      { companies: [], droppedCount: 0, outcome: "found", extra: 1 },
    ]) {
      expect(agentCompanyLookupResponseSchema.safeParse(bad).success).toBe(
        false,
      );
    }
  });

  it("keeps the domain optional so a stored result from before it still parses", () => {
    const found = (companies: readonly unknown[]) =>
      agentCompanyLookupResponseSchema.safeParse({
        companies,
        droppedCount: 0,
        outcome: "found",
      }).success;
    expect(found([company])).toBe(true);
    expect(found([{ ...company, domain: null }])).toBe(true);
    expect(found([{ ...company, domain: "warp-synthetic.test" }])).toBe(true);
    expect(found([{ ...company, domain: "" }])).toBe(false);
    expect(found([{ ...company, domain: "x".repeat(101) }])).toBe(false);
  });

  it("refuses a company without a usable id or name, with an extra field or in a list too long", () => {
    const found = (companies: readonly unknown[]) =>
      agentCompanyLookupResponseSchema.safeParse({
        companies,
        droppedCount: 0,
        outcome: "found",
      }).success;
    expect(found([{ ...company, providerCompanyId: "" }])).toBe(false);
    expect(found([{ ...company, providerCompanyId: "x".repeat(65) }])).toBe(
      false,
    );
    expect(found([{ ...company, name: " Padded " }])).toBe(false);
    expect(found([{ ...company, name: "Pipe|Name" }])).toBe(false);
    expect(
      found([{ ...company, logoUrl: "https://example.test/logo.png" }]),
    ).toBe(false);
    expect(found(Array.from({ length: 11 }, () => company))).toBe(false);
  });
});
