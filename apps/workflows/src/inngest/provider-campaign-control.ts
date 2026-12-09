import { randomUUID } from "node:crypto";

import {
  NonRetriableError,
  RetryAfterError,
  cron,
  type Inngest,
} from "inngest";

import { type SendingDaySettlementContinuation } from "@provena/application";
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
const providerCampaignControlRetryBackoff = "60s";
const exhaustedFailureCode = "provider_unavailable" as const;

export const providerCampaignCommands = Object.freeze([
  "launch",
  "join",
  "daily_opening",
  "pause",
  "resume",
  "resume_sends",
] as const);
export type ProviderCampaignCommand = (typeof providerCampaignCommands)[number];
export const providerCampaignTransitionKinds = Object.freeze([
  "launch",
  "join",
  "pause",
  "halt",
  "resume",
  "resume_sends",
  "authorize_day",
] as const);
export type ProviderCampaignTransitionKind =
  (typeof providerCampaignTransitionKinds)[number];

export type ProviderCampaignControlSummary =
  | Readonly<{
      command: ProviderCampaignCommand | null;
      controlsVisited: number;
      failureCode: "provider_unavailable" | "release_authority_timeout" | null;
      outcome:
        | "complete"
        | "waiting_window"
        | "blocked"
        | "retry"
        | "failed"
        | "unavailable";
    }>
  | Readonly<{
      command: ProviderCampaignCommand;
      continuation: SendingDaySettlementContinuation;
      controlsVisited: number;
      failureCode: null;
      outcome: "settlement_unknown";
    }>;

export type ProviderCampaignControlExecution = Readonly<{
  attempt: number;
  command: ProviderCampaignCommand;
  envelope: OutboxEventEnvelope;
  priorUnknownSettlement: SendingDaySettlementContinuation | null;
  transitionKind: ProviderCampaignTransitionKind;
}>;
export type ProviderCampaignControlRenewal = Readonly<{
  attempt: number;
  batchSize: number;
  correlationId: string;
  now: Date;
  priorUnknownSettlement: SendingDaySettlementContinuation | null;
}>;
export type ProviderCampaignControlExhaustion =
  | Readonly<{
      attempt: number;
      command: ProviderCampaignCommand | null;
      envelope: OutboxEventEnvelope;
      failureCode: typeof exhaustedFailureCode;
      trigger: "interactive";
      transitionKind: ProviderCampaignTransitionKind | null;
    }>
  | Readonly<{
      attempt: number;
      command: "daily_opening";
      correlationId: string;
      failureCode: typeof exhaustedFailureCode;
      trigger: "renewal";
    }>;

export interface ProviderCampaignControlRunner {
  loadTransition(envelope: OutboxEventEnvelope): Promise<
    | Readonly<{
        outcome: "ready";
        transitionKind: ProviderCampaignTransitionKind;
      }>
    | Readonly<{ outcome: "unavailable" }>
  >;
  execute(
    input: ProviderCampaignControlExecution,
  ): Promise<ProviderCampaignControlSummary>;
  renew(
    input: ProviderCampaignControlRenewal,
  ): Promise<ProviderCampaignControlSummary>;
  recordExhausted(
    input: ProviderCampaignControlExhaustion,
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
    loadTransition: async () => ({ outcome: "unavailable" as const }),
    execute: async () => ({
      command: null,
      controlsVisited: 0,
      failureCode: null,
      outcome: "unavailable" as const,
    }),
    renew: async () => ({
      command: "daily_opening" as const,
      controlsVisited: 0,
      failureCode: null,
      outcome: "unavailable" as const,
    }),
    recordExhausted: async () => ({
      command: null,
      controlsVisited: 0,
      failureCode: null,
      outcome: "unavailable" as const,
    }),
  });

export function providerCampaignCommandForTransition(
  transitionKind: ProviderCampaignTransitionKind,
): ProviderCampaignCommand {
  switch (transitionKind) {
    case "authorize_day":
      return "daily_opening";
    case "launch":
    case "join":
    case "pause":
      return transitionKind;
    case "halt":
      return "pause";
    case "resume":
    case "resume_sends":
      return transitionKind;
    default:
      throw new NonRetriableError("provider_campaign_transition_invalid");
  }
}

