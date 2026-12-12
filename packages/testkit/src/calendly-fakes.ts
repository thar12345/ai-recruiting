import { createHash } from "node:crypto";

/**
 * An in-memory Calendly behind a `fetch`, for driving the real Calendly client
 * end to end. It serves the OAuth token and revoke endpoints, `/users/me`,
 * scheduled events, event invitees and webhook subscriptions with the shapes
 * the PRO-825 spike observed, including fields Provena must drop (names,
 * answers, locations). Data is synthetic: callers pass `.test` addresses.
 */

const apiOrigin = "https://api.calendly.com";
const authOrigin = "https://auth.calendly.com";
const accessTokenSeconds = 7200;
const defaultScopes =
  "scheduled_events:read webhooks:read webhooks:write users:read";

export type FakeCalendlyEndpoint =
  | "token"
  | "revoke"
  | "users_me"
  | "scheduled_events"
  | "event_invitees"
  | "webhook_subscriptions_list"
  | "webhook_subscription_get"
  | "webhook_subscription_create"
  | "webhook_subscription_delete";

/** One request as the fake saw it. Credentials and bodies are not kept. */
export type FakeCalendlyRequest = Readonly<{
  method: string;
  endpoint: FakeCalendlyEndpoint | "unknown";
  query: Readonly<Record<string, string>>;
  status: number;
  at: Date;
}>;

type FakeUser = {
  uri: string;
  email: string;
  schedulingUrl: string;
  organization: string;
};

type FakeEvent = {
  uri: string;
  user: string;
  status: "active" | "canceled";
  startTime: string;
  endTime: string;
  eventType: string | null;
  createdAt: string;
  updatedAt: string;
};

type FakeInvitee = {
  uri: string;
  email: string;
  status: "active" | "canceled";
  rescheduled: boolean;
  oldInvitee: string | null;
  newInvitee: string | null;
  utmContent: string | null;
  createdAt: string;
  updatedAt: string;
};

type FakeSubscription = {
  uri: string;
  callbackUrl: string;
  events: readonly string[];
  organization: string;
  user: string;
  creator: string | null;
  state: "active" | "disabled";
  signingKey: string;
  createdAt: string;
  updatedAt: string;
};

type FakeCode = {
  user: string;
  codeChallenge: string;
  redirectUri: string;
};

type RateBudget = {
  limit: number;
  windowSeconds: number;
  windows: Map<string, { startedAt: number; used: number }>;
};

/** Calendly writes six fractional digits (`2026-12-01T15:00:00.000000Z`). */
function calendlyTime(iso: string): string {
  return new Date(iso).toISOString().replace(/\.(\d{3})Z$/u, ".$1000Z");
}

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function decodeBasic(
  header: string | null,
): Readonly<{ id: string; secret: string }> | null {
  const encoded = /^Basic ([A-Za-z0-9+/=]+)$/u.exec(header ?? "")?.[1];
  if (encoded === undefined) return null;
  const pair = Buffer.from(encoded, "base64").toString("utf8");
  const colon = pair.indexOf(":");
  if (colon < 0) return null;
  return {
    id: decodeURIComponent(pair.slice(0, colon)),
    secret: decodeURIComponent(pair.slice(colon + 1)),
  };
}

export class FakeCalendlyApi {
  readonly requests: FakeCalendlyRequest[] = [];
  readonly #clientId: string;
  readonly #clientSecret: string;
  readonly #now: () => Date;
  readonly #users = new Map<string, FakeUser>();
  readonly #codes = new Map<string, FakeCode>();
  readonly #accessTokens = new Map<string, string>();
  readonly #refreshTokens = new Map<string, string>();
  readonly #events = new Map<string, FakeEvent>();
  readonly #invitees = new Map<string, FakeInvitee[]>();
  readonly #subscriptions = new Map<string, FakeSubscription>();
  readonly #forbidden = new Set<FakeCalendlyEndpoint>();
  readonly #refused = new Set<FakeCalendlyEndpoint>();
  readonly #rateLimitedNext = new Map<FakeCalendlyEndpoint, number>();
  readonly #failNext = new Map<FakeCalendlyEndpoint, number>();
  #omitCreatorNext = false;
  #budget: RateBudget | null = null;
  #sequence = 0;

  constructor(
    options: Readonly<{
      clientId: string;
      clientSecret: string;
      now?: () => Date;
    }>,
  ) {
    this.#clientId = options.clientId;
    this.#clientSecret = options.clientSecret;
    this.#now = options.now ?? (() => new Date());
  }

