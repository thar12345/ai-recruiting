import { describe, expect, it, vi } from "vitest";

import {
  exaCostMicroUsd,
  exaHttpFailure,
  exaPeopleSearchRequestSchema,
  interpretExaCompanySearchResponse,
  interpretExaPeopleSearchResponse,
  readExaRequestId,
  readExaRetryAfterMs,
} from "@provena/integrations/exa/contract";

import { syntheticExaCompanySearchResponse } from "../fixtures/exa/company-search-response.ts";
import {
  syntheticExaPeopleSearchResponse,
  syntheticExaRequestId,
} from "../fixtures/exa/people-search-response.ts";

vi.mock("server-only", () => ({}));

function personResult(
  properties: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  return {
    url: "https://linkedin.com/in/synthetic-person",
    title: "Synthetic Person",
    entities: [
      {
        id: "synthetic-person",
        type: "person",
        version: 1,
        properties,
        ...overrides,
      },
    ],
  };
}

function companyResult(
  properties: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  return {
    url: "https://synthetic.example.test",
    title: "Synthetic Co",
    entities: [
      {
        id: "synthetic-company",
        type: "company",
        version: 1,
        properties,
        ...overrides,
      },
    ],
  };
}

describe("Exa people search response", () => {
  const interpreted = interpretExaPeopleSearchResponse(
    syntheticExaPeopleSearchResponse,
  );

  it("reads every attribute from entity.properties and the id from the entity", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    const entity = interpreted.value[0]?.entity;
    expect(entity).toMatchObject({
      id: "synthetic-person-1",
      name: "Avery Quillfeather",
      firstName: "Avery",
      lastName: "Quillfeather",
      location: "Synthetic City, Nowhere",
    });
    expect(entity?.workHistory).toHaveLength(2);
    expect(entity?.educationHistory).toHaveLength(2);
  });

  it("preserves full work dates, a null end for a current job and null employer ids", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    const [current, previous] = interpreted.value[0]?.entity?.workHistory ?? [];
    expect(current).toEqual({
      title: "Staff Synthetic Engineer",
      location: "Synthetic City, Nowhere",
      dates: { from: "2025-01-15", to: null },
      company: { id: "synthetic-company-1", name: "Northwind Synthetic" },
    });
    expect(previous).toEqual({
      title: "Synthetic Engineer",
      location: null,
      dates: { from: "2021-06-01", to: "2024-12-31" },
      company: { id: null, name: "Contoso Synthetic" },
    });
  });

  it("preserves year-only education dates and a null institution id", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    const [dated, bare] = interpreted.value[0]?.entity?.educationHistory ?? [];
    expect(dated).toEqual({
      degree: "BSc Synthetic Studies",
      dates: { from: "2015", to: "2019" },
      institution: { id: "synthetic-school-1", name: "Synthetic Institute" },
    });
    expect(bare).toEqual({
      degree: null,
      dates: { from: null, to: null },
      institution: { id: null, name: "Fabricated College" },
    });
  });

  it("reports cost in micro-dollars and a bounded request id", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.costMicroUsd).toBe(7000);
    expect(interpreted.requestId).toBe(syntheticExaRequestId);
  });

  it("returns the raw url and title, and publishedDate as sent or null", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.value[0]).toMatchObject({
      url: "https://linkedin.com/in/synthetic-avery-quillfeather",
      title: "Avery Quillfeather",
      publishedDate: "2026-03-14T00:00:00.000Z",
    });
    expect(interpreted.value.map((row) => row.publishedDate)).toEqual([
      "2026-03-14T00:00:00.000Z",
      null,
      null,
    ]);
  });

  it("returns an entity with empty histories as such", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.value[1]?.entity).toMatchObject({
      name: "Blake Ottersby",
      location: null,
      workHistory: [],
      educationHistory: [],
    });
  });

  it("returns a result without entities as entity null and still succeeds", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.value).toHaveLength(3);
    expect(interpreted.value[2]).toMatchObject({
      title: "Casey Mossgrove",
      entity: null,
    });
    for (const entities of [undefined, null, []]) {
      const result = interpretExaPeopleSearchResponse({
        results: [{ url: "u", title: "t", entities }],
      });
      expect(result).toMatchObject({ ok: true });
      if (result.ok) expect(result.value[0]?.entity).toBeNull();
    }
  });

  it("refuses a flat entity instead of yielding empty rows", () => {
    expect(
      interpretExaPeopleSearchResponse({
        results: [
          {
            url: "u",
            title: "t",
            entities: [
              {
                id: "synthetic-person",
                type: "person",
                name: "Avery Quillfeather",
                workHistory: [{ title: "Engineer" }],
              },
            ],
          },
        ],
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("refuses a null properties, a wrong type and a wrongly typed attribute", () => {
    for (const result of [
      personResult({}, { properties: null }),
      personResult({ name: 5 }),
      personResult({ workHistory: "none" }),
      companyResult({ name: "Synthetic Co" }),
    ])
      expect(interpretExaPeopleSearchResponse({ results: [result] })).toEqual({
        ok: false,
        errorCode: "provider_response_malformed",
      });
  });

  it("fails the whole response when one of several entities is flat", () => {
    expect(
      interpretExaPeopleSearchResponse({
        results: [
          personResult({ name: "Synthetic Person" }),
          { url: "u", title: "t", entities: [{ type: "person", name: "x" }] },
        ],
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("reads an entity whose every attribute is null or absent", () => {
    const result = interpretExaPeopleSearchResponse({
      results: [
        personResult({
          name: null,
          research: null,
          workHistory: [{ title: null, dates: null, company: null }],
          educationHistory: null,
        }),
      ],
    });
    if (!result.ok) throw new Error("must succeed");
    expect(result.value[0]?.entity).toEqual({
      id: "synthetic-person",
      name: null,
      firstName: null,
      lastName: null,
      location: null,
      workHistory: [
        { title: null, location: null, dates: null, company: null },
      ],
      educationHistory: [],
    });
    expect(result.costMicroUsd).toBeNull();
    expect(result.requestId).toBeNull();
  });

  it("rejects a malformed envelope and an over-cardinality one", () => {
    expect(interpretExaPeopleSearchResponse({ results: "nope" })).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
    expect(interpretExaPeopleSearchResponse(null)).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
    expect(
      interpretExaPeopleSearchResponse({
        results: Array.from({ length: 101 }, () => ({ url: "u" })),
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_over_cardinality" });
  });
});

describe("Exa company search response", () => {
  it("reads facts from entity.properties and the URL-form id from the entity", () => {
    const result = interpretExaCompanySearchResponse(
      syntheticExaCompanySearchResponse,
    );
    if (!result.ok) throw new Error("fixture must parse");
    expect(result.costMicroUsd).toBe(7000);
    expect(result.value).toEqual([
      {
        providerCompanyId:
          "https://exa.ai/library/synthetic-aaaa/synthetic-bbbb",
        name: "Northwind Synthetic",
        foundedYear: 2018,
        headcount: 120,
        fundingTotalUsd: 12_000_000,
        latestRound: {
          name: "Series A",
          date: "2024-05-01",
          amountUsd: 9_000_000,
        },
        headquarters: {
          address: "1 Synthetic Way",
          city: "Synthetic City",
          postalCode: null,
          country: "Nowhere",
        },
      },
      {
        providerCompanyId:
          "https://exa.ai/library/synthetic-cccc/synthetic-dddd",
        name: "Contoso Synthetic",
        foundedYear: null,
        headcount: null,
        fundingTotalUsd: null,
        latestRound: null,
        headquarters: null,
      },
      {
        providerCompanyId:
          "https://exa.ai/library/synthetic-eeee/synthetic-ffff",
        name: "Fabrikam Synthetic",
        foundedYear: 2020,
        headcount: 8,
        fundingTotalUsd: null,
        latestRound: { name: "Seed", date: null, amountUsd: null },
        headquarters: {
          address: null,
          city: "Synthetic City",
          postalCode: null,
          country: null,
        },
      },
      {
        providerCompanyId:
          "https://exa.ai/library/synthetic-gggg/synthetic-hhhh",
        name: "Litware Synthetic",
        foundedYear: 2016,
        headcount: 40,
        fundingTotalUsd: 3_000_000,
        latestRound: null,
        headquarters: null,
      },
    ]);
  });

  it("ignores extra keys such as description, revenueAnnual and webTraffic", () => {
    const result = interpretExaCompanySearchResponse(
      syntheticExaCompanySearchResponse,
    );
    if (!result.ok) throw new Error("fixture must parse");
    expect(JSON.stringify(result.value)).not.toMatch(
      /description|revenueAnnual|webTraffic/u,
    );
  });

  it("refuses a flat entity instead of returning companies with null names", () => {
    expect(
      interpretExaCompanySearchResponse({
        results: [
          {
            url: "u",
            entities: [
              {
                id: "x",
                type: "company",
                name: "Synthetic Co",
                foundedYear: 2018,
              },
            ],
          },
        ],
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(
      interpretExaCompanySearchResponse({
        results: [personResult({ name: "Synthetic Person" })],
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("drops results with no entities and rejects more than ten", () => {
    const dropped = interpretExaCompanySearchResponse({
      results: [
        { url: "u" },
        { url: "u", entities: [] },
        { url: "u", entities: null },
      ],
    });
    expect(dropped).toMatchObject({ ok: true, value: [] });
    expect(
      interpretExaCompanySearchResponse({
        results: Array.from({ length: 11 }, () => ({ url: "u" })),
      }),
    ).toEqual({ ok: false, errorCode: "provider_response_over_cardinality" });
  });
});

describe("Exa status, retry-after, request id and cost", () => {
  it.each([
    [400, "provider_invalid_request", false],
    [401, "provider_authentication_failed", false],
    [402, "provider_credits_exhausted", false],
    [403, "provider_not_entitled", false],
    [429, "provider_rate_limited", true],
    [500, "provider_unavailable", true],
    [503, "provider_unavailable", true],
    [418, "provider_response_malformed", false],
    [302, "provider_response_malformed", false],
  ] as const)(
    "maps %i to %s (retryable %s)",
    (status, errorCode, retryable) => {
      expect(exaHttpFailure(status)).toEqual({ errorCode, retryable });
    },
  );

  it("treats 2xx as success and an impossible status as malformed", () => {
    expect(exaHttpFailure(200)).toBeNull();
    expect(exaHttpFailure(204)).toBeNull();
    expect(exaHttpFailure(99)?.errorCode).toBe("provider_response_malformed");
    expect(exaHttpFailure(Number.NaN)?.errorCode).toBe(
      "provider_response_malformed",
    );
  });

  it("reads whole-second Retry-After exactly, with no jitter", () => {
    expect(readExaRetryAfterMs(new Headers({ "retry-after": "7" }))).toBe(7000);
    expect(readExaRetryAfterMs(new Headers({ "retry-after": "0" }))).toBe(0);
    expect(readExaRetryAfterMs(new Headers({ "retry-after": "86400" }))).toBe(
      86_400_000,
    );
  });

  it.each([
    "Wed, 21 Oct 2026 07:28:00 GMT",
    "86401",
    "-1",
    "1.5",
    "",
    "9999999",
  ])("reads Retry-After %j as unknown", (value) => {
    expect(
      readExaRetryAfterMs(new Headers({ "retry-after": value })),
    ).toBeNull();
  });

  it("reads an absent Retry-After as unknown", () => {
    expect(readExaRetryAfterMs(new Headers())).toBeNull();
  });

  it("rounds cost to micro-dollars and rejects non-finite or negative", () => {
    expect(exaCostMicroUsd(0.007)).toBe(7000);
    expect(exaCostMicroUsd(0.0000004)).toBe(0);
    expect(exaCostMicroUsd(0)).toBe(0);
    expect(exaCostMicroUsd(-1)).toBeNull();
    expect(exaCostMicroUsd(Number.NaN)).toBeNull();
    expect(exaCostMicroUsd("0.007")).toBeNull();
    expect(exaCostMicroUsd(undefined)).toBeNull();
  });

  it("bounds the request id to a safe token", () => {
    expect(readExaRequestId("abc-123:def")).toBe("abc-123:def");
    expect(readExaRequestId("has space")).toBeNull();
    expect(readExaRequestId("x".repeat(201))).toBeNull();
    expect(readExaRequestId(42)).toBeNull();
  });
});

describe("Exa request schema", () => {
  it("is closed to extra keys such as contents or filters", () => {
    const base = { query: "q", category: "people", numResults: 3 };
    expect(exaPeopleSearchRequestSchema.safeParse(base).success).toBe(true);
    expect(
      exaPeopleSearchRequestSchema.safeParse({ ...base, contents: {} }).success,
    ).toBe(false);
    expect(
      exaPeopleSearchRequestSchema.safeParse({ ...base, excludeDomains: [] })
        .success,
    ).toBe(false);
  });
});
