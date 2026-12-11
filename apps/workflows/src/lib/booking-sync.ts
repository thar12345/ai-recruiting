import { randomBytes, randomUUID } from "node:crypto";

import type {
  BookingConnectionWorkDependencies,
  BookingConnectionWorkerPort,
  BookingProviderRuntimes,
  BookingSyncDependencies,
  BookingSyncStore,
  BookingTokenLeaseStore,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";
import { createCalcomBookingAdapter } from "@provena/integrations/calcom/execution";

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
  >,
  store: BookingConnectionWorkerPort &
    BookingSyncStore &
    BookingTokenLeaseStore,
  fetchApi: typeof fetch = fetch,
): BookingSyncRuntime {
  const hosted = config.appEnv === "staging" || config.appEnv === "production";
  if (!hosted || config.workflowsOrigin === undefined) return unavailable;
  const workflowsOrigin = new URL(config.workflowsOrigin).origin;
  const providers: BookingProviderRuntimes = {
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
          }),
        }),
  };
  if (Object.keys(providers).length === 0) return unavailable;
  const frozen = Object.freeze(providers);
  return Object.freeze({
    available: true,
    connectionWork: Object.freeze({
      store,
      providers: frozen,
      newClaimToken: randomUUID,
      newLeaseToken: randomUUID,
      newWebhookSecret: () => randomBytes(32).toString("base64url"),
      now: () => new Date(),
    }),
    sync: Object.freeze({
      store,
      providers: frozen,
      context: null,
      newCorrelationId: randomUUID,
      newLeaseToken: randomUUID,
      now: () => new Date(),
    }),
  });
}
