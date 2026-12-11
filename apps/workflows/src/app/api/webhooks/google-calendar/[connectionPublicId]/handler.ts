import { createHash, timingSafeEqual } from "node:crypto";

import { readGoogleCalendarPingHeaders } from "@provena/contracts";

import { workflowsLogger } from "../../../../../observability";

const responseHeaders = { "Cache-Control": "no-store" } as const;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** What `private.request_booking_sync` answers. */
export type GoogleCalendarSyncRequestOutcome =
  "requested" | "already_pending" | "unknown";

/**
 * One request's worth of database and cipher access. `loadChannelToken`
 * returns the token envelope of the ping's channel when it is the live or the
 * staged channel of a live, connected or degraded Google Calendar connection
 * (`private.load_google_calendar_channel_token`), or null.
 */
export type GoogleCalendarPingDependencies = Readonly<{
  loadChannelToken: (
    connectionPublicId: string,
    channelId: string,
  ) => Promise<string | null>;
  decryptToken: (envelope: string) => string | null;
  requestBookingSync: (
    connectionPublicId: string,
    channelId: string,
  ) => Promise<GoogleCalendarSyncRequestOutcome>;
  close: () => Promise<void>;
}>;

/**
 * Builds the dependencies for one ping. It throws when the runtime is not
 * configured or the database cannot be opened, and the ping is answered 503.
 */
export type OpenGoogleCalendarPingDependencies =
  () => GoogleCalendarPingDependencies;

export type GoogleCalendarPingOutcome =
  | "acknowledged"
  | "already_pending"
  | "malformed"
  | "requested"
  | "token_mismatch"
  | "unavailable"
  | "unknown_channel";

export type LogGoogleCalendarPing = (
  outcome: GoogleCalendarPingOutcome,
  status: 200 | 503,
) => void;

const logPing: LogGoogleCalendarPing = (outcome, status) => {
  workflowsLogger.info({ outcome, status }, "google_calendar_ping_completed");
};

function respond(
  log: LogGoogleCalendarPing,
  outcome: GoogleCalendarPingOutcome,
): Response {
  const status = outcome === "unavailable" ? 503 : 200;
  log(outcome, status);
  return new Response(null, { headers: responseHeaders, status });
}

/**
 * Compares SHA-256 digests so both buffers are always 32 bytes and a token of
 * the wrong length costs the same as one with the wrong bytes.
 */
export function googleCalendarChannelTokenMatches(
  received: string,
  expected: string,
): boolean {
  const digest = (value: string) =>
    createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(received), digest(expected));
}

/**
 * Google Calendar push notifications. A ping carries no body and says only
 * that the calendar changed, so the route authenticates the channel token and
 * asks the database for one sync; the worker reads the events itself.
 *
 * The token is the one of the ping's own channel, so while a renewal is
 * pending a ping on the live or the staged channel authenticates.
 *
 * Google retries only a 5xx and keeps a channel alive whatever a 4xx says, so
 * every ping that cannot be acted on, including an unknown connection, a stale
 * channel or a wrong token, is answered 200 with no body. Only a failure that
 * a retry could fix, a missing runtime secret or a database error, is 503.
 */
export function createGoogleCalendarPingHandler(
  open: OpenGoogleCalendarPingDependencies,
  log: LogGoogleCalendarPing = logPing,
) {
  return async function handle(
    request: Request,
    connectionPublicId: string,
  ): Promise<Response> {
    const publicId = connectionPublicId.toLowerCase();
    const headers = readGoogleCalendarPingHeaders(request.headers);
    if (!uuidPattern.test(publicId) || !headers.ok)
      return respond(log, "malformed");
    const { ping } = headers;

    let dependencies: GoogleCalendarPingDependencies;
    try {
      dependencies = open();
    } catch {
      return respond(log, "unavailable");
    }
    try {
      const envelope = await dependencies.loadChannelToken(
        publicId,
        ping.channelId,
      );
      if (envelope === null) return respond(log, "unknown_channel");
      const token = dependencies.decryptToken(envelope);
      if (
        token === null ||
        !googleCalendarChannelTokenMatches(ping.channelToken, token)
      )
        return respond(log, "token_mismatch");
      if (ping.resourceState === "sync") return respond(log, "acknowledged");
      const requested = await dependencies.requestBookingSync(
        publicId,
        ping.channelId,
      );
      return respond(
        log,
        requested === "unknown" ? "unknown_channel" : requested,
      );
    } catch {
      return respond(log, "unavailable");
    } finally {
      await dependencies.close().catch(() => undefined);
    }
  };
}
