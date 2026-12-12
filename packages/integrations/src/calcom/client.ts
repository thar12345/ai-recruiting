import "server-only";

import type {
  BookingChangePage,
  BookingProviderAdapter,
  BookingProviderResult,
  BookingSubscription,
  BookingTokens,
} from "@provena/application";
import {
  calcomBookingProjectionSchema,
  calcomBookingStatus,
  projectCalcomWebhook,
  readProvenaBookingRef,
  type CalcomBookingProjection,
  type MeetingBooking,
} from "@provena/contracts";
import type { z } from "zod";

import { readJson } from "../crust/http.ts";
import {
  calcomApiBookingSchema,
  calcomApiOrigin,
  calcomBookingListResponseSchema,
  calcomBookingsApiVersion,
  calcomBookingsPageSize,
  calcomProfileResponseSchema,
  calcomTokenPath,
  calcomTokenResponseSchema,
  calcomWebhookListResponseSchema,
  calcomWebhookResponseSchema,
  calcomWebhookTriggers,
} from "./contract.ts";

const timeoutMilliseconds = 10_000;
const responseByteLimit = 1_000_000;
const pageTokenPattern = /^(?:0|[1-9][0-9]{0,5})$/u;

export type CalcomOAuthClient = Readonly<{
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}>;

export type CalcomBookingAdapterOptions = Readonly<{
  fetchApi: typeof fetch;
  oauth: CalcomOAuthClient | null;
  now?: () => Date;
}>;

type NotOk = Exclude<BookingProviderResult<unknown>, { outcome: "ok" }>;
type Webhook = Readonly<{ id: string; subscriberUrl: string }>;

/** The setup calls whose refusal the core names in its error code. */
type SubscriptionStep = "webhook_list" | "webhook_delete" | "webhook_create";

function ok<T>(value: T): BookingProviderResult<T> {
  return Object.freeze({ outcome: "ok", value });
}

function failed<T>(
  errorCode: string,
  retryable: boolean,
): BookingProviderResult<T> {
  return Object.freeze({ outcome: "failed", errorCode, retryable });
}

function notOk<T>(result: NotOk): BookingProviderResult<T> {
  return result;
}

function atStep<T>(
  result: NotOk,
  step: SubscriptionStep,
): BookingProviderResult<T> {
  return result.outcome === "unauthorized"
    ? Object.freeze({ outcome: "unauthorized", status: result.status, step })
    : result;
}

async function call<T>(
  options: CalcomBookingAdapterOptions,
  request: Readonly<{
    method: "GET" | "POST" | "DELETE";
    path: string;
    accessToken: string | null;
    json?: unknown;
    form?: URLSearchParams;
    headers?: Readonly<Record<string, string>>;
  }>,
  schema: z.ZodType<T> | null,
): Promise<BookingProviderResult<T | null>> {
  const signal = AbortSignal.timeout(timeoutMilliseconds);
  const headers: Record<string, string> = {
    accept: "application/json",
    ...request.headers,
  };
  if (request.accessToken !== null)
    headers.authorization = `Bearer ${request.accessToken}`;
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
    response = await options.fetchApi(`${calcomApiOrigin}${request.path}`, {
      method: request.method,
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: "error",
      signal,
    });
  } catch {
    return failed("calcom_unreachable", true);
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    return Object.freeze({
      outcome: "unauthorized",
      status: response.status === 403 ? 403 : 401,
    });
  }
  if (response.status === 404 && request.method === "DELETE") {
    await response.body?.cancel().catch(() => undefined);
    return ok(null);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return response.status === 429 || response.status >= 500
      ? failed("calcom_unavailable", true)
      : failed(`calcom_http_${response.status}`, false);
  }
  if (schema === null) {
    await response.body?.cancel().catch(() => undefined);
    return ok(null);
  }
  let payload: unknown;
  try {
    payload = await readJson(response, signal, responseByteLimit);
  } catch {
    return failed("calcom_response_invalid", true);
  }
  const parsed = schema.safeParse(payload);
  return parsed.success
    ? ok(parsed.data)
    : failed("calcom_response_invalid", false);
}

function tokens(
  value: z.infer<typeof calcomTokenResponseSchema>,
  now: Date,
): BookingTokens {
  return Object.freeze({
    accessToken: value.access_token,
    refreshToken: value.refresh_token ?? null,
    expiresAt:
      value.expires_in === undefined
        ? null
        : new Date(now.getTime() + value.expires_in * 1000),
  });
}

/** A cal.com projection in the shape every provider's booking takes. */
function toMeetingBooking(booking: CalcomBookingProjection): MeetingBooking {
  return Object.freeze({
    uid: booking.uid,
    previousUid: booking.previousUid,
    status: booking.status,
    startAt: booking.startAt,
    endAt: booking.endAt,
    eventTypeRef:
      booking.eventTypeId === null ? null : String(booking.eventTypeId),
    attendeeEmails: booking.attendeeEmails,
    declinedAttendeeEmails: [],
    provenaRef: booking.provenaRef,
    providerUpdatedAt: booking.providerUpdatedAt,
  });
}

