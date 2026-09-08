import { randomUUID } from "node:crypto";

import { NonRetriableError, cron, type Inngest } from "inngest";

import {
  outboxEventEnvelopeSchema,
  type OutboxEventEnvelope,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";

const providerCommandTrigger = Object.freeze({
  event: "provena/provider-command.execute.requested.v1",
});

export const sendingDayRenewalCron = "*/15 * * * *";
export const providerCampaignControlRetries = 8;
export const sendingDayRenewalBatchSize = 100;

export const providerCampaignCommands = Object.freeze([
  "launch",
  "join",
  "daily_opening",
  "pause",
  "resume",
  "resume_sends",
] as const);
export type ProviderCampaignCommand = (typeof providerCampaignCommands)[number];

export type ProviderCampaignControlSummary = Readonly<{
  command: ProviderCampaignCommand | null;
  controlsVisited: number;
  outcome: "complete" | "waiting_window" | "blocked" | "retry" | "unavailable";
}>;

export interface ProviderCampaignControlRunner {
  execute(
    envelope: OutboxEventEnvelope,
  ): Promise<ProviderCampaignControlSummary>;
  renew(
    input: Readonly<{
      batchSize: number;
      correlationId: string;
      now: Date;
    }>,
  ): Promise<ProviderCampaignControlSummary>;
}

export interface ProviderCampaignControlDependencies {
  readonly correlationId: () => string;
  readonly now: () => Date;
}

const productionDependencies: ProviderCampaignControlDependencies =
  Object.freeze({
    correlationId: randomUUID,
    now: () => new Date(),
  });

/**
 * SND-06 owns the durable database composition that replaces this fail-closed
 * runner. Registering the worker before that prerequisite is safe because M9
 * emits no provider-command outbox rows, and neither method can reach a provider.
 */
export const unavailableProviderCampaignControlRunner: ProviderCampaignControlRunner =
  Object.freeze({
    execute: async () => ({
      command: null,
      controlsVisited: 0,
      outcome: "unavailable" as const,
    }),
    renew: async () => ({
      command: "daily_opening" as const,
      controlsVisited: 0,
      outcome: "unavailable" as const,
    }),
  });

function recordSummary(summary: ProviderCampaignControlSummary): void {
  workflowsLogger.info(
    {
      command: summary.command,
      controls_visited: summary.controlsVisited,
      outcome: summary.outcome,
    },
    "provider_campaign_control_completed",
  );
}

function parseEnvelope(value: unknown): OutboxEventEnvelope {
  const parsed = outboxEventEnvelopeSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.candidacyId !== null ||
    parsed.data.companyId === null ||
    parsed.data.roleId === null ||
    parsed.data.outboxEventId === null
  ) {
    throw new NonRetriableError("provider_command_event_invalid");
  }
  return parsed.data;
}

/**
 * The single consumer for ordered campaign-level commands. The injected runner
 * must route Launch/create to SND-06 and every activation entrance through
 * ensureProviderCampaignDayAuthorization; this wrapper adds no provider path.
 */
export function createProviderCampaignControl(
  inngest: Inngest,
  runner: ProviderCampaignControlRunner,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-provider-command-v1",
      name: "Execute provider campaign command",
      retries: providerCampaignControlRetries,
      triggers: [providerCommandTrigger],
    },
    async ({ event, step }) => {
      const envelope = parseEnvelope(event.data);
      const summary = await step.run("execute-provider-command", () =>
        runner.execute(envelope),
      );
      recordSummary(summary);
      return summary;
    },
  );
}

/**
 * Renewal runs even with no new-member queue so already-admitted follow-ups do
 * not depend on release capacity discovery. The runner owns durable pagination;
 * this invocation supplies only a bounded page size and fresh correlation/time.
 */
export function createRenewSendingDays(
  inngest: Inngest,
  runner: ProviderCampaignControlRunner,
  dependencies: ProviderCampaignControlDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "renew-sending-days-v1",
      name: "Renew current sending days",
      retries: providerCampaignControlRetries,
      triggers: [cron(sendingDayRenewalCron)],
    },
    async ({ step }) => {
      const summary = await step.run("renew-current-sending-days", () =>
        runner.renew({
          batchSize: sendingDayRenewalBatchSize,
          correlationId: dependencies.correlationId(),
          now: dependencies.now(),
        }),
      );
      recordSummary(summary);
      return summary;
    },
  );
}
