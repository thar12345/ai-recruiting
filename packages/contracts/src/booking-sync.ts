import { z } from "zod";

import { provenaBookingRefSchema } from "./calcom-webhooks.ts";

/** The booking tools a hiring manager can connect. */
export const bookingProviders = Object.freeze([
  "calcom",
  "calendly",
  "google_calendar",
] as const);
export const bookingProviderSchema = z.enum(bookingProviders);
export type BookingProvider = z.infer<typeof bookingProviderSchema>;

/** The tool a Role's booking link is on, as `private.scheduling_link_tool` reads it. */
export const bookingLinkToolSchema = z.enum([
  "calcom",
  "calendly",
  "google_calendar",
  "other",
]);
export type BookingLinkTool = z.infer<typeof bookingLinkToolSchema>;

const timestampSchema = z.iso.datetime({ offset: true });
const emailListSchema = z.array(z.string().min(1).max(254)).max(50);
/** Every provider's booking uid fits this; the database checks each provider's own shape. */
const bookingUidSchema = z.string().regex(/^[\x21-\x7e]{1,1024}$/u);

/**
 * One booking in the shape `private.apply_meeting_booking` reads, whatever
 * the provider. Names, notes, titles, answers and phone numbers never enter
 * it. `declinedAttendeeEmails` lists attendees who declined (Google); cal.com
 * always leaves it empty.
 */
export const meetingBookingSchema = z
  .object({
    uid: bookingUidSchema,
    previousUid: bookingUidSchema.nullable(),
    status: z.enum([
      "accepted",
      "pending",
      "cancelled",
      "rejected",
      "rescheduled",
    ]),
    startAt: timestampSchema,
    endAt: timestampSchema,
    eventTypeRef: z
      .string()
      .regex(/^[\x21-\x7e]{1,512}$/u)
      .nullable(),
    attendeeEmails: emailListSchema,
    declinedAttendeeEmails: emailListSchema,
    provenaRef: provenaBookingRefSchema.nullable(),
    providerUpdatedAt: timestampSchema.nullable(),
    /** Calendly only: on a cancellation reported as a reschedule, the invitee
     * that replaces this one. The stored booking follows it at once as
     * `rescheduled`, whichever delivery arrives first. */
    successorUid: bookingUidSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (booking) =>
      booking.successorUid == null || booking.status === "rescheduled",
    {
      message: "successorUid is only for a rescheduled booking",
      path: ["successorUid"],
    },
  );
export type MeetingBooking = z.infer<typeof meetingBookingSchema>;

/** A deletion: it cancels a stored booking with this uid and is otherwise
 * dropped. cal.com never sends one; Google sends one for a cancelled or
 * deleted event, for an event its candidate left, and for an event whose
 * attendees Google omitted when the hiring manager declined it. */
export const meetingBookingTombstoneSchema = z
  .object({ uid: bookingUidSchema, status: z.literal("cancelled") })
  .strict();
export type MeetingBookingTombstone = z.infer<
  typeof meetingBookingTombstoneSchema
>;

export const meetingBookingChangeSchema = z.union([
  meetingBookingSchema,
  meetingBookingTombstoneSchema,
]);
export type MeetingBookingChange = z.infer<typeof meetingBookingChangeSchema>;

export function isMeetingBookingTombstone(
  change: MeetingBookingChange,
): change is MeetingBookingTombstone {
  return !("startAt" in change);
}
