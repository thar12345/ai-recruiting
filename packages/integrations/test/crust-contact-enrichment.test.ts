import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContactEnrichmentOutcome } from "@provena/application";
import {
  createCrustContactEnrichment,
  type CrustContactEnrichmentTelemetry,
} from "../src/outreach/crust/index.ts";
import {
  syntheticCrustProfileUrl,
  syntheticCrustResponse,
} from "./fixtures/crust/contact-response.ts";

const request = { profileUrl: syntheticCrustProfileUrl };
const context = {
  correlationId: "synthetic-correlation",
  deadline: new Date(30_000),
};
const costHeaders = {
  "x-credits-used": "0.25",
  "x-request-id": "req_123.test:ok-1",
};

function setup(
  body: unknown = syntheticCrustResponse,
  status = 200,
  headers: Record<string, string> = costHeaders,
) {
  const events: CrustContactEnrichmentTelemetry[] = [];
  const fetchApi = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(JSON.stringify(body), { status, headers }),
    );
  const port = createCrustContactEnrichment({
    apiKey: "synthetic-secret",
    fetchApi,
    now: () => 0,
    random: () => 0,
    telemetry: (event) => events.push(event),
  });
  return { port, fetchApi, events };
}

function accepted(outcome: ContactEnrichmentOutcome) {
  expect(outcome.outcome).toBe("accepted");
  if (outcome.outcome !== "accepted")
    throw new Error("Expected accepted fixture");
  return outcome.value;
}

afterEach(() => vi.useRealTimers());

