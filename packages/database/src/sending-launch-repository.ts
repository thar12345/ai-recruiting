import type {
  SendingControlClaim,
  SendingControlReadiness,
  SendingControlReceipt,
  SendingControlStore,
  SendingLaunchStore,
} from "@provena/application";

export type SendingLaunchQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export interface SendingLaunchDatabaseStore {
  readonly bindsPreparedRequestHash: true;
  loadSendingLaunchEvent(
    input: Readonly<{ transitionId: string; correlationId: string }>,
  ): Promise<unknown>;
  finalizeSendingLaunch(
    input: Readonly<{
      transitionId: string;
      requestId: string;
      desiredGeneration: number;
    }>,
  ): Promise<unknown>;
  queueReadySendingMailboxJoins(limit: number): Promise<unknown>;
  failSendingLaunch(transitionId: string, code: string): Promise<unknown>;
  loadSendingLaunch: SendingLaunchStore["load"];
  recordSendingLaunchSerialization: SendingLaunchStore["recordSerialization"];
  claimSendingLaunchControl: SendingControlStore["claim"];
  recheckSendingLaunchControl: SendingControlStore["recheck"];
  settleSendingLaunchControl: SendingControlStore["settle"];
  readSendingLaunchSettlement: SendingControlStore["readSettlement"];
}

export function sendingLaunchPortsFor(store: SendingLaunchDatabaseStore) {
  return Object.freeze({
    launch: {
      bindsPreparedRequestHash: store.bindsPreparedRequestHash,
      load: store.loadSendingLaunch,
      recordSerialization: store.recordSendingLaunchSerialization,
    },
    controls: {
      claim: store.claimSendingLaunchControl,
      recheck: store.recheckSendingLaunchControl,
      settle: store.settleSendingLaunchControl,
      readSettlement: store.readSendingLaunchSettlement,
    },
  });
}

function row(rows: unknown): Record<string, unknown> {
  if (
    !Array.isArray(rows) ||
    rows.length !== 1 ||
    typeof rows[0] !== "object" ||
    rows[0] === null
  )
    throw new Error("sending_launch_invalid_result");
  return rows[0] as Record<string, unknown>;
}
function value(rows: unknown): unknown {
  const item = row(rows);
  if (!("value" in item)) throw new Error("sending_launch_invalid_result");
  return item.value;
}
function dateMs(input: unknown): number {
  if (!(input instanceof Date) || Number.isNaN(input.valueOf()))
    throw new Error("sending_launch_invalid_result");
  return input.valueOf();
}

