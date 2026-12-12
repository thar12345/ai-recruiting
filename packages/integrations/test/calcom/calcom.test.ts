import type { BookingProviderAdapter } from "@provena/application";
import { describe, expect, it } from "vitest";

import { createBookingOAuthAttempt } from "../../src/booking-sync/ingress.ts";
import {
  calcomApiKeySchema,
  createCalcomBookingAdapter,
  unavailableCalcomBookingAdapter,
} from "../../src/calcom/execution.ts";
import {
  calcomAuthorizationUrl,
  calcomOAuthCallbackSchema,
} from "../../src/calcom/ingress.ts";

describe("cal.com ingress helpers", () => {
  it("builds an authorization URL with state and no PKCE challenge", () => {
    const attempt = createBookingOAuthAttempt();
    const url = new URL(
      calcomAuthorizationUrl({
        clientId: "client",
        redirectUri: "https://app.example/connect/calcom/callback",
        state: attempt.state,
      }),
    );
    expect(url.origin).toBe("https://app.cal.com");
    expect(url.searchParams.get("state")).toBe(attempt.state);
    expect(url.searchParams.get("scope")).toBe(
      "BOOKING_READ PROFILE_READ WEBHOOK_WRITE",
    );
    expect(url.searchParams.has("code_challenge")).toBe(false);
    expect(url.searchParams.has("code_challenge_method")).toBe(false);
    expect(attempt.state).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  });

  it("accepts only cal.com-shaped API keys and well-formed callbacks", () => {
    expect(
      calcomApiKeySchema.safeParse(" cal_live_0123456789abcdef ").success,
    ).toBe(true);
    expect(calcomApiKeySchema.safeParse("sk-0123456789abcdef").success).toBe(
      false,
    );
    expect(calcomApiKeySchema.safeParse("cal_live_short").success).toBe(false);
    expect(
      calcomOAuthCallbackSchema.safeParse({
        code: "abc",
        state: "a".repeat(43),
      }).success,
    ).toBe(true);
    expect(
      calcomOAuthCallbackSchema.safeParse({ code: "abc", state: "short" })
        .success,
    ).toBe(false);
    expect(
      calcomOAuthCallbackSchema.safeParse({ error: "access_denied" }).success,
    ).toBe(true);
  });
});

type Call = Readonly<{ method: string; url: string; init: RequestInit }>;

function fakeFetch(responses: readonly (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchApi = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? "GET",
      url: String(url),
      init: init ?? {},
    });
    const next = responses[calls.length - 1];
    if (next === undefined) throw new Error("no response");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { calls, fetchApi };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const success = (data: unknown) => json(200, { status: "success", data });
const callbackUrl = "https://w.example/api/webhooks/calcom/pub_1";
const profile = { id: "42", email: null } as const;
const window = {
  cursor: null,
  windowStart: "2026-11-24T00:00:00.000Z",
  pageToken: null,
  providerUserId: "42",
  candidateEmails: ["ada@example.test"],
} as const;
const oauth = {
  clientId: "id",
  clientSecret: "secret",
  redirectUri: "https://a.example/cb",
};

function adapterWith(
  responses: readonly (Response | Error)[],
  options: Readonly<{ oauth?: typeof oauth | null; now?: () => Date }> = {},
): Readonly<{ calls: Call[]; adapter: BookingProviderAdapter }> {
  const { calls, fetchApi } = fakeFetch(responses);
  return {
    calls,
    adapter: createCalcomBookingAdapter({
      fetchApi,
      oauth: options.oauth ?? null,
      ...(options.now === undefined ? {} : { now: options.now }),
    }),
  };
}

const route = (call: Call | undefined) =>
  call === undefined ? null : `${call.method} ${new URL(call.url).pathname}`;

