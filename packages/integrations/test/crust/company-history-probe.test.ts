import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { parseCrustCompanyHistoryEndpointGrants } from "../../src/crust/account-contract.ts";
import { createCrustCompanyHistoryProbe } from "../../src/crust/company-history-probe.ts";
import { createCrustCompanyIdentify } from "../../src/crust/company-identify.ts";
import { syntheticCompanyEnrichResponse } from "../fixtures/crust/company-enrich.ts";
import { syntheticCompanyIdentifyResponse } from "../fixtures/crust/resolve-tool.ts";

const context = () =>
  Object.freeze({
    correlationId: "company-history-probe-test",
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

const permissions = (
  rows: readonly { path: string; status: "enabled" | "disabled" }[],
) => ({
  api_version: "2025-11-01",
  token_limit_rpm: null,
  endpoints: rows.map((row) => ({ ...row, effective_rate_limit_rpm: 15 })),
});

describe("parseCrustCompanyHistoryEndpointGrants", () => {
  it("grants only an enabled row and treats an absent row as unknown", () => {
    expect(
      parseCrustCompanyHistoryEndpointGrants(
        permissions([
          { path: "/company/identify", status: "enabled" },
          { path: "/company/enrich", status: "disabled" },
        ]),
      ),
    ).toEqual({ ok: true, value: { identify: "granted", enrich: "denied" } });
    expect(parseCrustCompanyHistoryEndpointGrants(permissions([]))).toEqual({
      ok: true,
      value: { identify: "unknown", enrich: "unknown" },
    });
  });

  it("refuses a repeated row and a malformed body", () => {
    const twice = { path: "/company/enrich", status: "enabled" } as const;
    expect(
      parseCrustCompanyHistoryEndpointGrants(permissions([twice, twice])),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(parseCrustCompanyHistoryEndpointGrants({})).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
  });
});

const oneIdentifyEntry = () => syntheticCompanyIdentifyResponse.slice(0, 1);

describe("company identify candidate observation", () => {
  it("leaves the projection byte-identical and reports industry counts", async () => {
    const answer = () => json(oneIdentifyEntry(), { "x-credits-used": "0" });
    const names = ["Synthetic Fintech Co"];
    const plain = await createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () => answer()) as unknown as typeof fetch,
    }).identify(names, context());
    const observed: unknown[] = [];
    const watched = await createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () => answer()) as unknown as typeof fetch,
      observeCandidates: (shapes) => observed.push(shapes),
    }).identify(names, context());
    expect(JSON.stringify(watched)).toBe(JSON.stringify(plain));
    expect(JSON.stringify(watched)).not.toContain("industries");
    expect(observed).toEqual([
      expect.arrayContaining([
        {
          companyId: 900_101,
          confidence: 1,
          domain: "syntheticfintech.example",
          industries: ["Financial Services"],
          industryCount: 1,
        },
        {
          companyId: 900_202,
          confidence: 0.62,
          domain: null,
          industries: ["Financial Services"],
          industryCount: 1,
        },
      ]),
    ]);
  });

  it("keeps the outcome when the observer throws", async () => {
    const outcome = await createCrustCompanyIdentify({
      apiKey: "synthetic-key",
      fetchApi: (async () =>
        json(oneIdentifyEntry(), {
          "x-credits-used": "0",
        })) as unknown as typeof fetch,
      observeCandidates: () => {
        throw new Error("observer failure");
      },
    }).identify(["Synthetic Fintech Co"], context());
    expect(outcome.outcome).toBe("accepted");
  });
});

