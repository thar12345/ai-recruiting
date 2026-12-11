import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createGoogleCalendarFromSender,
  type GoogleCalendarAdapter,
} from "../../src/google-calendar/execution.ts";
import {
  googleCalendarAuthorizeUrl,
  googleCalendarCallbackPath,
  googleCalendarOAuthCallbackSchema,
} from "../../src/google-calendar/ingress.ts";
import { parseGoogleCalendarEvent } from "../../src/google-calendar/contract.ts";

const clientId = "synthetic-client.apps.googleusercontent.example.test";
// What every events.list request asks for, in either mode.
const eventsListParams = {
  maxResults: "2500",
  maxAttendees: "250",
  showDeleted: "true",
  fields:
    "items(id,status,start,end,updated,recurrence,recurringEventId,organizer(email,self),attendees(email,self,resource,responseStatus),attendeesOmitted),nextPageToken,nextSyncToken",
};
const clientSecret = "synthetic-client-secret";
const redirectUri = "https://app.example.test/connect/google-calendar/callback";
const calendarScope =
  "https://www.googleapis.com/auth/calendar.events.owned.readonly";
const fixedNow = new Date("2026-12-10T12:00:00.000Z");
const challenge = "A".repeat(43);

type Recorded = { url: URL; init: RequestInit };
type Reply = Response | (() => Promise<Response>) | Error;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function scripted(...replies: Reply[]) {
  const calls: Recorded[] = [];
  const adapter = createGoogleCalendarFromSender(
    async (url, init) => {
      calls.push({ url: new URL(url), init });
      const reply = replies.shift();
      if (reply === undefined) throw new Error("unexpected request");
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply() : reply;
    },
    { clientId, clientSecret, redirectUri, now: () => fixedNow },
  );
  return { adapter, calls };
}

function form(call: Recorded | undefined): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(String(call?.init.body)));
}

function header(call: Recorded | undefined, name: string): string | null {
  return new Headers(call?.init.headers).get(name);
}

function idToken(payload: Record<string, unknown>): string {
  const segment = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${segment({ alg: "RS256" })}.${segment(payload)}.c2ln`;
}

const validIdToken = idToken({
  iss: "https://accounts.google.com",
  aud: clientId,
  sub: "100000000000000000001",
  email: "hm@example.test",
});

function tokenResponse(overrides: Record<string, unknown> = {}): Response {
  return json(200, {
    access_token: "synthetic-access",
    expires_in: 3599,
    refresh_token: "synthetic-refresh",
    scope: `${calendarScope} openid https://www.googleapis.com/auth/userinfo.email`,
    token_type: "Bearer",
    id_token: validIdToken,
    ...overrides,
  });
}

const exchange = (adapter: GoogleCalendarAdapter) =>
  adapter.obtainTokens({
    kind: "authorization_code",
    code: "synthetic-code",
    verifier: "synthetic-verifier",
  });

