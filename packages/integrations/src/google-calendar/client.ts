import "server-only";

import type {
  BookingProviderAdapter,
  BookingProviderResult,
} from "@provena/application";
import { z } from "zod";

import { BodySizeLimitError, DeadlineError, readJson } from "../crust/http.ts";
import { classifyProviderHttpStatus } from "../outreach/execution.ts";
import {
  googleCalendarApiErrorSchema,
  googleCalendarAttendeeLimit,
  googleCalendarChannelIdSchema,
  googleCalendarChannelTokenSchema,
  googleCalendarEventsEndpoint,
  googleCalendarEventsPageSize,
  googleCalendarEventsResponseSchema,
  googleCalendarEventsScope,
  googleCalendarIdTokenIssuers,
  googleCalendarIdTokenPayloadSchema,
  googleCalendarOAuthErrorSchema,
  googleCalendarRevokeEndpoint,
  googleCalendarStopChannelEndpoint,
  googleCalendarTokenEndpoint,
  googleCalendarTokenResponseSchema,
  googleCalendarUserinfoEndpoint,
  googleCalendarUserinfoSchema,
  googleCalendarWatchEndpoint,
  googleCalendarWatchResponseSchema,
  parseGoogleCalendarEvent,
  type GoogleCalendarEvent,
  type GoogleCalendarEventPage,
  type GoogleCalendarTokenResponse,
} from "./contract.ts";
import { projectGoogleCalendarPage } from "./projection.ts";

/** A fetch a test can fake: one absolute URL and its init, nothing else. */
export type GoogleCalendarFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

export type GoogleCalendarOAuthClient = Readonly<{
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Injected in tests; production uses the wall clock. */
  now?: () => Date;
}>;

export type GoogleCalendarEventsQuery =
  | Readonly<{ mode: "full"; timeMin: string }>
  | Readonly<{ mode: "incremental"; syncToken: string }>;

/**
 * The booking provider port as Google Calendar implements it, plus the calls
 * only Google's own sync and channel renewal make.
 */
export type GoogleCalendarAdapter = BookingProviderAdapter &
  Readonly<{
    provider: "google_calendar";
    revokeTokens(
      tokens: Readonly<{ accessToken: string; refreshToken: string | null }>,
    ): Promise<BookingProviderResult<null>>;
    listEventsPage(
      accessToken: string,
      query: GoogleCalendarEventsQuery,
      pageToken: string | null,
    ): Promise<
      | BookingProviderResult<GoogleCalendarEventPage>
      | Readonly<{ outcome: "sync_token_invalid" }>
    >;
    watchCalendar(
      accessToken: string,
      channel: Readonly<{ channelId: string; token: string; address: string }>,
    ): Promise<
      BookingProviderResult<
        Readonly<{
          resourceId: string;
          expiresAt: Date;
        }>
      >
    >;
    stopChannel(
      accessToken: string,
      channel: Readonly<{ channelId: string; resourceId: string }>,
    ): Promise<BookingProviderResult<null>>;
    revokeToken(token: string): Promise<BookingProviderResult<null>>;
  }>;

type Failure = Exclude<BookingProviderResult<never>, { outcome: "ok" }>;

const tokenTimeoutMilliseconds = 10_000;
const apiTimeoutMilliseconds = 10_000;
const eventsTimeoutMilliseconds = 30_000;
const smallResponseByteLimit = 64_000;
// The field mask leaves ids, times, recurrence rules and at most 250 attendee
// addresses per event, so a full 2500-event page fits with room to spare.
const eventsResponseByteLimit = 8_000_000;
// Only what the projection reads leaves Google: no titles, descriptions,
// locations, display names or conference data.
const eventsFieldMask =
  "items(id,status,start,end,updated,recurrence,recurringEventId,organizer(email,self),attendees(email,self,resource,responseStatus),attendeesOmitted),nextPageToken,nextSyncToken";

const rateLimitReasons: ReadonlySet<string> = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  "dailyLimitExceeded",
]);

function ok<T>(value: T): BookingProviderResult<T> {
  return Object.freeze({ outcome: "ok", value });
}

function failed(errorCode: string, retryable: boolean): Failure {
  return Object.freeze({ outcome: "failed", errorCode, retryable });
}