function requireMatchingCommand(
  expected: ProviderCampaignCommand,
  summary: ProviderCampaignControlSummary,
): ProviderCampaignControlSummary {
  if (summary.command !== expected) {
    throw new NonRetriableError("provider_campaign_command_mismatch");
  }
  return summary;
}

function retryUnlessExhausted(
  attempt: number,
  summary: ProviderCampaignControlSummary,
): ProviderCampaignControlSummary {
  if (
    (summary.outcome === "retry" || summary.outcome === "unavailable") &&
    attempt < providerCampaignControlRetries
  ) {
    throw new RetryAfterError(
      `provider_campaign_control_retry:${exhaustedFailureCode}`,
      providerCampaignControlRetryBackoff,
    );
  }
  return summary;
}

function requiresExhaustion(summary: ProviderCampaignControlSummary): boolean {
  return summary.outcome === "retry" || summary.outcome === "unavailable";
}

function requireRecordedExhaustion(
  expected: ProviderCampaignCommand,
  summary: ProviderCampaignControlSummary,
): ProviderCampaignControlSummary {
  const checked = requireMatchingCommand(expected, summary);
  if (
    checked.outcome !== "failed" ||
    checked.failureCode !== exhaustedFailureCode
  ) {
    throw new Error("provider_campaign_exhaustion_not_recorded");
  }
  return checked;
}

function recordSummary(summary: ProviderCampaignControlSummary): void {
  workflowsLogger.info(
    {
      command: summary.command,
      controls_visited: summary.controlsVisited,
      failure_code: summary.failureCode,
      outcome: summary.outcome,
    },
    "provider_campaign_control_completed",
  );
}

function retryUnknownSettlement(): never {
  throw new RetryAfterError(
    "provider_campaign_control_retry:settlement_unknown",
    providerCampaignControlRetryBackoff,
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

export async function deadLetterProviderCampaignControl(
  runner: ProviderCampaignControlRunner,
  value: unknown,
): Promise<ProviderCampaignControlSummary> {
  const envelope = parseEnvelope(value);
  let transitionKind: ProviderCampaignTransitionKind | null = null;
  try {
    const loaded = await runner.loadTransition(envelope);
    if (loaded.outcome === "ready") transitionKind = loaded.transitionKind;
  } catch {
    // The immutable envelope remains sufficient for an exact terminal write.
  }
  const command =
    transitionKind === null
      ? null
      : providerCampaignCommandForTransition(transitionKind);
  const recorded = await runner.recordExhausted({
    attempt: providerCampaignControlRetries,
    command,
    envelope,
    failureCode: exhaustedFailureCode,
    trigger: "interactive",
    transitionKind,
  });
  if (command !== null) return requireRecordedExhaustion(command, recorded);
  if (
    recorded.outcome !== "failed" ||
    recorded.failureCode !== exhaustedFailureCode
  )
    throw new Error("provider_campaign_exhaustion_not_recorded");
  return recorded;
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
      onFailure: ({ event, step }) =>
        step.run("record-provider-command-dead-letter", () =>
          deadLetterProviderCampaignControl(runner, event.data.event.data),
        ),
    },
    async ({ attempt, event, step }) => {
      const envelope = parseEnvelope(event.data);
      const loaded = await step.run(
        "load-transition",
        async (): Promise<
          Awaited<ReturnType<ProviderCampaignControlRunner["loadTransition"]>>
        > => {
          const result = await runner.loadTransition(envelope);
          // Retry inside the checkpoint: an unavailable identity must not become
          // a completed step replayed after its underlying condition recovers.
          if (result.outcome === "unavailable") {
            throw new RetryAfterError(
              "provider_campaign_control_load_retry",
              providerCampaignControlRetryBackoff,
            );
          }
          return result;
        },
      );
      // Older runs may already have checkpointed this transient result. Leave
      // the durable intent for ordinary discovery; do not turn that historical
      // checkpoint into a terminal failure when its window later opens.
      if (loaded.outcome === "unavailable") {
        const deferred: ProviderCampaignControlSummary = {
          command: null,
          controlsVisited: 0,
          failureCode: null,
          outcome: "blocked",
        };
        recordSummary(deferred);
        return deferred;
      }
      const command = providerCampaignCommandForTransition(
        loaded.transitionKind,
      );
      const initial = await step.run("execute-provider-command", () =>
        runner
          .execute({
            attempt,
            command,
            envelope,
            priorUnknownSettlement: null,
            transitionKind: loaded.transitionKind,
          })
          .then((result) => requireMatchingCommand(command, result))
          .then((result) =>
            result.outcome === "settlement_unknown"
              ? result
              : retryUnlessExhausted(attempt, result),
          ),
      );
      const summary =
        initial.outcome === "settlement_unknown"
          ? await step.run("recover-unknown-provider-command-settlement", () =>
              runner
                .execute({
                  attempt,
                  command,
                  envelope,
                  priorUnknownSettlement: initial.continuation,
                  transitionKind: loaded.transitionKind,
                })
                .then((result) => requireMatchingCommand(command, result))
                .then((result) =>
                  result.outcome === "settlement_unknown"
                    ? retryUnknownSettlement()
                    : retryUnlessExhausted(attempt, result),
                ),
            )
          : initial;
      const settled = requiresExhaustion(summary)
        ? await step.run("record-retries-exhausted", () =>
            runner.recordExhausted({
              attempt,
              command,
              envelope,
              failureCode: exhaustedFailureCode,
              trigger: "interactive",
              transitionKind: loaded.transitionKind,
            }),
          )
        : summary;
      const checked = requiresExhaustion(summary)
        ? requireRecordedExhaustion(command, settled)
        : requireMatchingCommand(command, settled);
      recordSummary(checked);
      return checked;
    },
  );
}

