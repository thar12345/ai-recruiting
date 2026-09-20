import {
  prepareSendingDayControlInput,
  type CampaignBodySanitizerPort,
  type SendingControlClaim,
  type SendingControlReadiness,
  type SendingControlReceipt,
  type SendingControlStore,
  type SendingDayAuthorizationRequest,
  type SendingDayAuthorizationStore,
  type SendingDayControlSource,
  type SendingDaySafety,
} from "@provena/application";
import {
  parseScopedSendingAuthority,
  type SendingControlIntent,
} from "@provena/domain";

export type SendingDayAuthorizationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type PauseSendingDayControlRequest = Readonly<{
  providerCampaignId: string;
  requestOutboxId: string;
  caller: "pause" | "halt";
  correlationId: string;
}>;

export type PauseSendingDayControlLoad =
  | Readonly<{
      outcome: "complete" | "waiting_window" | "blocked";
      request: PauseSendingDayControlRequest;
    }>
  | Readonly<{
      outcome: "control";
      request: PauseSendingDayControlRequest;
      intent: SendingControlIntent;
      source: SendingDayControlSource;
      safety: SendingDaySafety | null;
    }>;

export interface SendingDayAuthorizationDatabaseStore {
  /** Credential binding is worker configuration, never part of the event/request. */
  loadNextSendingDayControl(
    request: SendingDayAuthorizationRequest,
    providerCredentialSha256?: string,
  ): ReturnType<SendingDayAuthorizationStore["loadNext"]>;
  settleSendingDayControl: SendingDayAuthorizationStore["settle"];
  claimSendingDayControl: SendingControlStore["claim"];
  recheckSendingDayControl: SendingControlStore["recheck"];
  readSendingDayControlSettlement: SendingControlStore["readSettlement"];
  loadPauseSendingDayControl(
    input: PauseSendingDayControlRequest,
  ): Promise<PauseSendingDayControlLoad>;
  loadSendingDayCommand(
    input: Readonly<{
      transitionId: string;
      outboxEventId: string;
      correlationId: string;
    }>,
  ): Promise<
    Readonly<
      | { outcome: "unavailable" }
      | {
          outcome: "ready";
          providerCampaignId: string;
          transitionId: string;
          transitionKind:
            | "launch"
            | "join"
            | "pause"
            | "halt"
            | "resume"
            | "resume_sends"
            | "authorize_day";
        }
    >
  >;
  listSendingDayRenewals(limit: number): Promise<
    readonly Readonly<{
      providerCampaignId: string;
      transitionId: string;
    }>[]
  >;
  failSendingDayCommand(
    transitionId: string,
    failureCode: string,
  ): Promise<"failed" | "replayed" | "missing">;
}

/** Presents the worker-only members on the shared runtime database as the
 * complete store required by sending-day orchestration. */
export function sendingDayAuthorizationStoreFor(
  store: Partial<SendingDayAuthorizationDatabaseStore>,
): SendingDayAuthorizationDatabaseStore {
  const required = [
    "loadNextSendingDayControl",
    "settleSendingDayControl",
    "claimSendingDayControl",
    "recheckSendingDayControl",
    "readSendingDayControlSettlement",
    "loadPauseSendingDayControl",
    "loadSendingDayCommand",
    "listSendingDayRenewals",
    "failSendingDayCommand",
  ] as const;

  for (const key of required) {
    if (typeof store[key] !== "function")
      throw new Error("sending_day_authorization_store_unavailable");
  }

  return Object.freeze({
    loadNextSendingDayControl: store.loadNextSendingDayControl!,
    settleSendingDayControl: store.settleSendingDayControl!,
    claimSendingDayControl: store.claimSendingDayControl!,
    recheckSendingDayControl: store.recheckSendingDayControl!,
    readSendingDayControlSettlement: store.readSendingDayControlSettlement!,
    loadPauseSendingDayControl: store.loadPauseSendingDayControl!,
    loadSendingDayCommand: store.loadSendingDayCommand!,
    listSendingDayRenewals: store.listSendingDayRenewals!,
    failSendingDayCommand: store.failSendingDayCommand!,
  });
}

export function sendingDayAuthorizationPortsFor(
  store: SendingDayAuthorizationDatabaseStore,
) {
  return Object.freeze({
    days: {
      loadNext: store.loadNextSendingDayControl,
      settle: store.settleSendingDayControl,
    } satisfies SendingDayAuthorizationStore,
    controls: {
      admit: async () => Object.freeze({ outcome: "unavailable" as const }),
      claim: store.claimSendingDayControl,
      recheck: store.recheckSendingDayControl,
      settle: (input) =>
        store.settleSendingDayControl({ ...input, readback: null }),
      readSettlement: store.readSendingDayControlSettlement,
    } satisfies SendingControlStore,
  });
}

