/** Synthetic addresses only: never a deliverable inbox. */
export const googleCalendarFixtureEmails = Object.freeze({
  candidate: "candidate@example.com",
  otherCandidate: "second.candidate@example.com",
  hiringManager: "hm@example.test",
  colleague: "colleague@example.test",
  room: "room-4a@resource.calendar.example.test",
});

const emails = googleCalendarFixtureEmails;

// Fields the adapter must strip ride along on purpose.
const noise = Object.freeze({
  kind: "calendar#event",
  etag: '"3400000000000000"',
  summary: "Synthetic interview",
  description: "Synthetic agenda text",
  location: "Synthetic room",
  htmlLink: "https://calendar.example.test/event?eid=synthetic",
  hangoutLink: "https://meet.example.test/synthetic",
  creator: { email: emails.hiringManager, self: true },
  iCalUID: "synthetic@example.test",
  sequence: 0,
  reminders: { useDefault: true },
});

const timeWindow = Object.freeze({
  start: { dateTime: "2026-12-14T15:00:00-05:00", timeZone: "America/Toronto" },
  end: { dateTime: "2026-12-14T15:30:00-05:00", timeZone: "America/Toronto" },
});

const organizerSelf = Object.freeze({
  email: emails.hiringManager,
  displayName: "Synthetic Manager",
  self: true,
});

function attendee(
  email: string,
  responseStatus: string,
  extra: Readonly<Record<string, unknown>> = {},
) {
  return { email, responseStatus, displayName: "Synthetic Person", ...extra };
}

const managerAccepted = attendee(emails.hiringManager, "accepted", {
  self: true,
  organizer: true,
});
const candidateAccepted = attendee(emails.candidate, "accepted", {
  comment: "Synthetic note",
});

/**
 * Google Calendar events.list items in every shape the sync meets, written
 * from the Calendar API reference and the PRO-825 spike (documented,
 * synthetic, December 2026). They prove the adapter's parsing and the
 * projection's rules, not Google's current behaviour.
 */
export const googleCalendarEventFixtures = Object.freeze({
  confirmed: {
    ...noise,
    id: "evtconfirmed0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:00:00.000Z",
    organizer: organizerSelf,
    attendees: [managerAccepted, candidateAccepted],
  },
  tentative: {
    ...noise,
    id: "evttentative0001",
    status: "tentative",
    ...timeWindow,
    updated: "2026-12-10T12:01:00.000Z",
    organizer: organizerSelf,
    attendees: [managerAccepted, attendee(emails.candidate, "needsAction")],
  },
  cancelledTombstone: {
    kind: "calendar#event",
    etag: '"3400000000000001"',
    id: "evtconfirmed0001",
    status: "cancelled",
  },
  cancelledFull: {
    ...noise,
    id: "evtcancelled0001",
    status: "cancelled",
    ...timeWindow,
    updated: "2026-12-10T12:02:00.000Z",
    organizer: organizerSelf,
    attendees: [managerAccepted, candidateAccepted],
  },
  recurringMaster: {
    ...noise,
    id: "evtrecurring0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:03:00.000Z",
    recurrence: ["RRULE:FREQ=WEEKLY;COUNT=4"],
    organizer: organizerSelf,
    attendees: [managerAccepted, candidateAccepted],
  },
  recurringInstance: {
    ...noise,
    id: "evtrecurring0001_20261214T200000Z",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:03:00.000Z",
    recurringEventId: "evtrecurring0001",
    originalStartTime: timeWindow.start,
    organizer: organizerSelf,
    attendees: [managerAccepted, candidateAccepted],
  },
  allDay: {
    ...noise,
    id: "evtallday0001",
    status: "confirmed",
    start: { date: "2026-12-14" },
    end: { date: "2026-12-15" },
    updated: "2026-12-10T12:04:00.000Z",
    organizer: organizerSelf,
    attendees: [managerAccepted, candidateAccepted],
  },
  managerDeclined: {
    ...noise,
    id: "evtmgrdeclined0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:05:00.000Z",
    organizer: { email: emails.colleague },
    attendees: [
      attendee(emails.hiringManager, "declined", { self: true }),
      candidateAccepted,
      attendee(emails.colleague, "accepted", { organizer: true }),
    ],
  },
  candidateDeclined: {
    ...noise,
    id: "evtcanddeclined0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:06:00.000Z",
    organizer: organizerSelf,
    attendees: [managerAccepted, attendee(emails.candidate, "declined")],
  },
  organizerCandidate: {
    ...noise,
    id: "evtcandorganizer0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:07:00.000Z",
    organizer: { email: emails.candidate, displayName: "Synthetic Person" },
    attendees: [attendee(emails.hiringManager, "accepted", { self: true })],
  },
  roomAttendee: {
    ...noise,
    id: "evtroom0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:08:00.000Z",
    organizer: organizerSelf,
    attendees: [
      managerAccepted,
      candidateAccepted,
      attendee(emails.room, "accepted", { resource: true }),
    ],
  },
  // More attendees than `maxAttendees`; Google truncates it in the response.
  largeMeeting: {
    ...noise,
    id: "evtlarge0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:10:00.000Z",
    organizer: organizerSelf,
    attendees: [
      managerAccepted,
      ...Array.from({ length: 250 }, (_, index) =>
        attendee(`guest${index}@example.test`, "accepted"),
      ),
      candidateAccepted,
    ],
  },
  nonCandidate: {
    ...noise,
    id: "evtnoncandidate0001",
    status: "confirmed",
    ...timeWindow,
    updated: "2026-12-10T12:09:00.000Z",
    organizer: organizerSelf,
    attendees: [managerAccepted, attendee(emails.colleague, "accepted")],
  },
} as const);

