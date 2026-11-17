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

  it("returns each result's markdown text as received, and null when it has none", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.value[0]?.text).toContain("## About");
    expect(interpreted.value[0]?.text).toContain("# Avery Quillfeather");
    expect(interpreted.value[1]?.text).toBeNull();
    expect(interpreted.value[2]?.text).toBeNull();
    expect(interpreted.value[0]?.image).toBe(
      "https://example.test/synthetic-image-1.png",
    );
    expect(interpreted.value[1]?.image).toBeNull();
  });

  it("treats text of another type as no text and still succeeds", () => {
    for (const text of [42, { a: 1 }, ["x"], false]) {
      const result = interpretExaPeopleSearchResponse({
        results: [{ ...personResult({ name: "Synthetic Person" }), text }],
      });
      if (!result.ok) throw new Error("must parse");
      expect(result.value[0]?.text).toBeNull();
      expect(result.value[0]?.entity?.name).toBe("Synthetic Person");
    }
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
    ).toMatchObject({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("refuses a null properties, a wrong type and a wrongly typed attribute", () => {
    for (const result of [
      personResult({}, { properties: null }),
      personResult({ name: 5 }),
      personResult({ workHistory: "none" }),
      companyResult({ name: "Synthetic Co" }),
    ])
      expect(
        interpretExaPeopleSearchResponse({ results: [result] }),
      ).toMatchObject({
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
    ).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
      issues: [
        { code: "invalid_type", path: "results.1.entities.0.properties" },
      ],
    });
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
    expect(interpretExaPeopleSearchResponse({ results: "nope" })).toMatchObject(
      {
        ok: false,
        errorCode: "provider_response_malformed",
      },
    );
    expect(interpretExaPeopleSearchResponse(null)).toMatchObject({
      ok: false,
      errorCode: "provider_response_malformed",
    });
    expect(
      interpretExaPeopleSearchResponse({
        results: Array.from({ length: 101 }, () => ({ url: "u" })),
      }),
    ).toMatchObject({
      ok: false,
      errorCode: "provider_response_over_cardinality",
    });
  });
});

