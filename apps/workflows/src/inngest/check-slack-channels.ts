import { randomUUID } from "node:crypto";

import {
  cron,
  NonRetriableError,
  RetryAfterError,
  type Inngest,
} from "inngest";

import {
  observeSlackChannels,
  probeSlackConnection,
  type ObserveSlackChannelsResult,
  type SlackChannelCheckCounts,
  type SlackChannelCheckTelemetryEventName,
  type SlackChannelWorkerStore,
  type SlackConnectionProbeOutcome,
  type SlackPort,
  type TelemetryRecord,
} from "@provena/application";
import {
  slackChannelCheckRequestedEnvelopeSchema,
  slackChannelCheckRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";
import { retryDelay } from "./provision-slack-channel";

/**
 * The check runs on the clock and on request. The cron carries no payload;
 * the request event carries the registry envelope naming one channel, and
 * a malformed one is dead-lettered as the handler's own error.
 */
const checkRequestedTrigger = Object.freeze({
  event: slackChannelCheckRequestedEventName,
});

export const checkSlackChannelsRetries = 8;
export const checkSlackChannelsSchedule = "*/5 * * * *";

export interface CheckSlackChannelsDependencies {
  readonly correlationId: () => string;
}

export type CheckSlackChannelsDatabase = SlackChannelWorkerStore;

/** What the probe step persists: the verdict and its code, never an identity. */
export type SlackConnectionProbeSummary = Readonly<{
  errorCode: string | null;
  outcome: SlackConnectionProbeOutcome["outcome"];
}>;

/** What the observe step persists: counts and codes, never a channel's identity. */
export type CheckSlackChannelsSummary = Readonly<{
  counts: SlackChannelCheckCounts | null;
  errorCode: string | null;
  outcome:
    ObserveSlackChannelsResult["outcome"] | "not_configured" | "token_invalid";
  reasonCode: string | null;
}>;

const productionDependencies: CheckSlackChannelsDependencies = Object.freeze({
  correlationId: randomUUID,
});

const telemetry = {
  record: (
    name: SlackChannelCheckTelemetryEventName,
    fields: TelemetryRecord,
  ) => {
    workflowsLogger.info(fields, name);
  },
};

/**
 * The Slack estate's reconciliation: every five minutes, and on request,
 * probe the bot's token and observe every live channel. Without the
 * client-approval gate and a token the port answers `provider_not_configured`,
 * the connection row reads so, and no channel is touched, which is how local
 * development, provider-free staging and CI run it.
 *
 * Both steps are reads the database answers idempotently, so a rate limit
 * or a transport failure simply asks again after Slack's own wait; a pass
 * whose attempts are all spent reports `retry` and the next run continues.
 */
export function createCheckSlackChannels(
  inngest: Inngest,
  database: CheckSlackChannelsDatabase,
  slack: SlackPort,
  dependencies: CheckSlackChannelsDependencies = productionDependencies,
) {
  const ports = { slack, store: database, telemetry };

  return inngest.createFunction(
    {
      concurrency: 1,
      id: "check-slack-channels-v1",
      name: "Check Slack channels",
      retries: checkSlackChannelsRetries,
      triggers: [checkRequestedTrigger, cron(checkSlackChannelsSchedule)],
    },
    async ({ attempt, event, step }) => {
      let requestedChannelId: string | null = null;
      if (event.name === slackChannelCheckRequestedEventName) {
        const parsed = slackChannelCheckRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success) {
          throw new NonRetriableError("slack_channel_event_invalid");
        }
        requestedChannelId = parsed.data.recordId;
      }
      const correlationId = await step.run("checkpoint-correlation", async () =>
        dependencies.correlationId(),
      );

      const probe = await step.run(
        "probe-slack-connection",
        async (): Promise<SlackConnectionProbeSummary> => {
          let probed: SlackConnectionProbeOutcome;
          try {
            probed = await probeSlackConnection(ports, correlationId);
          } catch (cause) {
            throw new Error("slack_connection_probe_failed", { cause });
          }
          if (
            probed.outcome === "retry" &&
            attempt < checkSlackChannelsRetries
          ) {
            throw new RetryAfterError(
              `slack_connection_probe_retry:${probed.reasonCode}`,
              retryDelay(probed.retryAfterSeconds),
            );
          }
          return Object.freeze({
            errorCode:
              probed.outcome === "token_invalid" ? probed.errorCode : null,
            outcome: probed.outcome,
          });
        },
      );

      const summary: CheckSlackChannelsSummary =
        probe.outcome !== "connected"
          ? Object.freeze({
              counts: null,
              errorCode: probe.errorCode,
              outcome: probe.outcome === "retry" ? "retry" : probe.outcome,
              reasonCode:
                probe.outcome === "retry" ? "probe_retries_exhausted" : null,
            })
          : await step.run(
              "observe-slack-channels",
              async (): Promise<CheckSlackChannelsSummary> => {
                let observed: ObserveSlackChannelsResult;
                try {
                  observed = await observeSlackChannels(ports, {
                    channelId: requestedChannelId,
                    correlationId,
                  });
                } catch (cause) {
                  throw new Error("slack_channel_check_failed", { cause });
                }
                if (
                  observed.outcome === "retry" &&
                  attempt < checkSlackChannelsRetries
                ) {
                  throw new RetryAfterError(
                    `slack_channel_check_retry:${observed.reasonCode}`,
                    retryDelay(observed.retryAfterSeconds),
                  );
                }
                return Object.freeze({
                  counts: observed.counts,
                  errorCode: null,
                  outcome: observed.outcome,
                  reasonCode:
                    observed.outcome === "retry" ? observed.reasonCode : null,
                });
              },
            );

      workflowsLogger.info(
        {
          error_code: summary.errorCode,
          healthy_count: summary.counts?.healthy ?? null,
          listed_count: summary.counts?.listed ?? null,
          not_found_count: summary.counts?.notFound ?? null,
          outcome: summary.outcome,
          reason_code: summary.reasonCode,
          requested_channel_id: requestedChannelId,
          skipped_count: summary.counts?.skipped ?? null,
          unhealthy_count: summary.counts?.unhealthy ?? null,
        },
        "check_slack_channels_completed",
      );
      return summary;
    },
  );
}
