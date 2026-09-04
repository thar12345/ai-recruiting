import { NonRetriableError, RetryAfterError, type Inngest } from "inngest";

import {
  provisionRoleSending,
  provisionRoleSendingMailbox,
  type OperatorAlertPort,
  type ProvisionRoleSendingResult,
  type RoleSendingProvisionTelemetryEventName,
  type SendingInfrastructurePort,
  type SendingOrderFailureCode,
  type TelemetryRecord,
} from "@provena/application";
import {
  roleSendingMailboxRequestedEnvelopeSchema,
  roleSendingSetupRequestedEnvelopeSchema,
  type RoleSendingMailboxRequestedEnvelope,
  type RoleSendingSetupRequestedEnvelope,
} from "@provena/contracts";
import {
  providerIdempotencyFor,
  provisioningStoreFor,
  type ProviderEffectStore,
  type ProvisioningDatabaseStore,
} from "@provena/database";

import { workflowsLogger } from "../observability";

const setupRequestedEventName = "provena/role-sending.setup.requested.v1";
const mailboxRequestedEventName = "provena/role-sending.mailbox.requested.v1";

/**
 * The triggers carry no SDK schema: the handler validates `event.data` with
 * the registry envelope itself and dead-letters a malformed payload as a
 * non-retriable error, so the reason is the handler's own rather than a
 * validation failure the SDK reports before any step runs.
 */
const setupRequestedTrigger = Object.freeze({ event: setupRequestedEventName });
const mailboxRequestedTrigger = Object.freeze({
  event: mailboxRequestedEventName,
});

export const provisionRoleSendingRetries = 8;

/**
 * A retryable answer — the provider briefly unavailable, a rate limit, a
 * claim another run still holds — waits this long before the step runs
 * again, rather than the SDK's shorter exponential schedule.
 */
const retryBackoff = "60s";

/**
 * The code stored when every attempt ended retryable. The provider was never
 * definitely reached with a definite answer, which is the closed list's
 * `provider_unavailable`; a person can retire and retry from the card.
 */
const exhaustedFailureCode: SendingOrderFailureCode = "provider_unavailable";

export interface ProvisionRoleSendingDependencies {
  readonly now: () => Date;
}

export type ProvisionRoleSendingDatabase = OperatorAlertPort &
  ProviderEffectStore &
  ProvisioningDatabaseStore;

type OrderKind = "domain" | "mailbox";

type ParsedRequest = Readonly<{
  envelope:
    RoleSendingMailboxRequestedEnvelope | RoleSendingSetupRequestedEnvelope;
  kind: OrderKind;
}>;

/** What the intent step persists: statuses and counts, never the intent. */
export type ProvisionRoleSendingIntentSummary = Readonly<{
  domainStatus: string;
  mailboxCount: number;
  mailboxStatus: string | null;
  orderKind: OrderKind;
}>;

/** What the order step persists: the outcome and its codes, nothing from the provider. */
export type ProvisionRoleSendingSummary = Readonly<{
  failureCode: string | null;
  mailboxCount: number;
  orderKind: OrderKind;
  outcome: ProvisionRoleSendingResult["outcome"];
  reasonCode: string | null;
}>;

const productionDependencies: ProvisionRoleSendingDependencies = Object.freeze({
  now: () => new Date(),
});

const telemetry = {
  record: (
    name: RoleSendingProvisionTelemetryEventName,
    fields: TelemetryRecord,
  ) => {
    workflowsLogger.info(fields, name);
  },
};

/**
 * The SDK admits only the two trigger names, so the name decides the order
 * kind and the registry envelope it must satisfy.
 */
function parseRequest(event: {
  readonly data: unknown;
  readonly name: string;
}): ParsedRequest {
  const kind: OrderKind =
    event.name === setupRequestedEventName ? "domain" : "mailbox";
  const parsed =
    kind === "domain"
      ? roleSendingSetupRequestedEnvelopeSchema.safeParse(event.data)
      : roleSendingMailboxRequestedEnvelopeSchema.safeParse(event.data);
  if (!parsed.success) {
    // The issue paths are the SDK's to persist; the values are not.
    throw new NonRetriableError("role_sending_event_invalid");
  }
  return Object.freeze({ envelope: parsed.data, kind });
}

function summarize(
  kind: OrderKind,
  result: ProvisionRoleSendingResult,
): ProvisionRoleSendingSummary {
  return Object.freeze({
    failureCode: result.outcome === "failed" ? result.failureCode : null,
    mailboxCount: result.mailboxCount,
    orderKind: kind,
    outcome: result.outcome,
    reasonCode:
      result.outcome === "retry" ||
      result.outcome === "ambiguous" ||
      result.outcome === "blocked"
        ? result.reasonCode
        : null,
  });
}