/** One API booking as the projection every Provena door reads, or null. */
export function projectCalcomApiBooking(
  value: unknown,
): CalcomBookingProjection | null {
  const parsed = calcomApiBookingSchema.safeParse(value);
  if (!parsed.success) return null;
  const booking = calcomBookingProjectionSchema.safeParse({
    uid: parsed.data.uid,
    previousUid: parsed.data.rescheduledFromUid ?? null,
    status: calcomBookingStatus(null, parsed.data.status),
    startAt: parsed.data.start,
    endAt: parsed.data.end,
    eventTypeId: parsed.data.eventTypeId ?? null,
    attendeeEmails: parsed.data.attendees.map((attendee) =>
      attendee.email.trim().toLowerCase(),
    ),
    provenaRef: readProvenaBookingRef(parsed.data.metadata),
    providerUpdatedAt: parsed.data.updatedAt ?? null,
  });
  return booking.success ? booking.data : null;
}

function projectCalcomPayload(payload: unknown): MeetingBooking | null {
  const projected = projectCalcomWebhook(payload);
  return projected.ok ? toMeetingBooking(projected.booking) : null;
}

/**
 * The cal.com v2 REST adapter. It never logs, and its results carry codes
 * only: a thrown or refused call never includes a URL, header or body.
 */
