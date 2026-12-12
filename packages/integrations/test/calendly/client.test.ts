import { describe, expect, it } from "vitest";

import {
  createCalendlyClient,
  readCalendlyRateLimit,
  unavailableCalendlyClient,
  type CalendlyClientOptions,
} from "../../src/calendly/client.ts";
import {
  buildCalendlyAuthorizeUrl,
  calendlyCodeChallenge,
} from "../../src/calendly/oauth.ts";

const api = "https://api.calendly.com";
const user = `${api}/users/AAAA-user`;
const organization = `${api}/organizations/BBBB-org`;
const eventUri = `${api}/scheduled_events/EEEE-event`;
const inviteeUri = `${eventUri}/invitees/IIII-invitee`;
const successorUri = `${api}/scheduled_events/FFFF-event/invitees/JJJJ-invitee`;
const subscriptionUri = `${api}/webhook_subscriptions/SSSS-sub`;
const oauth = Object.freeze({
  clientId: "client-id",
  clientSecret: "client-secret",
  redirectUri: "https://app.example.test/connect/calendly/callback",
});
const now = new Date("2026-12-10T12:00:00.000Z");

type Call = Readonly<{ url: string; init: RequestInit }>;

function fakeFetch(responses: readonly (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchApi = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses[calls.length - 1];
    if (next === undefined) throw new Error("no response");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { calls, fetchApi };
}

const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

function client(
  responses: readonly (Response | Error)[],
  overrides: Partial<CalendlyClientOptions> = {},
) {
  const { calls, fetchApi } = fakeFetch(responses);
  return {
    calls,
    calendly: createCalendlyClient({
      fetchApi,
      oauth,
      now: () => now,
      ...overrides,
    }),
  };
}

const headerOf = (call: Call | undefined, name: string) =>
  new Headers(call?.init.headers).get(name);
const formOf = (call: Call | undefined) =>
  new URLSearchParams(String(call?.init.body));

const subscriptionResource = {
  uri: subscriptionUri,
  callback_url: "https://workflows.example.test/api/webhooks/calendly/pub",
  created_at: "2026-12-10T12:00:00.000000Z",
  updated_at: "2026-12-10T12:00:00.000000Z",
  retry_started_at: null,
  state: "active",
  events: ["invitee.created", "invitee.canceled"],
  scope: "user",
  organization,
  user,
  group: null,
  creator: user,
};

const expectedSubscription = {
  uri: subscriptionUri,
  callbackUrl: "https://workflows.example.test/api/webhooks/calendly/pub",
  state: "active",
  scope: "user",
  events: ["invitee.created", "invitee.canceled"],
  organization,
  user,
  creator: user,
};

describe("Calendly OAuth helpers", () => {
  it("derives the RFC 7636 appendix B challenge", () => {
    expect(
      calendlyCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    ).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("refuses a verifier RFC 7636 does not allow", () => {
    expect(() => calendlyCodeChallenge("short")).toThrow(
      "calendly_pkce_verifier_invalid",
    );
    expect(() => calendlyCodeChallenge(`${"a".repeat(42)} `)).toThrow();
    expect(() => calendlyCodeChallenge("a".repeat(129))).toThrow();
  });

  it("builds the consent URL with S256 and exactly the four scopes", () => {
    const url = new URL(
      buildCalendlyAuthorizeUrl({
        clientId: "client-id",
        redirectUri: oauth.redirectUri,
        state: "s".repeat(43),
        codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://auth.calendly.com/oauth/authorize",
    );
    expect([...url.searchParams.keys()]).toEqual([
      "client_id",
      "response_type",
      "redirect_uri",
      "code_challenge_method",
      "code_challenge",
      "state",
      "scope",
    ]);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "client-id",
      response_type: "code",
      redirect_uri: oauth.redirectUri,
      code_challenge_method: "S256",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      state: "s".repeat(43),
      scope: "scheduled_events:read webhooks:read webhooks:write users:read",
    });
    expect(() =>
      buildCalendlyAuthorizeUrl({
        clientId: "client-id",
        redirectUri: oauth.redirectUri,
        state: "s",
        codeChallenge: "plain-verifier",
      }),
    ).toThrow("calendly_pkce_challenge_invalid");
  });
});

describe("Calendly token grants", () => {
  const tokenBody = {
    token_type: "Bearer",
    access_token: "at-1",
    refresh_token: "rt-1",
    scope: "default",
    created_at: Math.floor(now.getTime() / 1000) - 60,
    expires_in: 7200,
    owner: user,
    organization,
  };

  it("exchanges a code with the verifier, form body and Basic auth", async () => {
    const { calls, calendly } = client([json(200, tokenBody)]);
    await expect(
      calendly.exchangeCode("code-1", "v".repeat(43)),
    ).resolves.toEqual({
      outcome: "ok",
      rateLimit: null,
      value: {
        accessToken: "at-1",
        refreshToken: "rt-1",
        expiresAt: new Date(now.getTime() - 60_000 + 7_200_000),
        ownerUri: user,
        organizationUri: organization,
      },
    });
    expect(calls[0]?.url).toBe("https://auth.calendly.com/oauth/token");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.redirect).toBe("error");
    expect(headerOf(calls[0], "authorization")).toBe(
      `Basic ${Buffer.from("client-id:client-secret").toString("base64")}`,
    );
    expect(headerOf(calls[0], "content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(Object.fromEntries(formOf(calls[0]))).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: oauth.redirectUri,
      code_verifier: "v".repeat(43),
    });
  });

  it("times expiry from now when Calendly omits or post-dates created_at", async () => {
    const { calendly } = client([
      json(200, { ...tokenBody, created_at: undefined }),
      json(200, { ...tokenBody, created_at: tokenBody.created_at + 3600 }),
    ]);
    const expected = new Date(now.getTime() + 7_200_000);
    await expect(calendly.refreshTokens("rt-0")).resolves.toMatchObject({
      outcome: "ok",
      value: { expiresAt: expected },
    });
    await expect(calendly.refreshTokens("rt-0")).resolves.toMatchObject({
      outcome: "ok",
      value: { expiresAt: expected },
    });
  });

  it("refreshes with a refresh_token grant and Basic auth", async () => {
    const { calls, calendly } = client([
      json(200, { ...tokenBody, owner: undefined, organization: undefined }),
    ]);
    await expect(calendly.refreshTokens("rt-0")).resolves.toMatchObject({
      outcome: "ok",
      value: { accessToken: "at-1", refreshToken: "rt-1", ownerUri: null },
    });
    expect(Object.fromEntries(formOf(calls[0]))).toEqual({
      grant_type: "refresh_token",
      refresh_token: "rt-0",
    });
    expect(headerOf(calls[0], "authorization")).toMatch(/^Basic /u);
  });

  it("maps a spent refresh token or code to an unauthorized grant", async () => {
    const { calendly } = client([
      json(400, { error: "invalid_grant", error_description: "secret detail" }),
      json(400, { error: "invalid_grant" }),
    ]);
    const refreshed = await calendly.refreshTokens("rt-used");
    expect(refreshed).toEqual({
      outcome: "unauthorized",
      status: 401,
      errorCode: "calendly_invalid_grant",
      rateLimit: null,
    });
    expect(JSON.stringify(refreshed)).not.toContain("secret detail");
    await expect(
      calendly.exchangeCode("code-1", "v".repeat(43)),
    ).resolves.toMatchObject({
      outcome: "unauthorized",
      errorCode: "calendly_invalid_grant",
    });
  });

  it("treats a refused client pair as configuration, not a revoked grant", async () => {
    const { calendly } = client([
      json(401, { error: "invalid_client" }),
      json(400, { error: "invalid_client" }),
      json(400, { error: "invalid_request" }),
      json(400, "not an oauth body"),
    ]);
    for (const errorCode of [
      "calendly_client_invalid",
      "calendly_client_invalid",
      "calendly_http_400",
      "calendly_http_400",
    ])
      await expect(calendly.refreshTokens("rt")).resolves.toEqual({
        outcome: "failed",
        errorCode,
        retryable: false,
        rateLimit: null,
      });
  });

  it("refuses a token response missing a field or with a foreign owner", async () => {
    const { calendly } = client([
      json(200, { ...tokenBody, refresh_token: undefined }),
      json(200, { ...tokenBody, owner: "https://evil.example.test/users/x" }),
    ]);
    for (let index = 0; index < 2; index += 1)
      await expect(calendly.refreshTokens("rt")).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calendly_response_invalid",
        retryable: false,
      });
  });

  it("revokes a token with Basic auth and a form body", async () => {
    const { calls, calendly } = client([json(200, {})]);
    await expect(calendly.revokeToken("at-1")).resolves.toEqual({
      outcome: "ok",
      value: null,
      rateLimit: null,
    });
    expect(calls[0]?.url).toBe("https://auth.calendly.com/oauth/revoke");
    expect(Object.fromEntries(formOf(calls[0]))).toEqual({ token: "at-1" });
    expect(headerOf(calls[0], "authorization")).toMatch(/^Basic /u);
  });

  it("fails closed without an OAuth app and never calls Calendly", async () => {
    const { calls, calendly } = client([], { oauth: null });
    for (const result of [
      await calendly.exchangeCode("c", "v".repeat(43)),
      await calendly.refreshTokens("r"),
      await calendly.revokeToken("t"),
    ])
      expect(result).toMatchObject({
        outcome: "failed",
        errorCode: "calendly_oauth_unconfigured",
        retryable: false,
      });
    expect(calls).toHaveLength(0);
    await expect(
      unavailableCalendlyClient.getCurrentUser("t"),
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_unconfigured",
      retryable: false,
    });
  });
});