describe("cal.com booking adapter: credentials", () => {
  it("names itself cal.com", () => {
    expect(adapterWith([]).adapter.provider).toBe("calcom");
  });

  it("uses a pasted API key as the access token without calling cal.com", async () => {
    const { calls, adapter } = adapterWith([]);
    await expect(
      adapter.obtainTokens({ kind: "api_key", apiKey: "cal_live_key" }),
    ).resolves.toEqual({
      outcome: "ok",
      value: {
        accessToken: "cal_live_key",
        refreshToken: null,
        expiresAt: null,
      },
    });
    expect(calls).toHaveLength(0);
  });

  it("exchanges an OAuth code with the client secret and no verifier", async () => {
    const now = new Date("2026-11-25T00:00:00.000Z");
    const { calls, adapter } = adapterWith(
      [
        json(200, {
          access_token: "at",
          refresh_token: "rt",
          expires_in: 3600,
        }),
      ],
      { oauth, now: () => now },
    );
    await expect(
      adapter.obtainTokens({
        kind: "authorization_code",
        code: "code",
        verifier: "verifier",
      }),
    ).resolves.toEqual({
      outcome: "ok",
      value: {
        accessToken: "at",
        refreshToken: "rt",
        expiresAt: new Date("2026-11-25T01:00:00.000Z"),
      },
    });
    expect(calls[0]?.url).toBe("https://api.cal.com/v2/auth/oauth2/token");
    const form = new URLSearchParams(String(calls[0]?.init.body));
    expect(form.has("code_verifier")).toBe(false);
    expect(form.get("client_secret")).toBe("secret");
    expect(form.get("client_id")).toBe("id");
    expect(form.get("redirect_uri")).toBe("https://a.example/cb");
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("code");
  });

  it("refuses a code cal.com rejects and fails closed without OAuth configuration", async () => {
    const refused = adapterWith([json(400, {}), json(401, {})], { oauth });
    const code = {
      kind: "authorization_code",
      code: "c",
      verifier: null,
    } as const;
    await expect(refused.adapter.obtainTokens(code)).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_http_400",
      retryable: false,
    });
    await expect(refused.adapter.obtainTokens(code)).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
    });
    const unconfigured = adapterWith([]);
    await expect(unconfigured.adapter.obtainTokens(code)).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_oauth_unconfigured",
      retryable: false,
    });
    await expect(
      unconfigured.adapter.refreshTokens("rt"),
    ).resolves.toMatchObject({ errorCode: "calcom_oauth_unconfigured" });
    expect(unconfigured.calls).toHaveLength(0);
  });

  it("refreshes with the refresh grant", async () => {
    const { calls, adapter } = adapterWith(
      [json(200, { access_token: "at2" })],
      { oauth },
    );
    await expect(adapter.refreshTokens("rt")).resolves.toEqual({
      outcome: "ok",
      value: { accessToken: "at2", refreshToken: null, expiresAt: null },
    });
    const form = new URLSearchParams(String(calls[0]?.init.body));
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("rt");
    expect(form.get("client_secret")).toBe("secret");
  });

  it("reads the profile with the bearer credential", async () => {
    const { calls, adapter } = adapterWith([
      success({ id: 42, email: "Lee@Example.test" }),
    ]);
    await expect(adapter.readProfile("cal_live_key")).resolves.toEqual({
      outcome: "ok",
      value: { id: "42", email: "lee@example.test" },
    });
    expect(calls[0]?.url).toBe("https://api.cal.com/v2/me");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer cal_live_key",
    );
  });

  it("classifies refusals, outages and malformed answers by code only", async () => {
    const { adapter } = adapterWith([
      json(401, { error: "nope" }),
      json(403, {}),
      json(503, {}),
      json(429, {}),
      json(400, {}),
      success({ id: "x" }),
      new TypeError("network"),
    ]);
    const results = [];
    for (let index = 0; index < 7; index += 1)
      results.push(await adapter.readProfile("k"));
    expect(results).toEqual([
      { outcome: "unauthorized", status: 401 },
      { outcome: "unauthorized", status: 403 },
      { outcome: "failed", errorCode: "calcom_unavailable", retryable: true },
      { outcome: "failed", errorCode: "calcom_unavailable", retryable: true },
      { outcome: "failed", errorCode: "calcom_http_400", retryable: false },
      {
        outcome: "failed",
        errorCode: "calcom_response_invalid",
        retryable: false,
      },
      { outcome: "failed", errorCode: "calcom_unreachable", retryable: true },
    ]);
  });
});

