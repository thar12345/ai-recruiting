import { z } from "zod";

/**
 * Google OAuth and Calendar endpoints in one place. The scope is the narrowest
 * one that reads the hiring manager's own events; `openid email` add the
 * account id and verified address the connection records.
 */
export const googleCalendarAuthorizeEndpoint =
  "https://accounts.google.com/o/oauth2/v2/auth" as const;
export const googleCalendarTokenEndpoint =
  "https://oauth2.googleapis.com/token" as const;
export const googleCalendarRevokeEndpoint =
  "https://oauth2.googleapis.com/revoke" as const;
export const googleCalendarUserinfoEndpoint =
  "https://openidconnect.googleapis.com/v1/userinfo" as const;
export const googleCalendarEventsEndpoint =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events" as const;
export const googleCalendarWatchEndpoint =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events/watch" as const;
export const googleCalendarStopChannelEndpoint =
  "https://www.googleapis.com/calendar/v3/channels/stop" as const;

export const googleCalendarEventsScope =
  "https://www.googleapis.com/auth/calendar.events.owned.readonly" as const;
export const googleCalendarScopes = Object.freeze([
  googleCalendarEventsScope,
  "openid",
  "email",
] as const);

export const googleCalendarIdTokenIssuers: ReadonlySet<string> = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);

/** Google's largest events.list page. */
export const googleCalendarEventsPageSize = 2500;

/**
 * Only the first attendees of an event are read. A meeting that large is not
 * a candidate interview, and the common booking shape holds at most 50
 * addresses, so truncating keeps an oversized invite from failing its page.
 */
export const googleCalendarAttendeeLimit = 250;

/** A channel id Provena chooses (a UUID), as `private.booking_identifier_is_valid` reads it. */
export const googleCalendarChannelIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/u);
/** Google limits a channel token to 256 characters. */
export const googleCalendarChannelTokenSchema = z
  .string()
  .regex(/^[\x21-\x7e]{1,256}$/u);

const eventIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/u);
const opaqueTokenSchema = z.string().regex(/^[\x21-\x7e]{1,4096}$/u);
const googleUserIdSchema = z.string().regex(/^[0-9]{1,255}$/u);
const stateSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

// Google may add parameters to the redirect; unknown keys are dropped, not trusted.
export const googleCalendarOAuthCallbackSchema = z.union([
  z.object({
    code: z
      .string()
      .min(1)
      .max(2048)
      .regex(/^[\x21-\x7e]+$/u),
    state: stateSchema,
    scope: z.string().max(2048).optional(),
  }),
  z.object({
    error: z.string().min(1).max(200),
    state: stateSchema.optional(),
  }),
]);

export const googleCalendarTokenResponseSchema = z.object({
  access_token: z.string().min(1).max(8192),
  expires_in: z.number().int().positive().max(31_536_000).optional(),
  refresh_token: z.string().min(1).max(8192).optional(),
  scope: z.string().max(4096).optional(),
  id_token: z.string().min(1).max(8192).optional(),
});
export type GoogleCalendarTokenResponse = z.infer<
  typeof googleCalendarTokenResponseSchema
>;

/** The token endpoint's refusal; only the code is read, never the description. */
export const googleCalendarOAuthErrorSchema = z.object({
  error: z.string().regex(/^[a-z_]{1,64}$/u),
});

/**
 * The id token's claims Provena checks. The token comes straight from
 * Google's token endpoint over TLS, so its payload is read without verifying
 * the signature (OIDC Core 3.1.3.7), but its audience and issuer still must
 * be Provena's client and Google.
 */
export const googleCalendarIdTokenPayloadSchema = z.object({
  iss: z.string().max(256),
  aud: z.union([z.string().max(512), z.array(z.string().max(512)).max(10)]),
  sub: googleUserIdSchema,
});

export const googleCalendarUserinfoSchema = z.object({
  sub: googleUserIdSchema,
  email: z.string().max(254).optional(),
  email_verified: z.boolean().optional(),
});

/** The reasons inside a Calendar API error; Google answers 403 for rate limits too. */
export const googleCalendarApiErrorSchema = z.object({
  error: z.object({
    errors: z
      .array(z.object({ reason: z.string().max(128).optional() }))
      .max(20)
      .optional(),
  }),
});

