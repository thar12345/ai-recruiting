import { z } from "zod";

/**
 * cal.com endpoints and OAuth scopes in one place. The API-key path depends
 * only on the v2 REST API. The scope names are the ones the registered Provena
 * OAuth client holds; cal.com refuses an authorization that asks for any
 * scope the client was not registered with.
 */
export const calcomApiOrigin = "https://api.cal.com" as const;
export const calcomAppOrigin = "https://app.cal.com" as const;
export const calcomAuthorizePath = "/auth/oauth2/authorize" as const;
export const calcomTokenPath = "/v2/auth/oauth2/token" as const;
export const calcomOAuthScopes = Object.freeze([
  "BOOKING_READ",
  "PROFILE_READ",
  "WEBHOOK_WRITE",
] as const);

/** The booking events Provena subscribes to. */
export const calcomWebhookTriggers = Object.freeze([
  "BOOKING_CREATED",
  "BOOKING_RESCHEDULED",
  "BOOKING_CANCELLED",
] as const);

/** cal.com API keys are `cal_` or `cal_live_` followed by an opaque token. */
export const calcomApiKeySchema = z
  .string()
  .trim()
  .regex(/^cal_(?:live_|test_)?[A-Za-z0-9]{16,200}$/u);

// cal.com may add parameters to the redirect; unknown keys are dropped, not trusted.
export const calcomOAuthCallbackSchema = z.union([
  z
    .object({
      code: z
        .string()
        .min(1)
        .max(2048)
        .regex(/^[\x21-\x7e]+$/u),
      state: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    })
    .strip(),
  z
    .object({
      error: z.string().min(1).max(200),
      error_description: z.string().max(2000).optional(),
      state: z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/u)
        .optional(),
    })
    .strip(),
]);

const successEnvelope = <T extends z.ZodType>(data: T) =>
  z.object({ status: z.literal("success"), data }).passthrough();

export const calcomProfileResponseSchema = successEnvelope(
  z
    .object({
      id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      email: z.string().max(254).nullable().optional(),
    })
    .passthrough(),
);

const webhookSchema = z
  .object({
    id: z.union([
      z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u),
      z.number().int(),
    ]),
    subscriberUrl: z.string().max(2048),
  })
  .passthrough();

export const calcomWebhookResponseSchema = successEnvelope(webhookSchema);
export const calcomWebhookListResponseSchema = successEnvelope(
  z.array(webhookSchema).max(500),
);

export const calcomTokenResponseSchema = z
  .object({
    access_token: z.string().min(1).max(8192),
    refresh_token: z.string().min(1).max(8192).optional(),
    expires_in: z.number().int().positive().max(31_536_000).optional(),
  })
  .passthrough();

/** The bookings endpoint is versioned by header. */
export const calcomBookingsApiVersion = "2024-08-13" as const;
export const calcomBookingsPageSize = 100;

const apiBookingSchema = z
  .object({
    uid: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u),
    status: z.string().max(32).nullable().optional(),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    eventTypeId: z.number().int().nonnegative().nullable().optional(),
    rescheduledFromUid: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/u)
      .nullable()
      .optional(),
    updatedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    attendees: z
      .array(z.object({ email: z.string().max(254) }).passthrough())
      .max(50),
    metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough();

export const calcomBookingListResponseSchema = z
  .object({
    status: z.literal("success"),
    data: z.array(z.unknown()).max(calcomBookingsPageSize),
    pagination: z.object({ hasNextPage: z.boolean() }).passthrough().optional(),
  })
  .passthrough();

export const calcomApiBookingSchema = apiBookingSchema;
