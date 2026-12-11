import "server-only";

import type { BookingTokens } from "@provena/application";
import type { z } from "zod";

import { DeadlineError, MalformedBodyError, readJson } from "../crust/http.ts";
import {
  calendlyApiOrigin,
  calendlyAuthOrigin,
  calendlyCurrentUserResponseSchema,
  calendlyEventUriSchema,
  calendlyInviteeListResponseSchema,
  calendlyMaxPageSize,
  calendlyForbiddenSchema,
  calendlyOAuthErrorSchema,
  calendlyOrganizationUriSchema,
  calendlyPageTokenSchema,
  calendlyRevokePath,
  calendlyScheduledEventListResponseSchema,
  calendlyTokenPath,
  calendlyTokenResponseSchema,
  calendlyUserUriSchema,
  calendlyWebhookEvents,
  calendlyWebhookSubscriptionListResponseSchema,
  calendlyWebhookSubscriptionResponseSchema,
  calendlyWebhookSubscriptionUriSchema,
} from "./contract.ts";

const defaultTimeoutMilliseconds = 10_000;
const responseByteLimit = 1_000_000;
const credentialPattern = /^[\x21-\x7e]{1,8192}$/u;
const isoDatetimePattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;

export type CalendlyOAuthClient = Readonly<{
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}>;

export type CalendlyClientOptions = Readonly<{
  fetchApi: typeof fetch;
  /** Null when this environment has no Calendly app; token calls then fail closed. */
  oauth: CalendlyOAuthClient | null;
  timeoutMs?: number;
  now?: () => Date;
}>;

/**
 * Calendly's per-user budget as its headers state it. Every field is null
 * when the header is absent, as it was on the free sandbox in the PRO-825
 * spike; `resetAt` is computed from `X-RateLimit-Reset`, which is seconds
 * until the window resets.
 */
export type CalendlyRateLimit = Readonly<{
  limit: number | null;
  remaining: number | null;
  resetAt: Date | null;
}>;

type WithRateLimit = Readonly<{ rateLimit: CalendlyRateLimit | null }>;

/**
 * Every call answers, refuses the credential, refuses for a missing scope,
 * asks Provena to slow down, or fails. Codes only: a result never carries a
 * URL, header, token or response body.
 */
export type CalendlyResult<T> = WithRateLimit &
  (
    | Readonly<{ outcome: "ok"; value: T }>
    /** The access token is invalid or revoked, or a code or refresh token
     * was already spent (`calendly_invalid_grant`). */
    | Readonly<{
        outcome: "unauthorized";
        status: 401;
        errorCode: "calendly_unauthorized" | "calendly_invalid_grant";
      }>
    /** The token lacks a scope this endpoint needs. */
    | Readonly<{
        outcome: "forbidden";
        status: 403;
        errorCode: "calendly_forbidden";
        /** Calendly named a missing scope ("Insufficient scope"); any other
         * 403 is a refusal the hiring manager cannot fix by re-granting. */
        scopeMissing: boolean;
      }>
    | Readonly<{
        outcome: "rate_limited";
        errorCode: "calendly_rate_limited";
        retryable: true;
        resetAfterSeconds: number | null;
      }>
    | Readonly<{ outcome: "failed"; errorCode: string; retryable: boolean }>
  );

/** Calendly refuses a second subscription for the same user and URL with 409. */
export type CalendlyAlreadyExists = WithRateLimit &
  Readonly<{
    outcome: "already_exists";
    errorCode: "calendly_subscription_exists";
  }>;

/** The rotated pair. `refreshToken` works once: a reused one is `invalid_grant`. */
export type CalendlyTokens = BookingTokens &
  Readonly<{
    refreshToken: string;
    expiresAt: Date;
    ownerUri: string | null;
    organizationUri: string | null;
  }>;

/** The connected user. Calendly's name for them is never read. */
export type CalendlyCurrentUser = Readonly<{
  uri: string;
  email: string;
  schedulingUrl: string;
  currentOrganization: string;
}>;

export type CalendlyPage<T> = Readonly<{
  items: readonly T[];
  nextPageToken: string | null;
}>;

export type CalendlyScheduledEvent = Readonly<{
  uri: string;
  status: "active" | "canceled";
  startTime: string;
  endTime: string;
  eventType: string | null;
  updatedAt: string;
}>;