describe("cal.com booking adapter: subscriptions", () => {
  const request = {
    authKind: "api_key",
    callbackUrl,
    secret: "s3cret",
    profile,
  } as const;

  it("replaces every API-key webhook at Provena's URL, never doubling it", async () => {
    const { calls, adapter } = adapterWith([
      success([
        { id: 5, subscriberUrl: callbackUrl },
        { id: 6, subscriberUrl: "https://elsewhere.example/hook" },
        { id: "w7", subscriberUrl: callbackUrl },
      ]),
      json(200, {}),
      json(404, {}),
      json(201, {
        status: "success",
        data: { id: 77, subscriberUrl: callbackUrl },
      }),
    ]);
    await expect(adapter.createSubscription("k", request)).resolves.toEqual({
      outcome: "ok",
      value: { id: "77", creator: null, resourceId: null, expiresAt: null },
    });
    expect(calls.map(route)).toEqual([
      "GET /v2/webhooks",
      "DELETE /v2/webhooks/5",
      "DELETE /v2/webhooks/w7",
      "POST /v2/webhooks",
    ]);
    expect(JSON.parse(String(calls[3]?.init.body))).toEqual({
      active: true,
      subscriberUrl: callbackUrl,
      triggers: ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"],
      secret: "s3cret",
    });
  });

  it("creates an OAuth webhook without listing, which the grant cannot", async () => {
    const { calls, adapter } = adapterWith([
      json(201, {
        status: "success",
        data: { id: 8, subscriberUrl: callbackUrl },
      }),
    ]);
    await expect(
      adapter.createSubscription("at", { ...request, authKind: "oauth" }),
    ).resolves.toMatchObject({ outcome: "ok", value: { id: "8" } });
    expect(calls.map(route)).toEqual(["POST /v2/webhooks"]);
  });

  it("names the refusing step exactly", async () => {
    const listRefused = adapterWith([json(403, {})]);
    await expect(
      listRefused.adapter.createSubscription("k", request),
    ).resolves.toEqual({
      outcome: "unauthorized",
      status: 403,
      step: "webhook_list",
    });
    const deleteRefused = adapterWith([
      success([{ id: 5, subscriberUrl: callbackUrl }]),
      json(401, {}),
    ]);
    await expect(
      deleteRefused.adapter.createSubscription("k", request),
    ).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
      step: "webhook_delete",
    });
    const createRefused = adapterWith([success([]), json(401, {})]);
    await expect(
      createRefused.adapter.createSubscription("k", request),
    ).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
      step: "webhook_create",
    });
    const createDown = adapterWith([json(503, {})]);
    await expect(
      createDown.adapter.createSubscription("at", {
        ...request,
        authKind: "oauth",
      }),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_unavailable",
      retryable: true,
    });
  });

  it("checks an API-key webhook by id or URL and leaves OAuth unknown", async () => {
    const stored = {
      authKind: "api_key",
      callbackUrl,
      id: "77",
      creator: null,
      resourceId: null,
    } as const;
    const { calls, adapter } = adapterWith([
      success([{ id: 77, subscriberUrl: "https://moved.example/hook" }]),
      success([{ id: 3, subscriberUrl: callbackUrl }]),
      success([{ id: 3, subscriberUrl: "https://elsewhere.example/hook" }]),
      json(401, {}),
    ]);
    await expect(adapter.checkSubscription("k", stored)).resolves.toEqual({
      outcome: "ok",
      value: "active",
    });
    await expect(adapter.checkSubscription("k", stored)).resolves.toEqual({
      outcome: "ok",
      value: "active",
    });
    await expect(adapter.checkSubscription("k", stored)).resolves.toEqual({
      outcome: "ok",
      value: "missing",
    });
    await expect(adapter.checkSubscription("k", stored)).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
    });
    await expect(
      adapter.checkSubscription("at", { ...stored, authKind: "oauth" }),
    ).resolves.toEqual({ outcome: "ok", value: "unknown" });
    expect(calls).toHaveLength(4);
  });

  it("deletes only the recorded OAuth webhook, and nothing when none was recorded", async () => {
    const stored = {
      authKind: "oauth",
      callbackUrl,
      id: "77",
      creator: null,
      resourceId: null,
    } as const;
    const { calls, adapter } = adapterWith([
      json(200, {}),
      json(404, {}),
      json(401, {}),
    ]);
    await expect(
      adapter.deleteSubscription("at", { ...stored, id: null }),
    ).resolves.toEqual({ outcome: "ok", value: null });
    await expect(adapter.deleteSubscription("at", stored)).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    await expect(adapter.deleteSubscription("at", stored)).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    await expect(adapter.deleteSubscription("at", stored)).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
    });
    await expect(
      adapter.deleteSubscription("at", { ...stored, id: "../me" }),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_webhook_id_invalid",
      retryable: false,
    });
    expect(calls.map(route)).toEqual([
      "DELETE /v2/webhooks/77",
      "DELETE /v2/webhooks/77",
      "DELETE /v2/webhooks/77",
    ]);
  });

  it("deletes every API-key webhook at the URL or with the stored id, skipping refused deletes", async () => {
    const stored = {
      authKind: "api_key",
      callbackUrl,
      id: "9",
      creator: null,
      resourceId: null,
    } as const;
    const { calls, adapter } = adapterWith([
      success([
        { id: 1, subscriberUrl: callbackUrl },
        { id: 9, subscriberUrl: "https://moved.example/hook" },
        { id: 3, subscriberUrl: "https://elsewhere.example/hook" },
      ]),
      json(401, {}),
      json(200, {}),
    ]);
    await expect(adapter.deleteSubscription("k", stored)).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    expect(calls.map(route)).toEqual([
      "GET /v2/webhooks",
      "DELETE /v2/webhooks/1",
      "DELETE /v2/webhooks/9",
    ]);
  });

  it("reports a refused list and stops at a failed API-key delete", async () => {
    const stored = {
      authKind: "api_key",
      callbackUrl,
      id: null,
      creator: null,
      resourceId: null,
    } as const;
    const refused = adapterWith([json(403, {})]);
    await expect(
      refused.adapter.deleteSubscription("k", stored),
    ).resolves.toEqual({ outcome: "unauthorized", status: 403 });
    const failing = adapterWith([
      success([
        { id: 1, subscriberUrl: callbackUrl },
        { id: 2, subscriberUrl: callbackUrl },
      ]),
      json(503, {}),
    ]);
    await expect(
      failing.adapter.deleteSubscription("k", stored),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_unavailable",
      retryable: true,
    });
    expect(failing.calls).toHaveLength(2);
  });
});