function row(value: unknown): Record<string, unknown> {
  if (!Array.isArray(value) || value.length !== 1 || !isRecord(value[0]))
    throw new Error("sending_day_authorization_invalid_result");
  return value[0];
}

function resultValue(value: unknown): Record<string, unknown> {
  const item = row(value);
  if (!isRecord(item.value))
    throw new Error("sending_day_authorization_invalid_result");
  return item.value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  );
}

function integer(value: unknown): number {
  const parsed = typeof value === "bigint" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error("sending_day_authorization_invalid_result");
  return parsed;
}

function milliseconds(value: unknown): number {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf()))
    throw new Error("sending_day_authorization_invalid_result");
  return value.valueOf();
}

function receipt(
  intent: SendingControlIntent,
  fence: SendingControlReceipt["fence"],
  value: Record<string, unknown>,
): SendingControlReceipt {
  if (
    typeof value.resolution !== "string" ||
    typeof value.reason !== "string" ||
    (value.externalId !== null && typeof value.externalId !== "string") ||
    (value.projection !== "current" && value.projection !== "evidence_only")
  )
    throw new Error("sending_day_authorization_invalid_result");
  return {
    intent,
    fence,
    observation: {
      resolution:
        value.resolution as SendingControlReceipt["observation"]["resolution"],
      externalId: value.externalId as string | null,
      reason: value.reason as SendingControlReceipt["observation"]["reason"],
    },
    projection: value.projection,
  };
}

