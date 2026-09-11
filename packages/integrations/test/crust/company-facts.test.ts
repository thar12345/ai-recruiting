import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableEmployerFacts } from "@provena/application";

import {
  createCrustEmployerFacts,
  crustCompanyEnrichUrl,
  crustCompanySearchUrl,
  parseCrustCompanyEnrichRequest,
  parseCrustCompanySearchRequest,
  percentToBasisPoints,
} from "../../src/crust/company-facts.ts";

const context = () =>
  Object.freeze({
    correlationId: "company-facts-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "x-credits-used": "0.06",
      "x-request-id": "synthetic-request-1",
      ...init.headers,
    },
    status: init.status ?? 200,
  });
}

const searchCompany = Object.freeze({
  basic_info: { name: "  Synthetic   Employer ", website: "ignored" },
  crustdata_company_id: 101,
  employee_reviews: [{ text: "must never be read" }],
  funding: {
    last_fundraise_date: "2023-04-01T00:00:00Z",
    last_round_type: "Series B",
  },
  headcount: {
    growth_percent: { "12m": 250.004, "1m": -0.005, "3m": null, "6m": -12.5 },
    total: 120,
  },
  revenue: { acquisition_status: "Acquired" },
});

describe("Crust employer facts adapter", () => {
  it("fails closed without a key", () => {
    expect(createCrustEmployerFacts({ apiKey: " ", fetchApi: vi.fn() })).toBe(
      unavailableEmployerFacts,
    );
  });

  it("accepts only the closed exact-ID request shapes", () => {
    expect(
      parseCrustCompanySearchRequest({ providerCompanyIds: [1, 2] }),
    ).toEqual({
      ok: true,
      value: {
        fields: expect.any(Array),
        filters: { field: "crustdata_company_id", type: "in", value: [1, 2] },
        limit: 2,
      },
    });
    for (const input of [
      { providerCompanyIds: [] },
      { providerCompanyIds: [1, 1] },
      {
        providerCompanyIds: Array.from({ length: 16 }, (_, index) => index + 1),
      },
      { providerCompanyIds: [1], limit: 500 },
      { providerCompanyIds: ["1"] },
    ])
      expect(parseCrustCompanySearchRequest(input)).toEqual({
        errorCode: "provider_invalid_request",
        ok: false,
      });
    expect(parseCrustCompanyEnrichRequest({ providerCompanyId: 7 }).ok).toBe(
      true,
    );
    expect(
      parseCrustCompanyEnrichRequest({
        providerCompanyId: 7,
        fields: ["employee_reviews"],
      }),
    ).toEqual({ errorCode: "provider_invalid_request", ok: false });
  });

  it("converts growth percentages to exact basis points", () => {
    expect(percentToBasisPoints(-12.5)).toBe(-1250);
    expect(percentToBasisPoints(1.005)).toBe(101);
    expect(percentToBasisPoints(-0.005)).toBe(-1);
    expect(percentToBasisPoints(-150)).toBeNull();
    expect(percentToBasisPoints(Number.NaN)).toBeNull();
    expect(percentToBasisPoints("12")).toBeNull();
  });

  it("projects one Company Search into company facts without reviews", async () => {
    const fetchApi = vi.fn(async () =>
      json({ companies: [searchCompany], next_cursor: null, total_count: 1 }),
    );
    const port = createCrustEmployerFacts({ apiKey: "synthetic", fetchApi });
    const result = await port.searchCompanies(
      { providerCompanyIds: [101, 102] },
      context(),
    );
    expect(result).toMatchObject({
      dispatched: true,
      metadata: {
        creditsUsedMilli: 60,
        privateRequestId: "synthetic-request-1",
      },
      outcome: "accepted",
      value: {
        observations: [
          {
            acquisitionStatus: "acquired",
            companyName: "Synthetic Employer",
            headcountGrowth12mBp: 25_000,
            headcountGrowth1mBp: -1,
            headcountGrowth3mBp: null,
            headcountGrowth6mBp: -1250,
            headcountTotal: 120,
            lastFundingRoundType: "series_b",
            lastFundraiseOn: "2023-04-01",
            providerCompanyId: 101,
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain("must never be read");
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(crustCompanySearchUrl);
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(String(init.body))).toEqual({
      fields: [
        "crustdata_company_id",
        "basic_info.name",
        "headcount.total",
        "headcount.growth_percent",
        "funding.last_round_type",
        "funding.last_fundraise_date",
        "revenue.acquisition_status",
      ],
      filters: { field: "crustdata_company_id", type: "in", value: [101, 102] },
      limit: 2,
    });
  });

  it("bounds Company Enrich lists and never keeps news bodies", async () => {
    const fetchApi = vi.fn(async () =>
      json([
        {
          ...searchCompany,
          funding: {
            ...searchCompany.funding,
            rounds: Array.from({ length: 25 }, (_, index) => ({
              amount_usd: index * 1000,
              announced_date: `20${String(index).padStart(2, "0")}-01-01`,
              round_type: "Seed",
            })),
          },
          job_openings: { count: 4, growth_percent: { "6m": -50 } },
          news: Array.from({ length: 12 }, (_, index) => ({
            body: "private article body",
            title: `Headline ${index}`,
          })),
        },
      ]),
    );
    const port = createCrustEmployerFacts({ apiKey: "synthetic", fetchApi });
    const result = await port.enrichCompany(
      { providerCompanyId: 101 },
      context(),
    );
    expect(result.outcome).toBe("accepted");
    if (result.outcome !== "accepted") return;
    const [observation] = result.value.observations;
    expect(observation?.fundingRounds).toHaveLength(20);
    expect(observation?.fundingRounds?.[0]).toEqual({
      amountUsd: 24_000,
      announcedOn: "2024-01-01",
      roundType: "seed",
    });
    expect(observation?.newsTitles).toHaveLength(10);
    expect(observation?.jobOpeningsGrowth6mBp).toBe(-5000);
    expect(JSON.stringify(result)).not.toContain("private article body");
    const [enrichUrl] = fetchApi.mock.calls[0] as unknown as [string];
    expect(enrichUrl).toBe(crustCompanyEnrichUrl);
  });

  it("maps provider failures without reflecting provider prose", async () => {
    const cases = [
      [
        json({ error: { message: "nope" } }, { status: 401 }),
        "provider_authentication_failed",
      ],
      [
        json({ error: { type: "other" } }, { status: 403 }),
        "provider_not_entitled",
      ],
      [
        json(
          { error: {} },
          { status: 429, headers: { "x-ratelimit-reset": "2" } },
        ),
        "provider_rate_limited",
      ],
      [
        json({ companies: [{ crustdata_company_id: 999 }] }),
        "provider_response_malformed",
      ],
      [
        json({ companies: [searchCompany, searchCompany] }),
        "provider_response_over_cardinality",
      ],
      [
        new Response("<html>", { headers: { "content-type": "text/html" } }),
        "provider_response_malformed",
      ],
    ] as const;
    for (const [response, errorCode] of cases) {
      const port = createCrustEmployerFacts({
        apiKey: "synthetic",
        fetchApi: vi.fn(async () => response),
      });
      await expect(
        port.searchCompanies({ providerCompanyIds: [101] }, context()),
      ).resolves.toMatchObject({
        dispatched: true,
        errorCode,
        outcome: "failed",
      });
    }
  });

  it("treats a transport failure after dispatch as ambiguous", async () => {
    const port = createCrustEmployerFacts({
      apiKey: "synthetic",
      fetchApi: vi.fn(async () => {
        throw new TypeError("socket closed");
      }),
    });
    await expect(
      port.enrichCompany({ providerCompanyId: 101 }, context()),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("refuses to dispatch past the caller deadline", async () => {
    const fetchApi = vi.fn();
    const port = createCrustEmployerFacts({ apiKey: "synthetic", fetchApi });
    await expect(
      port.searchCompanies(
        { providerCompanyIds: [101] },
        { correlationId: "late", deadline: new Date(Date.now() - 1) },
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      errorCode: "provider_timeout",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