const event = (overrides: Record<string, unknown> = {}) => ({
  kind: "calendar#event",
  etag: '"1"',
  id: "evtconfirmed0001",
  status: "confirmed",
  summary: "Synthetic interview",
  description: "Synthetic agenda",
  start: { dateTime: "2026-12-14T15:00:00-05:00", timeZone: "America/Toronto" },
  end: { dateTime: "2026-12-14T15:30:00-05:00", timeZone: "America/Toronto" },
  updated: "2026-12-10T12:00:00.000Z",
  organizer: { email: "hm@example.test", displayName: "Synthetic", self: true },
  attendees: [
    { email: "hm@example.test", self: true, responseStatus: "accepted" },
    {
      email: "Candidate@Example.com",
      displayName: "Synthetic Person",
      comment: "Synthetic note",
      responseStatus: "accepted",
    },
  ],
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("googleCalendarAuthorizeUrl", () => {
  it("asks for offline PKCE consent with the narrow calendar scope", () => {
    const url = new URL(
      googleCalendarAuthorizeUrl({
        clientId,
        redirectUri,
        state: "s".repeat(43),
        codeChallenge: challenge,
      }),
    );
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: `${calendarScope} openid email`,
      access_type: "offline",
      prompt: "consent",
      state: "s".repeat(43),
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    expect(url.searchParams.has("include_granted_scopes")).toBe(false);
  });

  it("adds a login hint only when given and refuses a malformed challenge", () => {
    const url = new URL(
      googleCalendarAuthorizeUrl({
        clientId,
        redirectUri,
        state: "s".repeat(43),
        codeChallenge: challenge,
        loginHint: "hm@example.test",
      }),
    );
    expect(url.searchParams.get("login_hint")).toBe("hm@example.test");
    expect(() =>
      googleCalendarAuthorizeUrl({
        clientId,
        redirectUri,
        state: "s".repeat(43),
        codeChallenge: "plain-verifier",
      }),
    ).toThrow("google_calendar_code_challenge_invalid");
  });

  it("names the callback path web registers", () => {
    expect(googleCalendarCallbackPath).toBe(
      "/connect/google-calendar/callback",
    );
  });

  it("reads the callback and drops unknown parameters", () => {
    expect(
      googleCalendarOAuthCallbackSchema.parse({
        code: "4/synthetic",
        state: "s".repeat(43),
        scope: calendarScope,
        authuser: "0",
        hd: "example.test",
      }),
    ).toEqual({
      code: "4/synthetic",
      state: "s".repeat(43),
      scope: calendarScope,
    });
    expect(
      googleCalendarOAuthCallbackSchema.parse({
        error: "access_denied",
        state: "s".repeat(43),
      }),
    ).toEqual({ error: "access_denied", state: "s".repeat(43) });
  });
});

describe("obtainTokens", () => {
  it("sends the PKCE verifier and the client secret as a form", async () => {
    const { adapter, calls } = scripted(tokenResponse());
    await expect(exchange(adapter)).resolves.toEqual({
      outcome: "ok",
      value: {
        accessToken: "synthetic-access",
        refreshToken: "synthetic-refresh",
        expiresAt: new Date(fixedNow.getTime() + 3599 * 1000),
      },
    });
    expect(calls[0]?.url.href).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.redirect).toBe("error");
    expect(header(calls[0], "content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(form(calls[0])).toEqual({
      grant_type: "authorization_code",
      code: "synthetic-code",
      code_verifier: "synthetic-verifier",
      redirect_uri: redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
    });
  });

  it("refuses a grant without the calendar scope", async () => {
    const { adapter } = scripted(
      tokenResponse({
        scope: "openid https://www.googleapis.com/auth/userinfo.email",
      }),
    );
    await expect(exchange(adapter)).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_scope_missing",
      retryable: false,
    });
  });

  it("refuses an id token for another audience or issuer", async () => {
    for (const payload of [
      { iss: "https://accounts.google.com", aud: "other-client", sub: "1" },
      { iss: "https://issuer.example.test", aud: clientId, sub: "1" },
    ]) {
      const { adapter } = scripted(
        tokenResponse({ id_token: idToken(payload) }),
      );
      await expect(exchange(adapter)).resolves.toEqual({
        outcome: "failed",
        errorCode: "google_calendar_id_token_invalid",
        retryable: false,
      });
    }
  });

  it("refuses a grant with no refresh token", async () => {
    const { adapter } = scripted(tokenResponse({ refresh_token: undefined }));
    await expect(exchange(adapter)).resolves.toMatchObject({
      outcome: "failed",
      errorCode: "google_calendar_refresh_token_missing",
    });
  });

  it("treats a spent code as a refused credential", async () => {
    const { adapter } = scripted(
      json(400, { error: "invalid_grant", error_description: "Synthetic" }),
    );
    await expect(exchange(adapter)).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
      step: "exchange",
    });
  });

  it("refuses an API key or a missing verifier without calling Google", async () => {
    const { adapter, calls } = scripted();
    await expect(
      adapter.obtainTokens({ kind: "api_key", apiKey: "synthetic" }),
    ).resolves.toMatchObject({
      errorCode: "google_calendar_credential_unsupported",
    });
    await expect(
      adapter.obtainTokens({
        kind: "authorization_code",
        code: "synthetic-code",
        verifier: null,
      }),
    ).resolves.toMatchObject({ errorCode: "google_calendar_verifier_missing" });
    expect(calls).toHaveLength(0);
  });
});