/**
 * Google's `maxAttendees`: an event with more attendees than the limit comes
 * back with only the calendar's own attendee and `attendeesOmitted: true`.
 */
function truncateAttendees(
  item: unknown,
  maxAttendees: string | null,
): unknown {
  const limit = maxAttendees === null ? Number.NaN : Number(maxAttendees);
  if (!Number.isInteger(limit) || typeof item !== "object" || item === null)
    return item;
  const attendees: unknown = Reflect.get(item, "attendees");
  if (!Array.isArray(attendees) || attendees.length <= limit) return item;
  return {
    ...item,
    attendees: attendees.filter(
      (attendee: unknown) =>
        typeof attendee === "object" &&
        attendee !== null &&
        Reflect.get(attendee, "self") === true,
    ),
    attendeesOmitted: true,
  };
}

export type GoogleCalendarFakeEndpoint =
  "token" | "userinfo" | "events" | "watch" | "stop" | "revoke";

/** One request the fake saw. Secrets, codes and tokens are replaced. */
export type GoogleCalendarFakeCall = Readonly<{
  endpoint: GoogleCalendarFakeEndpoint | "unknown";
  method: string;
  authorized: boolean;
  query: Readonly<Record<string, string>>;
  form: Readonly<Record<string, string>> | null;
  json: Readonly<Record<string, unknown>> | null;
}>;

export type GoogleCalendarFakeResponse = Readonly<{
  status: number;
  body?: unknown;
}>;

export type GoogleCalendarFakeEventsPage = Readonly<{
  items: readonly unknown[];
  nextPageToken?: string;
  nextSyncToken?: string;
}>;

type FakeAccount = {
  sub: string;
  email: string;
  emailVerified: boolean;
  scope: string;
};

const secretFields = new Set([
  "client_secret",
  "code",
  "code_verifier",
  "refresh_token",
  "token",
]);
const secret = "[secret]";