const apiBooking = {
  uid: "b1",
  title: "Intro with Ada",
  status: "accepted",
  start: "2026-12-01T15:00:00.000Z",
  end: "2026-12-01T15:30:00.000Z",
  eventTypeId: 7,
  rescheduledFromUid: "b0",
  updatedAt: "2026-11-25T10:00:00.000Z",
  attendees: [{ email: "Ada@Example.test", name: "Ada" }],
  metadata: { provena_ref: "AbCdEfGhIjKlMnOpQrStUv" },
};

describe("cal.com booking adapter: changes", () => {
  it("reads one page with the versioned header and projects each booking to the common shape", async () => {
    const paged = adapterWith([
      json(200, {
        status: "success",
        data: [apiBooking, { uid: "bad uid", start: "x" }],
        pagination: { hasNextPage: true },
      }),
    ]);
    const result = await paged.adapter.listChanges("k", {
      ...window,
      pageToken: "2",
    });
    expect(result).toEqual({
      outcome: "ok",
      value: {
        nextPageToken: "3",
        nextCursor: null,
        changes: [
          {
            uid: "b1",
            previousUid: "b0",
            status: "accepted",
            startAt: "2026-12-01T15:00:00.000Z",
            endAt: "2026-12-01T15:30:00.000Z",
            eventTypeRef: "7",
            attendeeEmails: ["ada@example.test"],
            declinedAttendeeEmails: [],
            provenaRef: "AbCdEfGhIjKlMnOpQrStUv",
            providerUpdatedAt: "2026-11-25T10:00:00.000Z",
          },
        ],
      },
    });
    const url = new URL(paged.calls[0]?.url ?? "");
    expect(url.pathname).toBe("/v2/bookings");
    expect(url.searchParams.get("afterUpdatedAt")).toBe(
      "2026-11-24T00:00:00.000Z",
    );
    expect(url.searchParams.get("sortUpdatedAt")).toBe("asc");
    expect(url.searchParams.get("take")).toBe("100");
    expect(url.searchParams.get("skip")).toBe("200");
    expect(
      new Headers(paged.calls[0]?.init.headers).get("cal-api-version"),
    ).toBe("2024-08-13");
    expect(JSON.stringify(result)).not.toContain("Intro with Ada");
  });

  it("starts at the first page and ends when cal.com has no more", async () => {
    const { calls, adapter } = adapterWith([
      json(200, {
        status: "success",
        data: [{ ...apiBooking, eventTypeId: null, status: "cancelled" }],
        pagination: { hasNextPage: false },
      }),
      success([]),
      success(Array.from({ length: 100 }, () => apiBooking)),
    ]);
    const first = await adapter.listChanges("k", {
      ...window,
      pageToken: null,
    });
    expect(first).toMatchObject({
      outcome: "ok",
      value: {
        nextPageToken: null,
        changes: [{ eventTypeRef: null, status: "cancelled" }],
      },
    });
    expect(new URL(calls[0]?.url ?? "").searchParams.get("skip")).toBe("0");
    await expect(
      adapter.listChanges("k", {
        ...window,
        pageToken: "0",
      }),
    ).resolves.toEqual({
      outcome: "ok",
      value: { changes: [], nextPageToken: null, nextCursor: null },
    });
    // Without pagination metadata a full page means another may follow.
    await expect(
      adapter.listChanges("k", {
        ...window,
        pageToken: "0",
      }),
    ).resolves.toMatchObject({ outcome: "ok", value: { nextPageToken: "1" } });
  });

  it("reads from a stored cursor over the window start, and ignores the candidate hints", async () => {
    const { calls, adapter } = adapterWith([success([])]);
    await adapter.listChanges("k", {
      ...window,
      cursor: "2026-11-26T08:00:00.000Z",
    });
    const url = new URL(calls[0]?.url ?? "");
    expect(url.searchParams.get("afterUpdatedAt")).toBe(
      "2026-11-26T08:00:00.000Z",
    );
    expect(calls[0]?.url).not.toContain("ada");
  });

  it("never emits a tombstone: every cal.com change is a whole booking", async () => {
    const { adapter } = adapterWith([
      success([
        apiBooking,
        { ...apiBooking, uid: "b2", status: "cancelled" },
        { ...apiBooking, uid: "b3", status: "rejected" },
      ]),
    ]);
    const result = await adapter.listChanges("k", {
      ...window,
      pageToken: null,
    });
    if (result.outcome !== "ok") throw new Error("expected a page");
    expect(result.value.changes.every((change) => "startAt" in change)).toBe(
      true,
    );
  });

  it("refuses a page token it did not issue, without calling cal.com", async () => {
    const { calls, adapter } = adapterWith([]);
    for (const pageToken of ["-1", "abc", "01", "1.5", ""])
      await expect(
        adapter.listChanges("k", {
          ...window,
          pageToken,
        }),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "calcom_page_token_invalid",
        retryable: false,
      });
    expect(calls).toHaveLength(0);
  });

  it("passes a refused listing through", async () => {
    const { adapter } = adapterWith([json(401, {})]);
    await expect(
      adapter.listChanges("k", {
        ...window,
        pageToken: null,
      }),
    ).resolves.toEqual({ outcome: "unauthorized", status: 401 });
  });
});