describe("refreshTokens", () => {
  it("returns no refresh token when Google did not rotate it", async () => {
    const { adapter, calls } = scripted(
      tokenResponse({ refresh_token: undefined, id_token: undefined }),
    );
    await expect(adapter.refreshTokens("synthetic-refresh")).resolves.toEqual({
      outcome: "ok",
      value: {
        accessToken: "synthetic-access",
        refreshToken: null,
        expiresAt: new Date(fixedNow.getTime() + 3599 * 1000),
      },
    });
    expect(form(calls[0])).toEqual({
      grant_type: "refresh_token",
      refresh_token: "synthetic-refresh",
      client_id: clientId,
      client_secret: clientSecret,
    });
  });

  it.each(["invalid_grant", "admin_policy_enforced"])(
    "treats %s as a revoked credential",
    async (error) => {
      const { adapter } = scripted(json(400, { error }));
      await expect(adapter.refreshTokens("synthetic-refresh")).resolves.toEqual(
        {
          outcome: "unauthorized",
          status: 401,
          step: "refresh",
        },
      );
    },
  );

  it("does not revoke the connection for Provena's own client fault", async () => {
    const { adapter } = scripted(json(401, { error: "invalid_client" }));
    await expect(adapter.refreshTokens("synthetic-refresh")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_client_rejected",
      retryable: false,
    });
  });

  it("retries an outage", async () => {
    const { adapter } = scripted(new Response(null, { status: 503 }));
    await expect(adapter.refreshTokens("synthetic-refresh")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
  });
});

describe("readProfile", () => {
  it("reads the OpenID user and a verified, lower-cased email", async () => {
    const { adapter, calls } = scripted(
      json(200, {
        sub: "100000000000000000001",
        email: "HM@Example.test",
        email_verified: true,
        picture: "https://images.example.test/synthetic.png",
      }),
    );
    await expect(adapter.readProfile("synthetic-access")).resolves.toEqual({
      outcome: "ok",
      value: { id: "100000000000000000001", email: "hm@example.test" },
    });
    expect(calls[0]?.url.href).toBe(
      "https://openidconnect.googleapis.com/v1/userinfo",
    );
    expect(header(calls[0], "authorization")).toBe("Bearer synthetic-access");
  });

  it("drops an unverified email", async () => {
    const { adapter } = scripted(
      json(200, {
        sub: "100000000000000000001",
        email: "hm@example.test",
        email_verified: false,
      }),
    );
    await expect(adapter.readProfile("synthetic-access")).resolves.toEqual({
      outcome: "ok",
      value: { id: "100000000000000000001", email: null },
    });
  });

  it("reports a refused token", async () => {
    const { adapter } = scripted(json(401, { error: { code: 401 } }));
    await expect(adapter.readProfile("synthetic-access")).resolves.toEqual({
      outcome: "unauthorized",
      status: 401,
      step: "profile",
    });
  });
});