/** An invitee as the booking projection reads it; names, answers and
 * contact details other than the email are dropped at parse time. */
export type CalendlyInvitee = Readonly<{
  uri: string;
  email: string;
  status: "active" | "canceled";
  rescheduled: boolean;
  oldInvitee: string | null;
  newInvitee: string | null;
  utmContent: string | null;
  createdAt: string;
  updatedAt: string;
}>;

export type CalendlyWebhookSubscription = Readonly<{
  uri: string;
  callbackUrl: string;
  state: "active" | "disabled";
  scope: "user" | "organization" | "group";
  events: readonly string[];
  organization: string;
  user: string | null;
  creator: string | null;
}>;

export type CalendlyClient = Readonly<{
  exchangeCode(
    code: string,
    verifier: string,
  ): Promise<CalendlyResult<CalendlyTokens>>;
  refreshTokens(refreshToken: string): Promise<CalendlyResult<CalendlyTokens>>;
  revokeToken(token: string): Promise<CalendlyResult<null>>;
  getCurrentUser(
    accessToken: string,
  ): Promise<CalendlyResult<CalendlyCurrentUser>>;
  /** Cancelled events are included: `status` is never sent. `minStartTime`
   * is inclusive. */
  listScheduledEvents(
    accessToken: string,
    query: Readonly<{
      user: string;
      inviteeEmail?: string;
      minStartTime?: string;
      count: number;
      pageToken?: string | null;
    }>,
  ): Promise<CalendlyResult<CalendlyPage<CalendlyScheduledEvent>>>;
  listEventInvitees(
    accessToken: string,
    eventUri: string,
    query: Readonly<{
      email?: string;
      count: number;
      pageToken?: string | null;
    }>,
  ): Promise<CalendlyResult<CalendlyPage<CalendlyInvitee>>>;
  listWebhookSubscriptions(
    accessToken: string,
    query: Readonly<{
      organization: string;
      user: string;
      scope: "user";
      count?: number;
      pageToken?: string | null;
    }>,
  ): Promise<CalendlyResult<CalendlyPage<CalendlyWebhookSubscription>>>;
  /** Null when Calendly no longer has the subscription (404). */
  getWebhookSubscription(
    accessToken: string,
    uri: string,
  ): Promise<CalendlyResult<CalendlyWebhookSubscription | null>>;
  createWebhookSubscription(
    accessToken: string,
    request: Readonly<{
      url: string;
      organization: string;
      user: string;
      scope: "user";
      signingKey: string;
    }>,
  ): Promise<
    CalendlyResult<CalendlyWebhookSubscription> | CalendlyAlreadyExists
  >;
  /** A subscription Calendly no longer has counts as deleted. */
  deleteWebhookSubscription(
    accessToken: string,
    uri: string,
  ): Promise<CalendlyResult<null>>;
}>;

function failed<T>(
  errorCode: string,
  retryable: boolean,
  rateLimit: CalendlyRateLimit | null = null,
): CalendlyResult<T> {
  return Object.freeze({ outcome: "failed", errorCode, retryable, rateLimit });
}

function ok<T>(
  value: T,
  rateLimit: CalendlyRateLimit | null,
): CalendlyResult<T> {
  return Object.freeze({ outcome: "ok", value, rateLimit });
}

function headerCount(headers: Headers, name: string): number | null {
  const value = headers.get(name)?.trim();
  return value !== undefined && /^\d{1,9}$/u.test(value) ? Number(value) : null;
}

/** Null when Calendly sent none of the three headers. */
export function readCalendlyRateLimit(
  headers: Headers,
  now: Date,
): CalendlyRateLimit | null {
  const limit = headerCount(headers, "x-ratelimit-limit");
  const remaining = headerCount(headers, "x-ratelimit-remaining");
  const reset = headerCount(headers, "x-ratelimit-reset");
  if (limit === null && remaining === null && reset === null) return null;
  return Object.freeze({
    limit,
    remaining,
    resetAt: reset === null ? null : new Date(now.getTime() + reset * 1000),
  });
}

type CallRequest = Readonly<{
  method: "GET" | "POST" | "DELETE";
  url: string;
  /** Bearer for the API; the auth host takes the client pair as Basic. */
  credential:
    Readonly<{ bearer: string }> | Readonly<{ basic: CalendlyOAuthClient }>;
  json?: unknown;
  form?: URLSearchParams;
  /** Answers a 404 with `ok(null)`. */
  notFoundIsNull?: boolean;
  /** Answers a 409 with `already_exists`. */
  conflictIsExists?: boolean;
}>;

