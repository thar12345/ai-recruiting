import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createCrustCompanyEnrich,
  crustCompanyEnrichMaximum,
  projectCompanyEnrichObservations,
  readCompanyEnrichEntry,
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
  it("accepts the documented string matched_on through the adapter", async () => {
    const fetchApi = vi.fn().mockResolvedValue(
      json([
        {
          matched_on: "900101",
          match_type: "crustdata_company_id",
          matches: [
            {
              confidence_score: 1,
              company_data: {
                crustdata_company_id: 900101,
                headcount: {
                  timeseries: [{ date: "2024-01-01", employee_count: 7 }],
                },
              },
            },
          ],
        },
      ]),
    );
    const port = createCrustCompanyEnrich({ apiKey: "test-key", fetchApi });

    const result = await port.enrich([900101], context());

    expect(result.results).toEqual([
      {
        history: [{ headcount: 7, observedOn: "2024-01-01" }],
        providerCompanyId: 900101,
        rounds: [],
      },
    ]);
  });
});

describe("projectCompanyEnrichObservations", () => {
  const entry = (
    matchedOn: unknown,
    companyDataId?: unknown,
    employeeCount = 5,
  ) => ({
    matched_on: matchedOn,
    match_type: "crustdata_company_id",
    matches: [
      {
        confidence_score: 1,
        company_data: {
          ...(companyDataId === undefined
            ? {}
            : { crustdata_company_id: companyDataId }),
          headcount: {
            timeseries: [{ date: "2024-01-01", employee_count: employeeCount }],
          },
        },
      },
    ],
  });
  const read = (entries: readonly unknown[], requested: readonly number[]) =>
    projectCompanyEnrichObservations(entries, requested);

  it("reads a decimal string and a positive integer matched_on as the same id", () => {
    for (const matchedOn of ["900101", 900101])
      expect(read([entry(matchedOn, 900101)], [900101])).toEqual([
        {
          history: [{ headcount: 5, observedOn: "2024-01-01" }],
          providerCompanyId: 900101,
          rounds: [],
        },
      ]);
  });

  it("accepts the headcount-only shape that carries no basic_info", () => {
    expect(read([entry("900101")], [900101])).toEqual([
      {
        history: [{ headcount: 5, observedOn: "2024-01-01" }],
        providerCompanyId: 900101,
        rounds: [],
      },
    ]);
  });

  it("reads an empty matches array under a string matched_on as not found", () => {
    expect(
      read(
        [
          {
            matched_on: "900101",
            match_type: "crustdata_company_id",
            matches: [],
          },
        ],
        [900101],
      ),
    ).toEqual([{ history: [], providerCompanyId: 900101, rounds: [] }]);
  });

  it("rejects a string matched_on that is not the requested id", () => {
    expect(read([entry("900102", 900102)], [900101])).toBeNull();
    expect(read([entry("900102")], [900101])).toBeNull();
  });

  it("rejects a crustdata_company_id that disagrees with matched_on", () => {
    expect(read([entry("900101", 900102)], [900101, 900102])).toBeNull();
    expect(read([entry(900101, 900102)], [900101, 900102])).toBeNull();
  });

  it("rejects a crustdata_company_id that is present but not a positive integer", () => {
    for (const bad of ["900101", null, 0, -900101, 900101.5])
      expect(read([entry("900101", bad)], [900101])).toBeNull();
  });

  it("rejects a matched_on that is not a canonical decimal id", () => {
    for (const bad of [
      "",
      " 900101",
      "900101 ",
      "0900101",
      "+900101",
      "-900101",
      "900101.0",
      "9001x1",
      "abc",
      "0",
      "99999999999999999999",
      0,
      -1,
      900101.5,
      null,
      undefined,
      {},
    ])
      expect(read([entry(bad)], [900101])).toBeNull();
  });

  it("still refuses a duplicate id and more entries than requested", () => {
    expect(read([entry("900101"), entry(900101)], [900101, 900102])).toBeNull();
    expect(read([entry("900101"), entry("900102")], [900101])).toBeNull();
  });
});

describe("readCompanyEnrichEntry", () => {
  const entry = (matchedOn: unknown, matches: unknown, extra = {}) => ({
    match_type: "crustdata_company_id",
    matched_on: matchedOn,
    matches,
    ...extra,
  });
  const company = (data: Record<string, unknown> = {}) => [
    { company_data: { crustdata_company_id: 900_101, ...data } },
  ];

  it("reads the data of the one entry for the requested id", () => {
    expect(
      readCompanyEnrichEntry(
        [entry("900101", company({ funding: { milestones: [] } }))],
        900_101,
      ),
    ).toEqual({
      company: { crustdata_company_id: 900_101, funding: { milestones: [] } },
      kind: "matched",
      providerCompanyId: 900_101,
    });
    expect(
      readCompanyEnrichEntry([entry(900_101, company())], 900_101),
    ).toMatchObject({ kind: "matched" });
  });

  it("reads an empty matches as an id Crustdata does not know", () => {
    expect(readCompanyEnrichEntry([entry("900101", [])], 900_101)).toEqual({
      kind: "not_found",
      providerCompanyId: 900_101,
    });
    expect(
      readCompanyEnrichEntry([entry("900101", undefined)], 900_101),
    ).toMatchObject({ kind: "not_found" });
  });

  it.each([
    ["an answer that is not an array", { matches: [] }],
    ["no entry", []],
    ["two entries", [entry("900101", []), entry("900101", [])]],
    ["an entry for another id", [entry("900202", company())]],
    ["a matched_on with a leading zero", [entry("0900101", company())]],
    ["a matched_on that is not an id", [entry("name", company())]],
    ["a first match with no company data", [entry("900101", [{}])]],
    [
      "a company data that names another id",
      [entry("900101", [{ company_data: { crustdata_company_id: 900_202 } }])],
    ],
  ])("reads %s as unreadable", (_label, body) => {
    expect(readCompanyEnrichEntry(body, 900_101)).toBeNull();
  });
});
