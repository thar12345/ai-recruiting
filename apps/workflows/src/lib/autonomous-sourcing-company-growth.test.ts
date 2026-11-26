// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createAutonomousSourcingCompanyGrowth } from "./autonomous-sourcing-company-growth";

const context = () =>
  Object.freeze({
    correlationId: "growth-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, credits: string | null = "0.05", status = 200) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      ...(credits === null ? {} : { "x-credits-used": credits }),
    },
    status,
  });
}

const identifyBody = (
  name: string,
  domain: string | null,
  id: number,
  confidence = 1,
) => [
  {
    match_type: "name",
    matched_on: name,
    matches: [
      {
        company_data: {
          basic_info: {
            crustdata_company_id: id,
            name,
            primary_domain: domain,
          },
          crustdata_company_id: id,
        },
        confidence_score: confidence,
      },
    ],
  },
];
const searchBody = (id: number, growth: number | null) => ({
  companies: [
    {
      basic_info: { name: "Cursor" },
      crustdata_company_id: id,
      headcount: {
        growth_percent: growth === null ? {} : { "12m": growth },
        total: 300,
      },
    },
  ],
});

describe("createAutonomousSourcingCompanyGrowth", () => {
  it("fails closed without the key and sends nothing", async () => {
    const fetchApi = vi.fn();
    const port = createAutonomousSourcingCompanyGrowth({}, { fetchApi });
    expect(
      await port.identify({ domain: null, name: "Cursor" }, context()),
    ).toEqual({
      dispatched: false,
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(await port.read(5, context())).toMatchObject({
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("names the company the match rule accepts", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(json(identifyBody("Cursor", "cursor.com", 5), "0"));
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(
      await port.identify({ domain: "cursor.com", name: "Cursor" }, context()),
    ).toEqual({ crustCompanyId: 5, outcome: "matched" });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("reads a different company the provider named as no match", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(
        json(
          identifyBody("Cursor Insurance", "cursorins.example.test", 9),
          "0",
        ),
      );
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(
      await port.identify({ domain: "cursor.com", name: "Cursor" }, context()),
    ).toEqual({ outcome: "no_match" });
  });

  it("reports an identify the provider refused as failed, dispatched", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 401 }));
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(
      await port.identify({ domain: null, name: "Cursor" }, context()),
    ).toMatchObject({
      dispatched: true,
      errorCode: "provider_authentication_failed",
      outcome: "failed",
    });
  });

  it("reads the twelve-month growth in basis points with the credits used", async () => {
    const fetchApi = vi.fn().mockResolvedValue(json(searchBody(5, 42.5)));
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(await port.read(5, context())).toEqual({
      creditsUsedMilli: 50,
      growthBasisPoints: 4250,
      outcome: "found",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("reads negative growth", async () => {
    const fetchApi = vi.fn().mockResolvedValue(json(searchBody(5, -12.34)));
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(await port.read(5, context())).toMatchObject({
      growthBasisPoints: -1234,
      outcome: "found",
    });
  });

  it("keeps a company with no growth as a miss that was paid for", async () => {
    const fetchApi = vi.fn().mockResolvedValue(json(searchBody(5, null)));
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(await port.read(5, context())).toEqual({
      creditsUsedMilli: 50,
      outcome: "not_returned",
    });
  });

  it("keeps an empty answer with a receipt as a miss and one without as a failure", async () => {
    const miss = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi: vi.fn().mockResolvedValue(json({ companies: [] })) },
    );
    expect(await miss.read(5, context())).toEqual({
      creditsUsedMilli: 50,
      outcome: "not_returned",
    });
    const failed = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      {
        fetchApi: vi
          .fn()
          .mockResolvedValue(new Response("{}", { status: 503 })),
      },
    );
    expect(await failed.read(5, context())).toEqual({
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
      outcome: "failed",
    });
  });

  it.each([
    ["an error status", () => json({ error: "down" }, "0.05", 503)],
    ["a forbidden answer", () => json({ error: "no" }, "0.05", 403)],
    [
      "a body that is not JSON",
      () =>
        new Response("<html></html>", {
          headers: { "content-type": "text/html", "x-credits-used": "0.05" },
          status: 200,
        }),
    ],
    ["a malformed body", () => json({ companies: "none" })],
  ])(
    "keeps %s that carries a receipt as a failed call, never as a miss",
    async (_name, respond) => {
      const port = createAutonomousSourcingCompanyGrowth(
        { crustDataApiKey: "test-key" },
        { fetchApi: vi.fn().mockImplementation(async () => respond()) },
      );
      expect(await port.read(5, context())).toEqual({
        creditsUsedMilli: 50,
        errorCode: "provider_unavailable",
        outcome: "failed",
      });
    },
  );

  it("does not read the growth of a company it did not ask for", async () => {
    const fetchApi = vi.fn().mockResolvedValue(json(searchBody(6, 10)));
    const port = createAutonomousSourcingCompanyGrowth(
      { crustDataApiKey: "test-key" },
      { fetchApi },
    );
    expect(await port.read(5, context())).toMatchObject({
      outcome: expect.stringMatching(/^(failed|not_returned)$/u),
    });
  });
});