type CallResult<T> = CalendlyResult<T | null> | CalendlyAlreadyExists;

function basicAuthorization(client: CalendlyOAuthClient): string {
  // RFC 6749 section 2.3.1: each half is form-encoded before base64.
  const pair = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`;
  return `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function readBody(
  response: Response,
  signal: AbortSignal,
): Promise<
  { payload: unknown } | { error: "timeout" | "invalid" | "unreachable" }
> {
  try {
    return { payload: await readJson(response, signal, responseByteLimit) };
  } catch (error) {
    if (error instanceof DeadlineError || signal.aborted)
      return { error: "timeout" };
    if (error instanceof MalformedBodyError) return { error: "invalid" };
    return { error: "unreachable" };
  }
}

/** The OAuth error code from a refused token or revoke request, or null. */
async function oauthErrorCode(
  response: Response,
  signal: AbortSignal,
): Promise<string | null> {
  const body = await readBody(response, signal);
  if (!("payload" in body)) return null;
  const parsed = calendlyOAuthErrorSchema.safeParse(body.payload);
  return parsed.success ? parsed.data.error : null;
}

/** Calendly answers a token without a needed scope with "Insufficient
 * scope" and the scopes it needs (PRO-825 spike, CAL-0a). */
async function namesMissingScope(
  response: Response,
  signal: AbortSignal,
): Promise<boolean> {
  const body = await readBody(response, signal);
  if (!("payload" in body)) return false;
  const parsed = calendlyForbiddenSchema.safeParse(body.payload);
  return (
    parsed.success &&
    ((parsed.data.required_scopes?.length ?? 0) > 0 ||
      /scope/iu.test(parsed.data.title ?? "") ||
      /scope/iu.test(parsed.data.message ?? ""))
  );
}

/**
 * The Calendly REST and OAuth adapter. It never logs, and a refused call
 * carries a code only. Only URIs under https://api.calendly.com reach it as
 * a request target, so a bearer token can never be sent elsewhere.
 */
export function createCalendlyClient(
  options: CalendlyClientOptions,
): CalendlyClient {
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMilliseconds;

  async function call<T>(
    request: CallRequest,
    schema: z.ZodType<T> | null,
  ): Promise<CallResult<T>> {
    const signal = AbortSignal.timeout(timeoutMs);
    const authHost = !("bearer" in request.credential);
    const headers: Record<string, string> = {
      accept: "application/json",
      authorization:
        "bearer" in request.credential
          ? `Bearer ${request.credential.bearer}`
          : basicAuthorization(request.credential.basic),
    };
    let body: string | undefined;
    if (request.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(request.json);
    } else if (request.form !== undefined) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = request.form.toString();
    }
    let response: Response;
    try {
      response = await options.fetchApi(request.url, {
        method: request.method,
        headers,
        ...(body === undefined ? {} : { body }),
        redirect: "error",
        signal,
      });
    } catch {
      return signal.aborted
        ? failed("calendly_timeout", true)
        : failed("calendly_unreachable", true);
    }
    const rateLimit = readCalendlyRateLimit(response.headers, now());
    const status = response.status;

    if (authHost && (status === 400 || status === 401)) {
      const code = await oauthErrorCode(response, signal);
      if (code === "invalid_grant")
        return Object.freeze({
          outcome: "unauthorized",
          status: 401,
          errorCode: "calendly_invalid_grant",
          rateLimit,
        });
      // On the auth host a 401 refuses Provena's client pair, not the
      // hiring manager's grant, so it must not mark the connection revoked.
      return code === "invalid_client" || status === 401
        ? failed("calendly_client_invalid", false, rateLimit)
        : failed(`calendly_http_${status}`, false, rateLimit);
    }
    if (status === 401) {
      await discard(response);
      return Object.freeze({
        outcome: "unauthorized",
        status: 401,
        errorCode: "calendly_unauthorized",
        rateLimit,
      });
    }
    if (status === 403) {
      return Object.freeze({
        outcome: "forbidden",
        status: 403,
        errorCode: "calendly_forbidden",
        scopeMissing: await namesMissingScope(response, signal),
        rateLimit,
      });
    }
    if (status === 429) {
      await discard(response);
      return Object.freeze({
        outcome: "rate_limited",
        errorCode: "calendly_rate_limited",
        retryable: true,
        resetAfterSeconds: headerCount(response.headers, "x-ratelimit-reset"),
        rateLimit,
      });
    }
    if (status === 404 && request.notFoundIsNull === true) {
      await discard(response);
      return ok(null, rateLimit);
    }
    if (status === 409 && request.conflictIsExists === true) {
      await discard(response);
      return Object.freeze({
        outcome: "already_exists",
        errorCode: "calendly_subscription_exists",
        rateLimit,
      });
    }
    if (!response.ok) {
      await discard(response);
      return status >= 500
        ? failed("calendly_unavailable", true, rateLimit)
        : failed(`calendly_http_${status}`, false, rateLimit);
    }
    if (schema === null) {
      await discard(response);
      return ok(null, rateLimit);
    }
    const read = await readBody(response, signal);
    if (!("payload" in read)) {
      if (read.error === "timeout")
        return failed("calendly_timeout", true, rateLimit);
      if (read.error === "unreachable")
        return failed("calendly_unreachable", true, rateLimit);
      return failed("calendly_response_invalid", false, rateLimit);
    }
    const parsed = schema.safeParse(read.payload);
    return parsed.success
      ? ok(parsed.data, rateLimit)
      : failed("calendly_response_invalid", false, rateLimit);
  }

  /** Narrows a call that cannot answer `already_exists` or `ok(null)`. */
  function settle<T, U>(
    result: CallResult<T>,
    map: (value: T) => U,
  ): CalendlyResult<U> {
    if (result.outcome === "already_exists")
      return failed("calendly_http_409", false, result.rateLimit);
    if (result.outcome !== "ok") return result;
    if (result.value === null)
      return failed("calendly_response_invalid", false, result.rateLimit);
    return ok(map(result.value), result.rateLimit);
  }

  async function tokenGrant(
    form: URLSearchParams,
  ): Promise<CalendlyResult<CalendlyTokens>> {
    if (options.oauth === null)
      return failed("calendly_oauth_unconfigured", false);
    const issuedAt = now();
    const result = await call(
      {
        method: "POST",
        url: `${calendlyAuthOrigin}${calendlyTokenPath}`,
        credential: { basic: options.oauth },
        form,
      },
      calendlyTokenResponseSchema,
    );
    return settle(result, (value) => {
      // The earlier of Calendly's issue time and ours, so clock skew can
      // only make Provena refresh early, never use an expired token.
      const base =
        value.created_at === undefined
          ? issuedAt.getTime()
          : Math.min(value.created_at * 1000, issuedAt.getTime());
      return Object.freeze({
        accessToken: value.access_token,
        refreshToken: value.refresh_token,
        expiresAt: new Date(base + value.expires_in * 1000),
        ownerUri: value.owner ?? null,
        organizationUri: value.organization ?? null,
      });
    });
  }

  const client: CalendlyClient = {
    async exchangeCode(code, verifier) {
      if (!credentialPattern.test(code) || !credentialPattern.test(verifier))
        return failed("calendly_request_invalid", false);
      return tokenGrant(
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: options.oauth?.redirectUri ?? "",
          code_verifier: verifier,
        }),
      );
    },

    async refreshTokens(refreshToken) {
      if (!credentialPattern.test(refreshToken))
        return failed("calendly_request_invalid", false);
      return tokenGrant(
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      );
    },

    async revokeToken(token) {
      if (options.oauth === null)
        return failed("calendly_oauth_unconfigured", false);
      if (!credentialPattern.test(token))
        return failed("calendly_request_invalid", false);
      const result = await call(
        {
          method: "POST",
          url: `${calendlyAuthOrigin}${calendlyRevokePath}`,
          credential: { basic: options.oauth },
          form: new URLSearchParams({ token }),
        },
        null,
      );
      if (result.outcome === "already_exists")
        return failed("calendly_http_409", false, result.rateLimit);
      return result.outcome === "ok" ? ok(null, result.rateLimit) : result;
    },

    async getCurrentUser(accessToken) {
      if (!credentialPattern.test(accessToken))
        return failed("calendly_request_invalid", false);
      const result = await call(
        {
          method: "GET",
          url: `${calendlyApiOrigin}/users/me`,
          credential: { bearer: accessToken },
        },
        calendlyCurrentUserResponseSchema,
      );
      return settle(result, ({ resource }) =>
        Object.freeze({
          uri: resource.uri,
          email: resource.email,
          schedulingUrl: resource.scheduling_url,
          currentOrganization: resource.current_organization,
        }),
      );
    },

    async listScheduledEvents(accessToken, query) {
      if (
        !credentialPattern.test(accessToken) ||
        !calendlyUserUriSchema.safeParse(query.user).success ||
        !validCount(query.count) ||
        !validPageToken(query.pageToken) ||
        (query.inviteeEmail !== undefined && !validEmail(query.inviteeEmail)) ||
        (query.minStartTime !== undefined &&
          !isoDatetimePattern.test(query.minStartTime))
      )
        return failed("calendly_request_invalid", false);
      // `status` is left out on purpose: Calendly then returns cancelled
      // events too (PRO-825 spike, C4).
      // A fixed ascending order keeps a catch-up's event offsets stable
      // between runs.
      const params = new URLSearchParams({
        user: query.user,
        count: String(query.count),
        sort: "start_time:asc",
      });
      if (query.inviteeEmail !== undefined)
        params.set("invitee_email", query.inviteeEmail);
      if (query.minStartTime !== undefined)
        params.set("min_start_time", query.minStartTime);
      if (query.pageToken !== undefined && query.pageToken !== null)
        params.set("page_token", query.pageToken);
      const result = await call(
        {
          method: "GET",
          url: `${calendlyApiOrigin}/scheduled_events?${params.toString()}`,
          credential: { bearer: accessToken },
        },
        calendlyScheduledEventListResponseSchema,
      );
      return settle(result, (value) =>
        page(
          value.collection.map((event) =>
            Object.freeze({
              uri: event.uri,
              status: event.status,
              startTime: event.start_time,
              endTime: event.end_time,
              eventType: event.event_type ?? null,
              updatedAt: event.updated_at,
            }),
          ),
          value.pagination.next_page_token,
        ),
      );
    },

    async listEventInvitees(accessToken, eventUri, query) {
      if (
        !credentialPattern.test(accessToken) ||
        !calendlyEventUriSchema.safeParse(eventUri).success ||
        !validCount(query.count) ||
        !validPageToken(query.pageToken) ||
        (query.email !== undefined && !validEmail(query.email))
      )
        return failed("calendly_request_invalid", false);
      const params = new URLSearchParams({ count: String(query.count) });
      if (query.email !== undefined) params.set("email", query.email);
      if (query.pageToken !== undefined && query.pageToken !== null)
        params.set("page_token", query.pageToken);
      const result = await call(
        {
          method: "GET",
          url: `${eventUri}/invitees?${params.toString()}`,
          credential: { bearer: accessToken },
        },
        calendlyInviteeListResponseSchema,
      );
      return settle(result, (value) =>
        page(
          value.collection.map((invitee) =>
            Object.freeze({
              uri: invitee.uri,
              email: invitee.email,
              status: invitee.status,
              rescheduled: invitee.rescheduled,
              oldInvitee: invitee.old_invitee ?? null,
              newInvitee: invitee.new_invitee ?? null,
              utmContent: invitee.tracking?.utm_content ?? null,
              createdAt: invitee.created_at,
              updatedAt: invitee.updated_at,
            }),
          ),
          value.pagination.next_page_token,
        ),
      );
    },

    async listWebhookSubscriptions(accessToken, query) {
      const count = query.count ?? calendlyMaxPageSize;
      if (
        !credentialPattern.test(accessToken) ||
        !calendlyOrganizationUriSchema.safeParse(query.organization).success ||
        !calendlyUserUriSchema.safeParse(query.user).success ||
        query.scope !== "user" ||
        !validCount(count) ||
        !validPageToken(query.pageToken)
      )
        return failed("calendly_request_invalid", false);
      const params = new URLSearchParams({
        organization: query.organization,
        user: query.user,
        scope: query.scope,
        count: String(count),
      });
      if (query.pageToken !== undefined && query.pageToken !== null)
        params.set("page_token", query.pageToken);
      const result = await call(
        {
          method: "GET",
          url: `${calendlyApiOrigin}/webhook_subscriptions?${params.toString()}`,
          credential: { bearer: accessToken },
        },
        calendlyWebhookSubscriptionListResponseSchema,
      );
      return settle(result, (value) =>
        page(
          value.collection.map(subscription),
          value.pagination.next_page_token,
        ),
      );
    },

    async getWebhookSubscription(accessToken, uri) {
      if (
        !credentialPattern.test(accessToken) ||
        !calendlyWebhookSubscriptionUriSchema.safeParse(uri).success
      )
        return failed("calendly_request_invalid", false);
      const result = await call(
        {
          method: "GET",
          url: uri,
          credential: { bearer: accessToken },
          notFoundIsNull: true,
        },
        calendlyWebhookSubscriptionResponseSchema,
      );
      if (result.outcome === "already_exists")
        return failed("calendly_http_409", false, result.rateLimit);
      if (result.outcome !== "ok") return result;
      return ok(
        result.value === null ? null : subscription(result.value.resource),
        result.rateLimit,
      );
    },

    async createWebhookSubscription(accessToken, request) {
      if (
        !credentialPattern.test(accessToken) ||
        !/^https:\/\/[\x21-\x7e]{1,2040}$/u.test(request.url) ||
        !calendlyOrganizationUriSchema.safeParse(request.organization)
          .success ||
        !calendlyUserUriSchema.safeParse(request.user).success ||
        request.scope !== "user" ||
        !/^[\x21-\x7e]{1,256}$/u.test(request.signingKey)
      )
        return failed("calendly_request_invalid", false);
      const result = await call(
        {
          method: "POST",
          url: `${calendlyApiOrigin}/webhook_subscriptions`,
          credential: { bearer: accessToken },
          json: {
            url: request.url,
            events: calendlyWebhookEvents,
            organization: request.organization,
            user: request.user,
            scope: request.scope,
            signing_key: request.signingKey,
          },
          conflictIsExists: true,
        },
        calendlyWebhookSubscriptionResponseSchema,
      );
      if (result.outcome === "already_exists") return result;
      return settle(result, (value) => subscription(value.resource));
    },

    async deleteWebhookSubscription(accessToken, uri) {
      if (
        !credentialPattern.test(accessToken) ||
        !calendlyWebhookSubscriptionUriSchema.safeParse(uri).success
      )
        return failed("calendly_request_invalid", false);
      const result = await call(
        {
          method: "DELETE",
          url: uri,
          credential: { bearer: accessToken },
          notFoundIsNull: true,
        },
        null,
      );
      if (result.outcome === "already_exists")
        return failed("calendly_http_409", false, result.rateLimit);
      return result.outcome === "ok" ? ok(null, result.rateLimit) : result;
    },
  };
  return Object.freeze(client);
}

