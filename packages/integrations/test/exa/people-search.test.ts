import { describe, expect, it, vi } from "vitest";

import { unavailableExaSourcingRunSearch } from "@provena/application";
import {
  createExaPeopleSearch,
  createExaPeopleSearchFromFetch,
  unavailableExaPeopleSearch,
} from "@provena/integrations/exa";

import { context, scriptedFetch, syntheticApiKey } from "./support.ts";

vi.mock("server-only", () => ({}));

describe("Exa people search port", () => {
  it.each([0, 101, 1.5, -1, Number.NaN])(
    "refuses numResults %s before dispatch",
    async (numResults) => {
      const fetchApi = scriptedFetch();
      const outcome = await createExaPeopleSearchFromFetch({
        apiKey: syntheticApiKey,
        fetchApi,
      }).search({ query: "q", numResults }, context());
      expect(outcome).toMatchObject({
        outcome: "failed",
        errorCode: "provider_invalid_request",
        retryable: false,
        dispatched: false,
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );

  it.each(["", "x".repeat(501)])(
    "refuses a query of length %#",
    async (query) => {
      const fetchApi = scriptedFetch();
      const outcome = await createExaPeopleSearchFromFetch({
        apiKey: syntheticApiKey,
        fetchApi,
      }).search({ query, numResults: 3 }, context());
      expect(outcome).toMatchObject({ outcome: "failed", dispatched: false });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );

  it.each([null, "", "   "])(
    "selects the unavailable port for key %j",
    (apiKey) => {
      const fetchApi = scriptedFetch();
      expect(createExaPeopleSearchFromFetch({ apiKey, fetchApi })).toBe(
        unavailableExaPeopleSearch,
      );
      expect(createExaPeopleSearch(apiKey)).toBe(unavailableExaPeopleSearch);
    },
  );

  it("answers provider_not_configured without dispatch from the unavailable port", async () => {
    expect(unavailableExaPeopleSearch).toBe(unavailableExaSourcingRunSearch);
    expect(Object.isFrozen(unavailableExaPeopleSearch)).toBe(true);
    expect(unavailableExaPeopleSearch.provider).toBe("exa");
    expect(
      await unavailableExaPeopleSearch.search(
        { query: "q", numResults: 3 },
        context(),
      ),
    ).toEqual({
      outcome: "failed",
      errorCode: "provider_not_configured",
      retryable: false,
      dispatched: false,
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
    });
  });

  it("builds a real port for a key", () => {
    const port = createExaPeopleSearch(syntheticApiKey);
    expect(port.provider).toBe("exa");
    expect(port).not.toBe(unavailableExaPeopleSearch);
  });
});
