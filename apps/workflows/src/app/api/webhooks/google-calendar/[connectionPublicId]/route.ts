import { loadWorkflowsConfig } from "@provena/config/workflows";
import { createDatabase } from "@provena/database";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";

import {
  createGoogleCalendarPingHandler,
  type GoogleCalendarPingDependencies,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

/**
 * One worker connection per ping, closed by the handler. A missing key throws,
 * and the ping is answered 503 so Google retries once it is configured.
 */
function openGoogleCalendarPingDependencies(): GoogleCalendarPingDependencies {
  const config = loadWorkflowsConfig();
  const key = config.googleCalendarTokenEncryptionKey;
  if (key === undefined) throw new Error("google_calendar_ping_unconfigured");
  const cipher = createBookingSecretCipher("google_calendar", [
    { version: 1, key },
  ]);
  const database = createDatabase(config.workerDatabaseUrl, {
    runtime: "worker",
  });
  return {
    loadChannelToken: (publicId, channelId) =>
      database.loadGoogleCalendarChannelToken(publicId, channelId),
    decryptToken: (envelope) => cipher.decrypt("webhook_secret", envelope),
    requestBookingSync: (publicId, channelId) =>
      database.requestBookingSync(publicId, channelId),
    close: () => database.close(),
  };
}

const handle = createGoogleCalendarPingHandler(
  openGoogleCalendarPingDependencies,
);

export async function POST(
  request: Request,
  context: RouteContext<"/api/webhooks/google-calendar/[connectionPublicId]">,
): Promise<Response> {
  const { connectionPublicId } = await context.params;
  return handle(request, connectionPublicId);
}
