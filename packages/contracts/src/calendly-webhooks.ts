import { z } from "zod";

import { provenaBookingRefSchema } from "./calcom-webhooks.ts";

/** Calendly invitee webhooks are small; anything larger is refused unread. */
export const maximumCalendlyWebhookBodyBytes = 262_144;

/** The events Provena's user-scope subscription asks Calendly for. */
export const calendlyWebhookEvents = Object.freeze([
  "invitee.created",
  "invitee.canceled",
] as const);
export const calendlyWebhookEventSchema = z.enum(calendlyWebhookEvents);
export type CalendlyWebhookEvent = z.infer<typeof calendlyWebhookEventSchema>;

/**
 * An invitee's API URI, the uid Provena stores for a Calendly booking. The
 * database checks the same shape.
 */
export const calendlyInviteeUriSchema = z
  .string()
  .regex(
    /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9_-]{1,64}\/invitees\/[A-Za-z0-9_-]{1,64}$/u,
  );

const timestampSchema = z.iso.datetime({ offset: true });
const referenceSchema = z.string().regex(/^[\x21-\x7e]{1,512}$/u);

/**
 * Calendly's delivery envelope. `created_by` is the user URI of the
 * subscription's creator; the route compares it with the one stored at setup.
 * Unknown keys are dropped, not refused, so a new Calendly field never breaks
 * delivery.
 */
export const calendlyWebhookEnvelopeSchema = z.object({
  event: z.string().min(1).max(64),
  created_at: timestampSchema,
  created_by: referenceSchema,
  payload: z.unknown(),
});
export type CalendlyWebhookEnvelope = z.infer<
  typeof calendlyWebhookEnvelopeSchema
>;

/**
 * The fields of an invitee payload Provena reads. Names, answers, reminder
 * numbers, cancel and reschedule URLs, locations, meeting notes, hosts and
 * guests are never parsed out of it.
 */
const calendlyInviteePayloadSchema = z.object({
  uri: calendlyInviteeUriSchema,
  email: z.string().max(254),
  status: z.enum(["active", "canceled"]),
  rescheduled: z.boolean(),
  old_invitee: calendlyInviteeUriSchema.nullable().optional(),
  new_invitee: calendlyInviteeUriSchema.nullable().optional(),
  updated_at: timestampSchema,
  tracking: z
    .object({ utm_content: z.unknown().optional() })
    .nullable()
    .optional(),
  scheduled_event: z.object({
    start_time: timestampSchema,
    end_time: timestampSchema,
    event_type: referenceSchema.nullable().optional(),
  }),
});

/**
 * One Calendly invitee in the common booking shape, plus `successorUid`: the
 * invitee that replaces this one when Calendly reports a reschedule as a
 * cancellation. Guests are not attendees; only the invitee's own email is.
 */
export const calendlyBookingProjectionSchema = z
  .object({
    uid: calendlyInviteeUriSchema,
    previousUid: calendlyInviteeUriSchema.nullable(),
    successorUid: calendlyInviteeUriSchema.nullable(),
    status: z.enum(["accepted", "cancelled", "rescheduled"]),
    startAt: timestampSchema,
    endAt: timestampSchema,
    eventTypeRef: referenceSchema.nullable(),
    attendeeEmails: z.array(z.string().min(1).max(254)).max(50),
    declinedAttendeeEmails: z.array(z.string().min(1).max(254)).max(50),
    provenaRef: provenaBookingRefSchema.nullable(),
    providerUpdatedAt: timestampSchema.nullable(),
  })
  .strict();
export type CalendlyBookingProjection = z.infer<
  typeof calendlyBookingProjectionSchema
>;

export function parseCalendlyWebhookEnvelope(
  body: unknown,
): CalendlyWebhookEnvelope | null {
  const parsed = calendlyWebhookEnvelopeSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

export function isCalendlyWebhookEvent(
  event: string,
): event is CalendlyWebhookEvent {
  return calendlyWebhookEventSchema.safeParse(event).success;
}

/**
 * Projects an invitee payload, from a webhook or the same shape assembled by
 * the catch-up, into the minimized booking. Returns null when a required
 * field is missing or malformed.
 */
export function projectCalendlyInvitee(
  payload: unknown,
): CalendlyBookingProjection | null {
  const parsed = calendlyInviteePayloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  const invitee = parsed.data;
  const rescheduledAway = invitee.status === "canceled" && invitee.rescheduled;
  const reference = provenaBookingRefSchema.safeParse(
    invitee.tracking?.utm_content,
  );
  const projected = calendlyBookingProjectionSchema.safeParse({
    uid: invitee.uri,
    previousUid: invitee.old_invitee ?? null,
    successorUid: rescheduledAway ? (invitee.new_invitee ?? null) : null,
    status:
      invitee.status === "active"
        ? "accepted"
        : rescheduledAway
          ? "rescheduled"
          : "cancelled",
    startAt: invitee.scheduled_event.start_time,
    endAt: invitee.scheduled_event.end_time,
    eventTypeRef: invitee.scheduled_event.event_type ?? null,
    attendeeEmails: [invitee.email.trim().toLowerCase()],
    declinedAttendeeEmails: [],
    provenaRef: reference.success ? reference.data : null,
    // A reschedule's cancellation can be stamped after its successor was
    // created; it carries no update time so it never reads as the newer fact.
    providerUpdatedAt: rescheduledAway ? null : invitee.updated_at,
  });
  return projected.success ? projected.data : null;
}
