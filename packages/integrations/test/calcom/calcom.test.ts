import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  calcomApiKeySchema,
  createCalcomApi,
  createCalcomSecretCipher,
  unavailableCalcomApi,
} from "../../src/calcom/execution.ts";
import {
  calcomAuthorizationUrl,
  calcomOAuthCallbackSchema,
  createCalcomOAuthAttempt,
} from "../../src/calcom/ingress.ts";

const key = () => randomBytes(32).toString("base64");

describe("cal.com secret cipher", () => {
  it("round-trips a secret and never stores it readable", () => {
    const cipher = createCalcomSecretCipher([{ version: 1, key: key() }]);
    const envelope = cipher.encrypt("api_key", "cal_live_0123456789abcdef");
    expect(envelope).toMatch(
      /^v1\.1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,8192}$/u,
    );
    expect(envelope).not.toContain("0123456789abcdef");
    expect(cipher.decrypt("api_key", envelope)).toBe(
      "cal_live_0123456789abcdef",
    );
    expect(cipher.encrypt("api_key", "same")).not.toBe(
      cipher.encrypt("api_key", "same"),
    );
  });

  it("refuses another purpose, a tampered body, another key and junk", () => {
    const cipher = createCalcomSecretCipher([{ version: 1, key: key() }]);
    const envelope = cipher.encrypt("access_token", "token-value");
    expect(cipher.decrypt("refresh_token", envelope)).toBeNull();
    const last = envelope.at(-1) === "A" ? "B" : "A";
    expect(
      cipher.decrypt("access_token", envelope.slice(0, -1) + last),
    ).toBeNull();
    const other = createCalcomSecretCipher([{ version: 1, key: key() }]);
    expect(other.decrypt("access_token", envelope)).toBeNull();
    expect(cipher.decrypt("access_token", "cal_live_plain")).toBeNull();
    expect(
      cipher.decrypt("access_token", envelope.replace("v1.1.", "v1.2.")),
    ).toBeNull();
  });

  it("reads envelopes under a retired key after rotation", () => {
    const old = key();
    const before = createCalcomSecretCipher([{ version: 1, key: old }]);
    const envelope = before.encrypt("webhook_secret", "secret");
    const after = createCalcomSecretCipher([
      { version: 2, key: key() },
      { version: 1, key: old },
    ]);
    expect(after.decrypt("webhook_secret", envelope)).toBe("secret");
    expect(after.encrypt("webhook_secret", "x")).toMatch(/^v1\.2\./u);
  });

  it("rejects a key that is not 32 bytes of base64", () => {
    expect(() =>
      createCalcomSecretCipher([{ version: 1, key: "short" }]),
    ).toThrow("calcom_cipher_key_invalid");
    expect(() => createCalcomSecretCipher([])).toThrow();
  });
});

