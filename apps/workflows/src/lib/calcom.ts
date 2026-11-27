import { randomBytes, randomUUID } from "node:crypto";

import type {
  CalcomConnectionWorkDependencies,
  CalcomConnectionWorkerPort,
  CalcomReconcileDependencies,
  CalcomReconcileStore,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCalcomApi,
  createCalcomSecretCipher,
} from "@provena/integrations/calcom/execution";

export type CalcomRuntime = Readonly<{
  available: boolean;
  dependencies: CalcomConnectionWorkDependencies | null;
  reconcile: CalcomReconcileDependencies | null;
}>;

/**
 * cal.com is reached only from a hosted worker with the encryption key and
 * its own public origin for the webhook. Local and test runs never build the
 * real adapter: their connections are settled by fixtures through the same
 * worker doors.
 */
export function createCalcomRuntime(
  config: Pick<
    WorkflowsConfig,
    | "appEnv"
    | "appOrigin"
    | "workflowsOrigin"
    | "calcomTokenEncryptionKey"
    | "calcomOAuth"
  >,
  store: CalcomConnectionWorkerPort & CalcomReconcileStore,
  fetchApi: typeof fetch = fetch,
): CalcomRuntime {
  const hosted = config.appEnv === "staging" || config.appEnv === "production";
  if (
    !hosted ||
    config.calcomTokenEncryptionKey === undefined ||
    config.workflowsOrigin === undefined
  )
    return Object.freeze({
      available: false,
      dependencies: null,
      reconcile: null,
    });
  const workflowsOrigin = new URL(config.workflowsOrigin).origin;
  const cipher = createCalcomSecretCipher([
    { version: 1, key: config.calcomTokenEncryptionKey },
  ]);
  const api = createCalcomApi({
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
  });
  return Object.freeze({
    available: true,
    dependencies: Object.freeze({
      store,
      api,
      cipher,
      webhookUrl: (publicId: string) =>
        `${workflowsOrigin}/api/webhooks/calcom/${publicId}`,
      newClaimToken: randomUUID,
      newWebhookSecret: () => randomBytes(32).toString("base64url"),
      now: () => new Date(),
    }),
    reconcile: Object.freeze({
      store,
      api,
      cipher,
      newCorrelationId: randomUUID,
      now: () => new Date(),
    }),
  });
}
