import { describe, expect, it, vi } from "vitest";

import {
  createExaCompanySearchFromFetch,
  createExaPeopleSearchFromFetch,
} from "@provena/integrations/exa";
import { FakeExaCompanySearch, FakeExaPeopleSearch } from "../src/index.ts";

vi.mock("server-only", () => ({}));

const context = () => ({
  correlationId: "synthetic-correlation",
  deadline: new Date(Date.now() + 10_000),
});
const peopleRequest = { query: "synthetic", numResults: 3 };
const companyRequest = { query: "synthetic", numResults: 2 };

const envelope = {
  requestId: "synthetic-body-request",
  costDollars: { total: 0.007 },
  results: [
    {
      url: "https://www.linkedin.com/in/synthetic-person",
      title: "Synthetic Person",
      entities: [
        {
          id: "p",
          type: "person",
          version: 1,
          properties: { workHistory: [] },
        },
      ],
    },
  ],
};

function wire(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
}

describe("FakeExaPeopleSearch", () => {
  it("answers ok with synthetic rows, cost and a request id, and records requests", async () => {
    const fake = new FakeExaPeopleSearch();
    const outcome = await fake.search(peopleRequest, context());
    if (outcome.outcome !== "accepted") throw new Error("must be accepted");
    expect(outcome.value.length).toBeGreaterThan(0);
    expect(outcome.metadata.costMicroUsd).toBe(7000);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.request).toEqual(peopleRequest);
  });

  it("answers explicit rows", async () => {
    const outcome = await new FakeExaPeopleSearch({
      kind: "ok",
      rows: [],
    }).search(peopleRequest, context());
    expect(outcome).toMatchObject({ outcome: "accepted", value: [] });
  });

  it("answers rate_limited exactly as the adapter does for a 429 with Retry-After 7", async () => {
    const fake = await new FakeExaPeopleSearch("rate_limited").search(
      peopleRequest,
      context(),
    );
    const real = await createExaPeopleSearchFromFetch({
      apiKey: "synthetic-key",
      fetchApi: wire(429, {}, { "retry-after": "7" }),
    }).search(peopleRequest, context());
    expect(fake).toEqual(real);
    expect(fake).toMatchObject({
      errorCode: "provider_rate_limited",
      retryable: true,
      metadata: { retryAfterMs: 7000 },
    });
  });

  it("answers unavailable exactly as the unavailable port does", async () => {
    expect(
      await new FakeExaPeopleSearch("unavailable").search(
        peopleRequest,
        context(),
      ),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      retryable: false,
      dispatched: false,
    });
  });

  it("answers ambiguous after dispatch and a scripted failure", async () => {
    expect(
      await new FakeExaPeopleSearch("ambiguous").search(
        peopleRequest,
        context(),
      ),
    ).toMatchObject({ outcome: "ambiguous", dispatched: true });
    expect(
      await new FakeExaPeopleSearch({
        kind: "failure",
        errorCode: "provider_credits_exhausted",
        retryable: false,
      }).search(peopleRequest, context()),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_credits_exhausted",
      retryable: false,
    });
  });

  it.each([
    [200, envelope],
    [402, { error: "x" }],
    [429, {}],
    [503, {}],
    [200, { results: "nope" }],
  ] as const)(
    "a response scenario with status %i matches the adapter",
    async (status, body) => {
      const fake = await new FakeExaPeopleSearch({
        kind: "response",
        status,
        body,
        headers: { "retry-after": "7" },
      }).search(peopleRequest, context());
      const real = await createExaPeopleSearchFromFetch({
        apiKey: "synthetic-key",
        fetchApi: wire(status, body, { "retry-after": "7" }),
      }).search(peopleRequest, context());
      expect(fake).toEqual(real);
    },
  );

  it("switches scenario", async () => {
    const fake = new FakeExaPeopleSearch("ok");
    fake.setScenario("ambiguous");
    expect((await fake.search(peopleRequest, context())).outcome).toBe(
      "ambiguous",
    );
  });
});

describe("FakeExaCompanySearch", () => {
  it("answers ok with a synthetic company and records requests", async () => {
    const fake = new FakeExaCompanySearch();
    const outcome = await fake.lookup(companyRequest, context());
    expect(outcome).toMatchObject({
      outcome: "accepted",
      value: [{ name: "Northwind Synthetic" }],
    });
    expect(fake.requests).toHaveLength(1);
  });

  it("answers rate_limited, ambiguous and unavailable", async () => {
    expect(
      await new FakeExaCompanySearch("rate_limited").lookup(
        companyRequest,
        context(),
      ),
    ).toMatchObject({ errorCode: "provider_rate_limited", retryable: true });
    expect(
      await new FakeExaCompanySearch("ambiguous").lookup(
        companyRequest,
        context(),
      ),
    ).toMatchObject({ outcome: "ambiguous" });
    expect(
      await new FakeExaCompanySearch("unavailable").lookup(
        companyRequest,
        context(),
      ),
    ).toMatchObject({
      errorCode: "provider_not_configured",
      dispatched: false,
    });
  });

  it("a response scenario matches the adapter for a 200 and a 402", async () => {
    const body = {
      costDollars: { total: 0.007 },
      results: [
        {
          url: "u",
          entities: [
            {
              id: "c",
              type: "company",
              version: 1,
              properties: { name: "Synthetic Co" },
            },
          ],
        },
      ],
    };
    for (const [status, payload] of [
      [200, body],
      [402, {}],
    ] as const) {
      const fake = await new FakeExaCompanySearch({
        kind: "response",
        status,
        body: payload,
      }).lookup(companyRequest, context());
      const real = await createExaCompanySearchFromFetch({
        apiKey: "synthetic-key",
        fetchApi: wire(status, payload),
      }).lookup(companyRequest, context());
      expect(fake).toEqual(real);
    }
  });
});