describe("cal.com booking adapter: webhook payloads", () => {
  const body = (
    triggerEvent: string,
    payload: Record<string, unknown> = {},
  ) => ({
    triggerEvent,
    createdAt: "2026-11-25T10:00:01.000Z",
    payload: {
      uid: "b1",
      title: "Intro with Ada",
      rescheduleUid: "b0",
      startTime: "2026-12-01T15:00:00.000Z",
      endTime: "2026-12-01T15:30:00.000Z",
      status: "ACCEPTED",
      eventTypeId: 7,
      updatedAt: "2026-11-25T10:00:00.000Z",
      attendees: [{ email: " Ada@Example.test ", name: "Ada" }],
      metadata: { provena_ref: "AbCdEfGhIjKlMnOpQrStUv" },
      ...payload,
    },
  });

  it("projects a booking webhook to the common shape", () => {
    const { adapter } = adapterWith([]);
    expect(adapter.projectPayload(body("BOOKING_RESCHEDULED"))).toEqual({
      uid: "b1",
      previousUid: "b0",
      status: "accepted",
      startAt: "2026-12-01T15:00:00.000Z",
      endAt: "2026-12-01T15:30:00.000Z",
      eventTypeRef: "7",
      attendeeEmails: ["ada@example.test"],
      declinedAttendeeEmails: [],
      provenaRef: "AbCdEfGhIjKlMnOpQrStUv",
      providerUpdatedAt: "2026-11-25T10:00:00.000Z",
    });
    expect(
      adapter.projectPayload(body("BOOKING_CANCELLED", { eventTypeId: null })),
    ).toMatchObject({
      status: "cancelled",
      eventTypeRef: null,
      startAt: "2026-12-01T15:00:00.000Z",
    });
  });

  it("returns null for a ping, an unsubscribed trigger or a malformed body", () => {
    const { adapter } = adapterWith([]);
    expect(adapter.projectPayload(body("PING"))).toBeNull();
    expect(adapter.projectPayload(body("MEETING_ENDED"))).toBeNull();
    expect(
      adapter.projectPayload(body("BOOKING_CREATED", { uid: "bad uid" })),
    ).toBeNull();
    expect(adapter.projectPayload(null)).toBeNull();
    expect(adapter.projectPayload("BOOKING_CREATED")).toBeNull();
  });
});

describe("unavailable cal.com booking adapter", () => {
  it("fails every call closed and projects nothing", async () => {
    const adapter = unavailableCalcomBookingAdapter;
    const stored = {
      authKind: "api_key",
      callbackUrl,
      id: null,
      creator: null,
      resourceId: null,
    } as const;
    const results = await Promise.all([
      adapter.obtainTokens({ kind: "api_key", apiKey: "cal_live_key" }),
      adapter.refreshTokens("rt"),
      adapter.readProfile("k"),
      adapter.createSubscription("k", {
        authKind: "api_key",
        callbackUrl,
        secret: "s",
        profile,
      }),
      adapter.checkSubscription("k", stored),
      adapter.deleteSubscription("k", stored),
      adapter.listChanges("k", {
        ...window,
        pageToken: null,
      }),
    ]);
    expect(adapter.provider).toBe("calcom");
    for (const result of results)
      expect(result).toEqual({
        outcome: "failed",
        errorCode: "calcom_unconfigured",
        retryable: false,
      });
    expect(
      adapter.projectPayload({ triggerEvent: "BOOKING_CREATED" }),
    ).toBeNull();
  });
});
