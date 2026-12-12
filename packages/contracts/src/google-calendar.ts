import { z } from "zod";

/** The channel id Provena chooses when it opens a watch, as `private.booking_identifier_is_valid` checks it. */
export const googleCalendarChannelIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/u);

export const googleCalendarResourceStates = Object.freeze([
  "sync",
  "exists",
  "not_exists",
] as const);
export type GoogleCalendarResourceState =
  (typeof googleCalendarResourceStates)[number];

/**
 * The headers of a Google Calendar push notification. Google sends no body,
 * so these are the whole ping: `sync` opens a channel, `exists` and
 * `not_exists` say something on the calendar changed without saying what.
 * The token is the secret Provena gave the channel; it is compared, never
 * stored or logged.
 */
export const googleCalendarPingHeadersSchema = z
  .object({
    channelId: googleCalendarChannelIdSchema,
    channelToken: z.string().regex(/^[\x21-\x7e]{1,256}$/u),
    resourceState: z.enum(googleCalendarResourceStates),
    resourceId: z
      .string()
      .regex(/^[\x21-\x7e]{1,1024}$/u)
      .optional(),
    messageNumber: z
      .string()
      .regex(/^[0-9]{1,20}$/u)
      .optional(),
  })
  .strict();
export type GoogleCalendarPingHeaders = z.infer<
  typeof googleCalendarPingHeadersSchema
>;

/**
 * Reads the ping headers into the schema's shape. Any header-like object
 * works, so a route passes `request.headers` as it is.
 */
export function readGoogleCalendarPingHeaders(headers: {
  get(name: string): string | null;
}):
  | Readonly<{ ok: true; ping: GoogleCalendarPingHeaders }>
  | Readonly<{ ok: false }> {
  const optional = (name: string) => headers.get(name) ?? undefined;
  const parsed = googleCalendarPingHeadersSchema.safeParse({
    channelId: headers.get("x-goog-channel-id"),
    channelToken: headers.get("x-goog-channel-token"),
    resourceState: headers.get("x-goog-resource-state"),
    resourceId: optional("x-goog-resource-id"),
    messageNumber: optional("x-goog-message-number"),
  });
  return parsed.success ? { ok: true, ping: parsed.data } : { ok: false };
}
