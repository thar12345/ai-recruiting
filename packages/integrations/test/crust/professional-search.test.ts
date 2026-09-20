import { afterEach, describe, expect, it, vi } from "vitest";

import { createCrustProfessionalSearch } from "../../src/crust/professional-search.ts";
import {
  crustIndexedSearchRequestSchema,
  crustProfessionalSearchApiVersion,
  crustProfessionalSearchProjectionV1,
  crustProfessionalSearchUrl,
  parseCrustProfessionalSearchResponse,
} from "../../src/crust/professional-search-contract.ts";
import {
  syntheticPreviewPeopleMatchedResponse,
  syntheticPreviewPeopleZeroResultResponse,
} from "../fixtures/crust/preview-people.ts";

vi.mock("server-only", () => ({}));

function request(limit = 300) {
  return crustIndexedSearchRequestSchema.parse({
    filters: {
      op: "and",
      conditions: [
        {
          op: "and",
          conditions: [
            {
              field: "basic_profile.headline",
              type: "(.)",
              value: "engineer",
            },
          ],
        },
      ],
    },
    fields: [...crustProfessionalSearchProjectionV1],
    limit,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  });
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: {
      "content-type": "application/json",
      ...init.headers,
    },
  });
}

const context = {
  correlationId: "synthetic-correlation",
  deadline: new Date("2026-09-08T14:00:30.000Z"),
};

afterEach(() => {
  vi.useRealTimers();
});

