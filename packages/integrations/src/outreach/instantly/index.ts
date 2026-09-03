import "server-only";

import type { SendingInfrastructurePort } from "@provena/application";

import { createAccountOperations } from "./accounts.ts";
import { createBillingOperations } from "./billing.ts";
import {
  createInstantlyCallRunner,
  createInstantlyClient,
  type InstantlyFetch,
} from "./client.ts";
import { createJobOperations } from "./jobs.ts";
import { createOrderOperations } from "./orders.ts";
import type { InstantlyTelemetry } from "./telemetry.ts";

export type {
  InstantlyDurationBucket,
  InstantlyStatusBucket,
  InstantlyTelemetry,
  InstantlyTelemetryEvent,
} from "./telemetry.ts";
export type { InstantlyFetch } from "./client.ts";

export type InstantlySendingInfrastructureOptions = Readonly<{
  apiKey: string;
  fetchApi: InstantlyFetch;
  /** Injected in tests. Production passes nothing and uses the wall clock. */
  now?: () => number;
  telemetry: InstantlyTelemetry;
}>;

/**
 * `SendingInfrastructurePort` over the official Instantly SDK. The key, the
 * transport, and the telemetry sink are all injected: this package may not
 * read configuration, and the composition root in `apps/workflows` is the
 * only place that holds the credential.
 */
export function createInstantlySendingInfrastructure(
  options: InstantlySendingInfrastructureOptions,
): SendingInfrastructurePort {
  const client = createInstantlyClient({
    apiKey: options.apiKey,
    fetchApi: options.fetchApi,
  });
  const now = options.now ?? Date.now;
  const execute = createInstantlyCallRunner({
    now,
    telemetry: options.telemetry,
  });

  return Object.freeze({
    provider: "instantly" as const,
    ...createBillingOperations(client, execute, { now }),
    ...createOrderOperations(client, execute),
    ...createAccountOperations(client, execute),
    ...createJobOperations(client, execute),
  });
}
