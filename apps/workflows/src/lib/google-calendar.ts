import { randomBytes, randomUUID } from "node:crypto";

import type {
  BookingProviderRuntime,
  BookingTokenLeaseStore,
  GoogleCalendarRenewalDependencies,
  GoogleCalendarRenewalStore,
  GoogleCalendarSyncDependencies,
  GoogleCalendarSyncStore,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";
import {
  createGoogleCalendarFromSender,
  type GoogleCalendarAdapter,
} from "@provena/integrations/google-calendar/execution";

export type GoogleCalendarRuntime = Readonly<{
  available: boolean;
  sync: GoogleCalendarSyncDependencies | null;
  renewal: GoogleCalendarRenewalDependencies | null;
}>;

type GoogleCalendarConfig = Pick<
  WorkflowsConfig,
  | "appEnv"
  | "appOrigin"
  | "workflowsOrigin"
  | "googleCalendarTokenEncryptionKey"
  | "googleCalendarOAuth"
>;

const unavailable: GoogleCalendarRuntime = Object.freeze({
  available: false,
  sync: null,
  renewal: null,
});

type GoogleCalendarParts = Readonly<{
  adapter: GoogleCalendarAdapter;
  provider: BookingProviderRuntime;
}>;

/**
 * Google Calendar is reached only from a hosted worker with its own
 * encryption key, its OAuth pair and the worker's public origin for the ping
 * address. Local and test runs never build the real adapter.
 */
function googleCalendarParts(
  config: GoogleCalendarConfig,
  fetchApi: typeof fetch,
): GoogleCalendarParts | null {
  const hosted = config.appEnv === "staging" || config.appEnv === "production";
  if (
    !hosted ||
    config.workflowsOrigin === undefined ||
    config.googleCalendarTokenEncryptionKey === undefined ||
    config.googleCalendarOAuth === undefined
  )
    return null;
  const workflowsOrigin = new URL(config.workflowsOrigin).origin;
  const adapter = createGoogleCalendarFromSender(
    (url, init) => fetchApi(url, init),
    {
      ...config.googleCalendarOAuth,
      redirectUri: new URL(
        "/connect/google-calendar/callback",
        config.appOrigin,
      ).toString(),
    },
  );
  return Object.freeze({
    adapter,
    provider: Object.freeze({
      adapter,
      cipher: createBookingSecretCipher("google_calendar", [
        { version: 1, key: config.googleCalendarTokenEncryptionKey },
      ]),
      webhookUrl: (publicId: string) =>
        `${workflowsOrigin}/api/webhooks/google-calendar/${publicId}`,
      needsCandidateEmails: false,
      // Google syncs page by page in sync-google-calendar-v1.
      catchUp: false,
      repairsSubscription: false,
    }),
  });
}

/** Google's entry in the shared setup and teardown runtime, or null. */
export function googleCalendarProviderRuntime(
  config: GoogleCalendarConfig,
  fetchApi: typeof fetch = fetch,
): BookingProviderRuntime | null {
  return googleCalendarParts(config, fetchApi)?.provider ?? null;
}

export function createGoogleCalendarRuntime(
  config: GoogleCalendarConfig,
  store: GoogleCalendarSyncStore &
    GoogleCalendarRenewalStore &
    BookingTokenLeaseStore,
  fetchApi: typeof fetch = fetch,
): GoogleCalendarRuntime {
  const parts = googleCalendarParts(config, fetchApi);
  if (parts === null) return unavailable;
  const { adapter, provider } = parts;
  return Object.freeze({
    available: true,
    sync: Object.freeze({
      store,
      provider: adapter,
      cipher: provider.cipher,
      newLeaseToken: randomUUID,
      newCorrelationId: randomUUID,
      now: () => new Date(),
    }),
    renewal: Object.freeze({
      store,
      provider: adapter,
      cipher: provider.cipher,
      webhookUrl: provider.webhookUrl,
      newChannelId: randomUUID,
      newChannelToken: () => randomBytes(32).toString("base64url"),
      newLeaseToken: randomUUID,
      now: () => new Date(),
    }),
  });
}
