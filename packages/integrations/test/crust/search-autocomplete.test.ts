import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustSearchAutocomplete,
  crustCompanySearchAutocompleteUrl,
  crustPersonSearchAutocompleteUrl,
  parseCrustSearchAutocompleteResponse,
  unavailableSearchAutocomplete,
} from "../../src/crust/search-autocomplete.ts";
import {
  syntheticInvestorAutocompleteResponse,
  syntheticTitleAutocompleteResponse,
} from "../fixtures/crust/resolve-tool.ts";
import {
  syntheticExploreCurrentTitleEmptyQueryResponse,
  syntheticExploreCurrentTitleFoundingQueryResponse,
  syntheticExploreUnsupportedFieldResponse,
} from "../fixtures/crust/explore-values.ts";

const context = () =>
  Object.freeze({
    correlationId: "search-autocomplete-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "x-credits-used": "0",
      ...init.headers,
    },
    status: init.status ?? 200,
  });
}

/** The real `{ suggestions: [{ value }, ...] }` envelope -- see the module
 * comment in `search-autocomplete.ts` -- built from a fixture's plain
 * string values. */
function suggestionsEnvelope(values: readonly string[]) {
  return { suggestions: values.map((value) => ({ value })) };
}

describe("Crust search autocomplete", () => {
  it("sends the exact frozen request for a person field and dedupes the suggestions envelope", async () => {
    const fetchApi = vi.fn(async () =>
      json(
        suggestionsEnvelope([
          ...syntheticTitleAutocompleteResponse,
          "Head of Engineering",
        ]),
      ),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.suggest("title", "Head of Eng", context());

    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(crustPersonSearchAutocompleteUrl);
    expect(JSON.parse(String(init.body))).toEqual({
      field: "experience.employment_details.current.title",
      limit: 10,
      query: "Head of Eng",
    });
    expect(init.headers).toMatchObject({ "x-api-version": "2025-11-01" });
    expect(outcome).toMatchObject({
      dispatched: true,
      outcome: "accepted",
      value: [...syntheticTitleAutocompleteResponse],
    });
  });

  it("routes the investor field to the company endpoint and accepts an empty answer", async () => {
    const fetchApi = vi.fn(async () =>
      json(suggestionsEnvelope(syntheticInvestorAutocompleteResponse)),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.suggest("investor", "Sequoia", context());

    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(crustCompanySearchAutocompleteUrl);
    expect(JSON.parse(String(init.body))).toEqual({
      field: "funding.investors",
      limit: 10,
      query: "Sequoia",
    });
    expect(outcome).toMatchObject({
      dispatched: true,
      outcome: "accepted",
      value: [],
    });
  });

  it("refuses a query failing the canonical wire-literal rule before any network call", async () => {
    const fetchApi = vi.fn();
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.suggest("title", "bad|pipe", context());
    expect(outcome).toMatchObject({
      dispatched: false,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("projects the suggestions envelope, deduping values, and refuses a bare array", () => {
    expect(
      parseCrustSearchAutocompleteResponse(
        suggestionsEnvelope(["A", "B", "A"]),
      ),
    ).toEqual({
      ok: true,
      value: ["A", "B"],
    });
    expect(parseCrustSearchAutocompleteResponse(["A", "B"])).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
  });

  it("invalidates a nonzero-credit answer from this free endpoint", async () => {
    const fetchApi = vi.fn(async () =>
      json(suggestionsEnvelope(["A"]), {
        headers: { "x-credits-used": "0.03" },
      }),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(port.suggest("title", "A", context())).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
  });

  it("a 400 on an unproven field is an ordinary failed outcome, not a throw", async () => {
    const fetchApi = vi.fn(async () =>
      json({ error: "unsupported field" }, { status: 400 }),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(
      port.suggest("investor", "Sequoia", context()),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
  });

  it("maps a transport failure after dispatch as ambiguous", async () => {
    const broken = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: (async () => {
        throw new TypeError("socket closed");
      }) as unknown as typeof fetch,
    });
    await expect(
      broken.suggest("title", "A", context()),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("covers a stalled body under the deadline", async () => {
    const fetchApi = vi.fn(
      async () =>
        new Response(new ReadableStream({ start() {} }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(
      port.suggest("title", "A", {
        correlationId: "stalled",
        deadline: new Date(Date.now() + 5),
      }),
    ).resolves.toMatchObject({ dispatched: true, outcome: "ambiguous" });
  });

  it("selects the unavailable port without a key, by identity", () => {
    expect(
      createCrustSearchAutocomplete({ apiKey: " ", fetchApi: fetch }),
    ).toBe(unavailableSearchAutocomplete);
  });
});

describe("Crust explore values (F10, PRO-260)", () => {
  it("sends an empty query with the higher limit and returns the most common values", async () => {
    const fetchApi = vi.fn(async () =>
      json(
        suggestionsEnvelope([
          ...syntheticExploreCurrentTitleEmptyQueryResponse,
        ]),
      ),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.explore(
      {
        fieldPath: "experience.employment_details.current.title",
        query: "",
      },
      context(),
    );

    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(crustPersonSearchAutocompleteUrl);
    expect(JSON.parse(String(init.body))).toEqual({
      field: "experience.employment_details.current.title",
      limit: 25,
      query: "",
    });
    expect(outcome).toMatchObject({
      dispatched: true,
      outcome: "accepted",
      value: [...syntheticExploreCurrentTitleEmptyQueryResponse],
    });
  });

  it("sends a non-empty query stem and returns its matching values", async () => {
    const fetchApi = vi.fn(async () =>
      json(
        suggestionsEnvelope([
          ...syntheticExploreCurrentTitleFoundingQueryResponse,
        ]),
      ),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.explore(
      {
        fieldPath: "experience.employment_details.current.title",
        query: "founding",
      },
      context(),
    );

    const [, init] = fetchApi.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      field: "experience.employment_details.current.title",
      limit: 25,
      query: "founding",
    });
    expect(outcome).toMatchObject({
      dispatched: true,
      outcome: "accepted",
      value: [...syntheticExploreCurrentTitleFoundingQueryResponse],
    });
  });

  it("reports a field outside the account's allowlist as an ordinary failed outcome, not a throw", async () => {
    const fetchApi = vi.fn(async () =>
      json(syntheticExploreUnsupportedFieldResponse, { status: 400 }),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(
      port.explore(
        { fieldPath: "years_of_experience_raw", query: "" },
        context(),
      ),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
  });

  it("refuses a non-empty query failing the canonical wire-literal rule before any network call", async () => {
    const fetchApi = vi.fn();
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    const outcome = await port.explore(
      {
        fieldPath: "experience.employment_details.current.title",
        query: "bad|pipe",
      },
      context(),
    );
    expect(outcome).toMatchObject({
      dispatched: false,
      errorCode: "provider_invalid_request",
      outcome: "failed",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("invalidates a nonzero-credit answer from this free endpoint", async () => {
    const fetchApi = vi.fn(async () =>
      json(suggestionsEnvelope(["A"]), {
        headers: { "x-credits-used": "0.03" },
      }),
    );
    const port = createCrustSearchAutocomplete({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    await expect(
      port.explore(
        { fieldPath: "experience.employment_details.current.title", query: "" },
        context(),
      ),
    ).resolves.toMatchObject({
      dispatched: true,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
  });

  it("the unavailable port answers provider_not_configured", async () => {
    await expect(
      unavailableSearchAutocomplete.explore(
        { fieldPath: "experience.employment_details.current.title", query: "" },
        context(),
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
  });
});