const endpoints: Readonly<Record<string, GoogleCalendarFakeEndpoint>> = {
  "https://oauth2.googleapis.com/token": "token",
  "https://openidconnect.googleapis.com/v1/userinfo": "userinfo",
  "https://www.googleapis.com/calendar/v3/calendars/primary/events": "events",
  "https://www.googleapis.com/calendar/v3/calendars/primary/events/watch":
    "watch",
  "https://www.googleapis.com/calendar/v3/channels/stop": "stop",
  "https://oauth2.googleapis.com/revoke": "revoke",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function oauthError(error: string): Response {
  return json(400, { error, error_description: "Synthetic description" });
}

function encodeSegment(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/**
 * An in-memory Google OAuth and Calendar API behind a fetch-compatible
 * function. It checks the client secret and PKCE verifier like Google does,
 * serves scripted events pages, and records each call with secrets replaced.
 */
export class FakeGoogleCalendarApi {
  readonly calls: GoogleCalendarFakeCall[] = [];
  readonly channels = new Map<string, string>();
  private readonly codes = new Map<
    string,
    { verifier: string; account: FakeAccount; idTokenAudience: string }
  >();
  private readonly accessTokens = new Map<string, FakeAccount>();
  private readonly refreshTokens = new Map<string, FakeAccount>();
  private readonly eventPages: (
    GoogleCalendarFakeEventsPage | GoogleCalendarFakeResponse
  )[] = [];
  private readonly failures = new Map<
    GoogleCalendarFakeEndpoint,
    GoogleCalendarFakeResponse | "hang" | "unreachable"
  >();
  private issued = 0;

  constructor(
    private readonly client: Readonly<{
      clientId: string;
      clientSecret: string;
      now?: () => Date;
    }>,
  ) {}

  /** A code that exchanges once, with this verifier, for a grant on the account. */
  addAuthorizationCode(
    code: string,
    verifier: string,
    account: Readonly<{
      sub: string;
      email: string;
      emailVerified?: boolean;
      scope?: string;
      idTokenAudience?: string;
    }>,
  ): void {
    this.codes.set(code, {
      verifier,
      idTokenAudience: account.idTokenAudience ?? this.client.clientId,
      account: {
        sub: account.sub,
        email: account.email,
        emailVerified: account.emailVerified ?? true,
        scope:
          account.scope ??
          "https://www.googleapis.com/auth/calendar.events.owned.readonly openid https://www.googleapis.com/auth/userinfo.email",
      },
    });
  }

  /** A grant issued earlier, reachable by its tokens. */
  addGrant(
    tokens: Readonly<{ accessToken: string; refreshToken: string }>,
    account: Readonly<{ sub: string; email: string; emailVerified?: boolean }>,
  ): void {
    const stored: FakeAccount = {
      sub: account.sub,
      email: account.email,
      emailVerified: account.emailVerified ?? true,
      scope: "",
    };
    this.accessTokens.set(tokens.accessToken, stored);
    this.refreshTokens.set(tokens.refreshToken, stored);
  }

  /** Serves the next events.list request: a page, or a scripted status such as 410. */
  queueEventsPage(
    page: GoogleCalendarFakeEventsPage | GoogleCalendarFakeResponse,
  ): void {
    this.eventPages.push(page);
  }

  /** The next call to the endpoint answers this, hangs until aborted, or cannot connect. */
  failNext(
    endpoint: GoogleCalendarFakeEndpoint,
    failure: GoogleCalendarFakeResponse | "hang" | "unreachable",
  ): void {
    this.failures.set(endpoint, failure);
  }

  isRevoked(token: string): boolean {
    return !this.accessTokens.has(token) && !this.refreshTokens.has(token);
  }

  readonly fetch = async (
    input: string,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = new URL(input);
    const endpoint = endpoints[`${url.origin}${url.pathname}`] ?? "unknown";
    const headers = new Headers(init.headers);
    const bearer = /^Bearer (.+)$/u.exec(
      headers.get("authorization") ?? "",
    )?.[1];
    const rawBody = typeof init.body === "string" ? init.body : null;
    const contentType = headers.get("content-type") ?? "";
    const form = contentType.startsWith("application/x-www-form-urlencoded")
      ? new URLSearchParams(rawBody ?? "")
      : null;
    const body: Record<string, unknown> | null =
      contentType.startsWith("application/json") && rawBody !== null
        ? (JSON.parse(rawBody) as Record<string, unknown>)
        : null;
    this.calls.push(
      Object.freeze({
        endpoint,
        method: init.method ?? "GET",
        authorized: bearer !== undefined,
        query: Object.freeze(Object.fromEntries(url.searchParams)),
        form:
          form === null
            ? null
            : Object.freeze(
                Object.fromEntries(
                  [...form].map(([key, value]) => [
                    key,
                    secretFields.has(key) ? secret : value,
                  ]),
                ),
              ),
        json:
          body === null
            ? null
            : Object.freeze(
                Object.fromEntries(
                  Object.entries(body).map(([key, value]) => [
                    key,
                    key === "token" ? secret : value,
                  ]),
                ),
              ),
      }),
    );
    if (endpoint === "unknown") return json(404, { error: "not_found" });
    const failure = this.failures.get(endpoint);
    if (failure !== undefined) {
      this.failures.delete(endpoint);
      if (failure === "unreachable") throw new TypeError("fetch failed");
      if (failure === "hang") return this.hang(init.signal ?? null);
      return failure.body === undefined
        ? new Response(null, { status: failure.status })
        : json(failure.status, failure.body);
    }
    switch (endpoint) {
      case "token":
        return this.token(form ?? new URLSearchParams());
      case "revoke":
        return this.revoke(form?.get("token") ?? "");
      default:
        break;
    }
    const account =
      bearer === undefined ? undefined : this.accessTokens.get(bearer);
    if (account === undefined)
      return json(401, { error: { code: 401, status: "UNAUTHENTICATED" } });
    switch (endpoint) {
      case "userinfo":
        return json(200, {
          sub: account.sub,
          email: account.email,
          email_verified: account.emailVerified,
          picture: "https://images.example.test/synthetic.png",
        });
      case "events":
        return this.events(url.searchParams.get("maxAttendees"));
      case "watch":
        return this.watch(body ?? {});
      case "stop":
        return this.stop(body ?? {});
    }
    return json(404, { error: "not_found" });
  };

  private now(): Date {
    return this.client.now?.() ?? new Date();
  }

  private hang(signal: AbortSignal | null): Promise<Response> {
    return new Promise((_, reject) => {
      const abort = () =>
        reject(new DOMException("The operation timed out.", "TimeoutError"));
      if (signal === null) return;
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    });
  }

  private issue(account: FakeAccount): {
    accessToken: string;
    refreshToken: string;
  } {
    this.issued += 1;
    const accessToken = `fake-access-${this.issued}`;
    const refreshToken = `fake-refresh-${this.issued}`;
    this.accessTokens.set(accessToken, account);
    this.refreshTokens.set(refreshToken, account);
    return { accessToken, refreshToken };
  }

  private token(form: URLSearchParams): Response {
    if (
      form.get("client_id") !== this.client.clientId ||
      form.get("client_secret") !== this.client.clientSecret
    )
      return json(401, { error: "invalid_client" });
    if (form.get("grant_type") === "authorization_code") {
      const code = form.get("code") ?? "";
      const grant = this.codes.get(code);
      this.codes.delete(code);
      if (grant === undefined || form.get("code_verifier") !== grant.verifier)
        return oauthError("invalid_grant");
      const tokens = this.issue(grant.account);
      const idToken = [
        encodeSegment({ alg: "RS256", typ: "JWT" }),
        encodeSegment({
          iss: "https://accounts.google.com",
          aud: grant.idTokenAudience,
          sub: grant.account.sub,
          email: grant.account.email,
          email_verified: grant.account.emailVerified,
        }),
        "c2lnbmF0dXJl",
      ].join(".");
      return json(200, {
        access_token: tokens.accessToken,
        expires_in: 3599,
        refresh_token: tokens.refreshToken,
        scope: grant.account.scope,
        token_type: "Bearer",
        id_token: idToken,
      });
    }
    if (form.get("grant_type") === "refresh_token") {
      const account = this.refreshTokens.get(form.get("refresh_token") ?? "");
      if (account === undefined) return oauthError("invalid_grant");
      this.issued += 1;
      const accessToken = `fake-access-${this.issued}`;
      this.accessTokens.set(accessToken, account);
      return json(200, {
        access_token: accessToken,
        expires_in: 3599,
        scope: account.scope,
        token_type: "Bearer",
      });
    }
    return oauthError("unsupported_grant_type");
  }

  private revoke(token: string): Response {
    const account =
      this.accessTokens.get(token) ?? this.refreshTokens.get(token);
    if (account === undefined) return oauthError("invalid_token");
    for (const map of [this.accessTokens, this.refreshTokens])
      for (const [key, value] of map) if (value === account) map.delete(key);
    return new Response(null, { status: 200 });
  }

  private events(maxAttendees: string | null): Response {
    const next = this.eventPages.shift();
    if (next === undefined)
      return json(200, {
        kind: "calendar#events",
        items: [],
        nextSyncToken: `fake-sync-${this.calls.length}`,
      });
    if ("status" in next)
      return next.body === undefined
        ? new Response(null, { status: next.status })
        : json(next.status, next.body);
    return json(200, {
      kind: "calendar#events",
      summary: "Synthetic",
      ...next,
      items: next.items.map((item) => truncateAttendees(item, maxAttendees)),
    });
  }

  private watch(body: Record<string, unknown>): Response {
    const id = typeof body.id === "string" ? body.id : "";
    this.issued += 1;
    const resourceId = `fake-resource-${this.issued}`;
    this.channels.set(id, resourceId);
    return json(200, {
      kind: "api#channel",
      id,
      resourceId,
      resourceUri:
        "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      expiration: String(this.now().getTime() + 7 * 24 * 60 * 60 * 1000),
    });
  }

  private stop(body: Record<string, unknown>): Response {
    const id = typeof body.id === "string" ? body.id : "";
    if (this.channels.get(id) !== body.resourceId)
      return json(404, { error: { code: 404, status: "NOT_FOUND" } });
    this.channels.delete(id);
    return new Response(null, { status: 204 });
  }
}
