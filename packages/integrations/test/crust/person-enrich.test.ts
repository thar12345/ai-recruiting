import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableSourcingPersonEnrich } from "@provena/application";

import {
  createCrustPersonEnrich,
  crustPersonEnrichFieldsV1,
  crustPersonEnrichUrl,
  parseCrustPersonEnrichRequest,
  parseCrustPersonEnrichResponse,
} from "../../src/crust/person-enrich.ts";

const profileUrl = "https://www.linkedin.com/in/synthetic-candidate";

const context = () =>
  Object.freeze({
    correlationId: "person-enrich-test",
    deadline: new Date(Date.now() + 10_000),
  });

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      "x-credits-used": "1",
      "x-request-id": "synthetic-request-1",
      "x-ratelimit-remaining": "14",
      ...init.headers,
    },
    status: init.status ?? 200,
  });
}

function matched(overrides: Record<string, unknown> = {}) {
  return [
    {
      matched_on: profileUrl,
      match_type: "professional_network_profile_url",
      match_status: "matched",
      matches: [
        {
          confidence_score: 1,
          person_data: {
            crustdata_person_id: 4242,
            basic_profile: { name: "Synthetic Candidate" },
          },
        },
      ],
      ...overrides,
    },
  ];
}

describe("Crust Person Enrich request", () => {
  it("builds exactly one canonical URL and the reviewed phase projection", () => {
    const profile = parseCrustPersonEnrichRequest({
      phase: "profile",
      profileUrl: "https://linkedin.com/in/synthetic-candidate/",
    });
    expect(profile).toEqual({
      ok: true,
      value: {
        body: {
          fields: crustPersonEnrichFieldsV1.profile,
          professional_network_profile_urls: [profileUrl],
        },
        profileUrl,
      },
    });
    const devPlatform = parseCrustPersonEnrichRequest({
      phase: "dev_platform",
      profileUrl,
    });
    expect(devPlatform.ok && devPlatform.value.body.fields).toEqual(
      crustPersonEnrichFieldsV1.dev_platform,
    );
  });

  it("never requests contact, social posts or identifying GitHub fields", () => {
    const all = [
      ...crustPersonEnrichFieldsV1.profile,
      ...crustPersonEnrichFieldsV1.dev_platform,
    ];
    expect(all.some((field) => /contact|social_posts/u.test(field))).toBe(
      false,
    );
    expect(crustPersonEnrichFieldsV1.profile).not.toContain(
      "dev_platform_profiles",
    );
    expect(
      crustPersonEnrichFieldsV1.dev_platform.some((field) =>
        /\.(email|name|bio|login|profile_url|website_url|full_name|owner|homepage|declared_handles|org_memberships|location|company_text)$/u.test(
          field,
        ),
      ),
    ).toBe(false);
    expect(
      crustPersonEnrichFieldsV1.dev_platform.every(
        (field) =>
          field === "crustdata_person_id" ||
          field.startsWith("dev_platform_profiles."),
      ),
    ).toBe(true);
  });

  it.each([
    { phase: "profile" },
    { phase: "contact", profileUrl },
    { phase: "profile", profileUrl: "https://example.com/in/x" },
    { phase: "profile", profileUrl, fields: ["contact"] },
    null,
  ])("refuses an unreviewed request %#", (input) => {
    expect(parseCrustPersonEnrichRequest(input)).toEqual({
      ok: false,
      errorCode: "provider_invalid_request",
    });
  });
});

