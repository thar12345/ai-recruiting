import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustCompanyEnrich,
  crustCompanyEnrichMaximum,
  crustCompanyEnrichUrl,
  unavailableCompanyEnrich,
} from "../../src/crust/company-enrich.ts";
import {
  syntheticCompanyEnrichNotFoundResponse,
  syntheticCompanyEnrichResponse,
} from "../fixtures/crust/company-enrich.ts";

const context = () =>
  Object.freeze({
    correlationId: "company-enrich-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "x-credits-used": "4.0" },
    status: 200,
    ...init,
  });
}

describe("createCrustCompanyEnrich", () => {
  it("parses the synthetic Anrok-shaped weekly history and dated funding rounds", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(json(syntheticCompanyEnrichResponse()));
    const port = createCrustCompanyEnrich({ apiKey: "test-key", fetchApi });

    const result = await port.enrich([900101, 900102], context());

    expect(fetchApi).toHaveBeenCalledWith(
      crustCompanyEnrichUrl,
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.results).toHaveLength(2);

    const anrok = result.results.find(
      (row) => row.providerCompanyId === 900101,
    );
    expect(anrok?.history).toEqual([
      { headcount: 9, observedOn: "2021-09-27" },
      { headcount: 60, observedOn: "2023-01-02" },
      { headcount: 180, observedOn: "2026-09-08" },
    ]);
    // The is_fund milestone is dropped; a real round without one keeps its
    // amount and round type.
    expect(anrok?.rounds).toEqual([
      expect.objectContaining({
        announcedOn: "2024-06-01",
        roundType: "series_c",
      }),
      expect.objectContaining({ announcedOn: "2021-06-14", roundType: "seed" }),
    ]);

    const daloopa = result.results.find(
      (row) => row.providerCompanyId === 900102,
    );
    expect(daloopa?.history).toEqual([
      { headcount: 185, observedOn: "2022-05-30" },
      { headcount: 543, observedOn: "2026-09-05" },
    ]);
    // A seed round with a null amount_usd still carries a round type.
    expect(daloopa?.rounds).toEqual([
      expect.objectContaining({
        amountUsd: null,
        announcedOn: "2019-01-01",
        roundType: "seed",
      }),
    ]);
  });

  it("reads an empty matches array as no history rather than a malformed response", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(json(syntheticCompanyEnrichNotFoundResponse(900999)));
    const port = createCrustCompanyEnrich({ apiKey: "test-key", fetchApi });

    const result = await port.enrich([900999], context());

    expect(result.results).toEqual([
      { history: [], providerCompanyId: 900999, rounds: [] },
    ]);
  });

  it("refuses a batch larger than the pinned maximum without calling the provider", async () => {
    const fetchApi = vi.fn();
    const port = createCrustCompanyEnrich({ apiKey: "test-key", fetchApi });
    const ids = Array.from(
      { length: crustCompanyEnrichMaximum + 1 },
      (_, index) => index + 1,
    );

    const result = await port.enrich(ids, context());

    expect(fetchApi).not.toHaveBeenCalled();
    expect(result.results).toEqual([]);
  });

  it("settles as empty results (not a throw) on a provider failure", async () => {
    const fetchApi = vi
      .fn()
      .mockResolvedValue(new Response("", { status: 500 }));
    const port = createCrustCompanyEnrich({ apiKey: "test-key", fetchApi });

    const result = await port.enrich([900101], context());

    expect(result.results).toEqual([]);
  });

  it("is unavailable without a configured API key", async () => {
    const result = await unavailableCompanyEnrich.enrich([900101], context());
    expect(result.results).toEqual([]);
  });
});
