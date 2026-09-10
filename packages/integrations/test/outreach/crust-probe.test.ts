import { afterEach, describe, expect, it, vi } from "vitest";
import { createCrustContactProbe } from "../../src/outreach/crust/index.ts";
import { summarizeCrustProbeResponse } from "../../src/outreach/crust/probe-contract.ts";
import { parseContactEnrichmentResponse } from "../../src/outreach/crust/response.ts";
import observedFixture from "../fixtures/crust/observed/2026-09-10-contact-enrich.json" with { type: "json" };

const profileUrl = "https://linkedin.com/in/private-profile-canary";
const email = "private-email-canary@example.test";
const rawStatus = "private-status-canary";
const headers = new Headers({
  "x-credits-used": "2",
  "x-request-id": email,
  "x-private-canary": email,
});
const match = (status: unknown = "deliverable", confidence = 1) => ({
  confidence_score: confidence,
  person_data: {
    private_name: email,
    [email]: email,
    contact: {
      personal_emails: [{ email, status }],
      business_emails: [{ email }],
      phone_numbers: [email],
    },
  },
});
const envelope = (matches = [match()], matchedOn = profileUrl) => [
  {
    matched_on: matchedOn,
    match_type: "professional_network_profile_url",
    matches,
  },
];
const summarize = (body: unknown) =>
  summarizeCrustProbeResponse({ body, profileUrl, headers });

afterEach(() => vi.useRealTimers());