/**
 * Renewal runs even with no new-member queue so already-admitted follow-ups do
 * not depend on release capacity discovery. The runner owns durable pagination;
 * this invocation supplies only a bounded page size. Correlation is allocated
 * in a completed checkpoint so retries retain one request identity; decision
 * time is read inside every retryable attempt.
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
    async ({ attempt, step }) => {
      const correlationId = await step.run(
        "allocate-renewal-correlation",
        dependencies.correlationId,
      );
      const initial = await step.run("renew-current-sending-days", () =>
        runner
          .renew({
            attempt,
            batchSize: sendingDayRenewalBatchSize,
            correlationId,
            now: dependencies.now(),
            priorUnknownSettlement: null,
          })
          .then((result) => requireMatchingCommand("daily_opening", result))
          .then((result) =>
            result.outcome === "settlement_unknown"
              ? result
              : retryUnlessExhausted(attempt, result),
          ),
      );
      const summary =
        initial.outcome === "settlement_unknown"
          ? await step.run("recover-unknown-renewal-settlement", () =>
              runner
                .renew({
                  attempt,
                  batchSize: sendingDayRenewalBatchSize,
                  correlationId,
                  now: dependencies.now(),
                  priorUnknownSettlement: initial.continuation,
                })
                .then((result) =>
                  requireMatchingCommand("daily_opening", result),
                )
                .then((result) =>
                  result.outcome === "settlement_unknown"
                    ? retryUnknownSettlement()
                    : retryUnlessExhausted(attempt, result),
                ),
            )
          : initial;
      const settled = requiresExhaustion(summary)
        ? await step.run("record-retries-exhausted", () =>
            runner.recordExhausted({
              attempt,
              command: "daily_opening",
              correlationId,
              failureCode: exhaustedFailureCode,
              trigger: "renewal",
            }),
          )
        : summary;
      const checked = requiresExhaustion(summary)
        ? requireRecordedExhaustion("daily_opening", settled)
        : requireMatchingCommand("daily_opening", settled);
      recordSummary(checked);
      return checked;
    },
  );
}
