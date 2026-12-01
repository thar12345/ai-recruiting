import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustMarketCompanyEnrichment,
  crustFirmInvestorTypes,
  selectFirmLeadInvestors,
  unavailableMarketCompanyEnrichment,
} from "../../src/crust/market-company-enrichment.ts";
import {
  privateSentinels,
  syntheticFirmInvestorType,
  syntheticMarketCompanyEnrichmentFull,
  syntheticMarketCompanyEnrichmentNotAnArray,
  syntheticMarketCompanyEnrichmentNotFound,
  syntheticMarketCompanyEnrichmentPartial,
  syntheticMarketCompanyEnrichmentWrongId,
} from "../fixtures/crust/market-company-enrichment.ts";
import { syntheticCompanyIdentifyResponse } from "../fixtures/crust/resolve-tool.ts";

const context = () =>
  Object.freeze({
    correlationId: "market-company-enrichment-test",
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

const adapter = (fetchApi: unknown, firmInvestorTypes?: readonly string[]) =>
  createCrustMarketCompanyEnrichment({
    apiKey: "synthetic-key",
    fetchApi: fetchApi as typeof fetch,
    ...(firmInvestorTypes === undefined ? {} : { firmInvestorTypes }),
    random: () => 0,
  });

const accepted = (body: unknown = syntheticMarketCompanyEnrichmentFull()) =>
  json(body, { "x-credits-used": "2.000", "x-request-id": "request-1" });

describe("unavailable market company enrichment", () => {
  it("fails closed for a blank key and an absent key", async () => {
    for (const apiKey of [null, "", "  "]) {
      expect(
        createCrustMarketCompanyEnrichment({
          apiKey,
          fetchApi: vi.fn() as unknown as typeof fetch,
        }),
      ).toBe(unavailableMarketCompanyEnrichment);
    }
    expect(
      await unavailableMarketCompanyEnrichment.identify("Synthetic", context()),
    ).toEqual({ outcome: "failed", errorCode: "provider_not_configured" });
    expect(
      await unavailableMarketCompanyEnrichment.fetchEnrichment(
        "900101",
        context(),
      ),
    ).toEqual({ outcome: "not_sent", errorCode: "provider_not_configured" });
  });
});

describe("market company enrichment identify", () => {
  it("sends one name and returns every named candidate", async () => {
    const fetchApi = vi.fn(async () =>
      json(syntheticCompanyIdentifyResponse.slice(0, 1), {
        "x-credits-used": "0",
      }),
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
    expect(outcome).toMatchObject({
      outcome: "accepted",
      candidates: [
        { confidence: 1, crustCompanyId: "900101" },
        { confidence: 0.62, crustCompanyId: "900202" },
      ],
    });
  });

  it("refuses a name the wire literal rule refuses, without calling the provider", async () => {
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
});

describe("market company enrichment fetch", () => {
  it("sends the exact body and headers for one id", async () => {
    const fetchApi = vi.fn(async () => accepted());
    await adapter(fetchApi).fetchEnrichment("900101", context());
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.crustdata.com/company/enrich");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toEqual({
      Accept: "application/json",
      Authorization: "Bearer synthetic-key",
      "Content-Type": "application/json",
      "x-api-version": "2025-11-01",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      crustdata_company_ids: [900_101],
      fields: ["headcount", "funding", "hiring"],
    });
  });

  it("reads the rounds, the teams and the open jobs of a full answer, withholding every lead it cannot prove", async () => {
    const outcome = await adapter(async () => accepted()).fetchEnrichment(
      "900101",
      context(),
    );
    expect(outcome).toEqual({
      answer: {
        droppedCount: 4,
        functionHeadcount: [
          {
            headcount: 8,
            observedOn: "2026-09-07",
            providerLabel: "Customer Success and Support",
          },
          {
            headcount: 9,
            observedOn: "2026-09-28",
            providerLabel: "Customer Success and Support",
          },
          {
            headcount: 40,
            observedOn: "2026-09-07",
            providerLabel: "Engineering",
          },
          {
            headcount: 2,
            observedOn: "2026-10-05",
            providerLabel: "Synthetic Pottery",
          },
        ],
        functionHeadcountStatus: "stored",
        fundingRounds: [
          {
            amountUsd: 2_000_000,
            announcedOn: "2021-06-14",
            leadInvestors: null,
            roundType: "seed",
          },
          {
            amountUsd: 90_000_000,
            announcedOn: "2024-06-01",
            leadInvestors: null,
            roundType: "series_c",
          },
          {
            amountUsd: null,
            announcedOn: "2022-03-01",
            leadInvestors: [],
            roundType: "series_a",
          },
        ],
        fundingStatus: "stored",
        openJobs: [
          { observedOn: "2026-09-01", openJobs: 11 },
          { observedOn: "2026-10-01", openJobs: 14 },
        ],
        openJobsStatus: "stored",
      },
      creditsUsedMilli: 2_000,
      matched: true,
      outcome: "accepted",
    });
  });

  it("keeps a lead only for a type that is proven a firm, and never a person", async () => {
    const outcome = await adapter(
      async () => accepted(),
      [syntheticFirmInvestorType],
    ).fetchEnrichment("900101", context());
    expect(outcome).toMatchObject({ matched: true });
    if (outcome.outcome !== "accepted" || !outcome.matched) {
      throw new Error("not matched");
    }
    expect(
      outcome.answer.fundingRounds.map((round) => [
        round.roundType,
        round.leadInvestors,
      ]),
    ).toEqual([
      ["seed", ["Synthetic Ventures"]],
      ["series_c", null],
      ["series_a", []],
    ]);
  });

  it("carries nothing of the sections it does not read, nor of a person", async () => {
    for (const types of [undefined, [syntheticFirmInvestorType]]) {
      const outcome = await adapter(
        async () => accepted(),
        types,
      ).fetchEnrichment("900101", context());
      const text = JSON.stringify(outcome);
      for (const sentinel of Object.values(privateSentinels)) {
        expect(text).not.toContain(sentinel);
      }
      expect(text).not.toContain("Synthetic Fintech Co");
    }
  });

  it("reads a partial answer: funding only, and a by-team array that is not the shape read", async () => {
    expect(
      await adapter(async () =>
        accepted(syntheticMarketCompanyEnrichmentPartial()),
      ).fetchEnrichment("900101", context()),
    ).toEqual({
      answer: {
        droppedCount: 0,
        functionHeadcount: [],
        functionHeadcountStatus: "unrecognized",
        fundingRounds: [],
        fundingStatus: "stored",
        openJobs: [],
        openJobsStatus: "absent",
      },
      creditsUsedMilli: 2_000,
      matched: true,
      outcome: "accepted",
    });
  });

  it("reads an id Crustdata does not know as not matched, at the credits it reported", async () => {
    expect(
      await adapter(async () =>
        accepted(syntheticMarketCompanyEnrichmentNotFound()),
      ).fetchEnrichment("900101", context()),
    ).toEqual({
      creditsUsedMilli: 2_000,
      matched: false,
      outcome: "accepted",
    });
    expect(
      await adapter(async () =>
        json(syntheticMarketCompanyEnrichmentNotFound()),
      ).fetchEnrichment("900101", context()),
    ).toEqual({ creditsUsedMilli: null, matched: false, outcome: "accepted" });
  });

  it("reads a series that is not the shape read as unrecognized and one that is missing as absent", async () => {
    const company = (data: Record<string, unknown>) => [
      {
        matched_on: "900101",
        matches: [{ company_data: { crustdata_company_id: 900_101, ...data } }],
      },
    ];
    const read = async (data: Record<string, unknown>) => {
      const outcome = await adapter(async () =>
        accepted(company(data)),
      ).fetchEnrichment("900101", context());
      if (outcome.outcome !== "accepted" || !outcome.matched) {
        throw new Error("not matched");
      }
      return outcome.answer;
    };
    expect(await read({})).toMatchObject({
      functionHeadcountStatus: "absent",
      fundingStatus: "absent",
      openJobsStatus: "absent",
    });
    expect(
      await read({
        funding: { milestones: null },
        headcount: { by_function_timeseries: null },
        hiring: { open_jobs_timeseries: null },
      }),
    ).toMatchObject({
      functionHeadcountStatus: "absent",
      fundingStatus: "absent",
      openJobsStatus: "absent",
    });
    expect(
      await read({
        funding: { milestones: "a round" },
        headcount: { by_function_timeseries: "teams" },
        hiring: { open_jobs_timeseries: { total: 3 } },
      }),
    ).toMatchObject({
      functionHeadcount: [],
      functionHeadcountStatus: "unrecognized",
      fundingRounds: [],
      fundingStatus: "unrecognized",
      openJobs: [],
      openJobsStatus: "unrecognized",
    });
    expect(
      await read({
        headcount: {
          by_function_timeseries: { Sales: "eight", Engineering: [] },
        },
      }),
    ).toMatchObject({
      functionHeadcount: [],
      functionHeadcountStatus: "unrecognized",
    });
    expect(
      await read({
        hiring: { open_jobs_timeseries: ["eleven", { total: 1 }] },
      }),
    ).toMatchObject({ openJobs: [], openJobsStatus: "unrecognized" });
    expect(await read({ hiring: { open_jobs_timeseries: [] } })).toMatchObject({
      openJobs: [],
      openJobsStatus: "stored",
    });
  });

  it("treats an answer for another id, a repeated entry and a body that is not an array as ambiguous", async () => {
    const malformed = {
      creditsUsedMilli: 2_000,
      errorCode: "provider_response_malformed",
      outcome: "ambiguous",
    };
    expect(
      await adapter(async () =>
        accepted(syntheticMarketCompanyEnrichmentWrongId()),
      ).fetchEnrichment("900101", context()),
    ).toEqual(malformed);
    const entry = syntheticMarketCompanyEnrichmentFull()[0];
    expect(
      await adapter(async () => accepted([entry, entry])).fetchEnrichment(
        "900101",
        context(),
      ),
    ).toEqual(malformed);
    expect(
      await adapter(async () =>
        accepted(syntheticMarketCompanyEnrichmentNotAnArray),
      ).fetchEnrichment("900101", context()),
    ).toEqual(malformed);
    expect(
      await adapter(async () => accepted([])).fetchEnrichment(
        "900101",
        context(),
      ),
    ).toEqual(malformed);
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
    ]) {
      expect(
        await adapter(async () => response()).fetchEnrichment(
          "900101",
          context(),
        ),
      ).toEqual({
        creditsUsedMilli: 2_000,
        errorCode: "provider_response_malformed",
        outcome: "ambiguous",
      });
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
        await adapter(async () => json({}, {}, status)).fetchEnrichment(
          "900101",
          context(),
        ),
      ).toEqual({ errorCode, outcome: "refused", retryAfterMs: null });
    },
  );

  it("reads a 403 whose body names exhausted credits as credits exhausted", async () => {
    expect(
      await adapter(async () =>
        json({ error: { type: "insufficient_credits" } }, {}, 403),
      ).fetchEnrichment("900101", context()),
    ).toMatchObject({
      errorCode: "provider_credits_exhausted",
      outcome: "refused",
    });
  });

  it("carries the cooldown of a 429", async () => {
    expect(
      await adapter(async () =>
        json({}, { "x-ratelimit-reset": "30" }, 429),
      ).fetchEnrichment("900101", context()),
    ).toEqual({
      errorCode: "provider_rate_limited",
      outcome: "refused",
      retryAfterMs: 30_000,
    });
  });

  it("fails an error answer that reported a charge", async () => {
    expect(
      await adapter(async () =>
        json({}, { "x-credits-used": "2.000" }, 500),
      ).fetchEnrichment("900101", context()),
    ).toEqual({
      creditsUsedMilli: 2_000,
      errorCode: "provider_unavailable",
      outcome: "failed",
    });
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
        headers: { "content-type": "application/json", "x-credits-used": "2" },
      },
    );
    expect(
      await adapter(async () => huge).fetchEnrichment("900101", context()),
    ).toEqual({
      creditsUsedMilli: 2_000,
      errorCode: "provider_response_oversized",
      outcome: "ambiguous",
    });
  });

  it("treats a thrown transport as ambiguous and a late answer as a timeout", async () => {
    expect(
      await adapter(async () => {
        throw new TypeError("reset");
      }).fetchEnrichment("900101", context()),
    ).toEqual({
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
    const late = createCrustMarketCompanyEnrichment({
      apiKey: "synthetic-key",
      fetchApi: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("x")));
        })) as unknown as typeof fetch,
    });
    expect(
      await late.fetchEnrichment("900101", {
        correlationId: "late",
        deadline: new Date(Date.now() + 25),
      }),
    ).toEqual({
      creditsUsedMilli: null,
      errorCode: "provider_timeout",
      outcome: "ambiguous",
    });
  });

  it("does not send an id that is not canonical digits or a deadline that passed", async () => {
    const fetchApi = vi.fn();
    for (const id of ["", "0", "012", "-1", "1.5", "abc", "9".repeat(20)]) {
      expect(await adapter(fetchApi).fetchEnrichment(id, context())).toEqual({
        errorCode: "provider_invalid_request",
        outcome: "not_sent",
      });
    }
    expect(
      await adapter(fetchApi).fetchEnrichment("900101", {
        correlationId: "expired",
        deadline: new Date(Date.now() - 1),
      }),
    ).toEqual({ errorCode: "provider_timeout", outcome: "not_sent" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("selectFirmLeadInvestors", () => {
  const firm = ["firm"];
  it("is unknown for every lead while no firm type is proven", () => {
    expect(crustFirmInvestorTypes).toEqual([]);
    expect(
      selectFirmLeadInvestors(
        {
          investors_detailed: [{ name: "Synthetic Ventures", type: "firm" }],
          lead_investors: "Synthetic Ventures",
        },
        crustFirmInvestorTypes,
      ),
    ).toBeNull();
  });

  it("keeps a name whose detail has a firm type, whatever its case, and never splits a string", () => {
    expect(
      selectFirmLeadInvestors(
        {
          investors_detailed: [
            { name: " SYNTHETIC, VENTURES & CO ", type: "Firm" },
          ],
          lead_investors: "Synthetic, Ventures & Co",
        },
        firm,
      ),
    ).toEqual(["Synthetic, Ventures & Co"]);
  });

  it("keeps an array of names that are all firms, and withholds the whole list when one is not", () => {
    const details = [
      { name: "One", type: "firm" },
      { name: "Two", type: "firm" },
      { name: "Three", type: "person" },
    ];
    expect(
      selectFirmLeadInvestors(
        { investors_detailed: details, lead_investors: ["One", "Two"] },
        firm,
      ),
    ).toEqual(["One", "Two"]);
    expect(
      selectFirmLeadInvestors(
        { investors_detailed: details, lead_investors: ["One", "Three"] },
        firm,
      ),
    ).toBeNull();
    expect(
      selectFirmLeadInvestors(
        { investors_detailed: details, lead_investors: ["One", "Unlisted"] },
        firm,
      ),
    ).toBeNull();
  });

  it("withholds a name that is both a firm and another type, and a list with no detail", () => {
    expect(
      selectFirmLeadInvestors(
        {
          investors_detailed: [
            { name: "One", type: "firm" },
            { name: "one", type: "person" },
          ],
          lead_investors: "One",
        },
        firm,
      ),
    ).toBeNull();
    expect(selectFirmLeadInvestors({ lead_investors: "One" }, firm)).toBeNull();
    expect(
      selectFirmLeadInvestors(
        { investors_detailed: "One", lead_investors: "One" },
        firm,
      ),
    ).toBeNull();
  });

  it("says no lead was named for an absent, null, empty or blank lead, and unknown for a shape it does not read", () => {
    for (const lead of [undefined, null, [], "", "  ", [" "]]) {
      expect(selectFirmLeadInvestors({ lead_investors: lead }, firm)).toEqual(
        [],
      );
    }
    for (const lead of [5, { name: "One" }, [1], ["One", null]]) {
      expect(
        selectFirmLeadInvestors({ lead_investors: lead }, firm),
      ).toBeNull();
    }
    expect(selectFirmLeadInvestors("round", firm)).toEqual([]);
  });

  it("never returns a name that is not in lead_investors", () => {
    const result = selectFirmLeadInvestors(
      {
        investors: ["Other Firm"],
        investors_detailed: [
          { name: "One", type: "firm" },
          { name: "Other Firm", type: "firm" },
        ],
        lead_investors: "One",
      },
      firm,
    );
    expect(result).toEqual(["One"]);
  });
});