describe("Crust contact request and response contract", () => {
  it("sends one exact personal-only request with the fixed version and no automatic retry", async () => {
    const { port, fetchApi, events } = setup();
    const result = await port.enrich(request, context);
    expect(fetchApi).toHaveBeenCalledTimes(1);
    const [url, init] = fetchApi.mock.calls[0] ?? [];
    expect(url).toBe("https://api.crustdata.com/person/contact/enrich");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer synthetic-secret",
        "x-api-version": "2025-11-01",
        "Content-Type": "application/json",
      },
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      professional_network_profile_urls: [request.profileUrl],
      fields: ["contact.personal_emails"],
    });
    expect(accepted(result)).toEqual({
      identityMatch: "matched",
      discardedBusinessCount: 1,
      unrecognizedStatusCount: 0,
      personalObservations: [
        {
          emailAddress: "Synthetic+test@example.test",
          normalizedValue: "synthetic@example.test",
          providerStatus: "deliverable",
          verification: "verified",
        },
        {
          emailAddress: "second@example.test",
          normalizedValue: "second@example.test",
          providerStatus: "catch_all",
          verification: "risky",
        },
      ],
    });
    expect(result.metadata).toEqual({
      creditsUsed: 0.25,
      requestId: costHeaders["x-request-id"],
      retryAfterMs: null,
      rateRemaining: null,
    });
    for (const privateValue of [
      "business-private@example.test",
      "Synthetic private name",
      "+1 202 555 0199",
      "private-synthetic.example.test",
      "synthetic-secret",
      syntheticCrustProfileUrl,
    ]) {
      expect(JSON.stringify(result)).not.toContain(privateValue);
      expect(JSON.stringify(events)).not.toContain(privateValue);
    }
    expect(JSON.stringify(events)).not.toContain("Synthetic+test@example.test");
    expect(JSON.stringify(events)).not.toContain("second@example.test");
  });

  it.each([
    ["deliverable", "deliverable", "verified", 0],
    ["catch_all", "catch_all", "risky", 0],
    ["unknown", "unknown", "unverified", 0],
    ["invalid", "invalid", "invalid", 0],
    [undefined, "unrecognized", "unverified", 1],
    ["private-token@example.test", "unrecognized", "unverified", 1],
    [{ private: "unsafe" }, "unrecognized", "unverified", 1],
  ])(
    "normalizes status %j without retaining arbitrary provenance",
    async (status, providerStatus, verification, count) => {
      const body = [
        {
          matched_on: request.profileUrl,
          match_type: "professional_network_profile_url",
          matches: [
            {
              confidence_score: 1,
              person_data: {
                contact: {
                  personal_emails: [
                    { email: "synthetic@example.test", status },
                  ],
                },
              },
            },
          ],
        },
      ];
      const { port } = setup(body);
      expect(accepted(await port.enrich(request, context))).toMatchObject({
        personalObservations: [{ providerStatus, verification }],
        unrecognizedStatusCount: count,
      });
    },
  );

  it.each([undefined, "not_found", "redacted"])(
    "accepts a validated empty match with status %s",
    async (matchStatus) => {
      const { port } = setup([
        {
          matched_on: request.profileUrl,
          match_type: "professional_network_profile_url",
          matches: [],
          match_status: matchStatus,
        },
      ]);
      expect(accepted(await port.enrich(request, context))).toMatchObject({
        identityMatch: "none",
        personalObservations: [],
      });
    },
  );

  it.each([0.9, 0])(
    "treats confidence %s as uncertain and exposes no addresses",
    async (confidence) => {
      const body = structuredClone(syntheticCrustResponse);
      body[0]!.matches[0]!.confidence_score = confidence;
      const result = await setup(body).port.enrich(request, context);
      expect(accepted(result)).toMatchObject({
        identityMatch: "uncertain",
        personalObservations: [],
        discardedBusinessCount: 0,
      });
      expect(JSON.stringify(result)).not.toContain("@example.test");
    },
  );

  it("treats multiple matches as uncertain and business-only as a count", async () => {
    const body = structuredClone(syntheticCrustResponse);
    body[0]!.matches.push(structuredClone(body[0]!.matches[0]!));
    expect(
      accepted(await setup(body).port.enrich(request, context)).identityMatch,
    ).toBe("uncertain");
    const workOnly = structuredClone(syntheticCrustResponse);
    workOnly[0]!.matches[0]!.person_data.contact.personal_emails = [];
    expect(
      accepted(await setup(workOnly).port.enrich(request, context)),
    ).toMatchObject({
      identityMatch: "matched",
      personalObservations: [],
      discardedBusinessCount: 1,
    });
  });

  it("allows normalized-equivalent profile association without accepting another person", async () => {
    const body = structuredClone(syntheticCrustResponse);
    body[0]!.matched_on =
      "https://linkedin.com/in/synthetic-ce-person/?trk=synthetic";
    expect(
      accepted(await setup(body).port.enrich(request, context)).identityMatch,
    ).toBe("matched");
    body[0]!.matched_on = "https://linkedin.com/in/unrelated-person";
    expect(await setup(body).port.enrich(request, context)).toMatchObject({
      outcome: "failed",
      errorCode: "provider_response_malformed",
    });
  });

  it.each([
    [],
    {},
    [syntheticCrustResponse[0], syntheticCrustResponse[0]],
    [{ ...syntheticCrustResponse[0], match_type: "name" }],
    [{ ...syntheticCrustResponse[0], match_status: "not_found" }],
    [{ ...syntheticCrustResponse[0], match_status: "new_status" }],
    [{ ...syntheticCrustResponse[0], matches: [{ confidence_score: 1 }] }],
    [
      {
        ...syntheticCrustResponse[0],
        matches: [
          {
            confidence_score: 1.1,
            person_data: { contact: { personal_emails: [] } },
          },
        ],
      },
    ],
    [
      {
        ...syntheticCrustResponse[0],
        matches: [
          {
            confidence_score: 1,
            person_data: { contact: { personal_emails: "invalid-shape" } },
          },
        ],
      },
    ],
    [
      {
        ...syntheticCrustResponse[0],
        matches: [
          {
            confidence_score: 1,
            person_data: {
              contact: { personal_emails: [{ email: "invalid" }] },
            },
          },
        ],
      },
    ],
    [
      {
        ...syntheticCrustResponse[0],
        matches: [
          {
            confidence_score: 1,
            person_data: {
              contact: {
                personal_emails: Array.from({ length: 51 }, () => ({
                  email: "synthetic@example.test",
                })),
              },
            },
          },
        ],
      },
    ],
  ])(
    "rejects malformed envelopes while retaining paid metadata %#",
    async (body) => {
      const { port, fetchApi } = setup(body);
      expect(await port.enrich(request, context)).toMatchObject({
        outcome: "failed",
        errorCode: "provider_response_malformed",
        metadata: { creditsUsed: 0.25 },
      });
      expect(fetchApi).toHaveBeenCalledTimes(1);
    },
  );
});