export function createSendingDayAuthorizationRepository(
  execute: SendingDayAuthorizationQueryExecutor,
  sanitizer: CampaignBodySanitizerPort,
  scopedGrantId?: string,
): SendingDayAuthorizationDatabaseStore {
  const store: SendingDayAuthorizationDatabaseStore = {
    async loadNextSendingDayControl(request, providerCredentialSha256) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const candidateId = crypto.randomUUID();
        const loaded = resultValue(
          scopedGrantId !== undefined
            ? await execute`select private.load_scoped_sending_day_control_candidate(
              ${request.providerCampaignId}::uuid,${request.requestOutboxId}::uuid,
              ${request.caller},${request.correlationId}::uuid,${candidateId}::uuid,
              ${scopedGrantId}::uuid,${providerCredentialSha256 ?? null}::text
            ) as value`
            : providerCredentialSha256 === undefined
              ? await execute`select private.load_sending_day_control_candidate(
            ${request.providerCampaignId}::uuid,${request.requestOutboxId}::uuid,
            ${request.caller},${request.correlationId}::uuid,${candidateId}::uuid
          ) as value`
              : await execute`select private.load_authorized_sending_day_control_candidate(
            ${request.providerCampaignId}::uuid,${request.requestOutboxId}::uuid,
            ${request.caller},${request.correlationId}::uuid,${candidateId}::uuid,
            ${providerCredentialSha256}::text
          ) as value`,
        );
        if (
          ["complete", "waiting_window", "blocked"].includes(
            String(loaded.outcome),
          )
        )
          return { outcome: loaded.outcome, request } as Awaited<
            ReturnType<SendingDayAuthorizationStore["loadNext"]>
          >;
        if (loaded.outcome !== "candidate")
          throw new Error("sending_day_authorization_unavailable");
        const safety = loaded.safety as {
          verifiedCapabilities?: unknown;
          scopedAuthority?: unknown;
        } | null;
        const caller = String(request.caller);
        // Only the scoped protected loader can project current, account-bound
        // release evidence. Preserve the default-off boundary before preparing
        // or allocating a provider control. The
        // first call may retain its replay-safe authorize_day intent in SQL;
        // every later delivery must still converge on the same public block.
        if (
          caller !== "pause" &&
          caller !== "halt" &&
          loaded.operation !== "pause" &&
          safety !== null &&
          typeof safety === "object" &&
          Array.isArray(safety.verifiedCapabilities) &&
          safety.verifiedCapabilities.length === 0
        )
          return { outcome: "blocked", request };
        if (
          loaded.operation !== "pause" &&
          scopedGrantId !== undefined &&
          (safety === null ||
            typeof safety !== "object" ||
            Object.hasOwn(safety, "verifiedCapabilities") ||
            parseScopedSendingAuthority(safety.scopedAuthority)?.grantId !==
              scopedGrantId)
        )
          return { outcome: "blocked", request };
        const intentWithoutHash = {
          requestId: loaded.requestId,
          providerCampaignId: request.providerCampaignId,
          campaignId: loaded.campaignId,
          roleId: loaded.roleId,
          companyId: loaded.companyId,
          sendingInboxId: loaded.sendingInboxId,
          providerConnectionId: loaded.providerConnectionId,
          controlOrdinal: integer(loaded.controlOrdinal),
          desiredGeneration: integer(loaded.desiredGeneration),
          subject: {
            kind: "provider_campaign_transition",
            id: loaded.subjectId,
            transitionKind: loaded.transitionKind,
          },
          operation: loaded.operation,
        };
        const prepared = await prepareSendingDayControlInput(
          { identity: intentWithoutHash, source: loaded.source },
          sanitizer,
        );
        if (prepared === null)
          throw new Error("sending_day_authorization_invalid_source");
        if (typeof loaded.existingRequestHash === "string") {
          if (loaded.existingRequestHash !== prepared.intent.requestHash)
            throw new Error("sending_day_authorization_fingerprint_conflict");
        } else {
          const serialization = prepared.serialization;
          const providerSteps = serialization?.sequences[0]?.steps;
          if (
            serialization !== null &&
            (providerSteps === undefined ||
              providerSteps.length !== serialization.sourceSteps.length)
          )
            throw new Error("sending_day_authorization_invalid_serialization");
          const mapping =
            serialization === null
              ? null
              : serialization.sourceSteps.map((sourceStep, index) => {
                  const providerStep = providerSteps?.[index];
                  if (providerStep === undefined)
                    throw new Error(
                      "sending_day_authorization_invalid_serialization",
                    );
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
          const enqueued = resultValue(
            await execute`select private.enqueue_sending_day_control_candidate(
              ${prepared.intent.requestId}::uuid,${prepared.intent.providerCampaignId}::uuid,
              ${prepared.intent.subject.id}::uuid,${prepared.intent.operation},
              ${prepared.intent.requestHash},${prepared.intent.desiredGeneration}::bigint,
              ${prepared.intent.controlOrdinal}::bigint,
              ${serialization?.sourceVersionId ?? null}::uuid,
              ${serialization?.payloadSha256 ?? null},${JSON.stringify(prepared.source)}::jsonb,
              ${mapping === null ? null : JSON.stringify(mapping)}::jsonb
            ) as value`,
          );
          if (enqueued.outcome === "stale") continue;
          if (
            !["enqueued", "replayed"].includes(String(enqueued.outcome)) ||
            integer(enqueued.controlOrdinal) !== prepared.intent.controlOrdinal
          )
            throw new Error("sending_day_authorization_enqueue_failed");
        }
        return {
          outcome: "control",
          request,
          intent: prepared.intent,
          source: prepared.source,
          safety: loaded.safety as SendingDaySafety | null,
        };
      }
      throw new Error("sending_day_authorization_stale");
    },

    async claimSendingDayControl({ intent }) {
      const ownerToken = crypto.randomUUID();
      const effectToken = crypto.randomUUID();
      const claimed = row(
        await execute`select * from private.claim_provider_campaign_control(
          ${intent.requestId}::uuid,${ownerToken}::uuid,${effectToken}::uuid,120
        )`,
      );
      if (claimed.outcome === "claimed") {
        return {
          outcome: "claimed",
          intent,
          mode: claimed.mode,
          fence: {
            ownerToken: claimed.owner_token,
            ownerGeneration: integer(claimed.owner_generation),
            effectToken: claimed.effect_token,
            effectGeneration: integer(claimed.effect_generation),
            acquiredAt: milliseconds(claimed.acquired_at),
            expiresAt: milliseconds(claimed.expires_at),
          },
        } as SendingControlClaim;
      }
      if (claimed.outcome === "completed") {
        const saved = row(
          await execute`select * from private.read_completed_sending_day_control(${intent.requestId}::uuid)`,
        );
        const fence = {
          ownerToken: saved.owner_token as string,
          ownerGeneration: integer(saved.owner_generation),
          effectToken: saved.effect_token as string,
          effectGeneration: integer(saved.effect_generation),
          acquiredAt: milliseconds(saved.acquired_at),
          expiresAt: milliseconds(saved.expires_at),
        };
        return {
          outcome: "completed",
          receipt: receipt(intent, fence, {
            resolution: saved.resolution,
            projection: saved.projection,
            externalId: saved.external_id,
            reason: saved.reason,
          }),
        };
      }
      const reasons = new Set([
        "in_flight",
        "stale",
        "fingerprint_conflict",
        "predecessor_unresolved",
        "missing",
      ]);
      if (!reasons.has(String(claimed.outcome)))
        throw new Error("sending_day_authorization_invalid_result");
      return {
        outcome: "blocked",
        reason: claimed.outcome,
      } as SendingControlClaim;
    },

    loadPauseSendingDayControl(input) {
      return store.loadNextSendingDayControl(
        input as unknown as SendingDayAuthorizationRequest,
      ) as unknown as Promise<PauseSendingDayControlLoad>;
    },

    async recheckSendingDayControl({ intent, fence }) {
      const checked = resultValue(
        await execute`select private.recheck_sending_day_control(
          ${intent.requestId}::uuid,${fence.ownerToken}::uuid,${fence.ownerGeneration}::bigint,
          ${fence.effectToken}::uuid,${fence.effectGeneration}::bigint
        ) as value`,
      );
      if (checked.outcome !== "ready")
        return checked as SendingControlReadiness;
      return {
        ...checked,
        intent,
        fence,
        checkedAt: Number(checked.checkedAt),
        validUntil: Number(checked.validUntil),
        headOrdinal: integer(checked.headOrdinal),
        desiredGeneration: integer(checked.desiredGeneration),
      } as SendingControlReadiness;
    },

    async settleSendingDayControl({ intent, fence, observation, readback }) {
      const settled = resultValue(
        await execute`select private.settle_sending_day_control(
          ${intent.requestId}::uuid,${fence.ownerToken}::uuid,${fence.ownerGeneration}::bigint,
          ${fence.effectToken}::uuid,${fence.effectGeneration}::bigint,
          ${observation.resolution},${observation.reason},${observation.externalId},
          ${readback === null ? null : JSON.stringify(readback)}::jsonb
        ) as value`,
      );
      return settled.outcome === "settled"
        ? {
            outcome: "settled",
            receipt: receipt(intent, fence, {
              ...observation,
              projection: settled.projection,
            }),
          }
        : { outcome: "stale" };
    },

    async readSendingDayControlSettlement({ intent, fence }) {
      const saved = resultValue(
        await execute`select private.read_sending_day_control_settlement(
          ${intent.requestId}::uuid,${fence.ownerToken}::uuid,${fence.ownerGeneration}::bigint,
          ${fence.effectToken}::uuid,${fence.effectGeneration}::bigint
        ) as value`,
      );
      return saved.outcome === "settled"
        ? { outcome: "settled", receipt: receipt(intent, fence, saved) }
        : { outcome: "unavailable" };
    },

    async loadSendingDayCommand({
      transitionId,
      outboxEventId,
      correlationId,
    }) {
      const loaded = resultValue(
        await execute`select private.load_sending_day_command(
        ${transitionId}::uuid,${outboxEventId}::uuid,${correlationId}::uuid
      ) as value`,
      );
      if (loaded.outcome === "unavailable") return { outcome: "unavailable" };
      if (
        loaded.outcome !== "ready" ||
        !uuid(loaded.providerCampaignId) ||
        !uuid(loaded.transitionId) ||
        ![
          "launch",
          "join",
          "pause",
          "halt",
          "resume",
          "resume_sends",
          "authorize_day",
        ].includes(String(loaded.transitionKind))
      )
        throw new Error("sending_day_authorization_invalid_result");
      return loaded as Awaited<
        ReturnType<
          SendingDayAuthorizationDatabaseStore["loadSendingDayCommand"]
        >
      >;
    },

    async listSendingDayRenewals(limit) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
        throw new Error("sending_day_authorization_invalid_input");
      const value =
        await execute`select provider_campaign_id as "providerCampaignId",
        transition_id as "transitionId" from private.list_sending_day_renewals(${limit})`;
      if (
        !Array.isArray(value) ||
        !value.every(
          (item) =>
            isRecord(item) &&
            uuid(item.providerCampaignId) &&
            uuid(item.transitionId),
        )
      )
        throw new Error("sending_day_authorization_invalid_result");
      return value as unknown as readonly {
        providerCampaignId: string;
        transitionId: string;
      }[];
    },

    async failSendingDayCommand(transitionId, failureCode) {
      const saved = row(
        await execute`select private.fail_sending_day_command(
        ${transitionId}::uuid,${failureCode}) as value`,
      );
      if (!["failed", "replayed", "missing"].includes(String(saved.value)))
        throw new Error("sending_day_authorization_invalid_result");
      return saved.value as "failed" | "replayed" | "missing";
    },
  };
  return Object.freeze(store);
}