describe("manual probe safe projection", () => {
  it("keeps the checked observation closed, synthetic and adapter-readable", () => {
    expect(observedFixture).toEqual({
      schemaVersion: 1,
      kind: "sanitized_projection",
      request: {
        profileUrl: "https://www.linkedin.com/in/provena-synthetic-probe",
      },
      responseMetadata: {
        headerNames: [
          "x-credits-used",
          "x-request-id",
          "x-ratelimit-limit",
          "x-ratelimit-remaining",
          "x-ratelimit-reset",
        ],
      },
      response: [
        {
          matched_on: "https://www.linkedin.com/in/provena-synthetic-probe",
          match_type: "professional_network_profile_url",
          match_status: "matched",
          matches: [
            {
              confidence_score: 1,
              person_data: {
                contact: {
                  personal_emails: [
                    {
                      email: "probe-0-0@example.test",
                      status: "deliverable",
                    },
                  ],
                },
              },
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(observedFixture)).not.toMatch(
      /authorization|bearer|phone|business_emails/i,
    );
    expect(observedFixture.responseMetadata.headerNames).toEqual([
      "x-credits-used",
      "x-request-id",
      "x-ratelimit-limit",
      "x-ratelimit-remaining",
      "x-ratelimit-reset",
    ]);
    expect(
      parseContactEnrichmentResponse(
        observedFixture.response,
        observedFixture.request.profileUrl,
      ),
    ).toMatchObject({
      identityMatch: "matched",
      discardedBusinessCount: 0,
      personalObservations: [
        {
          emailAddress: "probe-0-0@example.test",
          providerStatus: "deliverable",
        },
      ],
    });
  });

  it("exports only fixed known paths and status tokens, with replacement fixture values", () => {
    const result = summarize(envelope());
    expect(result).toMatchObject({
      validatedEnvelope: true,
      requestAssociation: "equivalent",
      matchedOnExactlyAsRequested: true,
      matchesCount: 1,
      confidenceValues: [1],
      personalCount: 1,
      statusFieldOnEveryAddress: true,
      knownStatusValues: ["deliverable"],
      unrecognizedStatusCount: 0,
      businessArrayPresent: true,
      headerNames: ["x-credits-used", "x-request-id"],
    });
    for (const canary of [
      profileUrl,
      email,
      "private_name",
      "phone_numbers",
      "x-private-canary",
    ])
      expect(JSON.stringify(result)).not.toContain(canary);
    const fixture = result.fixture;
    expect(fixture?.kind).toBe("sanitized_projection");
    expect(
      parseContactEnrichmentResponse(
        fixture?.response,
        fixture?.request.profileUrl ?? "",
      ),
    ).toMatchObject({
      identityMatch: "matched",
      discardedBusinessCount: 1,
      personalObservations: [
        {
          emailAddress: "probe-0-0@example.test",
          providerStatus: "deliverable",
        },
      ],
    });
  });

  it.each([rawStatus, { [email]: email }, null, 42])(
    "redacts an unrecognized status without pretending it was verified: %j",
    (status) => {
      const result = summarize(envelope([match(status)]));
      expect(result.knownStatusValues).toEqual([]);
      expect(result.unrecognizedStatusCount).toBe(1);
      expect(result.statusFieldOnEveryAddress).toBe(true);
      expect(JSON.stringify(result)).not.toContain(rawStatus);
      expect(JSON.stringify(result)).not.toContain(email);
      expect(
        result.fixture?.response[0]?.matches[0]?.person_data.contact
          .personal_emails[0]?.status,
      ).toBe("probe_redacted_unrecognized");
    },
  );

  it("retains missing status as missing and distinguishes zero addresses", () => {
    const missing = match();
    Reflect.deleteProperty(
      missing.person_data.contact.personal_emails[0] ?? {},
      "status",
    );
    const result = summarize(envelope([missing]));
    expect(result.statusFieldOnEveryAddress).toBe(false);
    expect(result.unrecognizedStatusCount).toBe(1);
    expect(
      Object.hasOwn(
        result.fixture?.response[0]?.matches[0]?.person_data.contact
          .personal_emails[0] ?? {},
        "status",
      ),
    ).toBe(false);
    const empty = summarize(envelope([]));
    expect(empty).toMatchObject({
      validatedEnvelope: true,
      matchesCount: 0,
      personalCount: 0,
      statusFieldOnEveryAddress: null,
    });
  });

  it("preserves uncertain plural match cardinality without selecting a person", () => {
    const result = summarize(
      envelope([match("deliverable", 0.8), match("catch_all", 1)]),
    );
    expect(result).toMatchObject({
      matchesCount: 2,
      confidenceValues: [0.8, 1],
      knownStatusValues: ["deliverable", "catch_all"],
    });
    expect(
      parseContactEnrichmentResponse(
        result.fixture?.response,
        result.fixture?.request.profileUrl ?? "",
      ),
    ).toMatchObject({ identityMatch: "uncertain", personalObservations: [] });
  });

  it("reports canonical association separately from exact returned URL spelling", () => {
    expect(
      summarize(
        envelope(
          [match()],
          "https://www.linkedin.com/in/private-profile-canary/",
        ),
      ),
    ).toMatchObject({
      requestAssociation: "equivalent",
      matchedOnExactlyAsRequested: false,
    });
  });

  it.each([
    envelope([match()], "https://linkedin.com/in/another-private-canary"),
    { error: email },
    envelope([match("deliverable", 2)]),
    [...envelope(), ...envelope()],
  ])("keeps invalid or misassociated output content-free", (body) => {
    const result = summarize(body);
    expect(result).toMatchObject({
      validatedEnvelope: false,
      fixture: null,
      matchesCount: null,
      validatedPaths: [],
      requestAssociation: "unverified",
    });
    expect(JSON.stringify(result)).not.toContain(email);
  });
});

describe("probe uses the original bounded contact transport", () => {
  it("returns safe metadata and no original contacts after exactly one request", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify(envelope()), { headers }));
    const result = await createCrustContactProbe({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => 0,
    }).observe(
      { profileUrl },
      { correlationId: "synthetic", deadline: new Date(30_000) },
    );
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: "accepted",
      httpStatus: 200,
      creditsUsed: 2,
      requestIdPresent: true,
      dispatched: true,
    });
    expect(JSON.stringify(result)).not.toContain(email);
  });

  it("does not dispatch with missing configuration", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const result = await createCrustContactProbe({
      apiKey: null,
      fetchApi,
    }).observe(
      { profileUrl },
      { correlationId: "synthetic", deadline: new Date(30_000) },
    );
    expect(fetchApi).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      shape: null,
      dispatched: false,
    });
  });

  it("keeps a lost response ambiguous without retry or error text", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockRejectedValue(new Error(email));
    const result = await createCrustContactProbe({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => 0,
    }).observe(
      { profileUrl },
      { correlationId: "synthetic", deadline: new Date(30_000) },
    );
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      outcome: "ambiguous",
      dispatched: true,
      shape: null,
      httpStatus: null,
      creditsUsed: null,
    });
    expect(JSON.stringify(result)).not.toContain(email);
  });

  it("enforces the shared deadline and retains possible-spend metadata", async () => {
    vi.useFakeTimers();
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockImplementation(() => new Promise(() => {}));
    const pending = createCrustContactProbe({
      apiKey: "synthetic-key",
      fetchApi,
      now: () => 0,
    }).observe(
      { profileUrl },
      { correlationId: "synthetic", deadline: new Date(100) },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      dispatched: true,
      shape: null,
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(fetchApi.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});