describe("listEventsPage", () => {
  it("reads a first sync from the window start", async () => {
    const { adapter, calls } = scripted(
      json(200, { items: [event()], nextPageToken: "page-2" }),
    );
    const result = await adapter.listEventsPage(
      "synthetic-access",
      { mode: "full", timeMin: "2026-11-10T12:00:00.000Z" },
      null,
    );
    expect(result).toMatchObject({
      outcome: "ok",
      value: { nextPageToken: "page-2", nextSyncToken: null },
    });
    expect(`${calls[0]?.url.origin}${calls[0]?.url.pathname}`).toBe(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    );
    expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({
      ...eventsListParams,
      timeMin: "2026-11-10T12:00:00.000Z",
    });
  });

  it("reads an incremental page with deletions", async () => {
    const { adapter, calls } = scripted(
      json(200, {
        items: [
          {
            kind: "calendar#event",
            etag: '"2"',
            id: "evtgone0001",
            status: "cancelled",
          },
        ],
        nextSyncToken: "sync-2",
      }),
    );
    const result = await adapter.listEventsPage(
      "synthetic-access",
      { mode: "incremental", syncToken: "sync-1" },
      "page-3",
    );
    expect(result).toEqual({
      outcome: "ok",
      value: {
        events: [{ id: "evtgone0001", status: "cancelled" }],
        nextPageToken: null,
        nextSyncToken: "sync-2",
      },
    });
    expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({
      ...eventsListParams,
      syncToken: "sync-1",
      pageToken: "page-3",
    });
  });

  it("answers a 410 as an invalid sync token", async () => {
    const { adapter } = scripted(json(410, { error: { code: 410 } }));
    await expect(
      adapter.listEventsPage(
        "synthetic-access",
        { mode: "incremental", syncToken: "sync-1" },
        null,
      ),
    ).resolves.toEqual({ outcome: "sync_token_invalid" });
  });

  it("keeps only the fields the projection reads", async () => {
    const { adapter } = scripted(
      json(200, { items: [event()], nextSyncToken: "s" }),
    );
    const result = await adapter.listEventsPage(
      "synthetic-access",
      { mode: "full", timeMin: "2026-11-10T12:00:00.000Z" },
      null,
    );
    if (result.outcome !== "ok") throw new Error("expected a page");
    expect(result.value.events).toEqual([
      {
        id: "evtconfirmed0001",
        status: "confirmed",
        start: { dateTime: "2026-12-14T15:00:00-05:00" },
        end: { dateTime: "2026-12-14T15:30:00-05:00" },
        updated: "2026-12-10T12:00:00.000Z",
        organizer: { email: "hm@example.test", self: true },
        attendees: [
          { email: "hm@example.test", self: true, responseStatus: "accepted" },
          { email: "Candidate@Example.com", responseStatus: "accepted" },
        ],
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Synthetic/u);
  });

  it("skips an item it cannot read instead of failing the page", async () => {
    const { adapter } = scripted(
      json(200, {
        items: [event({ id: "bad id!" }), event({ id: "evtgood0001" })],
      }),
    );
    const result = await adapter.listEventsPage(
      "synthetic-access",
      { mode: "full", timeMin: "2026-11-10T12:00:00.000Z" },
      null,
    );
    if (result.outcome !== "ok") throw new Error("expected a page");
    expect(result.value.events.map((item) => item.id)).toEqual(["evtgood0001"]);
  });

  it("retries a 403 rate limit and degrades on any other 403 without revoking", async () => {
    const { adapter } = scripted(
      json(403, {
        error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] },
      }),
      json(403, {
        error: { code: 403, errors: [{ reason: "insufficientPermissions" }] },
      }),
      json(403, {
        error: { code: 403, errors: [{ reason: "accessNotConfigured" }] },
      }),
    );
    const query = {
      mode: "full",
      timeMin: "2026-11-10T12:00:00.000Z",
    } as const;
    await expect(
      adapter.listEventsPage("synthetic-access", query, null),
    ).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_rate_limited",
      retryable: true,
    });
    for (let index = 0; index < 2; index += 1)
      await expect(
        adapter.listEventsPage("synthetic-access", query, null),
      ).resolves.toEqual({
        outcome: "failed",
        errorCode: "google_calendar_forbidden",
        retryable: false,
      });
  });
});

describe("parseGoogleCalendarEvent", () => {
  it("reads only the first 250 attendees and defaults a missing status", () => {
    const attendees = Array.from({ length: 300 }, (_, index) => ({
      email: `person${index}@example.test`,
    }));
    const parsed = parseGoogleCalendarEvent(
      event({ status: undefined, attendees }),
    );
    expect(parsed?.status).toBe("confirmed");
    expect(parsed?.attendees).toHaveLength(250);
  });

  it("drops an unknown response status but keeps the attendee", () => {
    const parsed = parseGoogleCalendarEvent(
      event({
        attendees: [
          { email: "candidate@example.com", responseStatus: "maybe" },
        ],
      }),
    );
    expect(parsed?.attendees).toEqual([{ email: "candidate@example.com" }]);
  });

  it("reads a malformed cancellation by its id", () => {
    expect(
      parseGoogleCalendarEvent({
        id: "evtgone0001",
        status: "cancelled",
        start: 7,
      }),
    ).toEqual({ id: "evtgone0001", status: "cancelled" });
    expect(parseGoogleCalendarEvent({ id: "evt0001", start: 7 })).toBeNull();
  });
});