describe("Crust Person Enrich response", () => {
  it("accepts one exact confident match", () => {
    const parsed = parseCrustPersonEnrichResponse(matched(), profileUrl);
    expect(parsed).toEqual({
      ok: true,
      value: {
        matchStatus: "matched",
        personData: {
          crustdata_person_id: 4242,
          basic_profile: { name: "Synthetic Candidate" },
        },
      },
    });
  });

  it.each(["not_found", "redacted"] as const)(
    "keeps %s terminal and content-free",
    (status) => {
      expect(
        parseCrustPersonEnrichResponse(
          matched({ match_status: status, matches: [] }),
          profileUrl,
        ),
      ).toEqual({ ok: true, value: { matchStatus: status, personData: null } });
      expect(
        parseCrustPersonEnrichResponse(
          matched({ match_status: status }),
          profileUrl,
        ),
      ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    },
  );

  it("reads an empty match list without a status as not found", () => {
    expect(
      parseCrustPersonEnrichResponse(
        [{ matched_on: profileUrl, matches: [] }],
        profileUrl,
      ),
    ).toEqual({
      ok: true,
      value: { matchStatus: "not_found", personData: null },
    });
  });

  it("refuses several or uncertain matches as an ambiguous identity", () => {
    const match = matched()[0]!.matches[0];
    expect(
      parseCrustPersonEnrichResponse(
        matched({ matches: [match, match] }),
        profileUrl,
      ),
    ).toEqual({ ok: false, errorCode: "provider_identity_ambiguous" });
    expect(
      parseCrustPersonEnrichResponse(
        matched({
          matches: [{ confidence_score: 0.8, person_data: { x: 1 } }],
        }),
        profileUrl,
      ),
    ).toEqual({ ok: false, errorCode: "provider_identity_ambiguous" });
  });

  it("refuses another URL, extra entries and unknown statuses", () => {
    expect(
      parseCrustPersonEnrichResponse(
        matched({ matched_on: "https://www.linkedin.com/in/someone-else" }),
        profileUrl,
      ),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(
      parseCrustPersonEnrichResponse([...matched(), ...matched()], profileUrl),
    ).toEqual({ ok: false, errorCode: "provider_response_over_cardinality" });
    expect(
      parseCrustPersonEnrichResponse(
        matched({ match_status: "partial" }),
        profileUrl,
      ),
    ).toEqual({ ok: false, errorCode: "provider_response_malformed" });
    expect(parseCrustPersonEnrichResponse({}, profileUrl)).toEqual({
      ok: false,
      errorCode: "provider_response_malformed",
    });
  });
});

describe("Crust Person Enrich adapter", () => {
  it("fails closed without a key", () => {
    expect(createCrustPersonEnrich({ apiKey: " ", fetchApi: vi.fn() })).toBe(
      unavailableSourcingPersonEnrich,
    );
  });

  it("sends one fixed-origin request and returns the matched person with usage", async () => {
    const fetchApi = vi.fn<typeof fetch>(async () => json(matched()));
    const port = createCrustPersonEnrich({
      apiKey: "synthetic-key",
      fetchApi,
      random: () => 0,
    });
    const outcome = await port.enrich(
      { phase: "profile", profileUrl },
      context(),
    );
    expect(fetchApi).toHaveBeenCalledOnce();
    const [url, init] = fetchApi.mock.calls[0]!;
    expect(url).toBe(crustPersonEnrichUrl);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      fields: [...crustPersonEnrichFieldsV1.profile],
      professional_network_profile_urls: [profileUrl],
    });
    expect(init?.headers).toMatchObject({ "x-api-version": "2025-11-01" });
    expect(outcome).toMatchObject({
      outcome: "accepted",
      dispatched: true,
      metadata: { creditsUsedMilli: 1000, rateRemaining: 14 },
      value: {
        matchStatus: "matched",
        personData: { crustdata_person_id: 4242 },
      },
    });
    if (outcome.outcome === "accepted")
      expect(outcome.value.responseChecksum).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("never dispatches an unreviewed request", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const port = createCrustPersonEnrich({ apiKey: "synthetic-key", fetchApi });
    await expect(
      port.enrich({ phase: "profile", profileUrl: "not-a-url" }, context()),
    ).resolves.toMatchObject({
      outcome: "failed",
      dispatched: false,
      errorCode: "provider_invalid_request",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("maps provider refusals to closed dispatched failures", async () => {
    for (const [status, errorCode] of [
      [401, "provider_authentication_failed"],
      [402, "provider_credits_exhausted"],
      [403, "provider_not_entitled"],
      [429, "provider_rate_limited"],
      [503, "provider_unavailable"],
    ] as const) {
      const port = createCrustPersonEnrich({
        apiKey: "synthetic-key",
        fetchApi: async () => json({ error: "prose" }, { status }),
      });
      await expect(
        port.enrich({ phase: "profile", profileUrl }, context()),
      ).resolves.toMatchObject({
        outcome: "failed",
        dispatched: true,
        errorCode,
      });
    }
  });

  it("reports a thrown transport and an elapsed deadline as ambiguous", async () => {
    const thrown = createCrustPersonEnrich({
      apiKey: "synthetic-key",
      fetchApi: async () => {
        throw new TypeError("network");
      },
    });
    await expect(
      thrown.enrich({ phase: "profile", profileUrl }, context()),
    ).resolves.toMatchObject({
      outcome: "ambiguous",
      dispatched: true,
      errorCode: "provider_unavailable",
    });
    const expired = createCrustPersonEnrich({
      apiKey: "synthetic-key",
      fetchApi: vi.fn(),
    });
    await expect(
      expired.enrich(
        { phase: "profile", profileUrl },
        { correlationId: "x", deadline: new Date(Date.now() - 1) },
      ),
    ).resolves.toMatchObject({
      outcome: "failed",
      dispatched: false,
      errorCode: "provider_timeout",
    });
  });

  it("refuses a non-JSON success and an oversized body", async () => {
    const text = createCrustPersonEnrich({
      apiKey: "synthetic-key",
      fetchApi: async () =>
        new Response("<html>", { headers: { "content-type": "text/html" } }),
    });
    await expect(
      text.enrich({ phase: "profile", profileUrl }, context()),
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
    });
    const huge = createCrustPersonEnrich({
      apiKey: "synthetic-key",
      fetchApi: async () =>
        new Response(`"${"x".repeat(4 * 1024 * 1024 + 8)}"`, {
          headers: { "content-type": "application/json" },
        }),
    });
    await expect(
      huge.enrich({ phase: "profile", profileUrl }, context()),
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_oversized",
    });
  });
});