  #id(kind: string): string {
    this.#sequence += 1;
    return `fake-${kind}-${String(this.#sequence).padStart(4, "0")}`;
  }

  /** Adds a Calendly user in its own organization and returns its URI. */
  addUser(
    input: Readonly<{ email: string; slug?: string; organization?: string }>,
  ): string {
    const uri = `${apiOrigin}/users/${this.#id("user")}`;
    this.#users.set(uri, {
      uri,
      email: input.email,
      schedulingUrl: `https://calendly.com/${input.slug ?? "synthetic-host"}`,
      organization:
        input.organization ??
        `${apiOrigin}/organizations/${this.#id("organization")}`,
    });
    return uri;
  }

  organizationOf(user: string): string {
    const found = this.#users.get(user);
    if (found === undefined) throw new Error("calendly_fake_user_missing");
    return found.organization;
  }

  /** A one-time code bound to an S256 challenge and redirect URI. */
  addAuthorizationCode(
    code: string,
    input: Readonly<{
      user: string;
      codeChallenge: string;
      redirectUri: string;
    }>,
  ): void {
    this.#codes.set(code, { ...input });
  }

  /** A fresh token pair for a user, bypassing the consent screen. */
  issueTokens(
    user: string,
  ): Readonly<{ accessToken: string; refreshToken: string }> {
    const accessToken = this.#id("access");
    const refreshToken = this.#id("refresh");
    this.#accessTokens.set(accessToken, user);
    this.#refreshTokens.set(refreshToken, user);
    return { accessToken, refreshToken };
  }

  /** What a changed password or login email does: every token stops working. */
  revokeUser(user: string): void {
    for (const map of [this.#accessTokens, this.#refreshTokens])
      for (const [token, owner] of map) if (owner === user) map.delete(token);
  }

  isAccessTokenLive(token: string): boolean {
    return this.#accessTokens.has(token);
  }

  isRefreshTokenLive(token: string): boolean {
    return this.#refreshTokens.has(token);
  }

  addEvent(
    user: string,
    input: Readonly<{
      status?: "active" | "canceled";
      startTime: string;
      endTime: string;
      updatedAt?: string;
    }>,
  ): string {
    const uri = `${apiOrigin}/scheduled_events/${this.#id("event")}`;
    const stamp = input.updatedAt ?? this.#now().toISOString();
    this.#events.set(uri, {
      uri,
      user,
      status: input.status ?? "active",
      startTime: input.startTime,
      endTime: input.endTime,
      eventType: `${apiOrigin}/event_types/fake-event-type`,
      createdAt: stamp,
      updatedAt: stamp,
    });
    this.#invitees.set(uri, []);
    return uri;
  }

  setEventStatus(eventUri: string, status: "active" | "canceled"): void {
    const event = this.#events.get(eventUri);
    if (event === undefined) throw new Error("calendly_fake_event_missing");
    event.status = status;
    event.updatedAt = this.#now().toISOString();
  }

  addInvitee(
    eventUri: string,
    input: Readonly<{
      email: string;
      status?: "active" | "canceled";
      rescheduled?: boolean;
      oldInvitee?: string | null;
      newInvitee?: string | null;
      utmContent?: string | null;
    }>,
  ): string {
    const list = this.#invitees.get(eventUri);
    if (list === undefined) throw new Error("calendly_fake_event_missing");
    const uri = `${eventUri}/invitees/${this.#id("invitee")}`;
    const stamp = this.#now().toISOString();
    list.push({
      uri,
      email: input.email,
      status: input.status ?? "active",
      rescheduled: input.rescheduled ?? false,
      oldInvitee: input.oldInvitee ?? null,
      newInvitee: input.newInvitee ?? null,
      utmContent: input.utmContent ?? null,
      createdAt: stamp,
      updatedAt: stamp,
    });
    return uri;
  }

  /** Marks an invitee cancelled, optionally as a reschedule to `newInvitee`. */
  cancelInvitee(
    inviteeUri: string,
    input: Readonly<{ newInvitee?: string | null }> = {},
  ): void {
    for (const list of this.#invitees.values()) {
      const invitee = list.find((item) => item.uri === inviteeUri);
      if (invitee === undefined) continue;
      invitee.status = "canceled";
      invitee.rescheduled = (input.newInvitee ?? null) !== null;
      invitee.newInvitee = input.newInvitee ?? null;
      invitee.updatedAt = this.#now().toISOString();
      return;
    }
    throw new Error("calendly_fake_invitee_missing");
  }

  subscriptions(): readonly Readonly<Omit<FakeSubscription, "signingKey">>[] {
    return [...this.#subscriptions.values()].map((item) => ({
      uri: item.uri,
      callbackUrl: item.callbackUrl,
      events: item.events,
      organization: item.organization,
      user: item.user,
      creator: item.creator,
      state: item.state,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    }));
  }

  /** Calendly never returns the key; tests read it here to sign deliveries. */
  signingKeyFor(subscriptionUri: string): string | null {
    return this.#subscriptions.get(subscriptionUri)?.signingKey ?? null;
  }

  /** What Calendly does after 24 hours of failed deliveries. */
  setSubscriptionState(uri: string, state: "active" | "disabled"): void {
    const found = this.#subscriptions.get(uri);
    if (found === undefined)
      throw new Error("calendly_fake_subscription_missing");
    found.state = state;
    found.updatedAt = this.#now().toISOString();
  }

  /** Every later call to the endpoint answers 403 Insufficient scope. */
  forbid(endpoint: FakeCalendlyEndpoint): void {
    this.#forbidden.add(endpoint);
  }

  allow(endpoint: FakeCalendlyEndpoint): void {
    this.#forbidden.delete(endpoint);
    this.#refused.delete(endpoint);
  }

  /** Every later call to the endpoint answers a 403 that names no scope, as
   * an account Calendly will not let use the endpoint gets. */
  refuse(endpoint: FakeCalendlyEndpoint): void {
    this.#refused.add(endpoint);
  }

  /** The next call to the endpoint answers 429 with `X-RateLimit-Reset`. */
  rateLimitNext(endpoint: FakeCalendlyEndpoint, resetSeconds: number): void {
    this.#rateLimitedNext.set(endpoint, resetSeconds);
  }

  /** The next subscription created answers with a null creator. */
  omitCreatorNext(): void {
    this.#omitCreatorNext = true;
  }

  /** The next call to the endpoint answers this status with an empty body. */
  failNext(endpoint: FakeCalendlyEndpoint, status: number): void {
    this.#failNext.set(endpoint, status);
  }

  /**
   * A per-user request budget, as paid Calendly plans report it. Each API
   * response then carries the three rate-limit headers, and a call beyond
   * the budget answers 429 until the window resets. Off by default, as on
   * the free sandbox the spike used.
   */
  setRateLimit(
    input: Readonly<{ limit: number; windowSeconds: number }> | null,
  ): void {
    this.#budget =
      input === null
        ? null
        : {
            ...input,
            windows: new Map<string, { startedAt: number; used: number }>(),
          };
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const endpoint = this.#route(url, method);
    const response = await this.#serve(url, method, endpoint, init ?? {});
    this.requests.push(
      Object.freeze({
        method,
        endpoint,
        query: Object.freeze(Object.fromEntries(url.searchParams)),
        status: response.status,
        at: this.#now(),
      }),
    );
    return response;
  };

  #route(url: URL, method: string): FakeCalendlyEndpoint | "unknown" {
    const path = url.pathname;
    if (url.origin === authOrigin && method === "POST") {
      if (path === "/oauth/token") return "token";
      if (path === "/oauth/revoke") return "revoke";
      return "unknown";
    }
    if (url.origin !== apiOrigin) return "unknown";
    if (method === "GET" && path === "/users/me") return "users_me";
    if (method === "GET" && path === "/scheduled_events")
      return "scheduled_events";
    if (method === "GET" && /^\/scheduled_events\/[^/]+\/invitees$/u.test(path))
      return "event_invitees";
    if (path === "/webhook_subscriptions") {
      if (method === "GET") return "webhook_subscriptions_list";
      if (method === "POST") return "webhook_subscription_create";
    }
    if (/^\/webhook_subscriptions\/[^/]+$/u.test(path)) {
      if (method === "GET") return "webhook_subscription_get";
      if (method === "DELETE") return "webhook_subscription_delete";
    }
    return "unknown";
  }

  async #serve(
    url: URL,
    method: string,
    endpoint: FakeCalendlyEndpoint | "unknown",
    init: RequestInit,
  ): Promise<Response> {
    if (endpoint === "unknown")
      return json(404, { title: "Resource Not Found", message: "Unknown" });
    const failStatus = this.#failNext.get(endpoint);
    if (failStatus !== undefined) {
      this.#failNext.delete(endpoint);
      return new Response(null, { status: failStatus });
    }
    const reset = this.#rateLimitedNext.get(endpoint);
    if (reset !== undefined) {
      this.#rateLimitedNext.delete(endpoint);
      return json(
        429,
        { title: "Too Many Requests", message: "Rate limit exceeded" },
        {
          "x-ratelimit-limit": String(this.#budget?.limit ?? 50),
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(reset),
        },
      );
    }
    const headers = new Headers(init.headers);
    if (endpoint === "token") return this.#token(headers, init.body);
    if (endpoint === "revoke") return this.#revoke(headers, init.body);

    const bearer = /^Bearer (\S+)$/u.exec(headers.get("authorization") ?? "");
    const user =
      bearer?.[1] === undefined ? undefined : this.#accessTokens.get(bearer[1]);
    if (user === undefined)
      return json(401, {
        title: "Unauthenticated",
        message: "The access token is invalid",
      });
    const budget = this.#spend(user);
    if (budget !== null && budget.remaining < 0)
      return json(
        429,
        { title: "Too Many Requests", message: "Rate limit exceeded" },
        budget.headers,
      );
    const extra = budget?.headers ?? {};
    if (this.#refused.has(endpoint))
      return json(
        403,
        {
          title: "Permission Denied",
          message: "You do not have access to this resource.",
        },
        extra,
      );
    if (this.#forbidden.has(endpoint))
      return json(
        403,
        {
          title: "Permission Denied",
          message: "Insufficient scope",
          details: [{ required_scopes: ["webhooks:read"] }],
        },
        extra,
      );

    switch (endpoint) {
      case "users_me":
        return json(200, { resource: this.#userResource(user) }, extra);
      case "scheduled_events":
        return this.#listEvents(url, extra);
      case "event_invitees":
        return this.#listInvitees(url, extra);
      case "webhook_subscriptions_list":
        return this.#listSubscriptions(url, user, extra);
      case "webhook_subscription_create":
        return this.#createSubscription(user, init.body, extra);
      case "webhook_subscription_get": {
        const found = this.#subscriptions.get(`${apiOrigin}${url.pathname}`);
        return found === undefined || found.user !== user
          ? json(
              404,
              { title: "Resource Not Found", message: "Missing" },
              extra,
            )
          : json(200, { resource: this.#subscriptionResource(found) }, extra);
      }
      case "webhook_subscription_delete": {
        const uri = `${apiOrigin}${url.pathname}`;
        const found = this.#subscriptions.get(uri);
        if (found === undefined || found.user !== user)
          return json(
            404,
            { title: "Resource Not Found", message: "Missing" },
            extra,
          );
        this.#subscriptions.delete(uri);
        return new Response(null, { status: 204, headers: extra });
      }
    }
    return json(404, { title: "Resource Not Found", message: "Unknown" });
  }

  #spend(
    user: string,
  ): Readonly<{ remaining: number; headers: Record<string, string> }> | null {
    const budget = this.#budget;
    if (budget === null) return null;
    const now = this.#now().getTime();
    let window = budget.windows.get(user);
    if (
      window === undefined ||
      now >= window.startedAt + budget.windowSeconds * 1000
    ) {
      window = { startedAt: now, used: 0 };
      budget.windows.set(user, window);
    }
    window.used += 1;
    const remaining = budget.limit - window.used;
    const resetSeconds = Math.max(
      0,
      Math.ceil((window.startedAt + budget.windowSeconds * 1000 - now) / 1000),
    );
    return {
      remaining,
      headers: {
        "x-ratelimit-limit": String(budget.limit),
        "x-ratelimit-remaining": String(Math.max(0, remaining)),
        "x-ratelimit-reset": String(resetSeconds),
      },
    };
  }

  #token(headers: Headers, body: unknown): Response {
    const client = decodeBasic(headers.get("authorization"));
    if (
      client === null ||
      client.id !== this.#clientId ||
      client.secret !== this.#clientSecret
    )
      return json(401, { error: "invalid_client" });
    const form = new URLSearchParams(typeof body === "string" ? body : "");
    const grant = form.get("grant_type");
    let user: string;
    if (grant === "authorization_code") {
      const verifier = form.get("code_verifier");
      if (verifier === null)
        return json(400, {
          error: "invalid_request",
          error_description: "Missing required parameter: code_verifier",
        });
      const code = this.#codes.get(form.get("code") ?? "");
      this.#codes.delete(form.get("code") ?? "");
      const challenge = createHash("sha256")
        .update(verifier, "ascii")
        .digest("base64url");
      if (
        code === undefined ||
        code.redirectUri !== form.get("redirect_uri") ||
        code.codeChallenge !== challenge
      )
        return json(400, { error: "invalid_grant" });
      user = code.user;
    } else if (grant === "refresh_token") {
      const token = form.get("refresh_token") ?? "";
      const owner = this.#refreshTokens.get(token);
      // Refresh tokens are single-use: a reused one is invalid_grant.
      this.#refreshTokens.delete(token);
      if (owner === undefined) return json(400, { error: "invalid_grant" });
      user = owner;
    } else {
      return json(400, { error: "unsupported_grant_type" });
    }
    const tokens = this.issueTokens(user);
    return json(200, {
      token_type: "Bearer",
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      scope: defaultScopes,
      created_at: Math.floor(this.#now().getTime() / 1000),
      expires_in: accessTokenSeconds,
      owner: user,
      organization: this.#users.get(user)?.organization,
    });
  }

  #revoke(headers: Headers, body: unknown): Response {
    const client = decodeBasic(headers.get("authorization"));
    if (
      client === null ||
      client.id !== this.#clientId ||
      client.secret !== this.#clientSecret
    )
      return json(401, { error: "invalid_client" });
    const token =
      new URLSearchParams(typeof body === "string" ? body : "").get("token") ??
      "";
    this.#accessTokens.delete(token);
    this.#refreshTokens.delete(token);
    return json(200, {});
  }

  #userResource(uri: string) {
    const user = this.#users.get(uri);
    if (user === undefined) throw new Error("calendly_fake_user_missing");
    return {
      uri: user.uri,
      name: "Synthetic Host",
      slug: "synthetic-host",
      email: user.email,
      scheduling_url: user.schedulingUrl,
      timezone: "Etc/UTC",
      avatar_url: null,
      created_at: "2026-01-01T00:00:00.000000Z",
      updated_at: "2026-01-01T00:00:00.000000Z",
      current_organization: user.organization,
      resource_type: "User",
      locale: "en",
    };
  }

  #page<T>(
    url: URL,
    items: readonly T[],
  ): Readonly<{ collection: readonly T[]; pagination: unknown }> {
    const count = Number(url.searchParams.get("count") ?? "20");
    const offset = Number(
      /^offset-(\d+)$/u.exec(url.searchParams.get("page_token") ?? "")?.[1] ??
        "0",
    );
    const collection = items.slice(offset, offset + count);
    const next =
      offset + count < items.length ? `offset-${offset + count}` : null;
    const nextUrl = new URL(url);
    if (next !== null) nextUrl.searchParams.set("page_token", next);
    return {
      collection,
      pagination: {
        count: collection.length,
        next_page: next === null ? null : nextUrl.toString(),
        previous_page: null,
        next_page_token: next,
        previous_page_token: null,
      },
    };
  }

  #listEvents(url: URL, extra: Record<string, string>): Response {
    const user = url.searchParams.get("user");
    if (user === null)
      return json(400, { title: "Invalid Argument", message: "user" }, extra);
    const email = url.searchParams.get("invitee_email")?.toLowerCase();
    const minStart = url.searchParams.get("min_start_time");
    const status = url.searchParams.get("status");
    const events = [...this.#events.values()]
      .filter((event) => event.user === user)
      .filter((event) => status === null || event.status === status)
      .filter(
        (event) =>
          minStart === null ||
          Date.parse(event.startTime) >= Date.parse(minStart),
      )
      .filter(
        (event) =>
          email === undefined ||
          (this.#invitees.get(event.uri) ?? []).some(
            (invitee) => invitee.email.toLowerCase() === email,
          ),
      )
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))
      .map((event) => ({
        uri: event.uri,
        name: "Synthetic intro",
        meeting_notes_plain: null,
        meeting_notes_html: null,
        status: event.status,
        start_time: calendlyTime(event.startTime),
        end_time: calendlyTime(event.endTime),
        event_type: event.eventType,
        location: { type: "google_conference", status: "pushed" },
        invitees_counter: { total: 1, active: 1, limit: 1 },
        created_at: calendlyTime(event.createdAt),
        updated_at: calendlyTime(event.updatedAt),
        event_memberships: [
          {
            user,
            user_email: this.#users.get(user)?.email ?? null,
            user_name: "Synthetic Host",
          },
        ],
        event_guests: [],
      }));
    return json(200, this.#page(url, events), extra);
  }

  #listInvitees(url: URL, extra: Record<string, string>): Response {
    const eventUri = `${apiOrigin}${url.pathname.replace(/\/invitees$/u, "")}`;
    const list = this.#invitees.get(eventUri);
    if (list === undefined)
      return json(
        404,
        { title: "Resource Not Found", message: "Missing" },
        extra,
      );
    const email = url.searchParams.get("email")?.toLowerCase();
    const invitees = list
      .filter(
        (invitee) =>
          email === undefined || invitee.email.toLowerCase() === email,
      )
      .map((invitee) => ({
        uri: invitee.uri,
        email: invitee.email,
        name: "Synthetic Candidate",
        first_name: null,
        last_name: null,
        status: invitee.status,
        questions_and_answers: [
          { question: "Anything to share?", answer: "Synthetic answer" },
        ],
        timezone: "Etc/UTC",
        event: eventUri,
        created_at: calendlyTime(invitee.createdAt),
        updated_at: calendlyTime(invitee.updatedAt),
        tracking: {
          utm_campaign: null,
          utm_source: null,
          utm_medium: null,
          utm_content: invitee.utmContent,
          utm_term: null,
          salesforce_uuid: null,
        },
        text_reminder_number: null,
        rescheduled: invitee.rescheduled,
        old_invitee: invitee.oldInvitee,
        new_invitee: invitee.newInvitee,
        cancel_url: "https://calendly.com/cancellations/synthetic",
        reschedule_url: "https://calendly.com/reschedulings/synthetic",
        cancellation:
          invitee.status === "canceled"
            ? {
                canceled_by: "Synthetic Host",
                reason: null,
                canceler_type: "host",
              }
            : undefined,
        payment: null,
        no_show: null,
        reconfirmation: null,
      }));
    return json(200, this.#page(url, invitees), extra);
  }

  #subscriptionResource(subscription: FakeSubscription) {
    return {
      uri: subscription.uri,
      callback_url: subscription.callbackUrl,
      created_at: calendlyTime(subscription.createdAt),
      updated_at: calendlyTime(subscription.updatedAt),
      retry_started_at: null,
      state: subscription.state,
      events: [...subscription.events],
      scope: "user",
      organization: subscription.organization,
      user: subscription.user,
      group: null,
      creator: subscription.creator,
    };
  }

  #listSubscriptions(
    url: URL,
    user: string,
    extra: Record<string, string>,
  ): Response {
    const organization = url.searchParams.get("organization");
    const scope = url.searchParams.get("scope");
    const filterUser = url.searchParams.get("user");
    if (organization === null || scope === null)
      return json(
        400,
        { title: "Invalid Argument", message: "organization and scope" },
        extra,
      );
    const subscriptions = [...this.#subscriptions.values()]
      .filter(
        (item) =>
          item.organization === organization &&
          item.user === user &&
          (filterUser === null || item.user === filterUser),
      )
      .map((item) => this.#subscriptionResource(item));
    return json(200, this.#page(url, subscriptions), extra);
  }

  #createSubscription(
    user: string,
    body: unknown,
    extra: Record<string, string>,
  ): Response {
    let request: Record<string, unknown>;
    try {
      request = JSON.parse(typeof body === "string" ? body : "") as Record<
        string,
        unknown
      >;
    } catch {
      return json(400, { title: "Invalid Argument", message: "body" }, extra);
    }
    const organization = this.#users.get(user)?.organization;
    if (
      organization === undefined ||
      typeof request.url !== "string" ||
      !Array.isArray(request.events) ||
      request.scope !== "user" ||
      request.user !== user ||
      request.organization !== organization ||
      typeof request.signing_key !== "string"
    )
      return json(400, { title: "Invalid Argument", message: "body" }, extra);
    const duplicate = [...this.#subscriptions.values()].some(
      (item) => item.user === user && item.callbackUrl === request.url,
    );
    if (duplicate)
      return json(
        409,
        {
          title: "Already Exists",
          message: "Hook with this url already exists",
        },
        extra,
      );
    const stamp = this.#now().toISOString();
    const subscription: FakeSubscription = {
      uri: `${apiOrigin}/webhook_subscriptions/${this.#id("subscription")}`,
      callbackUrl: request.url,
      events: request.events.map(String),
      organization,
      user,
      creator: this.#omitCreatorNext ? null : user,
      state: "active",
      signingKey: request.signing_key,
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.#omitCreatorNext = false;
    this.#subscriptions.set(subscription.uri, subscription);
    return json(
      201,
      { resource: this.#subscriptionResource(subscription) },
      extra,
    );
  }
}