export function createSendingLaunchRepository(
  execute: SendingLaunchQueryExecutor,
): SendingLaunchDatabaseStore {
  const loadEvent = async (transitionId: string, correlationId: string) =>
    value(
      await execute`select private.load_sending_launch_event(${transitionId}::uuid,${correlationId}::uuid) as value`,
    );
  const store: SendingLaunchDatabaseStore = {
    bindsPreparedRequestHash: true,
    loadSendingLaunchEvent: ({ transitionId, correlationId }) =>
      loadEvent(transitionId, correlationId),
    async loadSendingLaunch({ intent, correlationId }) {
      const loaded = await loadEvent(intent.subject.id, correlationId);
      if (typeof loaded !== "object" || loaded === null)
        return { outcome: "blocked" as const, reason: "missing" as const };
      const item = loaded as Record<string, unknown>;
      if (item.outcome !== "loaded")
        return loaded as Awaited<ReturnType<SendingLaunchStore["load"]>>;
      return {
        outcome: "loaded",
        intent: item.intent,
        source: item.source,
        externalId: item.externalId,
      } as Awaited<ReturnType<SendingLaunchStore["load"]>>;
    },
    async recordSendingLaunchSerialization({
      intent,
      source,
      serialization,
      preparedRequestHash,
    }) {
      const providerSteps = serialization.sequences[0]?.steps;
      if (
        providerSteps === undefined ||
        providerSteps.length !== serialization.sourceSteps.length
      )
        throw new Error("sending_launch_invalid_serialization_mapping");
      const mapping = serialization.sourceSteps.map((sourceStep, index) => {
        const providerStep = providerSteps[index];
        if (providerStep === undefined)
          throw new Error("sending_launch_invalid_serialization_mapping");
        return {
          body: providerStep.variants[0].body,
          position: index + 1,
          providerDelay: providerStep.delay,
          providerStep: `0_${index}_0`,
          sourceStepId: sourceStep.sourceStepId,
          sourcePosition: sourceStep.position,
          subject: providerStep.variants[0].subject,
        };
      });
      const result = value(
        await execute`select private.record_sending_launch_serialization(
        ${intent.subject.id}::uuid,${serialization.payloadSha256},${preparedRequestHash},
        ${JSON.stringify(source)}::jsonb,${JSON.stringify(mapping)}::jsonb) as value`,
      );
      if (typeof result !== "object" || result === null)
        throw new Error("sending_launch_invalid_result");
      const item = result as Record<string, unknown>;
      return item.outcome === "recorded"
        ? {
            outcome: "recorded",
            intent,
            payloadSha256: item.payloadSha256 as string,
            preparedRequestHash: item.preparedRequestHash as string,
          }
        : (result as Awaited<
            ReturnType<SendingLaunchStore["recordSerialization"]>
          >);
    },
    async claimSendingLaunchControl({ intent }) {
      const ownerToken = crypto.randomUUID(),
        effectToken = crypto.randomUUID();
      const result = row(
        await execute`select * from private.claim_provider_campaign_control(
        ${intent.requestId}::uuid,${ownerToken}::uuid,${effectToken}::uuid,120)`,
      );
      if (result.outcome === "claimed")
        return {
          outcome: "claimed",
          intent,
          fence: {
            ownerToken: result.owner_token as string,
            ownerGeneration: Number(result.owner_generation),
            effectToken: result.effect_token as string,
            effectGeneration: Number(result.effect_generation),
            acquiredAt: dateMs(result.acquired_at),
            expiresAt: dateMs(result.expires_at),
          },
          mode: result.mode as "perform" | "reconcile",
        } satisfies SendingControlClaim;
      if (result.outcome === "completed") {
        const receipt =
          await execute`select * from private.read_completed_sending_launch_control(${intent.requestId}::uuid)`;
        const saved = row(receipt);
        const value: SendingControlReceipt = {
          intent,
          fence: {
            ownerToken: saved.owner_token as string,
            ownerGeneration: Number(saved.owner_generation),
            effectToken: saved.effect_token as string,
            effectGeneration: Number(saved.effect_generation),
            acquiredAt: dateMs(saved.acquired_at),
            expiresAt: dateMs(saved.expires_at),
          },
          observation: {
            resolution:
              saved.resolution as SendingControlReceipt["observation"]["resolution"],
            externalId: saved.external_id as string | null,
            reason:
              saved.reason as SendingControlReceipt["observation"]["reason"],
          },
          projection: saved.projection as SendingControlReceipt["projection"],
        };
        return { outcome: "completed", receipt: value };
      }
      return { outcome: "blocked", reason: result.outcome as "in_flight" };
    },
    async recheckSendingLaunchControl({ intent, fence }) {
      return value(
        await execute`select private.recheck_sending_launch_control(${intent.requestId}::uuid,
        ${fence.ownerToken}::uuid,${fence.ownerGeneration},${fence.effectToken}::uuid,${fence.effectGeneration}) as value`,
      ) as SendingControlReadiness;
    },
    async settleSendingLaunchControl({ intent, fence, observation }) {
      const result = value(
        await execute`select private.settle_sending_launch_control(${intent.requestId}::uuid,
        ${fence.ownerToken}::uuid,${fence.ownerGeneration},${fence.effectToken}::uuid,${fence.effectGeneration},
        ${observation.resolution},${observation.reason},${observation.externalId}) as value`,
      ) as Record<string, unknown>;
      return result.outcome === "settled"
        ? {
            outcome: "settled",
            receipt: {
              intent,
              fence,
              observation,
              projection:
                result.projection as SendingControlReceipt["projection"],
            },
          }
        : { outcome: "stale" };
    },
    async readSendingLaunchSettlement({ intent, fence }) {
      const result = value(
        await execute`select private.read_sending_launch_settlement(${intent.requestId}::uuid,
        ${fence.ownerToken}::uuid,${fence.ownerGeneration},${fence.effectToken}::uuid,${fence.effectGeneration}) as value`,
      ) as Record<string, unknown>;
      if (result.outcome !== "settled") return { outcome: "unavailable" };
      return {
        outcome: "settled",
        receipt: {
          intent,
          fence,
          observation: {
            resolution:
              result.resolution as SendingControlReceipt["observation"]["resolution"],
            externalId: result.externalId as string | null,
            reason:
              result.reason as SendingControlReceipt["observation"]["reason"],
          },
          projection: result.projection as SendingControlReceipt["projection"],
        },
      };
    },
    finalizeSendingLaunch: async ({
      transitionId,
      requestId,
      desiredGeneration,
    }) =>
      value(
        await execute`select private.finalize_sending_launch(
        ${transitionId}::uuid,${requestId}::uuid,${desiredGeneration}) as value`,
      ),
    queueReadySendingMailboxJoins: async (limit) =>
      row(
        await execute`select * from private.queue_ready_provider_campaign_joins(${limit})`,
      ),
    failSendingLaunch: async (transitionId, code) =>
      value(
        await execute`select private.fail_sending_launch(${transitionId}::uuid,${code}) as value`,
      ),
  };
  return Object.freeze(store);
}