function unauthorized(status: 401 | 403, step: string): Failure {
  return Object.freeze({ outcome: "unauthorized", status, step });
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

type Sent =
  | Readonly<{ kind: "response"; response: Response; signal: AbortSignal }>
  | Readonly<{ kind: "failed"; failure: Failure }>;

async function send(
  fetchApi: GoogleCalendarFetch,
  url: string,
  init: Readonly<{
    method: "GET" | "POST";
    accessToken?: string;
    form?: URLSearchParams;
    json?: unknown;
  }>,
  signal: AbortSignal,
): Promise<Sent> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.accessToken !== undefined)
    headers.authorization = `Bearer ${init.accessToken}`;
  let body: string | undefined;
  if (init.form !== undefined) {
    headers["content-type"] = "application/x-www-form-urlencoded";
    body = init.form.toString();
  } else if (init.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  try {
    const response = await fetchApi(url, {
      method: init.method,
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: "error",
      signal,
    });
    return { kind: "response", response, signal };
  } catch {
    return {
      kind: "failed",
      failure: signal.aborted
        ? failed("google_calendar_timeout", true)
        : failed("google_calendar_unreachable", true),
    };
  }
}

async function readBody<T>(
  response: Response,
  signal: AbortSignal,
  byteLimit: number,
  schema: z.ZodType<T>,
): Promise<BookingProviderResult<T>> {
  let payload: unknown;
  try {
    payload = await readJson(response, signal, byteLimit);
  } catch (error) {
    if (error instanceof DeadlineError || signal.aborted)
      return failed("google_calendar_timeout", true);
    if (error instanceof BodySizeLimitError)
      return failed("google_calendar_response_too_large", false);
    return failed("google_calendar_response_invalid", true);
  }
  const parsed = schema.safeParse(payload);
  return parsed.success
    ? ok(parsed.data)
    : failed("google_calendar_response_invalid", false);
}

