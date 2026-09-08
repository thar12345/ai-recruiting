import { eventType, type Inngest } from "inngest";

import {
  runSendingLaunch,
  type CampaignBodySanitizerPort,
  type SendingCampaignPort,
} from "@provena/application";
import { providerCampaignLaunchRequestedEnvelopeSchema } from "@provena/contracts";
import type { SendingLaunchDatabaseStore } from "@provena/database";

export const providerCampaignLaunchRequestedEvent = eventType(
  "provena/provider-campaign.launch.requested.v1",
  { schema: providerCampaignLaunchRequestedEnvelopeSchema, version: "1" },
);

type LaunchProvider = Pick<
  SendingCampaignPort,
  "createCampaign" | "readCampaign" | "listCampaigns"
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
) {
  return inngest.createFunction(
    {
      id: "launch-campaign-v1",
      name: "Prepare an inactive sending campaign",
      retries: 8,
      concurrency: [{ limit: 6 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [providerCampaignLaunchRequestedEvent],
      onFailure: async ({ event, step }) =>
        step.run("record-launch-dead-letter", () =>
          deadLetterSendingLaunch(database, event.data.event.data),
        ),
    },
    async ({ event, step }) => {
      const envelope = providerCampaignLaunchRequestedEnvelopeSchema.parse(
        event.data,
      );
      if (provider === null) {
        return step.run("record-provider-not-configured", () =>
          database.failSendingLaunch(
            envelope.recordId,
            "provider_not_configured",
          ),
        );
      }
      const loaded = await step.run("load-pinned-launch-input", () =>
        database.loadSendingLaunchEvent({
          transitionId: envelope.recordId,
          correlationId: envelope.correlationId,
        }),
      );
      if (
        typeof loaded !== "object" ||
        loaded === null ||
        !("outcome" in loaded)
      )
        throw new Error("sending_launch_unavailable");
      if (loaded.outcome !== "loaded") return loaded;
      const input = loaded as Record<string, unknown>;
      const ports = {
        launch: {
          bindsPreparedRequestHash: database.bindsPreparedRequestHash,
          load: database.loadSendingLaunch,
          recordSerialization: database.recordSendingLaunchSerialization,
        },
        controls: {
          claim: database.claimSendingLaunchControl,
          recheck: database.recheckSendingLaunchControl,
          settle: database.settleSendingLaunchControl,
          readSettlement: database.readSendingLaunchSettlement,
        },
      };
      const result = await step.run(
        "prepare-or-reconcile-inactive-campaign",
        () =>
          runSendingLaunch(
            { ...ports, provider, sanitizer },
            {
              intent: input.intent,
              correlationId: envelope.correlationId,
              priorUnknownSettlement: null,
            },
            { now },
          ),
      );
      if (result.outcome === "copy_refused") {
        return step.run("record-copy-refusal", () =>
          database.failSendingLaunch(envelope.recordId, `copy_${result.code}`),
        );
      }
      if (
        result.outcome === "settlement_unknown" ||
        result.outcome === "unavailable"
      )
        throw new Error("sending_launch_retry");
      const finalized = await step.run("persist-inactive-campaign-result", () =>
        database.finalizeSendingLaunch(envelope.recordId),
      );
      if (
        typeof finalized === "object" &&
        finalized !== null &&
        "outcome" in finalized &&
        finalized.outcome === "retry"
      )
        throw new Error("sending_launch_reconcile");
      return finalized;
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
