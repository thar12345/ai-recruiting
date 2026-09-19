import {
  parseSendingControlIntent,
  type SendingControlIntent,
} from "@provena/domain";
import type { SendingCampaignPort } from "./sending-campaign-port.ts";
import {
  executeSendingControl,
  type ExecuteSendingControlResult,
  type SendingControlStore,
} from "./sending-controls.ts";

export type ScopedSendingStopLoad =
  | Readonly<{ outcome: "complete" | "blocked" }>
  | Readonly<{
      outcome: "control";
      intent: SendingControlIntent;
      source: Readonly<{ externalId: string; mailboxEmail: string }>;
    }>;
export interface ScopedSendingStopStore {
  load(
    input: Readonly<{
      obligationId: string;
      candidateRequestId: string;
      correlationId: string;
    }>,
  ): Promise<ScopedSendingStopLoad>;
}
/** A negative control with its own durable subject. SQL proves ownership and
 * unresolved activation ordering; expired/revoked positive authority is not a
 * reason to suppress cleanup. Unknown readback never means safely stopped. */
export async function runScopedSendingStop(
  ports: Readonly<{
    store: ScopedSendingStopStore;
    controls: SendingControlStore;
    provider: Pick<
      SendingCampaignPort,
      "pauseCampaign" | "readCampaign"
    > | null;
  }>,
  request: Readonly<{
    obligationId: string;
    candidateRequestId: string;
    correlationId: string;
  }>,
  clock: Readonly<{ now(): Date }>,
): Promise<
  ExecuteSendingControlResult | Readonly<{ outcome: "complete" | "blocked" }>
> {
  if (ports.provider === null) return { outcome: "unavailable" };
  const loaded = await ports.store.load(request);
  if (loaded.outcome !== "control") return loaded;
  const intent = parseSendingControlIntent(loaded.intent);
  if (
    intent === null ||
    intent.subject.kind !== "scoped_sending_stop" ||
    intent.subject.id !== request.obligationId ||
    intent.operation !== "pause" ||
    !loaded.source.externalId ||
    !loaded.source.mailboxEmail
  )
    return { outcome: "unavailable" };
  const provider = ports.provider;
  const source = loaded.source;
  return executeSendingControl(
    {
      store: ports.controls,
      effect: {
        intent,
        async perform(context) {
          const startedAt = clock.now().valueOf();
          // Scope read immediately before the negative effect. Drifted copy/limit or
          // lead inventory cannot block cleanup of the exact owned campaign.
          let before: Awaited<ReturnType<typeof provider.readCampaign>>;
          try {
            before = await provider.readCampaign(source.externalId, context);
          } catch {
            // No pause was attempted. Retaining an ambiguous effect here would
            // leave recovery reading an active campaign forever without stopping it.
            return {
              outcome: "not_dispatched",
              reasonCode: "scoped_stop_ownership_unavailable",
            };
          }
          if (
            before.outcome !== "accepted" ||
            before.value.id !== source.externalId ||
            before.value.name !==
              `provena:${intent.campaignId}:${intent.sendingInboxId}`
          )
            return {
              outcome: "not_dispatched",
              reasonCode: "scoped_stop_ownership_unavailable",
            };
          const dispatchAt = clock.now().valueOf();
          if (
            !Number.isFinite(startedAt) ||
            !Number.isFinite(dispatchAt) ||
            dispatchAt < startedAt ||
            dispatchAt >= context.deadline.valueOf()
          )
            return {
              outcome: "not_dispatched",
              reasonCode: "scoped_stop_deadline_expired",
            };
          const result = await provider.pauseCampaign(
            source.externalId,
            context,
          );
          if (
            result.outcome === "accepted" &&
            result.value.id === source.externalId
          )
            return { outcome: "accepted", externalId: source.externalId };
          if (result.outcome === "rejected")
            return {
              outcome: "rejected",
              errorCode: "scoped_stop_rejected",
              kind: result.kind,
              retryable: result.retryable,
            };
          return { outcome: "ambiguous", reasonCode: "scoped_stop_unverified" };
        },
        async reconcile(context) {
          const result = await provider.readCampaign(
            source.externalId,
            context,
          );
          return result.outcome === "accepted" &&
            result.value.id === source.externalId &&
            result.value.name ===
              `provena:${intent.campaignId}:${intent.sendingInboxId}` &&
            result.value.status === "paused" &&
            result.value.rawStatus === 2
            ? {
                state: "confirmed",
                externalId: source.externalId,
                observedAt: clock.now(),
              }
            : { state: "indeterminate", reasonCode: "scoped_stop_unverified" };
        },
      },
    },
    {
      intent,
      correlationId: request.correlationId,
      priorUnknownSettlement: null,
    },
    clock,
  );
}
