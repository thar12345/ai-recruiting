import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { findPersonalDataMatches } from "@provena/domain";

import {
  buildRoleTalentSampleBody,
  createCrustRoleTalentSample,
  parseRoleTalentSampleRequest,
  readRoleTalentSampleProfiles,
  roleTalentSampleProjection,
  unavailableRoleTalentSample,
} from "../../src/crust/role-talent-sample.ts";
import {
  roleTalentSampleCanary,
  syntheticRoleTalentSampleCanary,
  syntheticRoleTalentSampleEmpty,
  syntheticRoleTalentSampleFull,
  syntheticRoleTalentSampleMalformed,
  syntheticRoleTalentSampleNonObjectRow,
  syntheticRoleTalentSampleShort,
  syntheticRoleTalentSampleWithoutTotal,
} from "../fixtures/crust/role-talent-sample.ts";

const request = {
  crustCompanyIds: ["9003001", "9003002", "9003003"],
  functionLabel: "Sales",
  limit: 300,
  seniorityLabels: ["Entry Level Manager", "Senior"],
};

const context = () =>
  Object.freeze({
    correlationId: "role-talent-sample-test",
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
  createCrustRoleTalentSample({
    apiKey: "synthetic-key",
    fetchApi: fetchApi as typeof fetch,
    random: () => 0,
  });

describe("the unavailable sample", () => {
  it("fails closed for a blank or absent key and sends nothing", async () => {
    for (const apiKey of [null, "", "  "]) {
      const fetchApi = vi.fn();
      const port = createCrustRoleTalentSample({
        apiKey,
        fetchApi: fetchApi as unknown as typeof fetch,
      });
      expect(port).toBe(unavailableRoleTalentSample);
      expect(await port.sample(request, context())).toEqual({
        errorCode: "provider_not_configured",
        outcome: "not_sent",
      });
      expect(fetchApi).not.toHaveBeenCalled();
    }
    expect(Object.isFrozen(unavailableRoleTalentSample)).toBe(true);
  });
});

describe("the request", () => {
  it("is one search of the three count-only fields, the set's ids, the function and the band, freshest first", async () => {
    const fetchApi = vi.fn(async () => json(syntheticRoleTalentSampleEmpty()));
    await adapter(fetchApi).sample(request, context());
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(url).toBe("https://api.crustdata.com/person/search");
    expect(init.method).toBe("POST");
    expect(init.headers["x-api-version"]).toBe("2025-11-01");
    expect(init.headers.Authorization).toBe("Bearer synthetic-key");
    expect(JSON.parse(init.body as string)).toEqual({
      fields: [
        "experience.employment_details.current",
        "experience.employment_details.past",
        "basic_profile.normalized_title",
      ],
      filters: {
        conditions: [
          {
            field: "experience.employment_details.current.company_id",
            type: "in",
            value: [9003001, 9003002, 9003003],
          },
          {
            field: "experience.employment_details.current.function_category",
            type: "=",
            value: "Sales",
          },
          {
            conditions: [
              {
                field: "experience.employment_details.current.seniority_level",
                type: "=",
                value: "Entry Level Manager",
              },
              {
                field: "experience.employment_details.current.seniority_level",
                type: "=",
                value: "Senior",
              },
            ],
            op: "or",
          },
        ],
        op: "and",
      },
      limit: 300,
      sorts: [
        { field: "metadata.updated_at", order: "desc" },
        { field: "crustdata_person_id", order: "asc" },
      ],
    });
  });

  it("asks for no name, identifier, link, photo, headline, location or school", () => {
    expect(roleTalentSampleProjection).toEqual([
      "experience.employment_details.current",
      "experience.employment_details.past",
      "basic_profile.normalized_title",
    ]);
  });

  it("states a single seniority as one condition, not a group of one", () => {
    const body = buildRoleTalentSampleBody({
      ...request,
      seniorityLabels: ["Director"],
    }) as {
      filters: { conditions: { field: string; value: unknown }[] };
    };
    expect(body.filters.conditions[2]).toEqual({
      field: "experience.employment_details.current.seniority_level",
      type: "=",
      value: "Director",
    });
    expect(parseRoleTalentSampleRequest(body).ok).toBe(true);
  });

  it("is refused before any send when it names anything outside the closed shape", async () => {
    const valid = buildRoleTalentSampleBody(request) as Record<string, unknown>;
    expect(parseRoleTalentSampleRequest(valid).ok).toBe(true);
    const wide = (ids: number) =>
      buildRoleTalentSampleBody({
        ...request,
        crustCompanyIds: Array.from({ length: ids }, (_, index) =>
          String(9_100_000 + index),
        ),
      });
    expect(parseRoleTalentSampleRequest(wide(50)).ok).toBe(true);
    const refused: unknown[] = [
      { ...valid, extra: true },
      { ...valid, cursor: "next" },
      {
        ...valid,
        fields: [...roleTalentSampleProjection, "basic_profile.name"],
      },
      {
        ...valid,
        fields: [
          "basic_profile.name",
          "experience.employment_details.past",
          "x",
        ],
      },
      { ...valid, limit: 0 },
      { ...valid, limit: 501 },
      { ...valid, sorts: [{ field: "crustdata_person_id", order: "asc" }] },
      wide(51),
      buildRoleTalentSampleBody({ ...request, functionLabel: "Astrology" }),
      buildRoleTalentSampleBody({
        ...request,
        seniorityLabels: ["Wizard", "Senior"],
      }),
      buildRoleTalentSampleBody({
        ...request,
        crustCompanyIds: ["9003001", "9003001"],
      }),
      buildRoleTalentSampleBody({ ...request, crustCompanyIds: ["0"] }),
      buildRoleTalentSampleBody({
        ...request,
        crustCompanyIds: ["9007199254740993"],
      }),
      {
        ...valid,
        filters: {
          conditions: [
            (valid.filters as { conditions: unknown[] }).conditions[0],
            (valid.filters as { conditions: unknown[] }).conditions[1],
            (valid.filters as { conditions: unknown[] }).conditions[2],
            { field: "basic_profile.name", type: "(.)", value: "dana" },
          ],
          op: "and",
        },
      },
    ];
    for (const input of refused) {
      expect(parseRoleTalentSampleRequest(input)).toEqual({
        errorCode: "provider_invalid_request",
        ok: false,
      });
    }
    const fetchApi = vi.fn();
    expect(
      await adapter(fetchApi).sample(
        { ...request, functionLabel: "Astrology" },
        context(),
      ),
    ).toEqual({ errorCode: "provider_invalid_request", outcome: "not_sent" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});

describe("the answer", () => {
  it("reads a full sample down to jobs and a normalised title, with the total and the credits reported", async () => {
    const answer = await adapter(
      vi.fn(async () =>
        json(syntheticRoleTalentSampleFull(), { "x-credits-used": "0.150" }),
      ),
    ).sample(request, context());
    expect(answer.outcome).toBe("accepted");
    if (answer.outcome !== "accepted") throw new Error("expected accepted");
    expect(answer.creditsUsedMilli).toBe(150);
    expect(answer.poolEstimate).toBe(4200);
    expect(answer.droppedRows).toBe(0);
    expect(answer.profiles).toHaveLength(5);
    const first = answer.profiles[0];
    expect(first?.normalizedTitle).toBe("Account Executive");
    expect(first?.current).toEqual([
      {
        companyName: "Alpha Works",
        crustCompanyId: "9003001",
        end: null,
        functionLabel: "Sales",
        seniorityLabel: "Senior",
        start: { precision: "month", value: "2024-03" },
        title: "Account Executive",
      },
    ]);
    expect(first?.past).toHaveLength(2);
    expect(first?.past[0]).toMatchObject({
      companyName: "Gamma Systems",
      crustCompanyId: "9004001",
      end: { precision: "month", value: "2022-01" },
      start: { precision: "month", value: "2020-01" },
    });
    expect(first?.past[1]).toMatchObject({
      companyName: "Epsilon Labs",
      crustCompanyId: null,
    });
  });

  it("keeps a normalised title only when the provider is confident of it", async () => {
    const answer = await adapter(
      vi.fn(async () => json(syntheticRoleTalentSampleFull())),
    ).sample(request, context());
    if (answer.outcome !== "accepted") throw new Error("expected accepted");
    expect(answer.profiles.map((profile) => profile.normalizedTitle)).toEqual([
      "Account Executive",
      null,
      "Account Executive",
      null,
      "Account Executive",
    ]);
  });

  it("answers a short sample, an empty one and an answer with no total", async () => {
    const short = await adapter(
      vi.fn(async () => json(syntheticRoleTalentSampleShort())),
    ).sample(request, context());
    const empty = await adapter(
      vi.fn(async () => json(syntheticRoleTalentSampleEmpty())),
    ).sample(request, context());
    const without = await adapter(
      vi.fn(async () => json(syntheticRoleTalentSampleWithoutTotal())),
    ).sample(request, context());
    expect(short).toMatchObject({ outcome: "accepted", poolEstimate: 2 });
    expect(empty).toMatchObject({
      creditsUsedMilli: null,
      outcome: "accepted",
      poolEstimate: 0,
      profiles: [],
    });
    expect(without).toMatchObject({ outcome: "accepted", poolEstimate: null });
    if (short.outcome === "accepted") expect(short.profiles).toHaveLength(2);
    if (without.outcome === "accepted") {
      expect(without.profiles).toHaveLength(3);
    }
  });

  it("drops and counts a row that is not a profile", async () => {
    const answer = await adapter(
      vi.fn(async () => json(syntheticRoleTalentSampleNonObjectRow())),
    ).sample(request, context());
    expect(answer).toMatchObject({ droppedRows: 2, outcome: "accepted" });
    if (answer.outcome === "accepted") expect(answer.profiles).toHaveLength(2);
  });

  it("reads nothing but the jobs and the normalised title of a row, and keeps no control character", () => {
    const read = readRoleTalentSampleProfiles([
      {
        basic_profile: {
          normalized_title: {
            confident: true,
            matched_title: " Rep\u0000  Two ",
          },
        },
        experience: {
          employment_details: {
            current: [
              {
                crustdata_company_id: 7,
                function_category: "Sales",
                name: "A\u0007 B\n C",
                seniority_level: "Senior",
                start_date: "2024-13-01T00:00:00",
                title: "x".repeat(300),
              },
              "not a job",
              { crustdata_company_id: 1.5, end_date: "garbage", name: 12 },
            ],
            past: "not a list",
          },
        },
        fullName: "Dana Syntheticperson",
      },
    ]);
    expect(read.droppedRows).toBe(0);
    expect(read.profiles[0]?.normalizedTitle).toBe("Rep Two");
    expect(read.profiles[0]?.past).toEqual([]);
    expect(read.profiles[0]?.current[0]).toMatchObject({
      companyName: "A B C",
      crustCompanyId: "7",
      start: null,
    });
    expect([...(read.profiles[0]?.current[0]?.title ?? "")]).toHaveLength(200);
    expect(read.profiles[0]?.current[1]).toMatchObject({
      companyName: null,
      crustCompanyId: null,
      end: null,
    });
    expect(read.profiles[0]?.current).toHaveLength(2);
  });

  it("keeps at most twenty jobs of each list", () => {
    const jobs = Array.from({ length: 30 }, (_, index) => ({
      crustdata_company_id: index + 1,
      name: `Company ${index}`,
    }));
    const read = readRoleTalentSampleProfiles([
      { experience: { employment_details: { current: jobs, past: jobs } } },
    ]);
    expect(read.profiles[0]?.current).toHaveLength(20);
    expect(read.profiles[0]?.past).toHaveLength(20);
  });

  it("drops every key a row carries that the study did not ask for, so no value of one is in the outcome", async () => {
    const answer = await adapter(
      vi.fn(async () => json(syntheticRoleTalentSampleCanary())),
    ).sample(request, context());
    expect(answer.outcome).toBe("accepted");
    const serialized = JSON.stringify(answer);
    for (const value of Object.values(roleTalentSampleCanary)) {
      expect(serialized).not.toContain(value);
    }
    expect(findPersonalDataMatches(serialized)).toEqual([]);
    expect(Object.keys(answer).sort()).toEqual([
      "creditsUsedMilli",
      "droppedRows",
      "outcome",
      "poolEstimate",
      "profiles",
    ]);
    if (answer.outcome !== "accepted") return;
    expect(Object.keys(answer.profiles[0] ?? {}).sort()).toEqual([
      "current",
      "normalizedTitle",
      "past",
    ]);
  });
});

describe("a call that does not answer a sample", () => {
  it("settles a malformed envelope as failed and charged, at the credits reported or unknown", async () => {
    expect(
      await adapter(
        vi.fn(async () =>
          json(syntheticRoleTalentSampleMalformed(), {
            "x-credits-used": "0.050",
          }),
        ),
      ).sample(request, context()),
    ).toEqual({
      creditsUsedMilli: 50,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
    expect(
      await adapter(
        vi.fn(async () => json(syntheticRoleTalentSampleMalformed())),
      ).sample(request, context()),
    ).toEqual({
      creditsUsedMilli: null,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
  });

  it("settles more rows than asked for as failed and charged", async () => {
    expect(
      await adapter(
        vi.fn(async () => json(syntheticRoleTalentSampleFull())),
      ).sample({ ...request, limit: 3 }, context()),
    ).toMatchObject({
      creditsUsedMilli: null,
      errorCode: "provider_response_over_cardinality",
      outcome: "failed",
    });
  });

  it("refuses a 429 with its retry-after and charges nothing", async () => {
    const answer = await adapter(
      vi.fn(async () =>
        json({ error: "synthetic" }, { "x-ratelimit-reset": "12" }, 429),
      ),
    ).sample(request, context());
    expect(answer).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "refused",
    });
    if (answer.outcome !== "refused") throw new Error("expected refused");
    expect(answer.retryAfterMs).toBeGreaterThanOrEqual(12_000);
  });

  it("fails an error status at no cost unless the provider reported one, and names the account-level codes", async () => {
    const cases: readonly [number, string, Record<string, string>, number][] = [
      [402, "provider_credits_exhausted", {}, 0],
      [403, "provider_not_entitled", {}, 0],
      [401, "provider_authentication_failed", {}, 0],
      [400, "provider_invalid_request", {}, 0],
      [503, "provider_unavailable", {}, 0],
      [503, "provider_unavailable", { "x-credits-used": "0.030" }, 30],
    ];
    for (const [status, errorCode, headers, credits] of cases) {
      expect(
        await adapter(
          vi.fn(async () => json({ error: "synthetic" }, headers, status)),
        ).sample(request, context()),
      ).toEqual({ creditsUsedMilli: credits, errorCode, outcome: "failed" });
    }
  });

  it("settles a call that timed out as ambiguous", async () => {
    const answer = await adapter(
      vi.fn(
        () =>
          new Promise<Response>((_resolve, reject) => {
            setTimeout(() => reject(new Error("socket closed")), 5);
          }),
      ),
    ).sample(request, context());
    expect(answer).toMatchObject({
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("does not send a call whose deadline has passed", async () => {
    const fetchApi = vi.fn();
    expect(
      await adapter(fetchApi).sample(request, {
        correlationId: "late",
        deadline: new Date(Date.now() - 1_000),
      }),
    ).toEqual({ errorCode: "provider_timeout", outcome: "not_sent" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
