import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  runSendingLaunch,
  type CampaignBodySanitizerPort,
  type SendingCampaignPort,
  type SendingLaunchReadbackTelemetry,
  type SendingReleaseEffectAdmissionPort,
} from "@provena/application";
import { providerCampaignLaunchRequestedEnvelopeSchema } from "@provena/contracts";
import type { SendingLaunchDatabaseStore } from "@provena/database";
import { parseSendingControlIntent } from "@provena/domain";
import {
  bindSendingReleaseEffectAdmission,
  unavailableSendingReleaseEffectAdmission,
} from "../lib/sending-release-admission";

export const providerCampaignLaunchRequestedEvent = eventType(
  "provena/provider-campaign.launch.requested.v1",
  { schema: providerCampaignLaunchRequestedEnvelopeSchema, version: "1" },
);

type LaunchProvider = Pick<
  SendingCampaignPort,
  "createCampaign" | "updateCampaignSequence" | "readCampaign" | "listCampaigns"
>;

export async function deadLetterSendingLaunch(
  database: Pick<SendingLaunchDatabaseStore, "failSendingLaunch">,
  data: unknown,
) {
  const parsed = providerCampaignLaunchRequestedEnvelopeSchema.safeParse(data);
  return parsed.success
    ? database.failSendingLaunch(parsed.data.recordId, "retries_exhausted")
    : { outcome: "not_found" as const };
}

export function createLaunchCampaign(
  inngest: Inngest,
  database: SendingLaunchDatabaseStore,
  provider: LaunchProvider | null,
  sanitizer: CampaignBodySanitizerPort,
  now: () => Date = () => new Date(),
  releaseAdmission: SendingReleaseEffectAdmissionPort = unavailableSendingReleaseEffectAdmission,
  readbackTelemetry?: SendingLaunchReadbackTelemetry,
) {
  return inngest.createFunction(
    {
      id: "launch-campaign-v1",
      name: "Prepare an inactive sending campaign",
      retries: 8,
      concurrency: [{ limit: 6 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [providerCampaignLaunchRequestedEvent],
      onFailure: async ({ event, step }) => {
        if (provider === null)
          return { outcome: "held", reason: "provider_not_configured" };
        return step.run("record-launch-dead-letter", () =>
          deadLetterSendingLaunch(database, event.data.event.data),
        );
      },
    },
    async ({ event, step }) => {
      const envelope = providerCampaignLaunchRequestedEnvelopeSchema.parse(
        event.data,
      );
      if (provider === null) {
        return { outcome: "held", reason: "provider_not_configured" };
      }
      const loaded = await step.run("load-pinned-launch-input", async () => {
        const result = await database.loadSendingLaunchEvent({
          transitionId: envelope.recordId,
          correlationId: envelope.correlationId,
        });
        if (
          typeof result !== "object" ||
          result === null ||
          !("outcome" in result) ||
          result.outcome === "held" ||
          result.outcome === "unavailable" ||
          (result.outcome === "blocked" &&
            "reason" in result &&
            result.reason === "held")
        )
          throw new RetryAfterError("sending_launch_load_retry", "60s");
        return result;
      });
      if (
        typeof loaded !== "object" ||
        loaded === null ||
        !("outcome" in loaded)
      )
        throw new Error("sending_launch_unavailable");
      if (loaded.outcome !== "loaded") return loaded;
      const input = loaded as Record<string, unknown>;
      const intent = parseSendingControlIntent(input.intent);
      if (intent === null)
        throw new RetryAfterError("sending_launch_intent_retry", "60s");
      const controls = bindSendingReleaseEffectAdmission(
        {
          claim: database.claimSendingLaunchControl,
          recheck: database.recheckSendingLaunchControl,
          settle: database.settleSendingLaunchControl,
          readSettlement: database.readSendingLaunchSettlement,
        },
        releaseAdmission,
      );
      const ports = {
        launch: {
          bindsPreparedRequestHash: database.bindsPreparedRequestHash,
          load: database.loadSendingLaunch,
          recordSerialization: database.recordSendingLaunchSerialization,
        },
        controls,
      };
      const run = (priorUnknownSettlement: unknown) =>
        runSendingLaunch(
          {
            ...ports,
            provider,
            sanitizer,
            ...(readbackTelemetry === undefined ? {} : { readbackTelemetry }),
          },
          {
            intent: input.intent,
            correlationId: envelope.correlationId,
            priorUnknownSettlement,
          },
          { now },
        );
      const finish = async (result: Awaited<ReturnType<typeof run>>) => {
        if (
          result.outcome === "settlement_unknown" ||
          result.outcome === "unavailable" ||
          (result.outcome === "blocked" &&
            ["held", "in_flight", "predecessor_unresolved"].includes(
              result.reason,
            ))
        )
          throw new RetryAfterError("sending_launch_retry", "60s");
        if (result.outcome === "copy_refused")
          return database.failSendingLaunch(
            envelope.recordId,
            `copy_${result.code}`,
          );
        if (result.outcome !== "settled")
          return database.failSendingLaunch(
            envelope.recordId,
            `launch_${result.reason}`,
          );
        const outcome = await database.finalizeSendingLaunch({
          transitionId: envelope.recordId,
          requestId: result.requestId,
          desiredGeneration: intent.desiredGeneration,
        });
        if (
          typeof outcome === "object" &&
          outcome !== null &&
          "outcome" in outcome &&
          outcome.outcome === "retry"
        )
          throw new RetryAfterError("sending_launch_finalize_retry", "60s");
        return outcome;
      };
      const initial = await step.run(
        "execute-inactive-campaign-control",
        async () => {
          const result = await run(null);
          // This is the one retryable result that must succeed as a step: its
          // exact fence is the durable input to every later recovery attempt.
          if (result.outcome === "settlement_unknown") return result;
          return finish(result);
        },
      );
      if (
        typeof initial === "object" &&
        initial !== null &&
        "outcome" in initial &&
        initial.outcome === "settlement_unknown" &&
        "settlementFence" in initial
      ) {
        return step.run("recover-unknown-launch-settlement", async () =>
          finish(await run(initial.settlementFence)),
        );
      }
      return initial;
    },
  );
}

export function createReadyMailboxJoinSweep(
  inngest: Inngest,
  database: SendingLaunchDatabaseStore,
) {
  return inngest.createFunction(
    {
      id: "join-ready-sending-mailboxes-v1",
      name: "Join ready sending mailboxes",
      retries: 3,
      triggers: [{ cron: "*/15 * * * *" }],
    },
    ({ step }) =>
      step.run("queue-ready-mailbox-joins", () =>
        database.queueReadySendingMailboxJoins(50),
      ),
  );
}
