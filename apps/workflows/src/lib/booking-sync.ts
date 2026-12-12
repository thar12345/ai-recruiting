import { randomBytes, randomUUID } from "node:crypto";

import type {
  BookingConnectionWorkDependencies,
  BookingConnectionWorkerPort,
  BookingProviderRuntimes,
  BookingSyncContextStore,
  BookingSyncDependencies,
  BookingSyncStore,
  BookingTokenLeaseStore,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";
import { createCalcomBookingAdapter } from "@provena/integrations/calcom/execution";
import { createCalendlyBookingAdapter } from "@provena/integrations/calendly/execution";

import { googleCalendarProviderRuntime } from "./google-calendar";

export type BookingSyncRuntime = Readonly<{
  available: boolean;
  connectionWork: BookingConnectionWorkDependencies | null;
  sync: BookingSyncDependencies | null;
}>;

const unavailable: BookingSyncRuntime = Object.freeze({
  available: false,
  connectionWork: null,
  sync: null,
});

/**
 * Providers are reached only from a hosted worker with the provider's own
 * encryption key and the worker's public origin for webhooks. Local and test
 * runs never build a real adapter: their connections are settled by fixtures
 * through the same worker doors.
 */
export function createBookingSyncRuntime(
  config: Pick<
    WorkflowsConfig,
    | "appEnv"
    | "appOrigin"
    | "workflowsOrigin"
    | "calcomTokenEncryptionKey"
    | "calcomOAuth"
    | "calendlyTokenEncryptionKey"
    | "calendlyOAuth"
    | "googleCalendarTokenEncryptionKey"
    | "googleCalendarOAuth"
  >,
  store: BookingConnectionWorkerPort &
    BookingSyncStore &
    BookingSyncContextStore &
    BookingTokenLeaseStore,
  fetchApi: typeof fetch = fetch,
): BookingSyncRuntime {
  const hosted = config.appEnv === "staging" || config.appEnv === "production";
  if (!hosted || config.workflowsOrigin === undefined) return unavailable;
  const workflowsOrigin = new URL(config.workflowsOrigin).origin;
  const providers: {
    -readonly [K in keyof BookingProviderRuntimes]: BookingProviderRuntimes[K];
  } = {
    ...(config.calcomTokenEncryptionKey === undefined
      ? {}
      : {
          calcom: Object.freeze({
            adapter: createCalcomBookingAdapter({
              fetchApi,
              oauth:
                config.calcomOAuth === undefined
                  ? null
                  : {
                      ...config.calcomOAuth,
                      redirectUri: new URL(
                        "/connect/calcom/callback",
                        config.appOrigin,
                      ).toString(),
                    },
            }),
            cipher: createBookingSecretCipher("calcom", [
              { version: 1, key: config.calcomTokenEncryptionKey },
            ]),
            webhookUrl: (publicId: string) =>
              `${workflowsOrigin}/api/webhooks/calcom/${publicId}`,
            needsCandidateEmails: false,
            catchUp: true,
            repairsSubscription: false,
          }),
        }),
    // Calendly takes OAuth only, so it is reachable only with the client pair.
    ...(config.calendlyTokenEncryptionKey === undefined ||
    config.calendlyOAuth === undefined
      ? {}
      : {
          calendly: Object.freeze({
            adapter: createCalendlyBookingAdapter({
              fetchApi,
              oauth: {
                ...config.calendlyOAuth,
                redirectUri: new URL(
                  "/connect/calendly/callback",
                  config.appOrigin,
                ).toString(),
              },
            }),
            cipher: createBookingSecretCipher("calendly", [
              { version: 1, key: config.calendlyTokenEncryptionKey },
            ]),
            webhookUrl: (publicId: string) =>
              `${workflowsOrigin}/api/webhooks/calendly/${publicId}`,
            needsCandidateEmails: true,
            catchUp: true,
            repairsSubscription: true,
          }),
        }),
  };
  const googleCalendar = googleCalendarProviderRuntime(config, fetchApi);
  if (googleCalendar !== null) providers.google_calendar = googleCalendar;
  if (Object.keys(providers).length === 0) return unavailable;
  const frozen = Object.freeze(providers);
  const newWebhookSecret = () => randomBytes(32).toString("base64url");
  return Object.freeze({
    available: true,
    connectionWork: Object.freeze({
      store,
      providers: frozen,
      newClaimToken: randomUUID,
      newLeaseToken: randomUUID,
      newWebhookSecret,
      now: () => new Date(),
    }),
    sync: Object.freeze({
      store,
      providers: frozen,
      context: store,
      newCorrelationId: randomUUID,
      newLeaseToken: randomUUID,
      newWebhookSecret,
      now: () => new Date(),
    }),
  });
}
