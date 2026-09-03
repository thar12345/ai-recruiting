import "server-only";

import { Inngest } from "inngest";
import { after } from "next/server";

import { loadWebServerConfig } from "@provena/config/web-server";
import { outboxEventEnvelopeSchema } from "@provena/contracts";

import { webLogger } from "@/observability";

export type CommittedA2OutboxWake = Readonly<{
  correlationId: string;
  outboxEventId: string;
}>;

export interface A2OutboxWakeDependencies {
  readonly scheduleAfterResponse: (callback: () => Promise<void>) => void;
  readonly send: (
    event: Readonly<{
      data: Readonly<{
        candidacyId: null;
        causationId: null;
        companyId: null;
        correlationId: string;
        outboxEventId: string;
        recordId: string;
        roleId: null;
        schemaVersion: 1;
      }>;
      name: "provena/outbox.scan.requested.v1";
    }>,
  ) => Promise<unknown>;
}

function productionDependencies(): A2OutboxWakeDependencies {
  const config = loadWebServerConfig();
  const client = new Inngest({
    appVersion: config.appVersion,
    eventKey: config.inngestEventKey,
    id: "provena-web-a2-outbox-wake",
    isDev: config.inngestDev,
    ...(config.inngestBaseUrl === undefined
      ? {}
      : { baseUrl: config.inngestBaseUrl }),
  });
  return Object.freeze({
    scheduleAfterResponse: after,
    send: (event: Parameters<A2OutboxWakeDependencies["send"]>[0]) =>
      client.send(event),
  });
}

/** Wake registered outbox dispatchers after commit; their sweeps own recovery. */
export function scheduleCommittedA2OutboxWake(
  wake: CommittedA2OutboxWake,
  dependencies?: A2OutboxWakeDependencies,
): void {
  const parsed = outboxEventEnvelopeSchema.safeParse({
    candidacyId: null,
    causationId: null,
    companyId: null,
    correlationId: wake.correlationId,
    outboxEventId: wake.outboxEventId,
    recordId: wake.outboxEventId,
    roleId: null,
    schemaVersion: 1,
  });
  if (!parsed.success) return;

  let resolvedDependencies: A2OutboxWakeDependencies;
  try {
    resolvedDependencies = dependencies ?? productionDependencies();
  } catch {
    webLogger.warn(
      {
        correlation_id: wake.correlationId,
        failure_code: "a2_outbox_wake_configuration_unavailable",
        outbox_event_id: wake.outboxEventId,
      },
      "a2_outbox_wake_not_scheduled",
    );
    return;
  }

  try {
    resolvedDependencies.scheduleAfterResponse(async () => {
      try {
        await resolvedDependencies.send({
          data: {
            candidacyId: null,
            causationId: null,
            companyId: null,
            correlationId: parsed.data.correlationId,
            outboxEventId: wake.outboxEventId,
            recordId: parsed.data.recordId,
            roleId: null,
            schemaVersion: 1,
          },
          name: "provena/outbox.scan.requested.v1",
        });
      } catch {
        webLogger.warn(
          {
            correlation_id: wake.correlationId,
            failure_code: "a2_outbox_wake_unavailable",
            outbox_event_id: wake.outboxEventId,
          },
          "a2_outbox_wake_failed",
        );
      }
    });
  } catch {
    webLogger.warn(
      {
        correlation_id: wake.correlationId,
        failure_code: "a2_outbox_wake_schedule_unavailable",
        outbox_event_id: wake.outboxEventId,
      },
      "a2_outbox_wake_not_scheduled",
    );
  }
}

export const scheduleCommittedOutboxWake = scheduleCommittedA2OutboxWake;