describe("createCrustCompanyHistoryProbe", () => {
  const firstEntry = () => syntheticCompanyEnrichResponse().slice(0, 1);

  it("sends the exact headcount-only body for one id and parses the history", async () => {
    const fetchApi = vi.fn(async () =>
      json(firstEntry(), { "x-credits-used": "2.000", "x-request-id": "r-1" }),
    );
    const probe = createCrustCompanyHistoryProbe({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
      random: () => 0,
    });
    const outcome = await probe.fetchHistory(900_101, context());
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://api.crustdata.com/company/enrich");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(String(init.body))).toEqual({
      crustdata_company_ids: [900_101],
      fields: ["headcount"],
    });
    expect(outcome).toEqual({
      outcome: "accepted",
      errorCode: null,
      dispatched: true,
      httpStatus: 200,
      creditsUsedMilli: 2000,
      envelopeAccepted: true,
      diagnostics: {
        contentTypeJson: true,
        responseBytes: new TextEncoder().encode(JSON.stringify(firstEntry()))
          .byteLength,
        byteLimitExceeded: false,
        topLevelKind: "array",
        entryCount: 1,
        matchedOnKind: "string",
        matchCount: 1,
        companyDataKeys: [
          "basic_info",
          "crustdata_company_id",
          "funding",
          "headcount",
        ],
        timeseriesPresent: true,
      },
      points: [
        { headcount: 9, observedOn: "2021-09-27" },
        { headcount: 60, observedOn: "2023-01-02" },
        { headcount: 180, observedOn: "2026-09-08" },
      ],
    });
  });

  it("lists at most thirty well-formed company_data field names and nothing else", async () => {
    const companyData: Record<string, unknown> = {
      "Private Key Canary": 1,
      "has space": 1,
      ["k".repeat(65)]: 1,
      crustdata_company_id: 900_101,
    };
    for (let index = 0; index < 40; index += 1)
      companyData[`field_${String(index).padStart(2, "0")}`] = index;
    const outcome = await createCrustCompanyHistoryProbe({
      apiKey: "synthetic-key",
      fetchApi: (async () =>
        json(
          [{ matched_on: "900101", matches: [{ company_data: companyData }] }],
          { "x-credits-used": "2" },
        )) as unknown as typeof fetch,
    }).fetchHistory(900_101, context());
    expect(outcome.outcome).toBe("accepted");
    expect(outcome.diagnostics?.companyDataKeys).toEqual([
      "crustdata_company_id",
      ...Array.from(
        { length: 29 },
        (_, index) => `field_${String(index).padStart(2, "0")}`,
      ),
    ]);
    expect(outcome.diagnostics?.timeseriesPresent).toBe(false);
    expect(JSON.stringify(outcome.diagnostics)).not.toContain("Canary");
  });

  it("keeps failed, ambiguous and unavailable answers apart", async () => {
    const run = (reply: () => Response | Promise<Response>) =>
      createCrustCompanyHistoryProbe({
        apiKey: "synthetic-key",
        fetchApi: vi.fn(async () => reply()) as unknown as typeof fetch,
        random: () => 0,
      }).fetchHistory(900_101, context());
    expect(await run(() => json({}, {}, 404))).toMatchObject({
      outcome: "failed",
      errorCode: "provider_endpoint_unavailable",
      httpStatus: 404,
      dispatched: true,
    });
    expect(
      await run(() => json({}, { "x-credits-used": "1" }, 402)),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_credits_exhausted",
      creditsUsedMilli: 1000,
    });
    expect(await run(() => json([], { "x-credits-used": "2" }))).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_response_malformed",
      creditsUsedMilli: 2000,
      envelopeAccepted: false,
    });
    expect(
      await run(() => json(syntheticCompanyEnrichResponse())),
    ).toMatchObject({ outcome: "ambiguous", envelopeAccepted: false });
    expect(
      await run(
        () =>
          new Response("{", {
            headers: { "content-type": "application/json" },
          }),
      ),
    ).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_response_malformed",
    });
    expect(
      await run(() => {
        throw new Error("connection reset");
      }),
    ).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      dispatched: true,
      httpStatus: null,
    });
  });

  it("sends nothing without a key, a valid id or time left", async () => {
    const fetchApi = vi.fn();
    const unconfigured = createCrustCompanyHistoryProbe({
      apiKey: " ",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    expect(await unconfigured.fetchHistory(900_101, context())).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
    });
    const configured = createCrustCompanyHistoryProbe({
      apiKey: "synthetic-key",
      fetchApi: fetchApi as unknown as typeof fetch,
    });
    expect(await configured.fetchHistory(0, context())).toMatchObject({
      errorCode: "provider_invalid_request",
      dispatched: false,
    });
    expect(
      await configured.fetchHistory(900_101, {
        correlationId: "expired",
        deadline: new Date(0),
      }),
    ).toMatchObject({ errorCode: "provider_timeout", dispatched: false });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("resolves only when exactly one named candidate reaches the floor", async () => {
    const probe = (body: unknown) =>
      createCrustCompanyHistoryProbe({
        apiKey: "synthetic-key",
        fetchApi: (async () =>
          json(body, { "x-credits-used": "0" })) as unknown as typeof fetch,
      }).identify("Synthetic Fintech Co", null, context());
    expect(await probe(oneIdentifyEntry())).toEqual({
      outcome: "accepted",
      errorCode: null,
      httpStatus: 200,
      creditsUsedMilli: 0,
      topConfidence: 1,
      candidatesAtOrAboveFloor: 1,
      candidatesWithMatchingDomain: null,
      resolvedCompanyId: 900_101,
      industriesPresent: true,
      industryCount: 1,
    });
  });
  it("resolves by domain even when the match ranks below the top three", async () => {
    const candidate = (
      id: number,
      confidence: number,
      domain: string | null,
    ) => ({
      confidence_score: confidence,
      company_data: {
        crustdata_company_id: id,
        basic_info: {
          crustdata_company_id: id,
          name: `Synthetic Name ${id}`,
          primary_domain: domain,
          industries: ["Software"],
        },
      },
    });
    const body = [
      {
        matched_on: "Synthetic Name",
        match_type: "name",
        matches: [
          candidate(1, 0.99, "one.example"),
          candidate(2, 0.98, "two.example"),
          candidate(3, 0.97, null),
          candidate(4, 0.85, "https://www.Four.example/about"),
          candidate(5, 0.5, "four.example"),
        ],
      },
    ];
    const identify = (domain: string | null) =>
      createCrustCompanyHistoryProbe({
        apiKey: "synthetic-key",
        fetchApi: (async () =>
          json(body, { "x-credits-used": "0" })) as unknown as typeof fetch,
      }).identify("Synthetic Name", domain, context());
    expect(await identify("four.example")).toMatchObject({
      candidatesAtOrAboveFloor: 4,
      candidatesWithMatchingDomain: 1,
      resolvedCompanyId: 4,
      industriesPresent: true,
      industryCount: 1,
    });
    expect(await identify("nowhere.example")).toMatchObject({
      candidatesAtOrAboveFloor: 4,
      candidatesWithMatchingDomain: 0,
      resolvedCompanyId: null,
    });
    expect(await identify(null)).toMatchObject({
      candidatesAtOrAboveFloor: 4,
      candidatesWithMatchingDomain: null,
      resolvedCompanyId: null,
    });
  });
});
