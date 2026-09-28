import { NonRetriableError, RetryAfterError, type Inngest } from "inngest";

import {
  provisionSlackChannel,
  slackProviderUnavailableFailureCode,
  type OperatorAlertPort,
  type ProvisionSlackChannelResult,
  type SlackChannelTelemetryEventName,
  type SlackChannelWorkerStore,
  type SlackPort,
  type TelemetryRecord,
} from "@provena/application";
import {
  slackChannelProvisionRequestedEnvelopeSchema,
  slackChannelProvisionRequestedEventName,
} from "@provena/contracts";
import {
  providerIdempotencyFor,
  type ProviderEffectStore,
} from "@provena/database";

import { workflowsLogger } from "../observability";

/**
 * The trigger carries no SDK schema: the handler validates `event.data` with
 * the registry envelope itself and dead-letters a malformed payload as a
 * non-retriable error, so the reason is the handler's own rather than a
 * validation failure the SDK reports before any step runs.
 */
const provisionRequestedTrigger = Object.freeze({
  event: slackChannelProvisionRequestedEventName,
});

export const provisionSlackChannelRetries = 8;

/**
 * A retryable answer waits this long unless Slack named its own wait: a
 * rate limit carries `Retry-After`, and that is honoured to the second.
 */
const retryBackoff = "60s";

export interface ProvisionSlackChannelDependencies {
  readonly now: () => Date;
  readonly coreMemberUserIds: readonly string[];
}

export type ProvisionSlackChannelDatabase = OperatorAlertPort &
  ProviderEffectStore &
  SlackChannelWorkerStore;

/** What the load step persists: the request's status, never its name or address. */
export type ProvisionSlackChannelRequestSummary = Readonly<{
  status: string;
}>;

/** What the provision step persists: the outcome and its codes, nothing from Slack. */
export type ProvisionSlackChannelSummary = Readonly<{
  failureCode: string | null;
  outcome: ProvisionSlackChannelResult["outcome"];
  reasonCode: string | null;
  reRequestedDeliveryCount: number | null;
  replayed: boolean | null;
}>;

const productionDependencies: ProvisionSlackChannelDependencies = Object.freeze(
  { now: () => new Date(), coreMemberUserIds: [] },
);

const telemetry = {
  record: (name: SlackChannelTelemetryEventName, fields: TelemetryRecord) => {
    workflowsLogger.info(fields, name);
  },
};

export function retryDelay(retryAfterSeconds: number | null): string {
  return retryAfterSeconds === null || retryAfterSeconds <= 0
    ? retryBackoff
    : `${retryAfterSeconds}s`;
}

function summarize(
  result: ProvisionSlackChannelResult,
): ProvisionSlackChannelSummary {
  return Object.freeze({
    failureCode: result.outcome === "failed" ? result.failureCode : null,
    outcome: result.outcome,
    reasonCode: result.outcome === "retry" ? result.reasonCode : null,
    reRequestedDeliveryCount:
      result.outcome === "created" ? result.reRequestedDeliveryCount : null,
    replayed: result.outcome === "created" ? result.replayed : null,
  });
}

/**
 * The consumer of a channel request: create the Company's Slack Connect
 * channel and invite the client, then settle the request. Every run is one
 * Company at a time. Without the client-approval gate and a token the port
 * answers `provider_not_configured` and the request fails closed, which is
 * how local development and CI run it.
 *
 * A request whose attempts all ended retryable is settled `failed` as
 * `provider_unavailable`, both by the last attempt and by the failure
 * handler, so a request never stays open once the run is over; the settle
 * is replay-safe, so the two cannot disagree.
 */