describe("cal.com ingress helpers", () => {
  it("builds an authorization URL with state and no PKCE challenge", () => {
    const attempt = createCalcomOAuthAttempt();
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

type Call = Readonly<{ url: string; init: RequestInit }>;

function fakeFetch(responses: readonly Response[]) {
  const calls: Call[] = [];
  const fetchApi = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses[calls.length - 1];
    if (next === undefined) throw new Error("no response");
    return next;
  }) as typeof fetch;
  return { calls, fetchApi };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("cal.com API adapter", () => {
  it("reads the profile with the bearer credential", async () => {
    const { calls, fetchApi } = fakeFetch([
      json(200, {
        status: "success",
        data: { id: 42, email: "Lee@Example.com" },
      }),
    ]);
    const api = createCalcomApi({ fetchApi, oauth: null });
    await expect(api.getProfile("cal_live_key")).resolves.toEqual({
      outcome: "ok",
      value: { id: 42, email: "lee@example.com" },
    });
    expect(calls[0]?.url).toBe("https://api.cal.com/v2/me");
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(
      "Bearer cal_live_key",
    );
  });

  it("classifies refusals, outages and malformed answers by code only", async () => {
    const { fetchApi } = fakeFetch([
      json(401, { error: "nope" }),
      json(503, {}),
      json(400, {}),
      json(200, { status: "success", data: { id: "x" } }),
    ]);
    const api = createCalcomApi({ fetchApi, oauth: null });
    await expect(api.getProfile("k")).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
    });
    await expect(api.getProfile("k")).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_unavailable",
      retryable: true,
    });
    await expect(api.getProfile("k")).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_http_400",
      retryable: false,
    });
    await expect(api.getProfile("k")).resolves.toEqual({
      outcome: "failed",
      errorCode: "calcom_response_invalid",
      retryable: false,
    });
  });

  it("creates a booking webhook with Provena's own secret", async () => {
    const { calls, fetchApi } = fakeFetch([
      json(201, {
        status: "success",
        data: { id: 77, subscriberUrl: "https://w.example/x" },
      }),
    ]);
    const api = createCalcomApi({ fetchApi, oauth: null });
    await expect(
      api.createWebhook("k", {
        subscriberUrl: "https://w.example/x",
        secret: "s3cret",
      }),
    ).resolves.toEqual({ outcome: "ok", value: { id: "77" } });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      active: true,
      subscriberUrl: "https://w.example/x",
      triggers: ["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"],
      secret: "s3cret",
    });
  });

  it("treats a missing webhook as already deleted and refuses a strange id", async () => {
    const { calls, fetchApi } = fakeFetch([json(404, {})]);
    const api = createCalcomApi({ fetchApi, oauth: null });
    await expect(api.deleteWebhook("k", "77")).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    await expect(api.deleteWebhook("k", "../me")).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_webhook_id_invalid",
    });
    expect(calls).toHaveLength(1);
  });

  it("exchanges an OAuth code with the client secret and no verifier", async () => {
    const { calls, fetchApi } = fakeFetch([
      json(200, { access_token: "at", refresh_token: "rt", expires_in: 3600 }),
    ]);
    const now = new Date("2026-11-25T00:00:00.000Z");
    const api = createCalcomApi({
      fetchApi,
      now: () => now,
      oauth: {
        clientId: "id",
        clientSecret: "secret",
        redirectUri: "https://a.example/cb",
      },
    });
    await expect(
      api.exchangeAuthorizationCode("code", "verifier"),
    ).resolves.toEqual({
      outcome: "ok",
      value: {
        accessToken: "at",
        refreshToken: "rt",
        expiresAt: new Date("2026-11-25T01:00:00.000Z"),
      },
    });
    const form = new URLSearchParams(String(calls[0]?.init.body));
    expect(form.has("code_verifier")).toBe(false);
    expect(form.get("client_secret")).toBe("secret");
    expect(form.get("client_id")).toBe("id");
    expect(form.get("redirect_uri")).toBe("https://a.example/cb");
    expect(form.get("grant_type")).toBe("authorization_code");
  });

  it("fails closed without OAuth configuration or a key", async () => {
    const { calls, fetchApi } = fakeFetch([]);
    const api = createCalcomApi({ fetchApi, oauth: null });
    await expect(
      api.exchangeAuthorizationCode("c", null),
    ).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "calcom_oauth_unconfigured",
    });
    expect(calls).toHaveLength(0);
    await expect(unavailableCalcomApi.getProfile("k")).resolves.toMatchObject({
      outcome: "failed",
      retryable: false,
    });
  });
});

describe("cal.com bookings list", () => {
  it("reads one page with the versioned header and projects each booking", async () => {
    const { calls, fetchApi } = fakeFetch([
      json(200, {
        status: "success",
        data: [
          {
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
          },
          { uid: "bad uid", start: "x" },
        ],
        pagination: { hasNextPage: true },
      }),
    ]);
    const api = createCalcomApi({ fetchApi, oauth: null });
    const result = await api.listBookings("k", {
      updatedSince: "2026-11-24T00:00:00.000Z",
      page: 2,
    });
    expect(result).toEqual({
      outcome: "ok",
      value: {
        hasMore: true,
        bookings: [
          {
            uid: "b1",
            previousUid: "b0",
            status: "accepted",
            startAt: "2026-12-01T15:00:00.000Z",
            endAt: "2026-12-01T15:30:00.000Z",
            eventTypeId: 7,
            attendeeEmails: ["ada@example.test"],
            provenaRef: "AbCdEfGhIjKlMnOpQrStUv",
            providerUpdatedAt: "2026-11-25T10:00:00.000Z",
          },
        ],
      },
    });
    const url = new URL(calls[0]?.url ?? "");
    expect(url.pathname).toBe("/v2/bookings");
    expect(url.searchParams.get("afterUpdatedAt")).toBe(
      "2026-11-24T00:00:00.000Z",
    );
    expect(url.searchParams.get("skip")).toBe("200");
    expect(new Headers(calls[0]?.init.headers).get("cal-api-version")).toBe(
      "2024-08-13",
    );
    expect(JSON.stringify(result)).not.toContain("Intro with Ada");
  });
});