const eventTimeSchema = z.object({
  dateTime: z.iso.datetime({ offset: true }).optional(),
  date: z.iso.date().optional(),
});

const attendeeSchema = z.object({
  email: z.string().max(320).optional(),
  self: z.boolean().optional(),
  resource: z.boolean().optional(),
  responseStatus: z
    .enum(["needsAction", "declined", "tentative", "accepted"])
    .optional()
    .catch(undefined),
});

/**
 * One event cut to the fields the projection reads. Titles, descriptions,
 * locations, display names, comments and conference data are stripped here,
 * so nothing downstream can reach them.
 */
export const googleCalendarEventSchema = z.object({
  id: eventIdSchema,
  status: z.enum(["confirmed", "tentative", "cancelled"]).default("confirmed"),
  start: eventTimeSchema.optional(),
  end: eventTimeSchema.optional(),
  updated: z.iso.datetime({ offset: true }).optional().catch(undefined),
  recurrence: z.array(z.string().max(65_536)).max(1000).optional(),
  recurringEventId: eventIdSchema.optional(),
  organizer: z
    .object({
      email: z.string().max(320).optional(),
      self: z.boolean().optional(),
    })
    .optional(),
  attendees: z
    .array(z.unknown())
    .transform((attendees) => attendees.slice(0, googleCalendarAttendeeLimit))
    .pipe(z.array(attendeeSchema))
    .optional(),
  /** Google cut the attendee list at `maxAttendees` and kept only the
   * calendar's own attendee, so who is invited cannot be read. */
  attendeesOmitted: z.boolean().optional(),
});
export type GoogleCalendarEvent = z.output<typeof googleCalendarEventSchema>;

// An incremental sync can return a deletion as a bare tombstone.
const cancelledEventSchema = z.object({
  id: eventIdSchema,
  status: z.literal("cancelled"),
});

/**
 * One events.list item as the projection reads it, or null when it is not an
 * event Provena can read. A cancelled event only needs its id, so a deletion
 * whose other fields are malformed still cancels a stored booking.
 */
export function parseGoogleCalendarEvent(
  value: unknown,
): GoogleCalendarEvent | null {
  const parsed = googleCalendarEventSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const cancelled = cancelledEventSchema.safeParse(value);
  return cancelled.success ? cancelled.data : null;
}

export const googleCalendarEventsResponseSchema = z.object({
  items: z.array(z.unknown()).max(googleCalendarEventsPageSize).default([]),
  nextPageToken: opaqueTokenSchema.optional(),
  // `app.booking_accounts.sync_token` holds at most 2048 characters.
  nextSyncToken: z
    .string()
    .regex(/^[\x21-\x7e]{1,2048}$/u)
    .optional(),
});

export type GoogleCalendarEventPage = Readonly<{
  events: GoogleCalendarEvent[];
  nextPageToken: string | null;
  nextSyncToken: string | null;
}>;

export const googleCalendarWatchResponseSchema = z.object({
  id: googleCalendarChannelIdSchema,
  resourceId: z.string().regex(/^[\x21-\x7e]{1,1024}$/u),
  expiration: z.union([
    z.string().regex(/^[0-9]{1,16}$/u),
    z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  ]),
});

/**
 * The Google consent URL. Web only redirects to it; it never calls Google.
 * Provena is a confidential client and Google still requires the PKCE
 * verifier on the exchange, so the challenge is always sent. Offline access
 * with forced consent makes Google issue a refresh token on every connect.
 */
export function googleCalendarAuthorizeUrl(
  input: Readonly<{
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
    loginHint?: string;
  }>,
): `https://${string}` {
  if (!/^[A-Za-z0-9_-]{43}$/u.test(input.codeChallenge))
    throw new Error("google_calendar_code_challenge_invalid");
  const url = new URL(googleCalendarAuthorizeEndpoint);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", googleCalendarScopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (input.loginHint !== undefined)
    url.searchParams.set("login_hint", input.loginHint);
  // The origin is the fixed https Google accounts origin above.
  return url.toString() as `https://${string}`;
}
