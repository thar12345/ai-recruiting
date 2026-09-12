import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableEmployerFacts } from "@provena/application";

import {
  createCrustEmployerFacts,
  crustCompanyEnrichUrl,
  crustCompanySearchUrl,
  parseCrustCompanyEnrichRequest,
  parseCrustCompanySearchRequest,
  fractionToBasisPoints,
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

/**
 * Synthetic Enrich body with the shape observed on the selected account on
 * 2026-09-11 (see the A5-19 live-shape evidence). All values are invented.
 */
function enrichResponse() {
  return [
    {
      match_type: "crustdata_company_id",
      matched_on: "101",
      matches: [
        {
          confidence_score: 1,
          company_data: {
            basic_info: {
              crustdata_company_id: 101,
              name: " Synthetic  Employer ",
              status: "active",
              website: "https://synthetic.test",
            },
            crustdata_company_id: 101,
            funding: {
              acquired_by: [],
              contact_email: "PRIVATE_CONTACT_EMAIL",
              investors_detailed: [
                { name: "PRIVATE_INVESTOR_PERSON", type: "person" },
              ],
              last_fundraise_date: "2022-07-20",
              last_round_type: "series_c",
              milestones: [
                ...Array.from({ length: 24 }, (_, index) => ({
                  amount_usd: index * 1000 + 1000,
                  date: `20${String(index + 1).padStart(2, "0")}-01-15`,
                  funding_date: `20${String(index + 1).padStart(2, "0")}-01-15`,
                  investors: "PRIVATE_INVESTOR_PERSON",
                  is_fund: false,
                  round_type: index === 23 ? "series_c" : "seed",
                })),
                {
                  amount_usd: 999,
                  date: "2025-01-01",
                  funding_date: "2025-01-01",
                  is_fund: true,
                  round_type: "fund",
                },
              ],
              num_funding_rounds: 24,
            },
            headcount: {
              growth_percent: {
                mom: 0.25,
                qoq: 1.8,
                six_months: -3.05,
                two_years: 12,
                yoy: -4.12,
              },
              timeseries: [{ date: "2026-08-01", employee_count: 420 }],
              total: 420,
            },
            hiring: {
              open_jobs_timeseries: [
                { date: "2026-09-01T00:00:00Z", open_jobs: 11 },
              ],
              openings_count: 11,
              openings_growth_percent: { mom: -0.1, qoq: -0.45, yoy: 0 },
              recent_titles_csv: "PRIVATE_RECENT_TITLES",
            },
            news: Array.from({ length: 12 }, (_, index) => ({
              article_publish_date: `2026-01-${String(index + 10)}`,
              article_title: `Headline ${index}`,
              article_url: "https://news.test/PRIVATE_ARTICLE_URL",
              source: "synthetic",
            })),
            revenue: { acquisition_status: null },
          },
        },
      ],
    },
  ];
}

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
    const fetchApi = vi.fn(async () => json(enrichResponse()));
    const port = createCrustEmployerFacts({ apiKey: "synthetic", fetchApi });
    const result = await port.enrichCompany(
      { providerCompanyId: 101 },
      context(),
    );
    expect(result.outcome).toBe("accepted");
    if (result.outcome !== "accepted") return;
    const [observation] = result.value.observations;
    expect(observation).toMatchObject({
      acquisitionStatus: null,
      companyName: "Synthetic Employer",
      headcountGrowth12mBp: -412,
      headcountGrowth1mBp: 25,
      headcountGrowth3mBp: 180,
      headcountGrowth6mBp: -305,
      headcountTotal: 420,
      jobOpeningsCount: 11,
      jobOpeningsGrowth12mBp: 0,
      jobOpeningsGrowth3mBp: -4500,
      lastFundingRoundType: "series_c",
      lastFundraiseOn: "2022-07-20",
      providerCompanyId: 101,
    });
    expect(observation?.fundingRounds).toHaveLength(20);
    expect(observation?.fundingRounds?.[0]).toEqual({
      amountUsd: 24_000,
      announcedOn: "2024-01-15",
      roundType: "series_c",
    });
    expect(
      observation?.fundingRounds?.some((round) => round.amountUsd === 999),
    ).toBe(false);
    expect(observation?.newsTitles).toEqual(
      Array.from({ length: 10 }, (_, index) => `Headline ${11 - index}`),
    );
    const serialized = JSON.stringify(result);
    for (const sentinel of [
      "PRIVATE_ARTICLE_URL",
      "PRIVATE_INVESTOR_PERSON",
      "PRIVATE_CONTACT_EMAIL",
      "PRIVATE_RECENT_TITLES",
    ])
      expect(serialized).not.toContain(sentinel);
    const [enrichUrl, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(enrichUrl).toBe(crustCompanyEnrichUrl);
    expect(JSON.parse(String(init.body))).toEqual({
      crustdata_company_ids: [101],
      fields: [
        "basic_info",
        "headcount",
        "funding",
        "revenue",
        "hiring",
        "news",
      ],
    });
  });

  it("treats an empty Enrich match as not found and a foreign ID as malformed", async () => {
    const notFound = await createCrustEmployerFacts({
      apiKey: "synthetic",
      fetchApi: vi.fn(async () =>
        json([
          {
            match_type: "crustdata_company_id",
            matched_on: "101",
            matches: [],
          },
        ]),
      ),
    }).enrichCompany({ providerCompanyId: 101 }, context());
    expect(notFound).toMatchObject({
      outcome: "accepted",
      value: { observations: [] },
    });
    const foreign = enrichResponse();
    foreign[0]!.matches[0]!.company_data.crustdata_company_id = 999;
    await expect(
      createCrustEmployerFacts({
        apiKey: "synthetic",
        fetchApi: vi.fn(async () => json(foreign)),
      }).enrichCompany({ providerCompanyId: 101 }, context()),
    ).resolves.toMatchObject({
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
    await expect(
      createCrustEmployerFacts({
        apiKey: "synthetic",
        fetchApi: vi.fn(async () => json([searchCompany])),
      }).enrichCompany({ providerCompanyId: 101 }, context()),
    ).resolves.toMatchObject({
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
  });

  it("converts openings growth fractions to exact basis points", () => {
    expect(fractionToBasisPoints(-0.45)).toBe(-4500);
    expect(fractionToBasisPoints(0.00005)).toBe(1);
    expect(fractionToBasisPoints(-0.000049)).toBe(0);
    expect(fractionToBasisPoints(-1.5)).toBeNull();
    expect(fractionToBasisPoints("0.1")).toBeNull();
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
