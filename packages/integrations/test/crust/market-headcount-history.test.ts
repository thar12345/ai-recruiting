import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createCrustCompanyIdentify } from "../../src/crust/company-identify.ts";
import {
  createCrustMarketHeadcountHistory,
  unavailableMarketHeadcountHistory,
} from "../../src/crust/market-headcount-history.ts";
import {
  syntheticMarketHeadcountEmptyMatchResponse,
  syntheticMarketHeadcountHistoryResponse,
  syntheticMarketHeadcountTimeseries,
} from "../fixtures/crust/market-headcount-history.ts";
import {
  syntheticCompanyIdentifyResponse,
  syntheticCompanyIdentifyResponseWithNamelessMatch,
} from "../fixtures/crust/resolve-tool.ts";

const context = () =>
  Object.freeze({
    correlationId: "market-headcount-history-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(
  body: unknown,
  headers: Record<string, string> = {},
  status = 200,
) {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", ...headers },
    status,
  });
}

const adapter = (fetchApi: unknown) =>
  createCrustMarketHeadcountHistory({
    apiKey: "synthetic-key",
    fetchApi: fetchApi as typeof fetch,
    random: () => 0,
  });

const oneIdentifyEntry = () => syntheticCompanyIdentifyResponse.slice(0, 1);

describe("unavailable market headcount history", () => {
  it("fails closed for a blank key and an absent key", async () => {
    for (const apiKey of [null, "", "  "]) {
      const port = createCrustMarketHeadcountHistory({
        apiKey,
        fetchApi: vi.fn() as unknown as typeof fetch,
      });
      expect(port).toBe(unavailableMarketHeadcountHistory);
    }
    expect(
      await unavailableMarketHeadcountHistory.identify(
        "Synthetic Fintech Co",
        context(),
      ),
    ).toEqual({ outcome: "failed", errorCode: "provider_not_configured" });
    expect(
      await unavailableMarketHeadcountHistory.fetchHistory("900101", context()),
    ).toEqual({ outcome: "not_sent", errorCode: "provider_not_configured" });
  });
});

describe("market headcount history identify", () => {
  it("sends one name and returns every named candidate with its industries", async () => {
    const fetchApi = vi.fn(async () =>
      json(oneIdentifyEntry(), { "x-credits-used": "0" }),
    );
    const outcome = await adapter(fetchApi).identify(
      "Synthetic Fintech Co",
      context(),
    );
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.crustdata.com/company/identify");
    expect(JSON.parse(String(init.body))).toEqual({
      fields: null,
      names: ["Synthetic Fintech Co"],
    });
    expect(outcome).toEqual({
      outcome: "accepted",
      candidates: [
        {
          confidence: 1,
          crustCompanyId: "900101",
          domain: "syntheticfintech.example",
          industries: ["Financial Services"],
        },
        {
          confidence: 0.62,
          crustCompanyId: "900202",
          domain: null,
          industries: ["Financial Services"],
        },
      ],
    });
  });

  it("leaves the chat tool's answer for the same response byte-identical", async () => {
    const answer = () => json(oneIdentifyEntry(), { "x-credits-used": "0" });
    const names = ["Synthetic Fintech Co"];
    const before = await createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () => answer()) as unknown as typeof fetch,
    }).identify(names, context());
    await adapter(async () => answer()).identify(names[0]!, context());
    const after = await createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () => answer()) as unknown as typeof fetch,
    }).identify(names, context());
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    expect(JSON.stringify(after)).not.toContain("industries");
  });

  it("stores industries trimmed, distinct, within the bounds and at most ten", async () => {
    const industries = [
      "  Software  ",
      "",
      "   ",
      "Software",
      "x".repeat(101),
      "x".repeat(100),
      ...Array.from({ length: 12 }, (_unused, index) => `Industry ${index}`),
    ];
    const body = [
      {
        matched_on: "Synthetic Fintech Co",
        match_type: "name",
        matches: [
          {
            confidence_score: 0.9,
            company_data: {
              crustdata_company_id: 900_101,
              basic_info: {
                crustdata_company_id: 900_101,
                industries,
                name: "Synthetic Fintech Co",
                primary_domain: null,
              },
            },
          },
        ],
      },
    ];
    const outcome = await adapter(async () => json(body)).identify(
      "Synthetic Fintech Co",
      context(),
    );
    expect(outcome).toEqual({
      outcome: "accepted",
      candidates: [
        {
          confidence: 0.9,
          crustCompanyId: "900101",
          domain: null,
          industries: [
            "Software",
            "x".repeat(100),
            "Industry 0",
            "Industry 1",
            "Industry 2",
            "Industry 3",
            "Industry 4",
            "Industry 5",
            "Industry 6",
            "Industry 7",
          ],
        },
      ],
    });
  });

  it("returns no candidate for a nameless match and none for an empty answer", async () => {
    const nameless = await adapter(async () =>
      json(syntheticCompanyIdentifyResponseWithNamelessMatch.slice(0, 1)),
    ).identify("Synthetic Fintech Co", context());
    expect(nameless.outcome).toBe("accepted");
    const empty = await adapter(async () =>
      json([{ matched_on: "Synthetic Fintech Co", matches: [] }]),
    ).identify("Synthetic Fintech Co", context());
    expect(empty).toEqual({ outcome: "accepted", candidates: [] });
  });

  it("refuses a name the wire literal rule refuses without calling the provider", async () => {
    const fetchApi = vi.fn();
    for (const name of ["Alpha | Beta", " Padded", "", "x".repeat(201)]) {
      expect(await adapter(fetchApi).identify(name, context())).toEqual({
        outcome: "name_refused",
      });
    }
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it.each([
    [401, "provider_authentication_failed"],
    [402, "provider_credits_exhausted"],
    [429, "provider_rate_limited"],
    [503, "provider_unavailable"],
  ] as const)("reports a %s answer as %s", async (status, errorCode) => {
    expect(
      await adapter(async () => json({}, {}, status)).identify(
        "Synthetic Fintech Co",
        context(),
      ),
    ).toEqual({ outcome: "failed", errorCode });
  });

  it("fails a free answer that reports a charge and a body that is not an answer", async () => {
    expect(
      await adapter(async () =>
        json(oneIdentifyEntry(), { "x-credits-used": "1" }),
      ).identify("Synthetic Fintech Co", context()),
    ).toEqual({ outcome: "failed", errorCode: "provider_response_malformed" });
    expect(
      await adapter(async () => json({ answer: 1 })).identify(
        "Synthetic Fintech Co",
        context(),
      ),
    ).toEqual({ outcome: "failed", errorCode: "provider_response_malformed" });
  });

  it("reports a thrown transport as unavailable", async () => {
    expect(
      await adapter(async () => {
        throw new TypeError("network");
      }).identify("Synthetic Fintech Co", context()),
    ).toEqual({ outcome: "failed", errorCode: "provider_unavailable" });
  });
});