describe("Exa company search response", () => {
  it.each([
    ["https://cdn.example.com/logo.png", "https://cdn.example.com/logo.png"],
    ["http://cdn.example.com/logo.png", undefined],
    ["https://127.0.0.1/logo.png", undefined],
    ["https://user:password@cdn.example.com/logo.png", undefined],
    ["https://cdn.example.com/logo.png#fragment", undefined],
    [{ url: "https://cdn.example.com/logo.png" }, undefined],
  ])("bounds the company result image %j", (image, expected) => {
    const result = interpretExaCompanySearchResponse({
      results: [{ ...syntheticExaCompanySearchResponse.results[0], image }],
    });
    if (!result.ok) throw new Error("fixture must parse");
    expect(result.value[0]?.logoUrl).toBe(expected);
    expect(result.value[0]?.providerCompanyId).toBe(
      "https://exa.ai/library/synthetic-aaaa/synthetic-bbbb",
    );
  });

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
        website: "https://northwind-synthetic.example.test",
        description: "A synthetic company used only in tests.",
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
        website: "https://contoso-synthetic.example.test",
        description: null,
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
        website: "https://fabrikam-synthetic.example.test",
        description: null,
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
        website: "https://litware-synthetic.example.test",
        description: null,
        foundedYear: 2016,
        headcount: 40,
        fundingTotalUsd: 3_000_000,
        latestRound: null,
        headquarters: null,
      },
    ]);
  });

  it.each([
    [{ url: null }, null],
    [{ url: undefined }, null],
    [
      { url: "https://www.northwind-synthetic.example.test/about" },
      "https://www.northwind-synthetic.example.test/about",
    ],
  ])("keeps the result url as the website for %j", (override, expected) => {
    const result = interpretExaCompanySearchResponse({
      results: [
        { ...syntheticExaCompanySearchResponse.results[0], ...override },
      ],
    });
    if (!result.ok) throw new Error("fixture must parse");
    expect(result.value[0]?.website).toBe(expected);
  });

  it("ignores extra keys such as revenueAnnual and webTraffic", () => {
    const result = interpretExaCompanySearchResponse(
      syntheticExaCompanySearchResponse,
    );
    if (!result.ok) throw new Error("fixture must parse");
    expect(JSON.stringify(result.value)).not.toMatch(
      /revenueAnnual|webTraffic/u,
    );
  });

  it("bounds the description to 1,000 characters with control characters removed", () => {
    const result = interpretExaCompanySearchResponse({
      results: [
        companyResult({
          name: "Synthetic Co",
          description: `Sells\u0000 synthetic\u0007 things.\n\n${"x".repeat(1_500)}`,
        }),
      ],
    });
    if (!result.ok) throw new Error("must parse");
    const description = result.value[0]?.description ?? "";
    expect(description.startsWith("Sells synthetic things. xxx")).toBe(true);
    expect(description).toHaveLength(1_000);
    // oxlint-disable-next-line no-control-regex
    expect(description).not.toMatch(/[\u0000-\u001F]/u);
  });

  it("reads an absent, empty, blank or non-text description as null and never fails the lookup", () => {
    for (const description of [undefined, null, "", "  \n ", 42, { a: 1 }]) {
      const result = interpretExaCompanySearchResponse({
        results: [companyResult({ name: "Synthetic Co", description })],
      });
      if (!result.ok) throw new Error("must parse");
      expect(result.value[0]?.description).toBeNull();
    }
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
    ).toMatchObject({ ok: false, errorCode: "provider_response_malformed" });
    expect(
      interpretExaCompanySearchResponse({
        results: [personResult({ name: "Synthetic Person" })],
      }),
    ).toMatchObject({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("drops a malformed entity alone, keeps the other companies and counts it", () => {
    const result = interpretExaCompanySearchResponse({
      results: [
        companyResult({ name: "Kept One" }, { id: "kept-1" }),
        companyResult(
          { name: 5, foundedYear: "1999", description: "Dropped Co" },
          { id: "dropped-typed" },
        ),
        { url: "u" },
        companyResult({ name: "Kept Two" }, { id: "kept-2" }),
        personResult({ name: "Synthetic Person" }),
        { url: "u", entities: [{ id: "dropped-flat", type: "company" }] },
      ],
    });
    if (!result.ok) throw new Error("must succeed");
    expect(result.value.map((company) => company.providerCompanyId)).toEqual([
      "kept-1",
      "kept-2",
    ]);
    expect(result.droppedCount).toBe(3);
    expect(result.issues).toEqual([
      { code: "invalid_type", path: "results.1.entities.0.properties.name" },
      {
        code: "invalid_type",
        path: "results.1.entities.0.properties.foundedYear",
      },
      { code: "invalid_value", path: "results.4.entities.0.type" },
      { code: "invalid_type", path: "results.5.entities.0.properties" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/1999|Dropped Co|dropped-/u);
  });

  it("reports no drops or issues for a fully readable answer", () => {
    expect(
      interpretExaCompanySearchResponse(syntheticExaCompanySearchResponse),
    ).toMatchObject({ ok: true, droppedCount: 0, issues: [] });
  });

  it("fails as malformed with the failing paths when no present entity parses", () => {
    expect(
      interpretExaCompanySearchResponse({
        results: [
          { url: "u" },
          companyResult({}, { properties: null }),
          companyResult({ name: "Synthetic Co" }, { type: "person" }),
        ],
      }),
    ).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
      issues: [
        { code: "invalid_type", path: "results.1.entities.0.properties" },
        { code: "invalid_value", path: "results.2.entities.0.type" },
      ],
    });
  });

  it("still fails an unreadable envelope whole, naming paths and never values", () => {
    for (const [body, issues] of [
      [null, [{ code: "invalid_type", path: "(root)" }]],
      [{ results: "nope" }, [{ code: "invalid_type", path: "results" }]],
      [
        {
          results: [
            companyResult({ name: "Kept" }),
            { url: 42, title: "Secret Title", entities: [] },
          ],
        },
        [{ code: "invalid_type", path: "results.1.url" }],
      ],
    ] as const) {
      const result = interpretExaCompanySearchResponse(body);
      expect(result).toEqual({
        ok: false,
        errorCode: "provider_response_malformed",
        issues,
      });
      expect(JSON.stringify(result)).not.toMatch(/42|Secret Title|Kept/u);
    }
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
    ).toMatchObject({
      ok: false,
      errorCode: "provider_response_over_cardinality",
    });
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
  const base = {
    query: "q",
    category: "people",
    numResults: 3,
    contents: { text: { maxCharacters: 12_000 } },
  };

  it("holds exactly the query, category, result count and the one text bound", () => {
    expect(exaPeopleSearchRequestSchema.safeParse(base).success).toBe(true);
  });

  it("is closed to filters, other contents and any other text bound", () => {
    const withoutContents: Record<string, unknown> = { ...base };
    delete withoutContents.contents;
    for (const candidate of [
      withoutContents,
      { ...base, contents: {} },
      { ...base, contents: { text: true } },
      { ...base, contents: { text: { maxCharacters: 12_001 } } },
      {
        ...base,
        contents: { text: { maxCharacters: 12_000, verbosity: "full" } },
      },
      { ...base, contents: { ...base.contents, summary: true } },
      { ...base, contents: { ...base.contents, highlights: {} } },
      { ...base, excludeDomains: [] },
      { ...base, type: "neural" },
    ]) {
      expect(exaPeopleSearchRequestSchema.safeParse(candidate).success).toBe(
        false,
      );
    }
  });
});