/** Reads an error body for its code only; null when it has none. */
async function readErrorBody<T>(
  response: Response,
  signal: AbortSignal,
  schema: z.ZodType<T>,
): Promise<T | null> {
  try {
    const parsed = schema.safeParse(
      await readJson(response, signal, smallResponseByteLimit),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function statusFailure(status: number): Failure {
  const classified = classifyProviderHttpStatus(status);
  switch (classified.kind) {
    case "rate_limited":
      return failed("google_calendar_rate_limited", true);
    case "transient":
      return failed("google_calendar_unavailable", true);
    case "conflict":
      return failed("google_calendar_conflict", false);
    default:
      return failed(`google_calendar_http_${status}`, false);
  }
}

/** A Calendar API refusal. Only a 401 rejects the hiring manager's credential.
 * A 403 is a rate limit, retried, or a refusal of Provena's own project or
 * access (a disabled API, a missing permission), which degrades the
 * connection rather than revoking it. */
async function apiFailure(
  response: Response,
  signal: AbortSignal,
  step: string,
): Promise<Failure> {
  if (response.status === 401) {
    await discard(response);
    return unauthorized(401, step);
  }
  if (response.status === 403) {
    const body = await readErrorBody(
      response,
      signal,
      googleCalendarApiErrorSchema,
    );
    const limited = (body?.error.errors ?? []).some(
      (item) => item.reason !== undefined && rateLimitReasons.has(item.reason),
    );
    return limited
      ? failed("google_calendar_rate_limited", true)
      : failed("google_calendar_forbidden", false);
  }
  await discard(response);
  return statusFailure(response.status);
}

/** A token endpoint refusal. A dead grant is a refused credential; a refused
 * client is Provena's configuration and must not revoke the connection. */
async function tokenFailure(
  response: Response,
  signal: AbortSignal,
  step: "exchange" | "refresh",
): Promise<Failure> {
  if (response.status === 429 || response.status >= 500) {
    await discard(response);
    return statusFailure(response.status);
  }
  const body = await readErrorBody(
    response,
    signal,
    googleCalendarOAuthErrorSchema,
  );
  switch (body?.error) {
    case "invalid_grant":
    case "admin_policy_enforced":
      return unauthorized(401, step);
    case "invalid_client":
    case "unauthorized_client":
      return failed("google_calendar_client_rejected", false);
    default:
      return failed("google_calendar_token_refused", false);
  }
}

function decodeJwtPayload(token: string): unknown {
  const segment = token.split(".")[1];
  if (segment === undefined || !/^[A-Za-z0-9_-]+$/u.test(segment)) return null;
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function idTokenIsOurs(idToken: string, clientId: string): boolean {
  const parsed = googleCalendarIdTokenPayloadSchema.safeParse(
    decodeJwtPayload(idToken),
  );
  if (!parsed.success) return false;
  const audiences =
    typeof parsed.data.aud === "string" ? [parsed.data.aud] : parsed.data.aud;
  return (
    googleCalendarIdTokenIssuers.has(parsed.data.iss) &&
    audiences.length > 0 &&
    audiences.every((audience) => audience === clientId)
  );
}

const windowStartSchema = z.iso.datetime({ offset: true });
const pageTokenSchema = z.string().regex(/^[\x21-\x7e]{1,4096}$/u);
const resourceIdSchema = z.string().regex(/^[\x21-\x7e]{1,1024}$/u);

/**
 * The Google Calendar adapter. It never logs, and its results carry codes
 * only: no URL, header, token, address or body reaches an error.
 */
export function createGoogleCalendarFromSender(
  fetchApi: GoogleCalendarFetch,
  config: GoogleCalendarOAuthClient,
): GoogleCalendarAdapter {
  const now = config.now ?? (() => new Date());

  async function tokenGrant(
    form: URLSearchParams,
    step: "exchange" | "refresh",
  ): Promise<BookingProviderResult<GoogleCalendarTokenResponse>> {
    form.set("client_id", config.clientId);
    form.set("client_secret", config.clientSecret);
    const signal = AbortSignal.timeout(tokenTimeoutMilliseconds);
    const sent = await send(
      fetchApi,
      googleCalendarTokenEndpoint,
      { method: "POST", form },
      signal,
    );
    if (sent.kind === "failed") return sent.failure;
    if (!sent.response.ok) return tokenFailure(sent.response, signal, step);
    return readBody(
      sent.response,
      signal,
      smallResponseByteLimit,
      googleCalendarTokenResponseSchema,
    );
  }

  function expiresAt(response: GoogleCalendarTokenResponse): Date | null {
    return response.expires_in === undefined
      ? null
      : new Date(now().getTime() + response.expires_in * 1000);
  }

  async function revokeToken(
    token: string,
  ): Promise<BookingProviderResult<null>> {
    const signal = AbortSignal.timeout(tokenTimeoutMilliseconds);
    // The token goes in the form body so it never sits in a URL.
    const sent = await send(
      fetchApi,
      googleCalendarRevokeEndpoint,
      { method: "POST", form: new URLSearchParams({ token }) },
      signal,
    );
    if (sent.kind === "failed") return sent.failure;
    const { response } = sent;
    if (response.ok) {
      await discard(response);
      return ok(null);
    }
    if (response.status === 400) {
      const body = await readErrorBody(
        response,
        signal,
        googleCalendarOAuthErrorSchema,
      );
      return body?.error === "invalid_token"
        ? ok(null)
        : failed("google_calendar_revoke_refused", false);
    }
    await discard(response);
    return statusFailure(response.status);
  }

  async function stopChannel(
    accessToken: string,
    channel: Readonly<{ channelId: string; resourceId: string }>,
  ): Promise<BookingProviderResult<null>> {
    if (
      !googleCalendarChannelIdSchema.safeParse(channel.channelId).success ||
      !resourceIdSchema.safeParse(channel.resourceId).success
    )
      return failed("google_calendar_channel_invalid", false);
    const signal = AbortSignal.timeout(apiTimeoutMilliseconds);
    const sent = await send(
      fetchApi,
      googleCalendarStopChannelEndpoint,
      {
        method: "POST",
        accessToken,
        json: { id: channel.channelId, resourceId: channel.resourceId },
      },
      signal,
    );
    if (sent.kind === "failed") return sent.failure;
    const { response } = sent;
    if (response.ok || response.status === 404) {
      await discard(response);
      return ok(null);
    }
    return apiFailure(response, signal, "stop_channel");
  }

  async function watchCalendar(
    accessToken: string,
    channel: Readonly<{ channelId: string; token: string; address: string }>,
  ): Promise<
    BookingProviderResult<Readonly<{ resourceId: string; expiresAt: Date }>>
  > {
    if (
      !googleCalendarChannelIdSchema.safeParse(channel.channelId).success ||
      !googleCalendarChannelTokenSchema.safeParse(channel.token).success
    )
      return failed("google_calendar_channel_invalid", false);
    if (
      !URL.canParse(channel.address) ||
      !channel.address.startsWith("https://")
    )
      return failed("google_calendar_callback_invalid", false);
    const signal = AbortSignal.timeout(apiTimeoutMilliseconds);
    const sent = await send(
      fetchApi,
      googleCalendarWatchEndpoint,
      {
        method: "POST",
        accessToken,
        json: {
          id: channel.channelId,
          type: "web_hook",
          address: channel.address,
          token: channel.token,
        },
      },
      signal,
    );
    if (sent.kind === "failed") return sent.failure;
    if (!sent.response.ok) return apiFailure(sent.response, signal, "watch");
    const result = await readBody(
      sent.response,
      signal,
      smallResponseByteLimit,
      googleCalendarWatchResponseSchema,
    );
    if (result.outcome !== "ok") return result;
    const expiresAt = new Date(Number(result.value.expiration));
    if (
      result.value.id !== channel.channelId ||
      Number.isNaN(expiresAt.getTime())
    )
      return failed("google_calendar_response_invalid", false);
    return ok(
      Object.freeze({ resourceId: result.value.resourceId, expiresAt }),
    );
  }

  async function listEventsPage(
    accessToken: string,
    query: GoogleCalendarEventsQuery,
    pageToken: string | null,
  ): Promise<
    | BookingProviderResult<GoogleCalendarEventPage>
    | Readonly<{ outcome: "sync_token_invalid" }>
  > {
    // An incremental request must repeat the full sync's parameters, so both
    // modes ask for deletions: the sync drops a tombstone it never stored.
    const params = new URLSearchParams({
      maxResults: String(googleCalendarEventsPageSize),
      maxAttendees: String(googleCalendarAttendeeLimit),
      showDeleted: "true",
      fields: eventsFieldMask,
    });
    if (query.mode === "full") {
      if (!windowStartSchema.safeParse(query.timeMin).success)
        return failed("google_calendar_window_invalid", false);
      params.set("timeMin", query.timeMin);
    } else {
      if (!pageTokenSchema.safeParse(query.syncToken).success)
        return failed("google_calendar_sync_token_invalid", false);
      params.set("syncToken", query.syncToken);
    }
    if (pageToken !== null) {
      if (!pageTokenSchema.safeParse(pageToken).success)
        return failed("google_calendar_page_token_invalid", false);
      params.set("pageToken", pageToken);
    }
    const signal = AbortSignal.timeout(eventsTimeoutMilliseconds);
    const sent = await send(
      fetchApi,
      `${googleCalendarEventsEndpoint}?${params.toString()}`,
      { method: "GET", accessToken },
      signal,
    );
    if (sent.kind === "failed") return sent.failure;
    if (sent.response.status === 410) {
      await discard(sent.response);
      return Object.freeze({ outcome: "sync_token_invalid" });
    }
    if (!sent.response.ok) return apiFailure(sent.response, signal, "events");
    const result = await readBody(
      sent.response,
      signal,
      eventsResponseByteLimit,
      googleCalendarEventsResponseSchema,
    );
    if (result.outcome !== "ok") return result;
    // An item Provena cannot read is skipped rather than failing the page;
    // failing would stop the calendar's sync on one event for good.
    const events = result.value.items
      .map(parseGoogleCalendarEvent)
      .filter((event): event is GoogleCalendarEvent => event !== null);
    return ok(
      Object.freeze({
        events,
        nextPageToken: result.value.nextPageToken ?? null,
        nextSyncToken: result.value.nextSyncToken ?? null,
      }),
    );
  }

  const adapter: GoogleCalendarAdapter = {
    provider: "google_calendar",
    async obtainTokens(credential) {
      if (credential.kind !== "authorization_code")
        return failed("google_calendar_credential_unsupported", false);
      if (credential.verifier === null)
        return failed("google_calendar_verifier_missing", false);
      const result = await tokenGrant(
        new URLSearchParams({
          grant_type: "authorization_code",
          code: credential.code,
          code_verifier: credential.verifier,
          redirect_uri: config.redirectUri,
        }),
        "exchange",
      );
      if (result.outcome !== "ok") return result;
      const response = result.value;
      // The consent screen lets the hiring manager untick the calendar scope.
      const granted = new Set((response.scope ?? "").split(/\s+/u));
      if (!granted.has(googleCalendarEventsScope))
        return failed("google_calendar_scope_missing", false);
      if (
        response.id_token !== undefined &&
        !idTokenIsOurs(response.id_token, config.clientId)
      )
        return failed("google_calendar_id_token_invalid", false);
      // Forced consent always issues one; without it the grant dies in an hour.
      if (response.refresh_token === undefined)
        return failed("google_calendar_refresh_token_missing", false);
      return ok(
        Object.freeze({
          accessToken: response.access_token,
          refreshToken: response.refresh_token,
          expiresAt: expiresAt(response),
        }),
      );
    },
    async refreshTokens(refreshToken) {
      const result = await tokenGrant(
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        "refresh",
      );
      if (result.outcome !== "ok") return result;
      // Google rarely rotates the refresh token; null keeps the stored one.
      return ok(
        Object.freeze({
          accessToken: result.value.access_token,
          refreshToken: result.value.refresh_token ?? null,
          expiresAt: expiresAt(result.value),
        }),
      );
    },
    async readProfile(accessToken) {
      const signal = AbortSignal.timeout(apiTimeoutMilliseconds);
      const sent = await send(
        fetchApi,
        googleCalendarUserinfoEndpoint,
        { method: "GET", accessToken },
        signal,
      );
      if (sent.kind === "failed") return sent.failure;
      if (!sent.response.ok)
        return apiFailure(sent.response, signal, "profile");
      const result = await readBody(
        sent.response,
        signal,
        smallResponseByteLimit,
        googleCalendarUserinfoSchema,
      );
      if (result.outcome !== "ok") return result;
      const email = result.value.email?.trim().toLowerCase();
      return ok(
        Object.freeze({
          id: result.value.sub,
          email: result.value.email_verified === true && email ? email : null,
        }),
      );
    },
    async createSubscription(accessToken, request) {
      const channelId = crypto.randomUUID();
      const result = await watchCalendar(accessToken, {
        channelId,
        token: request.secret,
        address: request.callbackUrl,
      });
      if (result.outcome !== "ok") return result;
      return ok(
        Object.freeze({
          id: channelId,
          creator: null,
          resourceId: result.value.resourceId,
          expiresAt: result.value.expiresAt,
        }),
      );
    },
    // Google has no call that reads a channel back.
    async checkSubscription() {
      return ok("unknown" as const);
    },
    // Channel renewal stops channels too, so this never revokes the grant:
    // revoking is `revokeTokens`.
    async deleteSubscription(accessToken, subscription) {
      if (subscription.id === null || subscription.resourceId === null)
        return ok(null);
      return stopChannel(accessToken, {
        channelId: subscription.id,
        resourceId: subscription.resourceId,
      });
    },
    async listChanges(accessToken, query) {
      const page = await listEventsPage(
        accessToken,
        query.cursor === null
          ? { mode: "full", timeMin: query.windowStart }
          : { mode: "incremental", syncToken: query.cursor },
        query.pageToken,
      );
      if (page.outcome === "sync_token_invalid")
        return Object.freeze({ outcome: "cursor_invalid" as const });
      if (page.outcome !== "ok") return page;
      const candidateEmails = new Set(
        query.candidateEmails.map((email) => email.trim().toLowerCase()),
      );
      const { changes } = projectGoogleCalendarPage(page.value.events, {
        candidateEmails,
      });
      return ok(
        Object.freeze({
          changes: Object.freeze(changes),
          nextPageToken: page.value.nextPageToken,
          nextCursor: page.value.nextSyncToken,
        }),
      );
    },
    // Google pings carry no body; every change is read by listChanges.
    projectPayload() {
      return null;
    },
    revokeTokens(tokens) {
      // Revoking the refresh token ends the whole grant, access token included.
      return revokeToken(tokens.refreshToken ?? tokens.accessToken);
    },
    listEventsPage,
    watchCalendar,
    stopChannel,
    revokeToken,
  };
  return Object.freeze(adapter);
}
