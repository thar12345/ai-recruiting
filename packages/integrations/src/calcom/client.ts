import "server-only";

import type {
  CalcomApiPort,
  CalcomApiResult,
  CalcomBookingPage,
  CalcomTokens,
} from "@provena/application";
import {
  calcomBookingProjectionSchema,
  calcomBookingStatus,
  readProvenaBookingRef,
  type CalcomBookingProjection,
} from "@provena/contracts";
import { calcomWebhookTriggers } from "@provena/application";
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
} from "./contract.ts";

const timeoutMilliseconds = 10_000;
const responseByteLimit = 1_000_000;

export type CalcomOAuthClient = Readonly<{
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}>;

export type CalcomApiOptions = Readonly<{
  fetchApi: typeof fetch;
  oauth: CalcomOAuthClient | null;
  now?: () => Date;
}>;

function notOk<T>(
  result: Exclude<CalcomApiResult<unknown>, { outcome: "ok" }>,
): CalcomApiResult<T> {
  return result;
}

function failed<T>(errorCode: string, retryable: boolean): CalcomApiResult<T> {
  return Object.freeze({ outcome: "failed", errorCode, retryable });
}

async function call<T>(
  options: CalcomApiOptions,
  request: Readonly<{
    method: "GET" | "POST" | "DELETE";
    path: string;
    accessToken: string | null;
    json?: unknown;
    form?: URLSearchParams;
    headers?: Readonly<Record<string, string>>;
  }>,
  schema: z.ZodType<T> | null,
): Promise<CalcomApiResult<T | null>> {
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
    return Object.freeze({ outcome: "ok", value: null });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return response.status === 429 || response.status >= 500
      ? failed("calcom_unavailable", true)
      : failed(`calcom_http_${response.status}`, false);
  }
  if (schema === null) {
    await response.body?.cancel().catch(() => undefined);
    return Object.freeze({ outcome: "ok", value: null });
  }
  let payload: unknown;
  try {
    payload = await readJson(response, signal, responseByteLimit);
  } catch {
    return failed("calcom_response_invalid", true);
  }
  const parsed = schema.safeParse(payload);
  return parsed.success
    ? Object.freeze({ outcome: "ok", value: parsed.data })
    : failed("calcom_response_invalid", false);
}

function tokens(
  value: z.infer<typeof calcomTokenResponseSchema>,
  now: Date,
): CalcomTokens {
  return Object.freeze({
    accessToken: value.access_token,
    refreshToken: value.refresh_token ?? null,
    expiresAt:
      value.expires_in === undefined
        ? null
        : new Date(now.getTime() + value.expires_in * 1000),
  });
}

/**
 * The cal.com v2 REST adapter. It never logs, and its results carry codes
 * only: a thrown or refused call never includes a URL, header or body.
 */
export function createCalcomApi(options: CalcomApiOptions): CalcomApiPort {
  const now = options.now ?? (() => new Date());
  async function tokenGrant(
    form: URLSearchParams,
  ): Promise<CalcomApiResult<CalcomTokens>> {
    if (options.oauth === null)
      return failed("calcom_oauth_unconfigured", false);
    form.set("client_id", options.oauth.clientId);
    form.set("client_secret", options.oauth.clientSecret);
    const result = await call(
      options,
      { method: "POST", path: calcomTokenPath, accessToken: null, form },
      calcomTokenResponseSchema,
    );
    if (result.outcome !== "ok" || result.value === null)
      return result.outcome === "ok"
        ? failed("calcom_response_invalid", false)
        : notOk(result);
    return Object.freeze({ outcome: "ok", value: tokens(result.value, now()) });
  }
  const port: CalcomApiPort = {
    // cal.com's confidential grant refuses any `code_verifier`, so the
    // recorded verifier is not sent; see calcomAuthorizationUrl.
    exchangeAuthorizationCode(code: string) {
      return tokenGrant(
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: options.oauth?.redirectUri ?? "",
        }),
      );
    },
    refreshAccessToken(refreshToken: string) {
      return tokenGrant(
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      );
    },
    async getProfile(accessToken: string) {
      const result = await call(
        options,
        { method: "GET", path: "/v2/me", accessToken },
        calcomProfileResponseSchema,
      );
      if (result.outcome !== "ok") return notOk(result);
      if (result.value === null)
        return failed("calcom_response_invalid", false);
      return Object.freeze({
        outcome: "ok" as const,
        value: Object.freeze({
          id: result.value.data.id,
          email: result.value.data.email?.toLowerCase() ?? null,
        }),
      });
    },
    async listWebhooks(accessToken: string) {
      const result = await call(
        options,
        { method: "GET", path: "/v2/webhooks?take=250", accessToken },
        calcomWebhookListResponseSchema,
      );
      if (result.outcome !== "ok") return notOk(result);
      if (result.value === null)
        return failed("calcom_response_invalid", false);
      return Object.freeze({
        outcome: "ok" as const,
        value: Object.freeze(
          result.value.data.map((webhook) =>
            Object.freeze({
              id: String(webhook.id),
              subscriberUrl: webhook.subscriberUrl,
            }),
          ),
        ),
      });
    },
    async createWebhook(
      accessToken: string,
      webhook: Readonly<{ subscriberUrl: string; secret: string }>,
    ) {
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
      if (result.value === null)
        return failed("calcom_response_invalid", false);
      return Object.freeze({
        outcome: "ok" as const,
        value: Object.freeze({ id: String(result.value.data.id) }),
      });
    },
    async deleteWebhook(accessToken: string, webhookId: string) {
      if (!/^[A-Za-z0-9_-]{1,128}$/u.test(webhookId))
        return failed("calcom_webhook_id_invalid", false);
      const result = await call(
        options,
        { method: "DELETE", path: `/v2/webhooks/${webhookId}`, accessToken },
        null,
      );
      return result.outcome === "ok"
        ? Object.freeze({ outcome: "ok" as const, value: null })
        : notOk<null>(result);
    },
    async listBookings(accessToken, query) {
      const params = new URLSearchParams({
        afterUpdatedAt: query.updatedSince,
        sortUpdatedAt: "asc",
        take: String(calcomBookingsPageSize),
        skip: String(query.page * calcomBookingsPageSize),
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
      const bookings = result.value.data
        .map(projectCalcomApiBooking)
        .filter(
          (booking): booking is CalcomBookingProjection => booking !== null,
        );
      const page: CalcomBookingPage = {
        bookings,
        hasMore:
          result.value.pagination?.hasNextPage ??
          result.value.data.length === calcomBookingsPageSize,
      };
      return Object.freeze({
        outcome: "ok" as const,
        value: Object.freeze(page),
      });
    },
  };
  return Object.freeze(port);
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

/** Fails closed when the worker has no encryption key to read credentials. */
export const unavailableCalcomApi: CalcomApiPort = Object.freeze({
  exchangeAuthorizationCode: async () =>
    failed<CalcomTokens>("calcom_unconfigured", false),
  refreshAccessToken: async () =>
    failed<CalcomTokens>("calcom_unconfigured", false),
  getProfile: async () => failed<never>("calcom_unconfigured", false),
  listWebhooks: async () => failed<never>("calcom_unconfigured", false),
  createWebhook: async () => failed<never>("calcom_unconfigured", false),
  deleteWebhook: async () => failed<null>("calcom_unconfigured", false),
  listBookings: async () => failed<never>("calcom_unconfigured", false),
});