export function createProvisionSlackChannel(
  inngest: Inngest,
  database: ProvisionSlackChannelDatabase,
  slack: SlackPort,
  dependencies: ProvisionSlackChannelDependencies = productionDependencies,
) {
  const ports = {
    alerts: database,
    idempotency: providerIdempotencyFor(database),
    slack,
    store: database,
    telemetry,
  };

  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.companyId", limit: 1 }],
      id: "provision-slack-channel-v1",
      name: "Provision Slack channel",
      onFailure: async ({ event, step }) => {
        const original = slackChannelProvisionRequestedEnvelopeSchema.safeParse(
          event.data.event.data,
        );
        if (!original.success) return Object.freeze({ outcome: "not_found" });
        const envelope = original.data;
        return step.run("settle-request-failed", async () => {
          const settled = await database.settleSlackChannelRequest({
            correlationId: envelope.correlationId,
            failureCode: slackProviderUnavailableFailureCode,
            outcome: "failed",
            requestId: envelope.recordId,
          });
          workflowsLogger.warn(
            { outcome: settled.outcome, record_id: envelope.recordId },
            "provision_slack_channel_dead_lettered",
          );
          return Object.freeze({ outcome: settled.outcome });
        });
      },
      retries: provisionSlackChannelRetries,
      triggers: [provisionRequestedTrigger],
    },
    async ({ attempt, event, step }) => {
      const parsed = slackChannelProvisionRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success) {
        // The issue paths are the SDK's to persist; the values are not.
        throw new NonRetriableError("slack_channel_event_invalid");
      }
      const envelope = parsed.data;
      const requestId = envelope.recordId;

      const request = await step.run(
        "load-request",
        async (): Promise<ProvisionSlackChannelRequestSummary> => {
          const loaded = await database.loadSlackChannelRequest(requestId);
          if (loaded === null) {
            throw new NonRetriableError("slack_channel_request_not_found");
          }
          return Object.freeze({ status: loaded.status });
        },
      );

      const summary =
        request.status !== "requested"
          ? Object.freeze({
              failureCode: null,
              outcome: "already_settled" as const,
              reasonCode: null,
              reRequestedDeliveryCount: null,
              replayed: null,
            })
          : await step.run(
              "provision",
              async (): Promise<ProvisionSlackChannelSummary> => {
                let result: ProvisionSlackChannelResult;
                try {
                  result = await provisionSlackChannel(ports, {
                    correlationId: envelope.correlationId,
                    coreMemberUserIds: dependencies.coreMemberUserIds,
                    now: dependencies.now,
                    outboxEventId: envelope.outboxEventId,
                    requestId,
                  });
                } catch (cause) {
                  // The cause may carry driver detail; Inngest persists the
                  // message, so the wrapper stays opaque while the cause
                  // stays on the object for the process-local logger.
                  throw new Error("provision_slack_channel_failed", { cause });
                }
                if (result.outcome === "not_found") {
                  throw new NonRetriableError(
                    "slack_channel_request_not_found",
                  );
                }
                if (
                  result.outcome === "retry" &&
                  attempt < provisionSlackChannelRetries
                ) {
                  throw new RetryAfterError(
                    `provision_slack_channel_retry:${result.reasonCode}`,
                    retryDelay(result.retryAfterSeconds),
                  );
                }
                return summarize(result);
              },
            );

      const settled =
        summary.outcome === "retry"
          ? await step.run(
              "record-retries-exhausted",
              async (): Promise<ProvisionSlackChannelSummary> => {
                await database.settleSlackChannelRequest({
                  correlationId: envelope.correlationId,
                  failureCode: slackProviderUnavailableFailureCode,
                  outcome: "failed",
                  requestId,
                });
                return Object.freeze({
                  ...summary,
                  failureCode: slackProviderUnavailableFailureCode,
                  outcome: "failed" as const,
                });
              },
            )
          : summary;

      workflowsLogger.info(
        {
          failure_code: settled.failureCode,
          outcome: settled.outcome,
          re_requested_delivery_count: settled.reRequestedDeliveryCount,
          reason_code: settled.reasonCode,
          record_id: requestId,
          replayed: settled.replayed,
        },
        "provision_slack_channel_completed",
      );
      return settled;
    },
  );
}
