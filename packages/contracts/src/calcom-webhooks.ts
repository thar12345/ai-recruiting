import { z } from "zod";

/** cal.com booking webhooks are small; anything larger is refused unread. */
export const maximumCalcomWebhookBodyBytes = 262_144;

export const calcomWebhookTriggerSchema = z.enum([
  "BOOKING_CREATED",
  "BOOKING_RESCHEDULED",
  "BOOKING_CANCELLED",
]);
export type CalcomWebhookTrigger = z.infer<typeof calcomWebhookTriggerSchema>;

const uidSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const timestampSchema = z.iso.datetime({ offset: true });
/** 16 random bytes in base64url: the opaque Provena booking reference. */
export const provenaBookingRefSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/u);

/**
 * The fields of cal.com's webhook body Provena reads. Names, notes, responses,
 * locations and everything else are never copied out of the request.
 */
const calcomWebhookBodySchema = z
  .object({
    triggerEvent: z.string().max(64),
    createdAt: z.string().max(64).optional(),
    payload: z
      .object({
        uid: uidSchema,
        rescheduleUid: uidSchema.nullable().optional(),
        fromReschedule: uidSchema.nullable().optional(),
        startTime: timestampSchema,
        endTime: timestampSchema,
        status: z.string().max(32).nullable().optional(),
        eventTypeId: z.number().int().nonnegative().nullable().optional(),
        updatedAt: timestampSchema.nullable().optional(),
        attendees: z
          .array(z.object({ email: z.string().max(254) }).passthrough())
          .max(50),
        metadata: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .passthrough(),
  })
  .passthrough();

/**
 * The minimized booking every Provena door reads, from a webhook or from the
 * bookings API. It is what the inbox stores, and it is redacted once the worker
 * finds the booking is not a Provena candidate's.
 */
export const calcomBookingProjectionSchema = z
  .object({
    uid: uidSchema,
    previousUid: uidSchema.nullable(),
    status: z.enum(["accepted", "pending", "cancelled", "rejected"]),
    startAt: timestampSchema,
    endAt: timestampSchema,
    eventTypeId: z.number().int().nonnegative().nullable(),
    attendeeEmails: z.array(z.string().max(254)).max(50),
    provenaRef: provenaBookingRefSchema.nullable(),
    providerUpdatedAt: timestampSchema.nullable(),
  })
  .strict();
export type CalcomBookingProjection = z.infer<
  typeof calcomBookingProjectionSchema
>;

export function calcomBookingStatus(
  trigger: CalcomWebhookTrigger | null,
  status: string | null | undefined,
): CalcomBookingProjection["status"] {
  if (trigger === "BOOKING_CANCELLED") return "cancelled";
  switch (status?.toLowerCase()) {
    case "cancelled":
      return "cancelled";
    case "rejected":
      return "rejected";
    case "pending":
    case "awaiting_host":
      return "pending";
    default:
      return "accepted";
  }
}

export function readProvenaBookingRef(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const parsed = provenaBookingRefSchema.safeParse(
    (metadata as Record<string, unknown>).provena_ref,
  );
  return parsed.success ? parsed.data : null;
}

export type CalcomWebhookProjection =
  | Readonly<{
      ok: true;
      trigger: CalcomWebhookTrigger;
      booking: CalcomBookingProjection;
      createdAt: string | null;
    }>
  | Readonly<{ ok: false; reason: "unsupported_trigger" | "invalid_payload" }>;

export function projectCalcomWebhook(body: unknown): CalcomWebhookProjection {
  // A ping or any event Provena did not subscribe to is recognized by its
  // trigger alone, before the booking shape is required.
  const trigger = calcomWebhookTriggerSchema.safeParse(
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).triggerEvent
      : undefined,
  );
  if (!trigger.success)
    return typeof body === "object" &&
      body !== null &&
      typeof (body as Record<string, unknown>).triggerEvent === "string"
      ? { ok: false, reason: "unsupported_trigger" }
      : { ok: false, reason: "invalid_payload" };
  const parsed = calcomWebhookBodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, reason: "invalid_payload" };
  const payload = parsed.data.payload;
  const booking = calcomBookingProjectionSchema.safeParse({
    uid: payload.uid,
    previousUid: payload.rescheduleUid ?? payload.fromReschedule ?? null,
    status: calcomBookingStatus(trigger.data, payload.status),
    startAt: payload.startTime,
    endAt: payload.endTime,
    eventTypeId: payload.eventTypeId ?? null,
    attendeeEmails: payload.attendees.map((attendee) =>
      attendee.email.trim().toLowerCase(),
    ),
    provenaRef: readProvenaBookingRef(payload.metadata),
    providerUpdatedAt: payload.updatedAt ?? null,
  });
  if (!booking.success) return { ok: false, reason: "invalid_payload" };
  return {
    ok: true,
    trigger: trigger.data,
    booking: booking.data,
    createdAt: parsed.data.createdAt ?? null,
  };
}
