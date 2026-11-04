import { describe, expect, it, vi } from "vitest";

import { unavailableSourcingCompanyLookup } from "@provena/application";
import {
  createExaCompanySearch,
  createExaCompanySearchFromFetch,
  unavailableExaCompanySearch,
} from "@provena/integrations/exa";

import { syntheticExaCompanySearchResponse } from "../fixtures/exa/company-search-response.ts";
import {
  context,
  jsonResponse,
  scriptedFetch,
  syntheticApiKey,
} from "./support.ts";

vi.mock("server-only", () => ({}));

describe("Exa company lookup port", () => {
  it("sends exactly {query, category: company, numResults} and maps companies", async () => {
    const fetchApi = scriptedFetch(() =>
      jsonResponse(syntheticExaCompanySearchResponse),
    );
    const outcome = await createExaCompanySearchFromFetch({
      apiKey: syntheticApiKey,
      fetchApi,
    }).lookup({ query: "synthetic fintech", numResults: 2 }, context());
    if (outcome.outcome !== "accepted") throw new Error("must be accepted");
    expect(outcome.value).toHaveLength(4);
    expect(outcome.metadata).toMatchObject({
      costMicroUsd: 7000,
      requestId: "synthetic-exa-request-0002",
    });
    expect(JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body))).toEqual({
      query: "synthetic fintech",
      category: "company",
      numResults: 2,
    });
  });

  it("refuses a flat company entity through the port as malformed", async () => {
    const outcome = await createExaCompanySearchFromFetch({
      apiKey: syntheticApiKey,
      fetchApi: scriptedFetch(() =>
        jsonResponse({
          results: [
            {
              url: "u",
              entities: [{ id: "x", type: "company", name: "Synthetic Co" }],
            },
          ],
        }),
      ),
    }).lookup({ query: "q", numResults: 1 }, context());
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      retryable: false,
      dispatched: true,
    });
  });

  it.each([0, 11, 2.5])(
    "refuses numResults %s before dispatch",
    async (numResults) => {
      const fetchApi = scriptedFetch();
      const outcome = await createExaCompanySearchFromFetch({
        apiKey: syntheticApiKey,
        fetchApi,
      }).lookup({ query: "q", numResults }, context());
      expect(outcome).toMatchObject({
        outcome: "failed",
        errorCode: "provider_invalid_request",
        dispatched: false,
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );

  it("refuses a query over 200 characters before dispatch", async () => {
    const fetchApi = scriptedFetch();
    const outcome = await createExaCompanySearchFromFetch({
      apiKey: syntheticApiKey,
      fetchApi,
    }).lookup({ query: "x".repeat(201), numResults: 1 }, context());
    expect(outcome).toMatchObject({ outcome: "failed", dispatched: false });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("fails a 429 as retryable with the exact Retry-After", async () => {
    const outcome = await createExaCompanySearchFromFetch({
      apiKey: syntheticApiKey,
      fetchApi: scriptedFetch(() =>
        jsonResponse({}, 429, { "retry-after": "7" }),
      ),
    }).lookup({ query: "q", numResults: 1 }, context());
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_rate_limited",
      retryable: true,
      metadata: { retryAfterMs: 7000 },
    });
  });

  it.each([null, "", "  "])(
    "selects the unavailable port for key %j",
    (apiKey) => {
      expect(
        createExaCompanySearchFromFetch({ apiKey, fetchApi: scriptedFetch() }),
      ).toBe(unavailableExaCompanySearch);
      expect(createExaCompanySearch(apiKey)).toBe(unavailableExaCompanySearch);
    },
  );

  it("answers provider_not_configured without dispatch from the unavailable port", async () => {
    expect(unavailableExaCompanySearch).toBe(unavailableSourcingCompanyLookup);
    expect(Object.isFrozen(unavailableExaCompanySearch)).toBe(true);
    expect(
      await unavailableExaCompanySearch.lookup(
        { query: "q", numResults: 1 },
        context(),
      ),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      retryable: false,
      dispatched: false,
    });
  });
});