describe("Calendly API reads", () => {
  it("reads the current user without keeping the name", async () => {
    const { calls, calendly } = client([
      json(200, {
        resource: {
          uri: user,
          name: "Synthetic Host",
          email: " Host@Example.TEST ",
          scheduling_url: "https://calendly.com/synthetic-host",
          current_organization: organization,
          timezone: "Etc/UTC",
        },
      }),
    ]);
    const result = await calendly.getCurrentUser("at-1");
    expect(result).toEqual({
      outcome: "ok",
      rateLimit: null,
      value: {
        uri: user,
        email: "host@example.test",
        schedulingUrl: "https://calendly.com/synthetic-host",
        currentOrganization: organization,
      },
    });
    expect(JSON.stringify(result)).not.toContain("Synthetic Host");
    expect(calls[0]?.url).toBe("https://api.calendly.com/users/me");
    expect(headerOf(calls[0], "authorization")).toBe("Bearer at-1");
  });

  it("accepts only api.calendly.com resource URIs in a response", async () => {
    const { calendly } = client([
      json(200, {
        resource: {
          uri: "https://api.calendly.com.evil.test/users/x",
          email: "host@example.test",
          scheduling_url: "https://calendly.com/x",
          current_organization: organization,
        },
      }),
      json(200, {
        resource: {
          uri: `${api}/organizations/x`,
          email: "host@example.test",
          scheduling_url: "https://calendly.com/x",
          current_organization: organization,
        },
      }),
    ]);
    for (let index = 0; index < 2; index += 1)
      await expect(calendly.getCurrentUser("at")).resolves.toMatchObject({
        outcome: "failed",
        errorCode: "calendly_response_invalid",
        retryable: false,
      });
  });

  it("lists scheduled events without a status filter and keeps only timing fields", async () => {
    const { calls, calendly } = client([
      json(200, {
        collection: [
          {
            uri: eventUri,
            name: "Intro with a synthetic candidate",
            status: "canceled",
            start_time: "2026-12-12T15:00:00.000000Z",
            end_time: "2026-12-12T15:30:00.000000Z",
            event_type: `${api}/event_types/TTTT-type`,
            location: { type: "google_conference", join_url: "https://x" },
            event_memberships: [{ user, user_email: "host@example.test" }],
            created_at: "2026-12-10T11:00:00.000000Z",
            updated_at: "2026-12-10T11:30:00.000000Z",
          },
        ],
        pagination: {
          count: 1,
          next_page: `${api}/scheduled_events?page_token=next-1`,
          next_page_token: "next-1",
          previous_page_token: null,
        },
      }),
    ]);
    const result = await calendly.listScheduledEvents("at", {
      user,
      inviteeEmail: "candidate@example.test",
      minStartTime: "2026-12-03T12:00:00.000Z",
      count: 50,
      pageToken: "prev-0",
    });
    expect(result).toEqual({
      outcome: "ok",
      rateLimit: null,
      value: {
        nextPageToken: "next-1",
        items: [
          {
            uri: eventUri,
            status: "canceled",
            startTime: "2026-12-12T15:00:00.000000Z",
            endTime: "2026-12-12T15:30:00.000000Z",
            eventType: `${api}/event_types/TTTT-type`,
            updatedAt: "2026-12-10T11:30:00.000000Z",
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain("synthetic candidate");
    const url = new URL(calls[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(`${api}/scheduled_events`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      user,
      count: "50",
      sort: "start_time:asc",
      invitee_email: "candidate@example.test",
      min_start_time: "2026-12-03T12:00:00.000Z",
      page_token: "prev-0",
    });
    expect(url.searchParams.has("status")).toBe(false);
  });

  it("reads the last page as a null page token", async () => {
    const { calendly } = client([
      json(200, { collection: [], pagination: { next_page_token: null } }),
    ]);
    await expect(
      calendly.listScheduledEvents("at", { user, count: 1 }),
    ).resolves.toEqual({
      outcome: "ok",
      rateLimit: null,
      value: { items: [], nextPageToken: null },
    });
  });

  it("lists an event's invitees and strips names and answers", async () => {
    const { calls, calendly } = client([
      json(200, {
        collection: [
          {
            uri: inviteeUri,
            email: "Candidate@Example.test",
            name: "Synthetic Candidate",
            first_name: null,
            questions_and_answers: [
              { question: "Q", answer: "Private answer" },
            ],
            status: "canceled",
            rescheduled: true,
            old_invitee: null,
            new_invitee: successorUri,
            tracking: {
              utm_content: "AbCdEfGhIjKlMnOpQrStUv",
              utm_source: null,
            },
            created_at: "2026-12-10T10:00:00.000000Z",
            updated_at: "2026-12-10T11:00:00.000000Z",
            cancel_url: "https://calendly.com/cancellations/x",
          },
          {
            uri: `${eventUri}/invitees/KKKK-invitee`,
            email: "other@example.test",
            status: "active",
            rescheduled: false,
            tracking: null,
            created_at: "2026-12-10T10:00:00.000000Z",
            updated_at: "2026-12-10T10:00:00.000000Z",
          },
        ],
        pagination: { next_page_token: null },
      }),
    ]);
    const result = await calendly.listEventInvitees("at", eventUri, {
      email: "candidate@example.test",
      count: 10,
    });
    expect(result).toEqual({
      outcome: "ok",
      rateLimit: null,
      value: {
        nextPageToken: null,
        items: [
          {
            uri: inviteeUri,
            email: "candidate@example.test",
            status: "canceled",
            rescheduled: true,
            oldInvitee: null,
            newInvitee: successorUri,
            utmContent: "AbCdEfGhIjKlMnOpQrStUv",
            createdAt: "2026-12-10T10:00:00.000000Z",
            updatedAt: "2026-12-10T11:00:00.000000Z",
          },
          {
            uri: `${eventUri}/invitees/KKKK-invitee`,
            email: "other@example.test",
            status: "active",
            rescheduled: false,
            oldInvitee: null,
            newInvitee: null,
            utmContent: null,
            createdAt: "2026-12-10T10:00:00.000000Z",
            updatedAt: "2026-12-10T10:00:00.000000Z",
          },
        ],
      },
    });
    const serialised = JSON.stringify(result);
    expect(serialised).not.toContain("Synthetic Candidate");
    expect(serialised).not.toContain("Private answer");
    const url = new URL(calls[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(`${eventUri}/invitees`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      count: "10",
      email: "candidate@example.test",
    });
  });

  it("refuses a request target outside api.calendly.com without calling it", async () => {
    const { calls, calendly } = client([]);
    const refused = {
      outcome: "failed",
      errorCode: "calendly_request_invalid",
      retryable: false,
      rateLimit: null,
    };
    await expect(
      calendly.listEventInvitees(
        "at",
        "https://evil.example.test/scheduled_events/x",
        {
          count: 1,
        },
      ),
    ).resolves.toEqual(refused);
    await expect(
      calendly.listEventInvitees("at", `${eventUri}/../../users/me`, {
        count: 1,
      }),
    ).resolves.toEqual(refused);
    await expect(
      calendly.getWebhookSubscription("at", `${api}/users/me`),
    ).resolves.toEqual(refused);
    await expect(
      calendly.deleteWebhookSubscription(
        "at",
        "http://api.calendly.com/webhook_subscriptions/x",
      ),
    ).resolves.toEqual(refused);
    await expect(
      calendly.listScheduledEvents("at", { user: "not-a-uri", count: 1 }),
    ).resolves.toEqual(refused);
    await expect(
      calendly.listScheduledEvents("at", { user, count: 101 }),
    ).resolves.toEqual(refused);
    await expect(
      calendly.listScheduledEvents("at", { user, count: 0 }),
    ).resolves.toEqual(refused);
    await expect(
      calendly.listScheduledEvents("at", {
        user,
        count: 1,
        minStartTime: "yesterday",
      }),
    ).resolves.toEqual(refused);
    await expect(
      calendly.listScheduledEvents("at", { user, count: 1, pageToken: "a b" }),
    ).resolves.toEqual(refused);
    await expect(calendly.getCurrentUser("bad token")).resolves.toEqual(
      refused,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("Calendly webhook subscriptions", () => {
  it("lists the user's subscriptions with organization, user and scope", async () => {
    const { calls, calendly } = client([
      json(200, {
        collection: [subscriptionResource],
        pagination: { next_page_token: "next" },
      }),
    ]);
    await expect(
      calendly.listWebhookSubscriptions("at", {
        organization,
        user,
        scope: "user",
      }),
    ).resolves.toEqual({
      outcome: "ok",
      rateLimit: null,
      value: { items: [expectedSubscription], nextPageToken: "next" },
    });
    const url = new URL(calls[0]?.url ?? "");
    expect(`${url.origin}${url.pathname}`).toBe(`${api}/webhook_subscriptions`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      organization,
      user,
      scope: "user",
      count: "100",
    });
  });

  it("reads one subscription, including a disabled one, and a missing one as null", async () => {
    const { calls, calendly } = client([
      json(200, { resource: { ...subscriptionResource, state: "disabled" } }),
      json(404, { title: "Resource Not Found" }),
    ]);
    await expect(
      calendly.getWebhookSubscription("at", subscriptionUri),
    ).resolves.toEqual({
      outcome: "ok",
      rateLimit: null,
      value: { ...expectedSubscription, state: "disabled" },
    });
    await expect(
      calendly.getWebhookSubscription("at", subscriptionUri),
    ).resolves.toEqual({ outcome: "ok", rateLimit: null, value: null });
    expect(calls[0]?.url).toBe(subscriptionUri);
    expect(calls[0]?.init.method).toBe("GET");
  });

  it("creates a user-scope subscription with Provena's signing key", async () => {
    const { calls, calendly } = client([
      json(201, { resource: subscriptionResource }),
    ]);
    await expect(
      calendly.createWebhookSubscription("at", {
        url: subscriptionResource.callback_url,
        organization,
        user,
        scope: "user",
        signingKey: "signing-key-1",
      }),
    ).resolves.toEqual({
      outcome: "ok",
      rateLimit: null,
      value: expectedSubscription,
    });
    expect(calls[0]?.url).toBe(`${api}/webhook_subscriptions`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(headerOf(calls[0], "content-type")).toBe("application/json");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      url: subscriptionResource.callback_url,
      events: ["invitee.created", "invitee.canceled"],
      organization,
      user,
      scope: "user",
      signing_key: "signing-key-1",
    });
  });

  it("answers a duplicate subscription with already_exists", async () => {
    const { calendly } = client([
      json(409, { title: "Already Exists", message: "Hook exists" }),
    ]);
    await expect(
      calendly.createWebhookSubscription("at", {
        url: subscriptionResource.callback_url,
        organization,
        user,
        scope: "user",
        signingKey: "k",
      }),
    ).resolves.toEqual({
      outcome: "already_exists",
      errorCode: "calendly_subscription_exists",
      rateLimit: null,
    });
  });

  it("refuses a non-https callback or a blank signing key without calling", async () => {
    const { calls, calendly } = client([]);
    for (const request of [
      { url: "http://workflows.example.test/x", signingKey: "k" },
      { url: "https://workflows.example.test/x", signingKey: "" },
    ])
      await expect(
        calendly.createWebhookSubscription("at", {
          ...request,
          organization,
          user,
          scope: "user",
        }),
      ).resolves.toMatchObject({ errorCode: "calendly_request_invalid" });
    expect(calls).toHaveLength(0);
  });

  it("deletes a subscription and counts a missing one as deleted", async () => {
    const { calls, calendly } = client([
      new Response(null, { status: 204 }),
      json(404, { title: "Resource Not Found" }),
    ]);
    for (let index = 0; index < 2; index += 1)
      await expect(
        calendly.deleteWebhookSubscription("at", subscriptionUri),
      ).resolves.toEqual({ outcome: "ok", value: null, rateLimit: null });
    expect(calls[0]?.url).toBe(subscriptionUri);
    expect(calls[0]?.init.method).toBe("DELETE");
  });

  it("does not treat a 404 as success on other calls", async () => {
    const { calendly } = client([json(404, {})]);
    await expect(calendly.getCurrentUser("at")).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_http_404",
      retryable: false,
      rateLimit: null,
    });
  });
});

describe("Calendly status mapping", () => {
  it.each([
    [
      401,
      {
        outcome: "unauthorized",
        status: 401,
        errorCode: "calendly_unauthorized",
      },
    ],
    [
      403,
      {
        outcome: "forbidden",
        status: 403,
        errorCode: "calendly_forbidden",
        scopeMissing: false,
      },
    ],
    [
      429,
      {
        outcome: "rate_limited",
        errorCode: "calendly_rate_limited",
        retryable: true,
        resetAfterSeconds: null,
      },
    ],
    [
      500,
      { outcome: "failed", errorCode: "calendly_unavailable", retryable: true },
    ],
    [
      503,
      { outcome: "failed", errorCode: "calendly_unavailable", retryable: true },
    ],
    [
      400,
      { outcome: "failed", errorCode: "calendly_http_400", retryable: false },
    ],
    [
      409,
      { outcome: "failed", errorCode: "calendly_http_409", retryable: false },
    ],
    [
      422,
      { outcome: "failed", errorCode: "calendly_http_422", retryable: false },
    ],
  ])("maps HTTP %i", async (status, expected) => {
    const { calendly } = client([
      json(status, { title: "Refused", message: "host@example.test" }),
    ]);
    const result = await calendly.listWebhookSubscriptions("at", {
      organization,
      user,
      scope: "user",
    });
    expect(result).toEqual({ ...expected, rateLimit: null });
    expect(JSON.stringify(result)).not.toContain("example.test");
  });

  it("tells a missing scope apart from any other 403", async () => {
    const { calendly } = client([
      json(403, {
        title: "Permission Denied",
        message: "Insufficient scope",
        details: [{ required_scopes: ["webhooks:read"] }],
      }),
      json(403, {
        title: "Permission Denied",
        required_scopes: ["users:read"],
      }),
      json(403, { title: "Permission Denied", message: "Upgrade required" }),
    ]);
    const call = () =>
      calendly.listWebhookSubscriptions("at", {
        organization,
        user,
        scope: "user",
      });
    for (const scopeMissing of [true, true, false])
      await expect(call()).resolves.toMatchObject({
        outcome: "forbidden",
        scopeMissing,
      });
  });

  it("carries the reset seconds on a 429", async () => {
    const { calendly } = client([
      json(
        429,
        {},
        {
          "X-RateLimit-Limit": "50",
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": "42",
        },
      ),
    ]);
    await expect(calendly.getCurrentUser("at")).resolves.toEqual({
      outcome: "rate_limited",
      errorCode: "calendly_rate_limited",
      retryable: true,
      resetAfterSeconds: 42,
      rateLimit: {
        limit: 50,
        remaining: 0,
        resetAt: new Date(now.getTime() + 42_000),
      },
    });
  });

  it("parses the rate-limit headers on a success and tolerates their absence", () => {
    expect(readCalendlyRateLimit(new Headers(), now)).toBeNull();
    expect(
      readCalendlyRateLimit(new Headers({ "x-ratelimit-remaining": "7" }), now),
    ).toEqual({ limit: null, remaining: 7, resetAt: null });
    expect(
      readCalendlyRateLimit(
        new Headers({
          "x-ratelimit-limit": "abc",
          "x-ratelimit-remaining": "-1",
          "x-ratelimit-reset": "1.5",
        }),
        now,
      ),
    ).toBeNull();
  });

  it("returns the budget on every answered call", async () => {
    const { calendly } = client([
      json(
        200,
        { collection: [], pagination: { next_page_token: null } },
        {
          "x-ratelimit-limit": "500",
          "x-ratelimit-remaining": "499",
          "x-ratelimit-reset": "60",
        },
      ),
    ]);
    await expect(
      calendly.listScheduledEvents("at", { user, count: 1 }),
    ).resolves.toMatchObject({
      outcome: "ok",
      rateLimit: {
        limit: 500,
        remaining: 499,
        resetAt: new Date(now.getTime() + 60_000),
      },
    });
  });

  it("treats a network failure as retryable", async () => {
    const { calendly } = client([new TypeError("fetch failed")]);
    await expect(calendly.getCurrentUser("at")).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_unreachable",
      retryable: true,
      rateLimit: null,
    });
  });

  it("times out a request that never answers", async () => {
    const fetchApi = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "TimeoutError")),
        );
      })) as typeof fetch;
    const calendly = createCalendlyClient({ fetchApi, oauth, timeoutMs: 20 });
    await expect(calendly.getCurrentUser("at")).resolves.toEqual({
      outcome: "failed",
      errorCode: "calendly_timeout",
      retryable: true,
      rateLimit: null,
    });
  });

  it("times out a body that stalls after the headers", async () => {
    const stalled = new Response(
      new ReadableStream<Uint8Array>({ start() {} }),
      { status: 200 },
    );
    const fetchApi = (async () => stalled) as typeof fetch;
    const calendly = createCalendlyClient({ fetchApi, oauth, timeoutMs: 20 });
    await expect(calendly.getCurrentUser("at")).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calendly_timeout",
      retryable: true,
    });
  });

  it("refuses an unexpected shape, non-JSON or an oversized body as invalid", async () => {
    const { calendly } = client([
      json(200, {
        collection: [{ uri: eventUri, status: "pending" }],
        pagination: {},
      }),
      new Response("<html>", { status: 200 }),
      new Response(`"${"x".repeat(1_000_001)}"`, { status: 200 }),
      json(200, { resource: { uri: subscriptionUri } }),
    ]);
    await expect(
      calendly.listScheduledEvents("at", { user, count: 1 }),
    ).resolves.toMatchObject({
      errorCode: "calendly_response_invalid",
      retryable: false,
    });
    await expect(calendly.getCurrentUser("at")).resolves.toMatchObject({
      errorCode: "calendly_response_invalid",
      retryable: false,
    });
    await expect(calendly.getCurrentUser("at")).resolves.toMatchObject({
      errorCode: "calendly_response_invalid",
      retryable: false,
    });
    await expect(
      calendly.getWebhookSubscription("at", subscriptionUri),
    ).resolves.toMatchObject({
      errorCode: "calendly_response_invalid",
      retryable: false,
    });
  });
});