describe("market headcount history fetch", () => {
  const accepted = () =>
    json(syntheticMarketHeadcountHistoryResponse(), {
      "x-credits-used": "2.000",
      "x-request-id": "request-1",
    });

  it("sends the exact headcount-only body for one id and returns every point", async () => {
    const fetchApi = vi.fn(async () => accepted());
    const outcome = await adapter(fetchApi).fetchHistory("900101", context());
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.crustdata.com/company/enrich");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.headers).toMatchObject({ "x-api-version": "2025-11-01" });
    expect(JSON.parse(String(init.body))).toEqual({
      crustdata_company_ids: [900_101],
      fields: ["headcount"],
    });
    const timeseries = syntheticMarketHeadcountTimeseries();
    expect(timeseries).toHaveLength(241);
    expect(outcome).toEqual({
      outcome: "accepted",
      creditsUsedMilli: 2_000,
      points: timeseries.map((point) => ({
        headcount: point.employee_count,
        observedOn: point.date,
      })),
    });
    expect(JSON.stringify(outcome)).not.toContain("Synthetic Fintech Co");
  });

  it("accepts an empty match as zero points and an unreported charge as null", async () => {
    expect(
      await adapter(async () =>
        json(syntheticMarketHeadcountEmptyMatchResponse(), {
          "x-credits-used": "2",
        }),
      ).fetchHistory("900101", context()),
    ).toEqual({ outcome: "accepted", creditsUsedMilli: 2_000, points: [] });
    expect(
      await adapter(async () =>
        json(syntheticMarketHeadcountHistoryResponse()),
      ).fetchHistory("900101", context()),
    ).toMatchObject({ outcome: "accepted", creditsUsedMilli: null });
  });

  it("reads the milli-credits of the header exactly and a four-decimal header as unreported", async () => {
    for (const [header, expected] of [
      ["2.000", 2_000],
      ["1.5", 1_500],
      ["0", 0],
      ["2.0005", null],
      ["two", null],
    ] as const) {
      expect(
        await adapter(async () =>
          json(syntheticMarketHeadcountHistoryResponse(), {
            "x-credits-used": header,
          }),
        ).fetchHistory("900101", context()),
      ).toMatchObject({ outcome: "accepted", creditsUsedMilli: expected });
    }
  });

  it.each([
    [400, "provider_invalid_request"],
    [401, "provider_authentication_failed"],
    [402, "provider_credits_exhausted"],
    [403, "provider_not_entitled"],
    [404, "provider_endpoint_unavailable"],
    [410, "provider_endpoint_unavailable"],
    [422, "provider_invalid_request"],
    [500, "provider_unavailable"],
    [503, "provider_unavailable"],
  ] as const)(
    "refuses a %s answer that reported no charge as %s",
    async (status, errorCode) => {
      expect(
        await adapter(async () => json({}, {}, status)).fetchHistory(
          "900101",
          context(),
        ),
      ).toEqual({ outcome: "refused", errorCode, retryAfterMs: null });
    },
  );

  it("reads a 403 whose body names exhausted credits as credits exhausted", async () => {
    expect(
      await adapter(async () =>
        json({ error: { type: "insufficient_credits" } }, {}, 403),
      ).fetchHistory("900101", context()),
    ).toMatchObject({
      outcome: "refused",
      errorCode: "provider_credits_exhausted",
    });
  });

  it("carries the cooldown of a 429 and zero jitter", async () => {
    expect(
      await adapter(async () =>
        json({}, { "x-ratelimit-reset": "30" }, 429),
      ).fetchHistory("900101", context()),
    ).toEqual({
      outcome: "refused",
      errorCode: "provider_rate_limited",
      retryAfterMs: 30_000,
    });
  });

  it("fails an error answer that reported a charge", async () => {
    expect(
      await adapter(async () =>
        json({}, { "x-credits-used": "2.000" }, 400),
      ).fetchHistory("900101", context()),
    ).toEqual({
      outcome: "failed",
      errorCode: "provider_invalid_request",
      creditsUsedMilli: 2_000,
    });
  });

  it("keeps a reported charge on an answer nobody could read", async () => {
    for (const response of [
      () =>
        new Response("<html></html>", {
          headers: { "content-type": "text/html", "x-credits-used": "2" },
        }),
      () =>
        new Response("not json", {
          headers: {
            "content-type": "application/json",
            "x-credits-used": "2",
          },
        }),
      () => json({ results: [] }, { "x-credits-used": "2" }),
      () => json([], { "x-credits-used": "2" }),
    ]) {
      expect(
        await adapter(async () => response()).fetchHistory("900101", context()),
      ).toEqual({
        outcome: "ambiguous",
        errorCode: "provider_response_malformed",
        creditsUsedMilli: 2_000,
      });
    }
  });

  it("treats an envelope for another id and a repeated entry as ambiguous", async () => {
    const other = syntheticMarketHeadcountHistoryResponse(900_999);
    expect(
      await adapter(async () => json(other)).fetchHistory("900101", context()),
    ).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_response_malformed",
    });
    const entry = syntheticMarketHeadcountHistoryResponse()[0];
    expect(
      await adapter(async () => json([entry, entry])).fetchHistory(
        "900101",
        context(),
      ),
    ).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_response_malformed",
    });
  });

  it("reads a canonical string and an integer matched_on as the requested id", async () => {
    const numeric = syntheticMarketHeadcountHistoryResponse();
    (numeric[0] as { matched_on: unknown }).matched_on = 900_101;
    expect(
      await adapter(async () => json(numeric)).fetchHistory(
        "900101",
        context(),
      ),
    ).toMatchObject({ outcome: "accepted" });
    const padded = syntheticMarketHeadcountHistoryResponse();
    (padded[0] as { matched_on: unknown }).matched_on = "0900101";
    expect(
      await adapter(async () => json(padded)).fetchHistory("900101", context()),
    ).toMatchObject({ outcome: "ambiguous" });
  });

  it("treats an oversized answer as ambiguous without reading it whole", async () => {
    const huge = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1));
          controller.close();
        },
      }),
      {
        headers: {
          "content-type": "application/json",
          "x-credits-used": "2",
        },
      },
    );
    expect(
      await adapter(async () => huge).fetchHistory("900101", context()),
    ).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_response_oversized",
      creditsUsedMilli: 2_000,
    });
  });

  it("treats a thrown transport as ambiguous and a late answer as a timeout", async () => {
    expect(
      await adapter(async () => {
        throw new TypeError("reset");
      }).fetchHistory("900101", context()),
    ).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      creditsUsedMilli: null,
    });
    const late = createCrustMarketHeadcountHistory({
      apiKey: "synthetic-key",
      fetchApi: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("x")));
        })) as unknown as typeof fetch,
    });
    expect(
      await late.fetchHistory("900101", {
        correlationId: "late",
        deadline: new Date(Date.now() + 25),
      }),
    ).toEqual({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      creditsUsedMilli: null,
    });
  });

  it("does not send an id that is not canonical digits or a deadline that passed", async () => {
    const fetchApi = vi.fn();
    for (const id of ["", "0", "012", "-1", "1.5", "abc", "9".repeat(20)]) {
      expect(await adapter(fetchApi).fetchHistory(id, context())).toEqual({
        outcome: "not_sent",
        errorCode: "provider_invalid_request",
      });
    }
    expect(
      await adapter(fetchApi).fetchHistory("900101", {
        correlationId: "expired",
        deadline: new Date(Date.now() - 1),
      }),
    ).toEqual({ outcome: "not_sent", errorCode: "provider_timeout" });
    expect(
      await adapter(fetchApi).fetchHistory("9007199254740993", context()),
    ).toEqual({ outcome: "not_sent", errorCode: "provider_invalid_request" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
