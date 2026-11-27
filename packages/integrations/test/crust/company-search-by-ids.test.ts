import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustCompanySearchByIds,
  crustCompanySearchByIdsMaximum,
  crustCompanySearchByIdsUrl,
  unavailableCompanySearchByIds,
} from "../../src/crust/company-search-by-ids.ts";
import { syntheticCompanySearchByIdsResponse } from "../fixtures/crust/company-search-by-ids.ts";

const context = () =>
  Object.freeze({
    correlationId: "company-search-by-ids-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "x-credits-used": "0.06" },
    status: 200,
    ...init,
  });
}

describe("createCrustCompanySearchByIds", () => {
  it("maps every new field (year founded, total raised, ipo date) alongside the existing ones", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(json(syntheticCompanySearchByIdsResponse()));
    const port = createCrustCompanySearchByIds({
      apiKey: "test-key",
      fetchApi,
    });

    const result = await port.searchByIds([900101, 900102], context());

    expect(fetchApi).toHaveBeenCalledWith(
      crustCompanySearchByIdsUrl,
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.results).toHaveLength(2);
    const anrok = result.results.find(
      (row) => row.providerCompanyId === 900101,
    );
    expect(anrok).toMatchObject({
      acquisitionStatus: null,
      growthPctTwelveMonthToday: 42.5,
      headcountTotal: 180,
      ipoOn: null,
      lastFundraiseOn: "2024-06-01",
      lastRoundType: "series_c",
      name: "Synthetic Anrok",
      providerCompanyId: 900101,
      totalInvestmentUsd: 90_000_000,
      yearFounded: 2019,
    });
    const daloopa = result.results.find(
      (row) => row.providerCompanyId === 900102,
    );
    expect(daloopa?.ipoOn).toBeNull();
    expect(daloopa?.yearFounded).toBe(2018);
  });

  async function observeFunding(
    funding: Record<string, unknown>,
    headcount: Record<string, unknown>,
    basicInfo: Record<string, unknown>,
  ) {
    const fetchApi = vi.fn().mockResolvedValue(
      json({
        companies: [
          {
            basic_info: basicInfo,
            crustdata_company_id: 900101,
            funding,
            headcount,
          },
        ],
      }),
    );
    const port = createCrustCompanySearchByIds({
      apiKey: "test-key",
      fetchApi,
    });
    const result = await port.searchByIds([900101], context());
    return result.results[0];
  }

  it.each([
    "https://media.example.invalid/company.jpg",
    null,
    "javascript:alert(1)",
    "https://user:password@example.invalid/logo.jpg",
  ])("retains only valid HTTPS logo addresses: %s", async (logo) => {
    const row = await observeFunding(
      {},
      {},
      { name: "Synthetic Company", logo_permalink: logo },
    );
    expect(row?.logoUrl).toBe(
      logo === "https://media.example.invalid/company.jpg" ? logo : null,
    );
  });

  it("normalises a display-form round type to its token", async () => {
    const row = await observeFunding(
      { last_round_type: "Series C" },
      { total: 10 },
      { name: "Name" },
    );
    expect(row?.lastRoundType).toBe("series_c");
  });

  it("cleans a name and bounds it to 500 code points", async () => {
    const dirty = await observeFunding(
      {},
      {},
      { name: "  Acme\u0000\n Corp  " },
    );
    expect(dirty?.name).toBe("Acme Corp");
    const blank = await observeFunding({}, {}, { name: "   " });
    expect(blank?.name).toBeNull();
    const long = await observeFunding({}, {}, { name: "x".repeat(600) });
    expect(long?.name).toHaveLength(500);
    const notText = await observeFunding({}, {}, { name: 42 });
    expect(notText?.name).toBeNull();
  });

  it("nulls a malformed headcount or date without dropping the row", async () => {
    const row = await observeFunding(
      { last_fundraise_date: "last spring", last_round_type: 7 },
      { total: -4 },
      { name: "Acme" },
    );
    expect(row).toMatchObject({
      headcountTotal: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      name: "Acme",
      providerCompanyId: 900101,
    });
    const fractional = await observeFunding({}, { total: 12.5 }, {});
    expect(fractional?.headcountTotal).toBeNull();
  });

  it("refuses a batch larger than the pinned maximum without calling the provider", async () => {
    const fetchApi = vi.fn();
    const port = createCrustCompanySearchByIds({
      apiKey: "test-key",
      fetchApi,
    });
    const ids = Array.from(
      { length: crustCompanySearchByIdsMaximum + 1 },
      (_, index) => index + 1,
    );

    const result = await port.searchByIds(ids, context());

    expect(fetchApi).not.toHaveBeenCalled();
    expect(result.results).toEqual([]);
  });

  it("settles as empty results (not a throw) on a provider failure", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(new Response("", { status: 500 }));
    const port = createCrustCompanySearchByIds({
      apiKey: "test-key",
      fetchApi,
    });

    const result = await port.searchByIds([900101], context());

    expect(result.results).toEqual([]);
    expect(result.answered).toBe(false);
  });

  it("answers only for a well-formed successful answer, with or without the company", async () => {
    const withCompany = createCrustCompanySearchByIds({
      apiKey: "test-key",
      fetchApi: vi
        .fn()
        .mockResolvedValue(json(syntheticCompanySearchByIdsResponse())),
    });
    expect(
      (await withCompany.searchByIds([900101, 900102], context())).answered,
    ).toBe(true);
    const empty = createCrustCompanySearchByIds({
      apiKey: "test-key",
      fetchApi: vi.fn().mockResolvedValue(json({ companies: [] })),
    });
    const miss = await empty.searchByIds([900101], context());
    expect(miss).toMatchObject({ answered: true, results: [] });
  });

  it.each([
    [
      "an error status that carries a receipt",
      () => json({ error: "down" }, { status: 503 }),
    ],
    [
      "a forbidden answer that carries a receipt",
      () => json({ error: "no" }, { status: 403 }),
    ],
    [
      "a body that is not JSON",
      () =>
        new Response("<html></html>", {
          headers: { "content-type": "text/html", "x-credits-used": "0.06" },
          status: 200,
        }),
    ],
    ["a body without a company list", () => json({ unexpected: true })],
    [
      "a company that was not asked for",
      () => json({ companies: [{ crustdata_company_id: 7 }] }),
    ],
  ])(
    "does not answer for %s, and keeps the receipt it reported",
    async (_name, respond) => {
      const port = createCrustCompanySearchByIds({
        apiKey: "test-key",
        fetchApi: vi.fn().mockImplementation(async () => respond()),
      });

      const result = await port.searchByIds([900101], context());

      expect(result.answered).toBe(false);
      expect(result.results).toEqual([]);
      expect(result.creditsUsedMilli).toBe(60);
    },
  );

  it("is unavailable without a configured API key", async () => {
    const result = await unavailableCompanySearchByIds.searchByIds(
      [900101],
      context(),
    );
    expect(result.results).toEqual([]);
    expect(result.creditsUsedMilli).toBeNull();
    expect(result.answered).toBe(false);
  });
});