/**
 * The consumer of both role-sending events: order the done-for-you domain
 * with its mailboxes when a Role's sending is set up, and one extra mailbox
 * when one is added. Every run is one Role at a time, so a setup and a later
 * add-mailbox for the same Role cannot interleave at the provider. Without a
 * configured key the adapter is null and the order fails closed as
 * `provider_not_configured`, which is how local development and CI run it.
 */
export function createProvisionRoleSending(
  inngest: Inngest,
  database: ProvisionRoleSendingDatabase,
  provider: SendingInfrastructurePort | null,
  dependencies: ProvisionRoleSendingDependencies = productionDependencies,
) {
  const store = provisioningStoreFor(database);
  const ports = {
    alerts: database,
    idempotency: providerIdempotencyFor(database),
    provider,
    store,
    telemetry,
  };

  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "provision-role-sending-v1",
      name: "Provision Role sending",
      retries: provisionRoleSendingRetries,
      triggers: [setupRequestedTrigger, mailboxRequestedTrigger],
    },
    async ({ attempt, event, step }) => {
      const { envelope, kind } = parseRequest(event);
      const recordId = envelope.recordId;

      await step.run(
        "load-intent",
        async (): Promise<ProvisionRoleSendingIntentSummary> => {
          if (kind === "domain") {
            const intent = await store.loadIntent({
              sendingDomainId: recordId,
            });
            if (intent === null) {
              throw new NonRetriableError("sending_domain_not_found");
            }
            return Object.freeze({
              domainStatus: intent.domainStatus,
              mailboxCount: intent.mailboxes.length,
              mailboxStatus: null,
              orderKind: kind,
            });
          }
          const intent = await store.loadMailboxIntent({
            sendingInboxId: recordId,
          });
          if (intent === null) {
            throw new NonRetriableError("sending_inbox_not_found");
          }
          return Object.freeze({
            domainStatus: intent.domainStatus,
            mailboxCount: 1,
            mailboxStatus: intent.mailbox.warmupStatus,
            orderKind: kind,
          });
        },
      );

      const summary = await step.run(
        "order",
        async (): Promise<ProvisionRoleSendingSummary> => {
          let result: ProvisionRoleSendingResult;
          try {
            result =
              kind === "domain"
                ? await provisionRoleSending(ports, {
                    correlationId: envelope.correlationId,
                    now: dependencies.now,
                    outboxEventId: envelope.outboxEventId,
                    sendingDomainId: recordId,
                  })
                : await provisionRoleSendingMailbox(ports, {
                    correlationId: envelope.correlationId,
                    now: dependencies.now,
                    outboxEventId: envelope.outboxEventId,
                    sendingInboxId: recordId,
                  });
          } catch (cause) {
            // The cause may carry driver detail; Inngest persists the message,
            // so the wrapper stays opaque while the cause stays on the object
            // for the process-local logger.
            throw new Error("provision_role_sending_failed", { cause });
          }
          if (
            result.outcome === "retry" &&
            attempt < provisionRoleSendingRetries
          ) {
            throw new RetryAfterError(
              `provision_role_sending_retry:${result.reasonCode}`,
              retryBackoff,
            );
          }
          return summarize(kind, result);
        },
      );

      const settled =
        summary.outcome === "retry"
          ? await step.run(
              "record-retries-exhausted",
              async (): Promise<ProvisionRoleSendingSummary> => {
                if (kind === "domain") {
                  await store.recordDomainFailed({
                    failureCode: exhaustedFailureCode,
                    sendingDomainId: recordId,
                  });
                } else {
                  await store.recordInboxOrderFailed({
                    failureCode: exhaustedFailureCode,
                    sendingInboxId: recordId,
                  });
                }
                return Object.freeze({
                  ...summary,
                  failureCode: exhaustedFailureCode,
                  outcome: "failed" as const,
                });
              },
            )
          : summary;

      workflowsLogger.info(
        {
          failure_code: settled.failureCode,
          mailbox_count: settled.mailboxCount,
          order_kind: settled.orderKind,
          outcome: settled.outcome,
          reason_code: settled.reasonCode,
          record_id: recordId,
        },
        "provision_role_sending_completed",
      );

      if (settled.outcome === "not_found") {
        throw new NonRetriableError(
          kind === "domain"
            ? "sending_domain_not_found"
            : "sending_inbox_not_found",
        );
      }
      if (settled.outcome === "blocked") {
        // The operator task already names the reason; the run fails so the
        // dashboard shows the stop rather than a completed order.
        throw new NonRetriableError(
          `provision_role_sending_blocked:${settled.reasonCode ?? "unknown"}`,
        );
      }
      return settled;
    },
  );
}
