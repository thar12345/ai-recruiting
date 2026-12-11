import { z } from "zod";

/**
 * Calendly endpoints, scopes and wire schemas in one place. The schemas name
 * only the fields Provena reads; everything else, including invitee names,
 * answers, notes and locations, is dropped at parse time.
 */
export const calendlyApiOrigin = "https://api.calendly.com" as const;
export const calendlyAuthOrigin = "https://auth.calendly.com" as const;
export const calendlyAuthorizePath = "/oauth/authorize" as const;
export const calendlyTokenPath = "/oauth/token" as const;
export const calendlyRevokePath = "/oauth/revoke" as const;

/**
 * The token holds only the scopes the authorize URL asks for. `webhooks:read`
 * is needed beside `webhooks:write`: with write alone, listing or reading a
 * subscription answers 403 (PRO-825 spike, CAL-0a).
 */
export const calendlyOAuthScopes = Object.freeze([
  "scheduled_events:read",
  "webhooks:read",
  "webhooks:write",
  "users:read",
] as const);

export const calendlyWebhookEvents = Object.freeze([
  "invitee.created",
  "invitee.canceled",
] as const);

/** Calendly's page size ceiling for every list endpoint. */
export const calendlyMaxPageSize = 100;

const segment = "[A-Za-z0-9_-]{1,128}";

function resourceUri(pattern: string) {
  const expression = new RegExp(
    `^${calendlyApiOrigin.replaceAll(".", "\\.")}/${pattern}$`,
    "u",
  );
  return z.string().max(512).regex(expression);
}

export const calendlyUserUriSchema = resourceUri(`users/${segment}`);
export const calendlyOrganizationUriSchema = resourceUri(
  `organizations/${segment}`,
);
export const calendlyEventUriSchema = resourceUri(
  `scheduled_events/${segment}`,
);
export const calendlyInviteeUriSchema = resourceUri(
  `scheduled_events/${segment}/invitees/${segment}`,
);
export const calendlyEventTypeUriSchema = resourceUri(`event_types/${segment}`);
export const calendlyWebhookSubscriptionUriSchema = resourceUri(
  `webhook_subscriptions/${segment}`,
);

/** Calendly's datetimes carry microseconds (`2026-12-01T15:00:00.000000Z`). */
const datetime = z.iso.datetime({ offset: true });

/** Opaque, bounded, printable and free of whitespace. */
const pageTokenSchema = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[\x21-\x7e]+$/u);

export const calendlyPageTokenSchema = pageTokenSchema;

const paginationSchema = z
  .object({ next_page_token: pageTokenSchema.nullable().optional() })
  .passthrough();

const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .transform((value) => value.toLowerCase());

export const calendlyTokenResponseSchema = z
  .object({
    access_token: z.string().min(1).max(8192),
    refresh_token: z.string().min(1).max(8192),
    expires_in: z.number().int().positive().max(31_536_000),
    created_at: z.number().int().positive().optional(),
    owner: calendlyUserUriSchema.optional(),
    organization: calendlyOrganizationUriSchema.optional(),
  })
  .passthrough();

/** Only the OAuth error code is read; the description is never kept. */
export const calendlyOAuthErrorSchema = z
  .object({ error: z.string().min(1).max(100) })
  .passthrough();

export const calendlyCurrentUserResponseSchema = z
  .object({
    resource: z
      .object({
        uri: calendlyUserUriSchema,
        email: emailSchema,
        scheduling_url: z
          .string()
          .max(2048)
          .regex(/^https:\/\/[^\s]+$/u),
        current_organization: calendlyOrganizationUriSchema,
      })
      .passthrough(),
  })
  .passthrough();

const scheduledEventSchema = z
  .object({
    uri: calendlyEventUriSchema,
    status: z.enum(["active", "canceled"]),
    start_time: datetime,
    end_time: datetime,
    event_type: calendlyEventTypeUriSchema.nullable().optional(),
    updated_at: datetime,
  })
  .passthrough();

export const calendlyScheduledEventListResponseSchema = z
  .object({
    collection: z.array(scheduledEventSchema).max(calendlyMaxPageSize),
    pagination: paginationSchema,
  })
  .passthrough();

const inviteeSchema = z
  .object({
    uri: calendlyInviteeUriSchema,
    email: emailSchema,
    status: z.enum(["active", "canceled"]),
    rescheduled: z.boolean(),
    old_invitee: calendlyInviteeUriSchema.nullable().optional(),
    new_invitee: calendlyInviteeUriSchema.nullable().optional(),
    tracking: z
      .object({ utm_content: z.string().max(512).nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    created_at: datetime,
    updated_at: datetime,
  })
  .passthrough();

export const calendlyInviteeListResponseSchema = z
  .object({
    collection: z.array(inviteeSchema).max(calendlyMaxPageSize),
    pagination: paginationSchema,
  })
  .passthrough();

const webhookSubscriptionSchema = z
  .object({
    uri: calendlyWebhookSubscriptionUriSchema,
    callback_url: z
      .string()
      .max(2048)
      .regex(/^https?:\/\/[^\s]+$/u),
    state: z.enum(["active", "disabled"]),
    scope: z.enum(["user", "organization", "group"]),
    events: z.array(z.string().max(64)).max(32),
    organization: calendlyOrganizationUriSchema,
    user: calendlyUserUriSchema.nullable().optional(),
    creator: calendlyUserUriSchema.nullable().optional(),
  })
  .passthrough();

export const calendlyWebhookSubscriptionResponseSchema = z
  .object({ resource: webhookSubscriptionSchema })
  .passthrough();

export const calendlyWebhookSubscriptionListResponseSchema = z
  .object({
    collection: z.array(webhookSubscriptionSchema).max(calendlyMaxPageSize),
    pagination: paginationSchema,
  })
  .passthrough();

/** The query Calendly's authorize step returns to Provena's callback. */
export const calendlyOAuthCallbackSchema = z.union([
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

/** The parts of a 403 body that say whether a scope is missing. */
export const calendlyForbiddenSchema = z
  .object({
    title: z.string().max(500).optional(),
    message: z.string().max(2000).optional(),
    required_scopes: z.array(z.string().max(100)).max(20).optional(),
  })
  .passthrough();