describe("listChanges", () => {
  const query = {
    cursor: null,
    windowStart: "2026-11-10T12:00:00.000Z",
    pageToken: null,
    providerUserId: null,
    candidateEmails: ["CANDIDATE@example.com"],
  };

  it("projects a first-sync page onto candidate bookings", async () => {
    const { adapter, calls } = scripted(
      json(200, { items: [event()], nextSyncToken: "sync-1" }),
    );
    await expect(
      adapter.listChanges("synthetic-access", query),
    ).resolves.toEqual({
      outcome: "ok",
      value: {
        changes: [
          {
            uid: "evtconfirmed0001",
            previousUid: null,
            status: "accepted",
            startAt: "2026-12-14T15:00:00-05:00",
            endAt: "2026-12-14T15:30:00-05:00",
            eventTypeRef: null,
            attendeeEmails: ["candidate@example.com"],
            declinedAttendeeEmails: [],
            provenaRef: null,
            providerUpdatedAt: "2026-12-10T12:00:00.000Z",
          },
        ],
        nextPageToken: null,
        nextCursor: "sync-1",
      },
    });
    expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({
      ...eventsListParams,
      timeMin: query.windowStart,
    });
  });

  it("syncs incrementally from the cursor and drops it on a 410", async () => {
    const { adapter, calls } = scripted(json(410, {}));
    await expect(
      adapter.listChanges("synthetic-access", {
        ...query,
        cursor: "sync-1",
        pageToken: "page-2",
      }),
    ).resolves.toEqual({ outcome: "cursor_invalid" });
    expect(Object.fromEntries(calls[0]?.url.searchParams ?? [])).toEqual({
      ...eventsListParams,
      syncToken: "sync-1",
      pageToken: "page-2",
    });
  });
});

