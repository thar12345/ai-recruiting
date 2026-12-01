import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { normalizeSourcingSearchRow } from "@provena/application";

import { crustPersonEnrichFieldsV1 } from "../../src/crust/person-enrich.ts";
import {
  createCrustPersonProfileRefresh,
  unavailableCrustPersonProfileRefresh,
} from "../../src/crust/person-profile-refresh.ts";
import {
  profileRefreshPrivateSentinels,
  syntheticPersonProfileRefreshChanged,
  syntheticPersonProfileRefreshMoved,
  syntheticPersonProfileRefreshNotFound,
  syntheticPersonProfileRefreshRedacted,
  syntheticPersonProfileRefreshUnchanged,
  syntheticProfileRefreshUrl,
} from "../fixtures/crust/person-profile-refresh.ts";

const context = () =>
  Object.freeze({
    correlationId: "person-profile-refresh-test",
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
  createCrustPersonProfileRefresh({
    apiKey: "synthetic-key",
    fetchApi: fetchApi as typeof fetch,
    random: () => 0,
  });

describe("the unavailable refresh", () => {
  it("fails closed for a blank or absent key, and refuses without a call", async () => {
    for (const apiKey of [null, "", "  "]) {
      expect(
        createCrustPersonProfileRefresh({
          apiKey,
          fetchApi: vi.fn() as unknown as typeof fetch,
        }),
      ).toBe(unavailableCrustPersonProfileRefresh);
    }
    expect(
      await unavailableCrustPersonProfileRefresh.refresh(
        syntheticProfileRefreshUrl,
        context(),
      ),
    ).toEqual({
      errorCode: "provider_not_configured",
      outcome: "refused",
      retryAfterMs: null,
    });
    expect(Object.isFrozen(unavailableCrustPersonProfileRefresh)).toBe(true);
  });
});

describe("a refresh by LinkedIn URL", () => {
  it("sends one canonical URL and the reviewed profile fields to the person enrich", async () => {
    const fetchApi = vi.fn(async () =>
      json(syntheticPersonProfileRefreshNotFound(), {
        "x-credits-used": "0.000",
      }),
    );
    await adapter(fetchApi).refresh(
      "https://linkedin.com/in/provena-synthetic-refresh/",
      context(),
    );
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0] as unknown as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(url).toBe("https://api.crustdata.com/person/enrich");
    expect(init.method).toBe("POST");
    expect(init.headers["x-api-version"]).toBe("2025-11-01");
    expect(init.headers.Authorization).toBe("Bearer synthetic-key");
    expect(JSON.parse(init.body as string)).toEqual({
      fields: crustPersonEnrichFieldsV1.profile,
      professional_network_profile_urls: [syntheticProfileRefreshUrl],
    });
  });

  it("answers a changed profile with the person's object and the credits Crustdata reported", async () => {
    const answer = await adapter(
      vi.fn(async () =>
        json(syntheticPersonProfileRefreshChanged(), {
          "x-credits-used": "1.000",
        }),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(answer.outcome).toBe("matched");
    if (answer.outcome !== "matched") throw new Error("expected matched");
    expect(answer.creditsUsedMilli).toBe(1000);
    const normalized = await normalizeSourcingSearchRow(answer.personData, 1);
    expect(normalized.accepted).toBe(true);
    if (!normalized.accepted) throw new Error("expected accepted");
    expect(normalized.row.currentTitle).toBe("Staff Engineer");
    expect(normalized.row.linkedinUrl).toBe(syntheticProfileRefreshUrl);
    expect(normalized.row.providerPersonId).toBe("crust-synthetic-refresh-1");
  });

  it("answers an unchanged profile and a moved one with the same shape", async () => {
    const unchanged = await adapter(
      vi.fn(async () =>
        json(syntheticPersonProfileRefreshUnchanged(), {
          "x-credits-used": "1.000",
        }),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    const moved = await adapter(
      vi.fn(async () =>
        json(syntheticPersonProfileRefreshMoved(), {
          "x-credits-used": "1.000",
        }),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(unchanged.outcome).toBe("matched");
    expect(moved.outcome).toBe("matched");
    if (unchanged.outcome !== "matched" || moved.outcome !== "matched") {
      throw new Error("expected matched");
    }
    const before = await normalizeSourcingSearchRow(unchanged.personData, 1);
    const after = await normalizeSourcingSearchRow(moved.personData, 1);
    if (!before.accepted || !after.accepted) throw new Error("expected both");
    expect(before.row.contentChecksum).not.toBe(after.row.contentChecksum);
    expect(after.row.currentCompanyName).toBe("Target Works");
    const profile = after.row.profileJson as unknown as Readonly<{
      currentEmployment: readonly { startDate: unknown }[];
      pastEmployment: readonly { endDate: unknown }[];
    }>;
    expect(profile.currentEmployment[0]?.startDate).toEqual({
      precision: "month",
      value: "2026-08",
    });
    expect(profile.pastEmployment[0]?.endDate).toEqual({
      precision: "month",
      value: "2026-07",
    });
  });

  it("answers a person Crustdata does not return and one it redacted", async () => {
    expect(
      await adapter(
        vi.fn(async () =>
          json(syntheticPersonProfileRefreshNotFound(), {
            "x-credits-used": "0.000",
          }),
        ),
      ).refresh(syntheticProfileRefreshUrl, context()),
    ).toEqual({ creditsUsedMilli: 0, outcome: "not_found" });
    expect(
      await adapter(
        vi.fn(async () => json(syntheticPersonProfileRefreshRedacted())),
      ).refresh(syntheticProfileRefreshUrl, context()),
    ).toEqual({ creditsUsedMilli: null, outcome: "redacted" });
  });

  it("refuses without a charge on the errors that say the request was not served", async () => {
    const cases: readonly [
      number,
      string,
      Record<string, string>,
      number | null,
    ][] = [
      [429, "provider_rate_limited", { "x-ratelimit-reset": "12" }, 12_000],
      [401, "provider_authentication_failed", {}, null],
      [402, "provider_credits_exhausted", {}, null],
      [403, "provider_not_entitled", {}, null],
      [400, "provider_invalid_request", {}, null],
      [503, "provider_unavailable", {}, null],
    ];
    for (const [status, errorCode, headers, retryAfterMs] of cases) {
      const answer = await adapter(
        vi.fn(async () => json({ error: "synthetic" }, headers, status)),
      ).refresh(syntheticProfileRefreshUrl, context());
      expect(answer).toMatchObject({ errorCode, outcome: "refused" });
      if (answer.outcome !== "refused") throw new Error("expected refused");
      if (retryAfterMs !== null)
        expect(answer.retryAfterMs).toBeGreaterThanOrEqual(retryAfterMs);
    }
  });

  it("refuses a URL it cannot ask for without sending anything", async () => {
    const fetchApi = vi.fn();
    expect(
      await adapter(fetchApi).refresh("https://example.test/in/x", context()),
    ).toMatchObject({
      errorCode: "provider_invalid_request",
      outcome: "refused",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("fails an error that reported a charge, with the credits", async () => {
    const answer = await adapter(
      vi.fn(async () =>
        json({ error: "synthetic" }, { "x-credits-used": "1.000" }, 503),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(answer).toEqual({
      creditsUsedMilli: 1000,
      errorCode: "provider_unavailable",
      outcome: "failed",
    });
  });

  it("fails an answer it cannot read, or that names more than one person, as charged", async () => {
    const malformed = await adapter(
      vi.fn(async () =>
        json({ not: "an array" }, { "x-credits-used": "1.000" }),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(malformed).toEqual({
      creditsUsedMilli: 1000,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
    const noCredits = await adapter(
      vi.fn(async () => json({ not: "an array" })),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(noCredits).toEqual({
      creditsUsedMilli: null,
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
    const many = await adapter(
      vi.fn(async () =>
        json(
          [
            {
              match_status: "matched",
              matched_on: syntheticProfileRefreshUrl,
              matches: [
                { confidence_score: 1, person_data: {} },
                { confidence_score: 1, person_data: {} },
              ],
            },
          ],
          { "x-credits-used": "2.000" },
        ),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(many).toEqual({
      creditsUsedMilli: 2000,
      errorCode: "provider_identity_ambiguous",
      outcome: "failed",
    });
    const low = await adapter(
      vi.fn(async () =>
        json([
          {
            match_status: "matched",
            matched_on: syntheticProfileRefreshUrl,
            matches: [{ confidence_score: 0.4, person_data: {} }],
          },
        ]),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(low).toMatchObject({
      errorCode: "provider_identity_ambiguous",
      outcome: "failed",
    });
  });

  it("answers a call that threw or timed out as ambiguous", async () => {
    const thrown = await adapter(
      vi.fn(async () => {
        throw new Error("socket closed");
      }),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(thrown).toEqual({
      creditsUsedMilli: null,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
    const slow = await adapter(
      vi.fn(
        (_url: unknown, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          }),
      ),
    ).refresh(syntheticProfileRefreshUrl, {
      correlationId: "slow",
      deadline: new Date(Date.now() + 5),
    });
    expect(slow).toMatchObject({
      errorCode: "provider_timeout",
      outcome: "ambiguous",
    });
  });

  it("reads the credits from the header and passes the retry-after through", async () => {
    const answer = await adapter(
      vi.fn(async () =>
        json({}, { "x-ratelimit-reset": "30", "x-credits-used": "0.000" }, 429),
      ),
    ).refresh(syntheticProfileRefreshUrl, context());
    expect(answer).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "refused",
    });
    if (answer.outcome !== "refused") throw new Error("expected refused");
    expect(answer.retryAfterMs).toBeGreaterThanOrEqual(30_000);
  });

  it("carries the person's object only on a match, and nothing private in any other outcome", async () => {
    const outcomes = [
      await adapter(
        vi.fn(async () => json(syntheticPersonProfileRefreshNotFound())),
      ).refresh(syntheticProfileRefreshUrl, context()),
      await adapter(
        vi.fn(async () =>
          json({ error: profileRefreshPrivateSentinels[0] }, {}, 503),
        ),
      ).refresh(syntheticProfileRefreshUrl, context()),
      await adapter(
        vi.fn(async () => {
          throw new Error(profileRefreshPrivateSentinels.join(" "));
        }),
      ).refresh(syntheticProfileRefreshUrl, context()),
    ];
    for (const outcome of outcomes) {
      const text = JSON.stringify(outcome);
      for (const sentinel of profileRefreshPrivateSentinels) {
        expect(text).not.toContain(sentinel);
      }
      expect(Object.isFrozen(outcome)).toBe(true);
    }
  });
});
