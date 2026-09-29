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
      ipoOn: null,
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
  });

  it("is unavailable without a configured API key", async () => {
    const result = await unavailableCompanySearchByIds.searchByIds(
      [900101],
      context(),
    );
    expect(result.results).toEqual([]);
    expect(result.creditsUsedMilli).toBeNull();
  });
});