describe("channels", () => {
  it("watches the primary calendar with a fresh channel id and the secret as token", async () => {
    const expiration = String(fixedNow.getTime() + 604_800_000);
    let channelId = "";
    const { adapter, calls } = scripted(async () => {
      channelId = String(JSON.parse(String(calls[0]?.init.body)).id);
      return json(200, {
        kind: "api#channel",
        id: channelId,
        resourceId: "synthetic-resource",
        resourceUri:
          "https://www.googleapis.com/calendar/v3/calendars/primary/events",
        expiration,
      });
    });
    const result = await adapter.createSubscription("synthetic-access", {
      authKind: "oauth",
      callbackUrl:
        "https://workers.example.test/api/webhooks/google-calendar/x",
      secret: "synthetic-channel-token",
      profile: { id: "100000000000000000001", email: null },
    });
    expect(channelId).toMatch(/^[0-9a-f-]{36}$/u);
    expect(result).toEqual({
      outcome: "ok",
      value: {
        id: channelId,
        creator: null,
        resourceId: "synthetic-resource",
        expiresAt: new Date(Number(expiration)),
      },
    });
    expect(calls[0]?.url.href).toBe(
      "https://www.googleapis.com/calendar/v3/calendars/primary/events/watch",
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      id: channelId,
      type: "web_hook",
      address: "https://workers.example.test/api/webhooks/google-calendar/x",
      token: "synthetic-channel-token",
    });
  });

  it("refuses a channel Google answered for another id, and a plain-http address", async () => {
    const { adapter } = scripted(
      json(200, { id: "other-channel", resourceId: "r", expiration: "1" }),
    );
    const channel = {
      channelId: "channel-1",
      token: "synthetic-channel-token",
      address: "https://workers.example.test/hook",
    };
    await expect(
      adapter.watchCalendar("synthetic-access", channel),
    ).resolves.toMatchObject({
      errorCode: "google_calendar_response_invalid",
    });
    await expect(
      adapter.watchCalendar("synthetic-access", {
        ...channel,
        address: "http://workers.example.test/hook",
      }),
    ).resolves.toMatchObject({ errorCode: "google_calendar_callback_invalid" });
  });

  it("stops a channel, counting one already gone as stopped, and never revokes", async () => {
    const { adapter, calls } = scripted(
      new Response(null, { status: 204 }),
      json(404, { error: { code: 404 } }),
    );
    const stored = {
      authKind: "oauth",
      callbackUrl: "https://workers.example.test/hook",
      id: "channel-1",
      creator: null,
      resourceId: "synthetic-resource",
    } as const;
    await expect(
      adapter.deleteSubscription("synthetic-access", stored),
    ).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    await expect(
      adapter.deleteSubscription("synthetic-access", stored),
    ).resolves.toEqual({
      outcome: "ok",
      value: null,
    });
    expect(calls.map((call) => call.url.href)).toEqual([
      "https://www.googleapis.com/calendar/v3/channels/stop",
      "https://www.googleapis.com/calendar/v3/channels/stop",
    ]);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      id: "channel-1",
      resourceId: "synthetic-resource",
    });
    await expect(
      adapter.deleteSubscription("synthetic-access", {
        ...stored,
        resourceId: null,
      }),
    ).resolves.toEqual({ outcome: "ok", value: null });
    expect(calls).toHaveLength(2);
  });

  it("cannot read a channel back and reads no delivery body", async () => {
    const { adapter, calls } = scripted();
    await expect(
      adapter.checkSubscription("synthetic-access", {
        authKind: "oauth",
        callbackUrl: "https://workers.example.test/hook",
        id: "channel-1",
        creator: null,
        resourceId: "r",
      }),
    ).resolves.toEqual({ outcome: "ok", value: "unknown" });
    expect(adapter.projectPayload({ id: "evt" })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("revokeTokens", () => {
  it("revokes the refresh token in the form body", async () => {
    const { adapter, calls } = scripted(new Response(null, { status: 200 }));
    await expect(
      adapter.revokeTokens({
        accessToken: "synthetic-access",
        refreshToken: "synthetic-refresh",
      }),
    ).resolves.toEqual({ outcome: "ok", value: null });
    expect(calls[0]?.url.href).toBe("https://oauth2.googleapis.com/revoke");
    expect(calls[0]?.url.search).toBe("");
    expect(form(calls[0])).toEqual({ token: "synthetic-refresh" });
  });

  it("falls back to the access token and counts a dead token as revoked", async () => {
    const { adapter, calls } = scripted(json(400, { error: "invalid_token" }));
    await expect(
      adapter.revokeTokens({
        accessToken: "synthetic-access",
        refreshToken: null,
      }),
    ).resolves.toEqual({ outcome: "ok", value: null });
    expect(form(calls[0])).toEqual({ token: "synthetic-access" });
  });

  it("reports another refusal and retries an outage", async () => {
    const { adapter } = scripted(
      json(400, { error: "invalid_request" }),
      new Response(null, { status: 502 }),
    );
    await expect(adapter.revokeToken("synthetic-access")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_revoke_refused",
      retryable: false,
    });
    await expect(adapter.revokeToken("synthetic-access")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_unavailable",
      retryable: true,
    });
  });
});

describe("transport failures", () => {
  it("turns a timeout into a retryable failure", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() =>
      AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
    );
    const { adapter } = scripted(
      new DOMException("The operation was aborted.", "TimeoutError"),
    );
    await expect(adapter.readProfile("synthetic-access")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_timeout",
      retryable: true,
    });
  });

  it("turns a network error into a retryable failure that names nothing", async () => {
    const { adapter } = scripted(
      new TypeError("fetch failed synthetic-access"),
    );
    const result = await adapter.refreshTokens("synthetic-refresh");
    expect(result).toEqual({
      outcome: "failed",
      errorCode: "google_calendar_unreachable",
      retryable: true,
    });
    expect(JSON.stringify(result)).not.toMatch(/synthetic/u);
  });

  it("refuses an oversized or malformed body without echoing it", async () => {
    const { adapter } = scripted(
      new Response("not json synthetic-access", { status: 200 }),
      json(200, { sub: "not-a-number", email: "hm@example.test" }),
    );
    await expect(adapter.readProfile("synthetic-access")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_response_invalid",
      retryable: true,
    });
    await expect(adapter.readProfile("synthetic-access")).resolves.toEqual({
      outcome: "failed",
      errorCode: "google_calendar_response_invalid",
      retryable: false,
    });
  });
});
