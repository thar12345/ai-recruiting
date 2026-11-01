import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  findUnsafeEventValues,
} from "@provena/domain";
import { createExaPeopleSearchFromFetch } from "@provena/integrations/exa";

import { syntheticExaPeopleSearchResponse } from "../fixtures/exa/people-search-response.ts";
import {
  context,
  jsonResponse,
  scriptedFetch,
  syntheticApiKey,
} from "./support.ts";

vi.mock("server-only", () => ({}));

const request = { query: "synthetic staff engineer", numResults: 3 };

function port(fetchApi: typeof fetch, now?: () => number) {
  return createExaPeopleSearchFromFetch({
    apiKey: syntheticApiKey,
    fetchApi,
    ...(now === undefined ? {} : { now }),
  });
}

describe("Exa transport", () => {
  it("sends exactly {query, category, numResults, contents.text} with x-api-key and no redirects", async () => {
    const fetchApi = scriptedFetch(() =>
      jsonResponse(syntheticExaPeopleSearchResponse),
    );
    const outcome = await port(fetchApi).search(request, context());
    expect(outcome.outcome).toBe("accepted");
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.exa.ai/search");
    expect(init?.method).toBe("POST");
    expect(init?.redirect).toBe("error");
    expect(init?.cache).toBe("no-store");
    expect(JSON.parse(String(init?.body))).toEqual({
      query: "synthetic staff engineer",
      category: "people",
      numResults: 3,
      contents: { text: { maxCharacters: 12_000 } },
    });
    const headers = init?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(syntheticApiKey);
    expect(
      Object.keys(headers).map((name) => name.toLowerCase()),
    ).not.toContain("authorization");
  });

  it("accepts with rows, cost and request id", async () => {
    const outcome = await port(
      scriptedFetch(() => jsonResponse(syntheticExaPeopleSearchResponse)),
    ).search(request, context());
    if (outcome.outcome !== "accepted") throw new Error("must be accepted");
    expect(outcome.dispatched).toBe(true);
    expect(outcome.value).toHaveLength(3);
    expect(outcome.metadata).toEqual({
      costMicroUsd: 7000,
      requestId: "synthetic-exa-request-0001",
      retryAfterMs: null,
    });
  });

  it("fails a 429 as retryable with the exact Retry-After and no provider text", async () => {
    const outcome = await port(
      scriptedFetch(() =>
        jsonResponse({ error: "SECRET-BODY-TEXT" }, 429, {
          "retry-after": "7",
          "x-synthetic-header": "SECRET-HEADER-VALUE",
        }),
      ),
    ).search(request, context());
    expect(outcome).toEqual({
      outcome: "failed",
      errorCode: "provider_rate_limited",
      retryable: true,
      dispatched: true,
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: 7000 },
    });
    const serialized = JSON.stringify(outcome);
    for (const forbidden of [
      "SECRET-BODY-TEXT",
      "SECRET-HEADER-VALUE",
      syntheticApiKey,
      "api.exa.ai",
      "x-api-key",
    ])
      expect(serialized).not.toContain(forbidden);
    expect(findPersonalDataMatches(serialized)).toEqual([]);
    expect(findUnsafeEventValues(outcome.metadata)).toEqual([]);
  });

  it("fails a 402 as credits exhausted and not retryable", async () => {
    const outcome = await port(
      scriptedFetch(() => jsonResponse({ error: "x" }, 402)),
    ).search(request, context());
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_credits_exhausted",
      retryable: false,
      dispatched: true,
    });
  });

  it.each([
    [400, "provider_invalid_request", false],
    [401, "provider_authentication_failed", false],
    [403, "provider_not_entitled", false],
    [503, "provider_unavailable", true],
  ] as const)("fails %i as %s", async (status, errorCode, retryable) => {
    const outcome = await port(
      scriptedFetch(() => jsonResponse({}, status)),
    ).search(request, context());
    expect(outcome).toMatchObject({ outcome: "failed", errorCode, retryable });
  });

  it("fails a non-JSON success as malformed", async () => {
    const outcome = await port(
      scriptedFetch(
        () =>
          new Response("<html></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      ),
    ).search(request, context());
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      retryable: false,
      dispatched: true,
    });
  });

  it("fails a body over the byte limit as oversized", async () => {
    const outcome = await port(
      scriptedFetch(() => jsonResponse("x".repeat(8 * 1024 * 1024 + 1))),
    ).search(request, context());
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_oversized",
    });
  });

  it("fails invalid UTF-8 and invalid JSON as malformed", async () => {
    const invalidUtf8 = await port(
      scriptedFetch(() => jsonResponse("")),
    ).search(request, context());
    expect(invalidUtf8).toMatchObject({
      errorCode: "provider_response_malformed",
    });
    const bytes = new Response(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const fatal = await port(scriptedFetch(() => bytes)).search(
      request,
      context(),
    );
    expect(fatal).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
    });
  });

  it("reads the nested live shape through the port, keeping dates and null ids", async () => {
    const outcome = await port(
      scriptedFetch(() => jsonResponse(syntheticExaPeopleSearchResponse)),
    ).search(request, context());
    if (outcome.outcome !== "accepted") throw new Error("must be accepted");
    const entity = outcome.value[0]?.entity;
    expect(entity?.name).toBe("Avery Quillfeather");
    expect(entity?.workHistory[0]?.dates).toEqual({
      from: "2025-01-15",
      to: null,
    });
    expect(entity?.workHistory[1]?.company?.id).toBeNull();
    expect(entity?.educationHistory[0]?.dates).toEqual({
      from: "2015",
      to: "2019",
    });
    expect(entity?.educationHistory[1]?.institution?.id).toBeNull();
  });

  it("refuses a flat entity through the port as malformed, never as empty rows", async () => {
    const flat = {
      requestId: "synthetic-exa-request-0009",
      costDollars: { total: 0.007 },
      results: [
        {
          url: "https://linkedin.com/in/synthetic-person",
          title: "Synthetic Person",
          entities: [
            {
              id: "synthetic-person",
              type: "person",
              name: "Synthetic Person",
            },
          ],
        },
      ],
    };
    const outcome = await port(scriptedFetch(() => jsonResponse(flat))).search(
      request,
      context(),
    );
    expect(outcome).toEqual({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      retryable: false,
      dispatched: true,
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
    });
  });

  it("fails a malformed envelope as malformed with the spend unknown", async () => {
    const outcome = await port(
      scriptedFetch(() => jsonResponse({ results: "nope" })),
    ).search(request, context());
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      dispatched: true,
      metadata: { costMicroUsd: null },
    });
  });

  it("is ambiguous with a timeout when the deadline passes after dispatch", async () => {
    const fetchApi = scriptedFetch(
      () => new Promise<Response>(() => undefined),
    );
    const outcome = await port(fetchApi).search(request, context(20));
    expect(outcome).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      dispatched: true,
      metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("is ambiguous when the network throws after dispatch", async () => {
    const outcome = await port(
      scriptedFetch(() => {
        throw new TypeError("SECRET-NETWORK-TEXT");
      }),
    ).search(request, context());
    expect(outcome).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      dispatched: true,
    });
    expect(JSON.stringify(outcome)).not.toContain("SECRET-NETWORK-TEXT");
  });

  it("does not dispatch with an expired deadline", async () => {
    const fetchApi = scriptedFetch();
    const outcome = await port(fetchApi).search(request, {
      correlationId: "synthetic-correlation",
      deadline: new Date(0),
    });
    expect(outcome).toMatchObject({
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("bounds the call to 30 seconds even with a later deadline", async () => {
    const fetchApi = scriptedFetch(
      () => new Promise<Response>(() => undefined),
    );
    vi.useFakeTimers();
    try {
      const pending = port(fetchApi, () => Date.now()).search(request, {
        correlationId: "synthetic-correlation",
        deadline: new Date(Date.now() + 120_000),
      });
      await vi.advanceTimersByTimeAsync(29_999);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      await expect(pending).resolves.toMatchObject({
        outcome: "ambiguous",
        errorCode: "provider_timeout",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