export function createCalcomBookingAdapter(
  options: CalcomBookingAdapterOptions,
): BookingProviderAdapter {
  const now = options.now ?? (() => new Date());

  async function tokenGrant(
    form: URLSearchParams,
  ): Promise<BookingProviderResult<BookingTokens>> {
    if (options.oauth === null)
      return failed("calcom_oauth_unconfigured", false);
    form.set("client_id", options.oauth.clientId);
    form.set("client_secret", options.oauth.clientSecret);
    const result = await call(
      options,
      { method: "POST", path: calcomTokenPath, accessToken: null, form },
      calcomTokenResponseSchema,
    );
    if (result.outcome !== "ok") return notOk(result);
    if (result.value === null) return failed("calcom_response_invalid", false);
    return ok(tokens(result.value, now()));
  }

  async function listWebhooks(
    accessToken: string,
  ): Promise<BookingProviderResult<readonly Webhook[]>> {
    const result = await call(
      options,
      { method: "GET", path: "/v2/webhooks?take=250", accessToken },
      calcomWebhookListResponseSchema,
    );
    if (result.outcome !== "ok") return notOk(result);
    if (result.value === null) return failed("calcom_response_invalid", false);
    return ok(
      Object.freeze(
        result.value.data.map((webhook) =>
          Object.freeze({
            id: String(webhook.id),
            subscriberUrl: webhook.subscriberUrl,
          }),
        ),
      ),
    );
  }

  async function createWebhook(
    accessToken: string,
    webhook: Readonly<{ subscriberUrl: string; secret: string }>,
  ): Promise<BookingProviderResult<string>> {
    const result = await call(
      options,
      {
        method: "POST",
        path: "/v2/webhooks",
        accessToken,
        json: {
          active: true,
          subscriberUrl: webhook.subscriberUrl,
          triggers: calcomWebhookTriggers,
          secret: webhook.secret,
        },
      },
      calcomWebhookResponseSchema,
    );
    if (result.outcome !== "ok") return notOk(result);
    if (result.value === null) return failed("calcom_response_invalid", false);
    return ok(String(result.value.data.id));
  }

  async function deleteWebhook(
    accessToken: string,
    webhookId: string,
  ): Promise<BookingProviderResult<null>> {
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(webhookId))
      return failed("calcom_webhook_id_invalid", false);
    const result = await call(
      options,
      { method: "DELETE", path: `/v2/webhooks/${webhookId}`, accessToken },
      null,
    );
    return result.outcome === "ok" ? ok(null) : notOk(result);
  }

  const adapter: BookingProviderAdapter = {
    provider: "calcom",

    // A pasted key is its own access token; setup's profile read is what
    // checks it, so no call is made here.
    async obtainTokens(credential) {
      if (credential.kind === "api_key")
        return ok(
          Object.freeze({
            accessToken: credential.apiKey,
            refreshToken: null,
            expiresAt: null,
          }),
        );
      // cal.com's confidential grant refuses any `code_verifier`, so the
      // recorded verifier is not sent; see calcomAuthorizationUrl.
      return tokenGrant(
        new URLSearchParams({
          grant_type: "authorization_code",
          code: credential.code,
          redirect_uri: options.oauth?.redirectUri ?? "",
        }),
      );
    },

    refreshTokens(refreshToken) {
      return tokenGrant(
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      );
    },

    async readProfile(accessToken) {
      const result = await call(
        options,
        { method: "GET", path: "/v2/me", accessToken },
        calcomProfileResponseSchema,
      );
      if (result.outcome !== "ok") return notOk(result);
      if (result.value === null)
        return failed("calcom_response_invalid", false);
      return ok(
        Object.freeze({
          id: String(result.value.data.id),
          email: result.value.data.email?.toLowerCase() ?? null,
        }),
      );
    },

    async createSubscription(accessToken, request) {
      // An interrupted earlier API-key attempt may have created a webhook
      // already; every webhook at Provena's URL for this connection is
      // replaced, never doubled. OAuth skips the list: the Provena OAuth
      // client is not registered for WEBHOOK_READ, and a spent code is never
      // retried, so no earlier attempt with this grant can have left one.
      if (request.authKind === "api_key") {
        const existing = await listWebhooks(accessToken);
        if (existing.outcome !== "ok") return atStep(existing, "webhook_list");
        for (const webhook of existing.value) {
          if (webhook.subscriberUrl !== request.callbackUrl) continue;
          const deleted = await deleteWebhook(accessToken, webhook.id);
          if (deleted.outcome !== "ok")
            return atStep(deleted, "webhook_delete");
        }
      }
      const created = await createWebhook(accessToken, {
        subscriberUrl: request.callbackUrl,
        secret: request.secret,
      });
      if (created.outcome !== "ok") return atStep(created, "webhook_create");
      const subscription: BookingSubscription = Object.freeze({
        id: created.value,
        creator: null,
        resourceId: null,
        expiresAt: null,
      });
      return ok(subscription);
    },

    async checkSubscription(accessToken, subscription) {
      if (subscription.authKind === "oauth") return ok("unknown" as const);
      const existing = await listWebhooks(accessToken);
      if (existing.outcome !== "ok") return notOk(existing);
      return ok(
        existing.value.some(
          (webhook) =>
            webhook.id === subscription.id ||
            webhook.subscriberUrl === subscription.callbackUrl,
        )
          ? ("active" as const)
          : ("missing" as const),
      );
    },

    async deleteSubscription(accessToken, subscription) {
      // An OAuth grant cannot list webhooks (no WEBHOOK_READ), so it removes
      // the one webhook setup recorded; WEBHOOK_WRITE covers the delete.
      if (subscription.authKind === "oauth")
        return subscription.id === null
          ? ok(null)
          : deleteWebhook(accessToken, subscription.id);
      const existing = await listWebhooks(accessToken);
      if (existing.outcome !== "ok") return notOk(existing);
      for (const webhook of existing.value) {
        if (
          webhook.subscriberUrl !== subscription.callbackUrl &&
          webhook.id !== subscription.id
        )
          continue;
        const deleted = await deleteWebhook(accessToken, webhook.id);
        if (deleted.outcome === "failed") return deleted;
      }
      return ok(null);
    },

    // cal.com issues no change cursor, so `nextCursor` stays null and the
    // listing reads by update time from the window start the core stores.
    async listChanges(accessToken, query) {
      const pageToken = query.pageToken ?? "0";
      if (!pageTokenPattern.test(pageToken))
        return failed("calcom_page_token_invalid", false);
      const page = Number(pageToken);
      const params = new URLSearchParams({
        afterUpdatedAt: query.cursor ?? query.windowStart,
        sortUpdatedAt: "asc",
        take: String(calcomBookingsPageSize),
        skip: String(page * calcomBookingsPageSize),
      });
      const result = await call(
        options,
        {
          method: "GET",
          path: `/v2/bookings?${params.toString()}`,
          accessToken,
          headers: { "cal-api-version": calcomBookingsApiVersion },
        },
        calcomBookingListResponseSchema,
      );
      if (result.outcome !== "ok") return notOk(result);
      if (result.value === null)
        return failed("calcom_response_invalid", false);
      // A booking cal.com returns in a shape Provena cannot read is skipped
      // rather than failing the page; its webhook or a later page still counts.
      const changes = result.value.data
        .map(projectCalcomApiBooking)
        .filter(
          (booking): booking is CalcomBookingProjection => booking !== null,
        )
        .map(toMeetingBooking);
      const hasMore =
        result.value.pagination?.hasNextPage ??
        result.value.data.length === calcomBookingsPageSize;
      const changePage: BookingChangePage = Object.freeze({
        changes: Object.freeze(changes),
        nextPageToken: hasMore ? String(page + 1) : null,
        nextCursor: null,
      });
      return ok(changePage);
    },

    projectPayload: projectCalcomPayload,
  };
  return Object.freeze(adapter);
}

/** Fails closed when the worker has no encryption key to read credentials. */
export const unavailableCalcomBookingAdapter: BookingProviderAdapter =
  Object.freeze({
    provider: "calcom",
    obtainTokens: async () => failed<never>("calcom_unconfigured", false),
    refreshTokens: async () => failed<never>("calcom_unconfigured", false),
    readProfile: async () => failed<never>("calcom_unconfigured", false),
    createSubscription: async () => failed<never>("calcom_unconfigured", false),
    checkSubscription: async () => failed<never>("calcom_unconfigured", false),
    deleteSubscription: async () => failed<never>("calcom_unconfigured", false),
    listChanges: async () => failed<never>("calcom_unconfigured", false),
    projectPayload: () => null,
  });