function validCount(count: number): boolean {
  return Number.isInteger(count) && count >= 1 && count <= calendlyMaxPageSize;
}

function validPageToken(token: string | null | undefined): boolean {
  return (
    token === undefined ||
    token === null ||
    calendlyPageTokenSchema.safeParse(token).success
  );
}

function validEmail(email: string): boolean {
  return /^[^\s@]{1,64}@[^\s@]{1,189}$/u.test(email);
}

function page<T>(
  items: readonly T[],
  nextPageToken: string | null | undefined,
): CalendlyPage<T> {
  return Object.freeze({
    items: Object.freeze([...items]),
    nextPageToken: nextPageToken ?? null,
  });
}

function subscription(
  value: z.infer<typeof calendlyWebhookSubscriptionResponseSchema>["resource"],
): CalendlyWebhookSubscription {
  return Object.freeze({
    uri: value.uri,
    callbackUrl: value.callback_url,
    state: value.state,
    scope: value.scope,
    events: Object.freeze([...value.events]),
    organization: value.organization,
    user: value.user ?? null,
    creator: value.creator ?? null,
  });
}

const unconfigured = async () => failed<never>("calendly_unconfigured", false);

/** Fails closed when this environment has no Calendly app or cipher key. */
export const unavailableCalendlyClient: CalendlyClient = Object.freeze({
  exchangeCode: unconfigured,
  refreshTokens: unconfigured,
  revokeToken: unconfigured,
  getCurrentUser: unconfigured,
  listScheduledEvents: unconfigured,
  listEventInvitees: unconfigured,
  listWebhookSubscriptions: unconfigured,
  getWebhookSubscription: unconfigured,
  createWebhookSubscription: unconfigured,
  deleteWebhookSubscription: unconfigured,
});