describe("failure, rate and cost evidence", () => {
  it.each([
    [400, "provider_invalid_request"],
    [401, "provider_authentication_failed"],
    [402, "provider_credits_exhausted"],
    [403, "provider_not_entitled"],
    [429, "provider_rate_limited"],
    [500, "provider_unavailable"],
    [503, "provider_unavailable"],
  ])(
    "keeps HTTP %s a controlled failure, never a LinkedIn-only miss",
    async (status, errorCode) => {
      const { port, fetchApi, events } = setup(
        {
          error: { type: "permission_error", message: "private@example.test" },
        },
        status,
      );
      const result = await port.enrich(request, context);
      expect(result).toMatchObject({
        outcome: "failed",
        errorCode,
        dispatched: true,
        metadata: { creditsUsed: 0.25, requestId: costHeaders["x-request-id"] },
      });
      expect(fetchApi).toHaveBeenCalledTimes(1);
      expect(JSON.stringify([result, events])).not.toContain(
        "private@example.test",
      );
    },
  );
  it("uses the documented credit type, never message substring guessing", async () => {
    expect(
      await setup(
        { error: { type: "insufficient_credits", message: "private" } },
        403,
      ).port.enrich(request, context),
    ).toMatchObject({ errorCode: "provider_credits_exhausted" });
    expect(
      await setup(
        { error: { message: "insufficient credits" } },
        403,
      ).port.enrich(request, context),
    ).toMatchObject({ errorCode: "provider_not_entitled" });
    expect(
      accepted(await setup(null, 404).port.enrich(request, context))
        .identityMatch,
    ).toBe("none");
  });
  it("converts reset seconds once to a duration and adds bounded jitter", async () => {
    const { fetchApi } = setup({}, 429, {
      "x-ratelimit-reset": "1.25",
      "x-ratelimit-remaining": "0",
      "x-credits-used": "0",
    });
    const port = createCrustContactEnrichment({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
      random: () => 0.5,
    });
    expect((await port.enrich(request, context)).metadata).toEqual({
      creditsUsed: 0,
      requestId: null,
      rateRemaining: 0,
      retryAfterMs: 1375,
    });
  });
  it.each(["", "NaN", "Infinity", "-1", "invalid", "9007199254740992"])(
    "drops unsafe numeric headers %j",
    async (raw) => {
      const result = await setup({}, 429, {
        "x-credits-used": raw,
        "x-ratelimit-reset": raw,
        "x-ratelimit-remaining": raw,
        "x-request-id": "private@example.test",
      }).port.enrich(request, context);
      expect(result.metadata).toEqual({
        creditsUsed: null,
        requestId: null,
        retryAfterMs: null,
        rateRemaining: null,
      });
    },
  );
  it("does not interpret a reset epoch or fractional remaining count as valid", async () => {
    expect(
      (
        await setup({}, 429, {
          "x-ratelimit-reset": "1788739200",
          "x-ratelimit-remaining": "0.5",
          "x-request-id": "a".repeat(201),
        }).port.enrich(request, context)
      ).metadata,
    ).toEqual({
      creditsUsed: null,
      requestId: null,
      retryAfterMs: null,
      rateRemaining: null,
    });
  });
  it("refuses missing configuration, invalid requests and expired deadlines without dispatch", async () => {
    const { fetchApi, port } = setup();
    const unavailable = createCrustContactEnrichment({
      apiKey: null,
      fetchApi,
    });
    expect(await unavailable.enrich(request, context)).toMatchObject({
      errorCode: "provider_not_configured",
      dispatched: false,
    });
    expect(
      await port.enrich(
        { profileUrl: "https://example.test/unrelated" },
        context,
      ),
    ).toMatchObject({
      errorCode: "provider_invalid_request",
      dispatched: false,
    });
    expect(
      await port.enrich({ ...request, ...{ name: "unrequested" } }, context),
    ).toMatchObject({
      errorCode: "provider_invalid_request",
      dispatched: false,
    });
    expect(
      await port.enrich(request, { ...context, deadline: new Date(0) }),
    ).toMatchObject({ errorCode: "provider_timeout", dispatched: false });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("does not leak a rejected transport error or assume its paid request was free", async () => {
    const events: CrustContactEnrichmentTelemetry[] = [];
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("private@example.test synthetic-secret"));
    const result = await createCrustContactEnrichment({
      apiKey: "synthetic-secret",
      fetchApi,
      now: () => 0,
      telemetry: (event) => events.push(event),
    }).enrich(request, context);
    expect(result).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      dispatched: true,
      metadata: { creditsUsed: null },
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([events, result])).not.toContain(
      "private@example.test",
    );
    expect(JSON.stringify([events, result])).not.toContain("synthetic-secret");
  });
  it("bounds an unanswered dispatch to 30 seconds even if fetch ignores abort", async () => {
    vi.useFakeTimers();
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockImplementation(() => new Promise(() => undefined));
    const pending = createCrustContactEnrichment({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
    }).enrich(request, { ...context, deadline: new Date(90_000) });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      dispatched: true,
      metadata: { creditsUsed: null },
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(fetchApi.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
  it("retains received cost when the success body never finishes", async () => {
    vi.useFakeTimers();
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new ReadableStream({ start() {} }), {
        headers: costHeaders,
      }),
    );
    const pending = createCrustContactEnrichment({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
    }).enrich(request, context);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_timeout",
      metadata: { creditsUsed: 0.25, requestId: costHeaders["x-request-id"] },
    });
  });

  it("ignores and cancels a late answer after a shorter caller deadline", async () => {
    vi.useFakeTimers();
    let answer: ((response: Response) => void) | undefined;
    const cancel = vi.fn();
    const events: CrustContactEnrichmentTelemetry[] = [];
    const fetchApi = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const port = createCrustContactEnrichment({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
      telemetry: (event) => events.push(event),
    });
    const pending = port.enrich(request, {
      ...context,
      deadline: new Date(100),
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(await pending).toMatchObject({
      outcome: "ambiguous",
      metadata: { creditsUsed: null },
    });
    answer?.(
      new Response(new ReadableStream({ cancel }), { headers: costHeaders }),
    );
    await vi.advanceTimersByTimeAsync(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(events[0]?.metadata.creditsUsed).toBeNull();
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it("retains cost and ambiguity if the received response stream resets", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError("private@example.test"));
          },
        }),
        { headers: costHeaders },
      ),
    );
    const outcome = await createCrustContactEnrichment({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
    }).enrich(request, context);
    expect(outcome).toMatchObject({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
      metadata: { creditsUsed: 0.25 },
    });
    expect(JSON.stringify(outcome)).not.toContain("private@example.test");
  });
  it.each(["not json", "x".repeat(262_145)])(
    "rejects malformed/oversized bodies without losing cost %#",
    async (body) => {
      const fetchApi = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(body, { headers: costHeaders }));
      expect(
        await createCrustContactEnrichment({
          apiKey: "synthetic",
          fetchApi,
          now: () => 0,
        }).enrich(request, context),
      ).toMatchObject({
        outcome: "failed",
        errorCode: "provider_response_malformed",
        metadata: { creditsUsed: 0.25 },
      });
    },
  );
  it("cannot turn a settled paid result into a retry through a telemetry exception", async () => {
    const { fetchApi } = setup();
    const port = createCrustContactEnrichment({
      apiKey: "synthetic",
      fetchApi,
      now: () => 0,
      telemetry: () => {
        throw new Error("sink unavailable");
      },
    });
    expect(accepted(await port.enrich(request, context)).identityMatch).toBe(
      "matched",
    );
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
});
