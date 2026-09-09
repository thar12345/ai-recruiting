import "server-only";

import type {
  SendingCampaignPort,
  SendingInfrastructurePort,
} from "@provena/application";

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
import {
  createCampaignRunner,
  type InstantlyCampaignTelemetry,
} from "./campaign-runner.ts";
import { createCampaignOperations } from "./campaigns.ts";
import { createLeadOperations } from "./leads.ts";
import { createWebhookOperations } from "./webhooks.ts";
import { createMailOperations } from "./emails.ts";

export {
  createInstantlyOutboundHistory,
  createInstantlyReplySync,
} from "./emails.ts";
export type {
  InstantlyCampaignTelemetry,
  InstantlyCampaignTelemetryEvent,
} from "./campaign-runner.ts";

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

export type InstantlySendingCampaignOptions = Readonly<{
  apiKey: string;
  fetchApi: InstantlyFetch;
  now?: () => number;
  telemetry: InstantlyCampaignTelemetry;
}>;

/** Explicit construction only. Runtime composition must project this adapter to
 * the capabilities owned by its worker; future mutations require durable effect
 * and claim ownership before entry. */
export function createInstantlySendingCampaign(
  options: InstantlySendingCampaignOptions,
): SendingCampaignPort {
  const client = createInstantlyClient(options);
  const execute = createCampaignRunner(options);
  return Object.freeze({
    provider: "instantly",
    ...createCampaignOperations(client, execute),
    ...createLeadOperations(client, execute),
    ...createWebhookOperations(client, execute),
    ...createMailOperations(client, execute),
  });
}
