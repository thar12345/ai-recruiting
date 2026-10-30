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

describe("Exa people search response", () => {
  const interpreted = interpretExaPeopleSearchResponse(
    syntheticExaPeopleSearchResponse,
  );

  it("types every entity field and preserves date strings and nulls", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    const entity = interpreted.value[0]?.entity;
    expect(entity).toMatchObject({
      id: "synthetic-person-1",
      name: "Avery Quillfeather",
      firstName: "Avery",
      lastName: "Quillfeather",
      location: "Synthetic City, Nowhere",
    });
    expect(entity?.workHistory[0]).toEqual({
      title: "Staff Synthetic Engineer",
      location: "Synthetic City, Nowhere",
      dates: { from: "2025-01-01", to: null },
      company: { id: "synthetic-company-1", name: "Northwind Synthetic" },
    });
    expect(entity?.workHistory[1]?.location).toBeNull();
    expect(entity?.educationHistory[0]).toEqual({
      degree: "BSc Synthetic Studies",
      dates: { from: "2015", to: "2019" },
      institution: { id: "synthetic-school-1", name: "Synthetic Institute" },
    });
  });

  it("reports cost in micro-dollars and a bounded request id", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.costMicroUsd).toBe(7000);
    expect(interpreted.requestId).toBe(syntheticExaRequestId);
  });

  it("returns url, title and a null publishedDate as received", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.value[0]).toMatchObject({
      url: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
      title: "Avery Quillfeather",
      publishedDate: "2026-03-14T00:00:00.000Z",
    });
    expect(interpreted.value[1]?.publishedDate).toBeNull();
    expect(interpreted.value[1]?.url).toMatch(/^https:\/\/linkedin\.com\//u);
  });

  it("returns a result without entities as entity null and still succeeds", () => {
    if (!interpreted.ok) throw new Error("fixture must parse");
    expect(interpreted.value).toHaveLength(3);
    expect(interpreted.value[2]).toMatchObject({
      title: "Casey Mossgrove",
      entity: null,
    });
  });

  it("returns a malformed or non-person entity as entity null", () => {
    const result = interpretExaPeopleSearchResponse({
      results: [
        { url: "u", title: "t", entities: [{ type: "person", name: 5 }] },
        { url: "u", title: "t", entities: [{ type: "company", name: "x" }] },
        { url: "u", title: "t", entities: [] },
        { url: "u", title: "t", entities: null },
      ],
    });
    if (!result.ok) throw new Error("must succeed");
    expect(result.value.map((row) => row.entity)).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(result.costMicroUsd).toBeNull();
    expect(result.requestId).toBeNull();
  });

  it("accepts an entity whose every field is null or absent", () => {
    const result = interpretExaPeopleSearchResponse({
      results: [
        {
          url: null,
          title: null,
          entities: [
            {
              type: "person",
              id: null,
              workHistory: [{ title: null, dates: null, company: null }],
              educationHistory: null,
            },
          ],
        },
      ],
    });
    if (!result.ok) throw new Error("must succeed");
    expect(result.value[0]?.entity).toEqual({
      id: null,
      name: null,
      firstName: null,
      lastName: null,
      location: null,
      workHistory: [
        { title: null, location: null, dates: null, company: null },
      ],
      educationHistory: [],
    });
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
  it("maps the entity onto the lookup shape, including financials null", () => {
    const result = interpretExaCompanySearchResponse(
      syntheticExaCompanySearchResponse,
    );
    if (!result.ok) throw new Error("fixture must parse");
    expect(result.costMicroUsd).toBe(7000);
    expect(result.value).toEqual([
      {
        providerCompanyId: "synthetic-company-1",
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
          postalCode: "00000",
          country: "Nowhere",
        },
      },
      {
        providerCompanyId: "synthetic-company-2",
        name: "Contoso Synthetic",
        foundedYear: null,
        headcount: null,
        fundingTotalUsd: null,
        latestRound: null,
        headquarters: null,
      },
    ]);
  });

  it("drops results with no entity and rejects more than ten", () => {
    const dropped = interpretExaCompanySearchResponse({
      results: [{ url: "u" }, { url: "u", entities: ["not an object"] }],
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
