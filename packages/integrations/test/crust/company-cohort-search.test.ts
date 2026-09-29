import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustCompanyCohortSearch,
  crustCompanyCohortSearchRequestSchema,
  crustCompanyCohortSearchUrl,
  parseCrustCompanyCohortSearchResponse,
  unavailableCompanyCohortSearch,
} from "../../src/crust/company-cohort-search.ts";
import {
  syntheticFindCompaniesResponse,
  syntheticFindCompaniesResponseWithPipeNamedRow,
} from "../fixtures/crust/find-companies.ts";

const context = () =>
  Object.freeze({
    correlationId: "company-cohort-test",
    deadline: new Date(Date.now() + 10_000),
  });

const request = crustCompanyCohortSearchRequestSchema.parse({
  fields: [
    "crustdata_company_id",
    "basic_info.name",
    "headcount.total",
    "headcount.growth_percent",
    "funding.last_round_type",
    "funding.last_fundraise_date",
    "revenue.acquisition_status",
  ],
  filters: {
    conditions: [
      {
        conditions: [
          {
            field: "basic_info.primary_domain",
            type: "in",
            value: ["synthetic-a.test", "synthetic-b.test"],
          },
        ],
        op: "or",
      },
      { field: "headcount.total", type: "=>", value: 50 },
    ],
    op: "and",
  },
  limit: 2,
  sorts: [
    { field: "headcount.total", order: "desc" },
    { field: "crustdata_company_id", order: "asc" },
  ],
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

/** Synthetic rows in the shape the A5-24 account canary observed. */
const company = (id: number) =>
  Object.freeze({
    basic_info: { name: `  Synthetic   Company ${id} ` },
    crustdata_company_id: id,
    funding: {
      last_fundraise_date: "2022-05-01",
      last_round_type: "Series C",
    },
    headcount: {
      growth_percent: { "12m": -20.25, "1m": 0, "3m": -4.5, "6m": -12.004 },
      total: 800,
    },
    revenue: { acquisition_status: null },
    employee_reviews: [{ text: "must never be read" }],
  });

describe("Crust company cohort Search", () => {
  it("sends the exact frozen request and projects company-level evidence only", async () => {
    const fetchApi = vi.fn(async () =>
      json({ companies: [company(7), company(9)], total_count: 11 }),
    );
    const search = createCrustCompanyCohortSearch({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
      random: () => 0,
    });
    const outcome = await search.searchCompanyCohort(request, context());

    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(crustCompanyCohortSearchUrl);
    expect(JSON.parse(String(init.body))).toEqual(request);
    expect(init.headers).toMatchObject({ "x-api-version": "2025-11-01" });
    expect(outcome).toMatchObject({
      dispatched: true,
      metadata: { creditsUsedMilli: 60 },
      outcome: "accepted",
      value: {
        observations: [
          {
            companyName: "Synthetic Company 7",
            headcountGrowth12mBp: -2025,
            headcountGrowth6mBp: -1200,
            headcountTotal: 800,
            lastFundingRoundType: "series_c",
            lastFundraiseOn: "2022-05-01",
            providerCompanyId: 7,
          },
          { providerCompanyId: 9 },
        ],
        totalCount: 11,
      },
    });
    expect(JSON.stringify(outcome)).not.toContain("must never be read");
  });

  it("maps a non-acquired company's empty-string acquisition_status to null rather than failing the whole response (F11, PRO-261)", () => {
    const projected = parseCrustCompanyCohortSearchResponse(
      syntheticFindCompaniesResponse,
      2,
    );
    expect(projected).toMatchObject({
      ok: true,
      totalCount: 4_753,
      value: [
        { acquisitionStatus: null, providerCompanyId: 900_202 },
        { acquisitionStatus: "acquired", providerCompanyId: 900_203 },
      ],
    });
  });

  it("keeps a company row whose name fails the filter-value literal rule (PRO-299): the drop belongs to toModelCompany alone", () => {
    const projected = parseCrustCompanyCohortSearchResponse(
      syntheticFindCompaniesResponseWithPipeNamedRow,
      3,
    );
    expect(projected).toMatchObject({
      ok: true,
      totalCount: 4_753,
      value: [
        { providerCompanyId: 900_202 },
        { providerCompanyId: 900_203 },
        {
          companyName:
            "Synthetic Zerocoder | All top AI models in one place l AI Academy l AI Experts",
          providerCompanyId: 900_411,
        },
      ],
    });
  });

  it("refuses a request outside the reviewed shape before any network call", async () => {
    const fetchApi = vi.fn();
    const search = createCrustCompanyCohortSearch({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await search.searchCompanyCohort(
      { ...request, limit: 51 } as typeof request,
      context(),
    );
    expect(outcome).toMatchObject({
      dispatched: false,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("treats more companies than requested, duplicates or a missing list as malformed", () => {
    expect(
      parseCrustCompanyCohortSearchResponse(
        { companies: [company(1), company(2), company(3)] },
        2,
      ),
    ).toEqual({ ok: false, errorCode: "provider_response_over_cardinality" });
    expect(
      parseCrustCompanyCohortSearchResponse(
        { companies: [company(1), company(1)] },
        2,
      ),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(parseCrustCompanyCohortSearchResponse({}, 2)).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
    expect(parseCrustCompanyCohortSearchResponse({ companies: [] }, 2)).toEqual(
      { ok: true, totalCount: null, value: [] },
    );
  });

  it("maps HTTP failures and a transport failure after dispatch", async () => {
    const refused = createCrustCompanyCohortSearch({
      apiKey: "synthetic-key",
      fetchApi: (async () =>
        json({ error: "rate" }, { status: 429 })) as unknown as typeof fetch,
    });
    await expect(
      refused.searchCompanyCohort(request, context()),
    ).resolves.toMatchObject({ dispatched: true, outcome: "failed" });

    const broken = createCrustCompanyCohortSearch({
      apiKey: "synthetic-key",
      fetchApi: (async () => {
        throw new TypeError("socket closed");
      }) as unknown as typeof fetch,
    });
    await expect(
      broken.searchCompanyCohort(request, context()),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("selects the unavailable port without a key", () => {
    expect(
      createCrustCompanyCohortSearch({ apiKey: " ", fetchApi: fetch }),
    ).toBe(unavailableCompanyCohortSearch);
  });
});