describe("Crust Professional Search", () => {
  it.each([1, 2, 5, 100, 300, 499, 500])(
    "posts one exact %i-row request to the fixed versioned endpoint",
    async (limit) => {
      const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          profiles: [],
          total_count: 0,
          next_cursor: "bounded-run-stops-here",
        }),
      );
      const provider = createCrustProfessionalSearch({
        apiKey: "synthetic-key",
        fetchApi,
        now: () => Date.parse("2026-09-08T14:00:00.000Z"),
        random: () => 0,
      });
      const input = request(limit);
      const result = await provider.search(input, context);
      expect(result.outcome).toBe("accepted");
      expect(fetchApi).toHaveBeenCalledTimes(1);
      const [url, init] = fetchApi.mock.calls[0] ?? [];
      expect(url).toBe(crustProfessionalSearchUrl);
      expect(init).toMatchObject({
        method: "POST",
        redirect: "error",
        cache: "no-store",
      });
      expect(init?.headers).toMatchObject({
        "x-api-version": crustProfessionalSearchApiVersion,
        Accept: "application/json",
        "Content-Type": "application/json",
      });
      const wireFields = [
        "crustdata_person_id",
        "basic_profile.name",
        "basic_profile.headline",
        "basic_profile.current_title",
        "basic_profile.location",
        "basic_profile.profile_picture_permalink",
        "social_handles.professional_network_identifier.profile_url",
        "experience.employment_details.current",
        "experience.employment_details.past",
        "education.schools",
      ];
      expect(JSON.parse(String(init?.body))).toEqual({
        ...request(limit),
        fields: wireFields,
      });
      expect(JSON.parse(String(init?.body)).fields).toEqual(wireFields);
      expect(input).toEqual(request(limit));
      expect(JSON.stringify(init?.body)).not.toMatch(
        /email|phone|contact|prompt|cursor|profile_enrich/iu,
      );
      if (result.outcome === "accepted") {
        expect(result.value.nextCursor).toBe("bounded-run-stops-here");
        expect(result.value.cursorState).toBe("more_available");
        expect(result.value.responseBytes).toBe(
          new TextEncoder().encode(
            JSON.stringify({
              profiles: [],
              total_count: 0,
              next_cursor: "bounded-run-stops-here",
            }),
          ).byteLength,
        );
      }
    },
  );

  it("rejects an arbitrary request field before dispatch", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    const result = await provider.search(
      { ...request(), fields: [...request().fields, "email"] } as never,
      context,
    );
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "provider_invalid_request",
      dispatched: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  function rankedRequest() {
    return {
      fields: [...crustProfessionalSearchProjectionV1, "fit"],
      filters: request().filters,
      limit: 3,
      mode: "exact",
      search: { mode: "hybrid", query: "Backend engineer distributed systems" },
    };
  }

  it("refuses a ranked request before dispatch unless its gate selected it", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    const result = await provider.search(rankedRequest() as never, context);
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("sends an exact-pool hybrid request with fit when the ranked gate is on", async () => {
    const body = {
      profiles: [{ crustdata_person_id: 42, fit: "strong" }],
      total_count: 14_070,
      total_count_relation: "eq",
    };
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse(body));
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
      random: () => 0,
      rankedRoutesEnabled: true,
    });
    const result = await provider.search(rankedRequest() as never, context);
    expect(result.outcome).toBe("accepted");
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(fetchApi.mock.calls[0]?.[1]?.body));
    expect(sent).toEqual({
      ...rankedRequest(),
      fields: [
        "crustdata_person_id",
        "basic_profile.name",
        "basic_profile.headline",
        "basic_profile.current_title",
        "basic_profile.location",
        "basic_profile.profile_picture_permalink",
        "social_handles.professional_network_identifier.profile_url",
        "experience.employment_details.current",
        "experience.employment_details.past",
        "education.schools",
        "fit",
      ],
    });
    expect(sent).not.toHaveProperty("sorts");
    if (result.outcome === "accepted") {
      // Rows stay opaque here; the application retains the tier beside them.
      expect(result.value.profiles).toEqual(body.profiles);
      expect(result.value.totalCount).toBe(14_070);
    }
  });

  it("aborts at thirty seconds and never retries an ambiguous call", async () => {
    vi.useFakeTimers();
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        }),
    );
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    const pending = provider.search(request(), context);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(pending).resolves.toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      dispatched: true,
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("rejects a response beyond the exact 20 MiB body cap", async () => {
    const oversized = `{"profiles":[],"padding":"${"x".repeat(
      20 * 1024 * 1024,
    )}"}`;
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(oversized, {
        headers: {
          "content-type": "application/json",
          "x-credits-used": "2.500",
          "x-request-id": "private-oversized-request",
        },
      }),
    );
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    await expect(provider.search(request(), context)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_oversized",
      dispatched: true,
      metadata: {
        creditsUsedMilli: 2_500,
        privateRequestId: "private-oversized-request",
      },
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("rejects over-cardinality and inconsistent response shapes", async () => {
    const over = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { profiles: Array.from({ length: 101 }, () => ({})) },
        {
          headers: {
            "content-type": "application/json",
            "x-credits-used": "3.125",
          },
        },
      ),
    );
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi: over,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    await expect(provider.search(request(100), context)).resolves.toMatchObject(
      {
        outcome: "failed",
        errorCode: "provider_response_over_cardinality",
        metadata: { creditsUsedMilli: 3_125 },
      },
    );
    expect(
      parseCrustProfessionalSearchResponse(
        { profiles: [{}, {}], total_count: 1 },
        100,
      ),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("retains charge evidence when a success body is malformed", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { profiles: "not-an-array" },
        {
          headers: {
            "content-type": "application/json",
            "x-credits-used": "1.750",
            "x-request-id": "private-malformed-request",
          },
        },
      ),
    );
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    await expect(provider.search(request(), context)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
      dispatched: true,
      metadata: {
        creditsUsedMilli: 1_750,
        privateRequestId: "private-malformed-request",
      },
    });
  });

  it("distinguishes explicit provider exhaustion from an unreported cursor", () => {
    expect(
      parseCrustProfessionalSearchResponse(
        { profiles: [], next_cursor: null },
        100,
      ),
    ).toMatchObject({ ok: true, value: { cursorState: "provider_exhausted" } });
    expect(
      parseCrustProfessionalSearchResponse({ profiles: [] }, 100),
    ).toMatchObject({ ok: true, value: { cursorState: "unreported" } });
  });

  it("rejects excessive envelope nesting before receipt acceptance", () => {
    let nested: unknown = "leaf";
    for (let depth = 0; depth < 70; depth += 1) nested = { child: nested };
    expect(
      parseCrustProfessionalSearchResponse({ profiles: [nested] }, 100),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
  });

  it("converts decimal billing headers to exact milli-credits and keeps request IDs private", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        { profiles: [], total_count: 0 },
        {
          headers: {
            "content-type": "application/json",
            "x-credits-used": "1.025",
            "x-request-id": "private-provider-id",
          },
        },
      ),
    );
    const provider = createCrustProfessionalSearch({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => Date.parse("2026-09-08T14:00:00.000Z"),
    });
    const result = await provider.search(request(), context);
    expect(result).toMatchObject({
      outcome: "accepted",
      metadata: {
        creditsUsedMilli: 1_025,
        privateRequestId: "private-provider-id",
      },
    });
  });

  it("surfaces a zero-result response's remarks (F9, PRO-259)", () => {
    const result = parseCrustProfessionalSearchResponse(
      syntheticPreviewPeopleZeroResultResponse,
      1,
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        remarks: [
          {
            code: "condition_eliminates_all",
            matchesWithout: 479_428,
            path: "filters.conditions[2]",
          },
        ],
        totalCount: 0,
        totalCountRelation: null,
      },
    });
  });

  it("carries an empty remarks array and null relation on a matched response (F9, PRO-259)", () => {
    const result = parseCrustProfessionalSearchResponse(
      syntheticPreviewPeopleMatchedResponse,
      1,
    );
    expect(result).toMatchObject({
      ok: true,
      value: { remarks: [], totalCount: 1_240, totalCountRelation: null },
    });
  });

  it("drops an oversized or ill-typed remark rather than failing the response (F9, PRO-259)", () => {
    const result = parseCrustProfessionalSearchResponse(
      {
        profiles: [],
        remarks: [
          { code: "x".repeat(101), message: "too long a code" },
          { message: "missing a code entirely" },
          "not-an-object",
          {
            code: "condition_eliminates_all",
            hint: "y".repeat(501),
            message: "kept minus its oversized hint",
          },
        ],
        total_count_relation: 12_345,
      },
      100,
    );
    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        remarks: [
          {
            code: "condition_eliminates_all",
            hint: null,
            matchesWithout: null,
            message: "kept minus its oversized hint",
            path: null,
          },
        ],
        totalCountRelation: null,
      }),
    });
  });

  it("bounds remarks at five entries", () => {
    const result = parseCrustProfessionalSearchResponse(
      {
        profiles: [],
        remarks: Array.from({ length: 8 }, (_unused, index) => ({
          code: `code_${String(index)}`,
          message: `message ${String(index)}`,
        })),
      },
      100,
    );
    expect(result.ok && result.value.remarks).toHaveLength(5);
  });
});
