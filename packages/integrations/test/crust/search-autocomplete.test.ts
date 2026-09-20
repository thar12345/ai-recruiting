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

describe("Crust search autocomplete", () => {
  it("sends the exact frozen request for a person field and dedupes the bare array response", async () => {
    const fetchApi = vi.fn(async () =>
      json([...syntheticTitleAutocompleteResponse, "Head of Engineering"]),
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
      json(syntheticInvestorAutocompleteResponse),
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

  it("projects a bare array of strings and refuses an unexpected shape", () => {
    expect(parseCrustSearchAutocompleteResponse(["A", "B", "A"])).toEqual({
      ok: true,
      value: ["A", "B"],
    });
    expect(
      parseCrustSearchAutocompleteResponse({ suggestions: [{ value: "A" }] }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("invalidates a nonzero-credit answer from this free endpoint", async () => {
    const fetchApi = vi.fn(async () =>
      json(["A"], { headers: { "x-credits-used": "0.03" } }),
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
