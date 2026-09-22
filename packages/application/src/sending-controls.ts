import {
  deriveSendingControlEffect,
  parseSendingControlFence,
  parseSendingControlIntent,
  sameSendingControlFence,
  sameSendingControlIntent,
  sendingPolicyDayAt,
  type ProviderReconciliationOutcome,
  type SendingControlFence,
  type SendingControlIntent,
  type SendingControlResolution,
  type SendingDayControlCheck,
  type SendingWindow,
} from "@provena/domain";

import type {
  ProviderCallContext,
  ProviderCallOutcome,
} from "./outreach-ports.ts";
import {
  admitSendingReleaseEffect,
  requiresSendingReleaseEffectAdmission,
  type SendingReleaseEffectAdmissionFailure,
  type SendingReleaseEffectAdmissionPort,
} from "./sending-release-effect-admission.ts";

export type SendingControlRefusal =
  | "in_flight"
  | "stale"
  | "fingerprint_conflict"
  | "predecessor_unresolved"
  | "missing"
  | "held"
  | "review_required"
  | "lifecycle_unavailable"
  | "day_authorization_required"
  | SendingReleaseEffectAdmissionFailure;
const refusals: readonly SendingControlRefusal[] = [
  "in_flight",
  "stale",
  "fingerprint_conflict",
  "predecessor_unresolved",
  "missing",
  "held",
  "review_required",
  "lifecycle_unavailable",
  "day_authorization_required",
  "release_authority_authorization_missing",
  "release_authority_authorization_expired",
  "release_authority_authorization_revoked",
  "release_authority_capability_evidence_expired",
  "release_authority_provider_connection_unavailable",
  "release_authority_provider_binding_mismatch",
  "release_authority_control_unavailable",
  "release_authority_stale_control",
  "release_authority_conflict",
  "release_authority_unavailable",
];

export type SendingControlObservation = Readonly<{
  resolution: SendingControlResolution;
  externalId: string | null;
  /** Fixed vocabulary only; no provider error text survives a sensitive step. */
  reason:
    | "readback"
    | "definite_rejection"
    | "provider_unknown"
    | "readback_unknown"
    | "readback_mismatch"
    | "not_dispatched";
}>;
export type SendingControlReceipt = Readonly<{
  intent: SendingControlIntent;
  fence: SendingControlFence;
  observation: SendingControlObservation;
  /** M9 checks current generation/lifecycle again atomically with settlement. */
  projection: "current" | "evidence_only";
}>;
export type SendingControlClaim =
  | Readonly<{
      outcome: "claimed";
      intent: SendingControlIntent;
      fence: SendingControlFence;
      mode: "perform" | "reconcile";
    }>
  | Readonly<{ outcome: "completed"; receipt: SendingControlReceipt }>
  | Readonly<{ outcome: "blocked"; reason: SendingControlRefusal }>;

export type SendingControlReadiness =
  | Readonly<{ outcome: "blocked"; reason: SendingControlRefusal }>
  | Readonly<{
      outcome: "ready";
      intent: SendingControlIntent;
      fence: SendingControlFence;
      checkedAt: number;
      validUntil: number;
      /** These are locked current values, not echoes of the requested ordinal. */
      headOrdinal: number;
      desiredGeneration: number;
      predecessorUnresolved: boolean;
      /** Produced by the existing checkSendingDayControl against this exact
       * mailbox, campaign, generation and fresh protected operands. Lead add/
       * resume must also enforce their own holds in this protected recheck. */
      dayControl: SendingDayControlCheck | null;
      /** configure_day needs today's bounded window even before it opens. */
      configurationWindow: SendingWindow | null;
    }>;

/** Preparation for M9 protected commands, not a database implementation.
 * Claim jointly acquires the ordered resource owner and compatible effect fence,
 * validates immutable full-input hash/scope, and marks any possible dispatch
 * durably before returning. Expired/ambiguous claims return reconcile only.
 * Recheck reloads the same owner and safety operands immediately before HTTP.
 * Settle compares BOTH fences and atomically writes effect, queue and business
 * evidence. It must not delegate separate completion to executeProviderEffect.
 * A stale success retains evidence for reconciliation without projecting live.
 * An accepted external ID survives ambiguous readback as evidence, not proof of
 * association or permission to mutate. The owner must reuse it for reconciliation.
 * No method deletes evidence. Existing provisioning/Enrichment ports are untouched. */
export interface SendingControlStore extends SendingReleaseEffectAdmissionPort {
  claim(
    input: Readonly<{ intent: SendingControlIntent; correlationId: string }>,
  ): Promise<SendingControlClaim>;
  recheck(
    input: Readonly<{
      intent: SendingControlIntent;
      fence: SendingControlFence;
      correlationId: string;
    }>,
  ): Promise<SendingControlReadiness>;
  settle(
    input: Readonly<{
      intent: SendingControlIntent;
      fence: SendingControlFence;
      observation: SendingControlObservation;
      correlationId: string;
    }>,
  ): Promise<
    | Readonly<{ outcome: "settled"; receipt: SendingControlReceipt }>
    | Readonly<{ outcome: "stale" }>
  >;
  /** Unknown/unavailable/actor refusal cannot disprove an earlier commit. A
   * receipt is returned only for this exact intent AND settlement fence. */
  readSettlement(
    input: Readonly<{
      intent: SendingControlIntent;
      fence: SendingControlFence;
      correlationId: string;
    }>,
  ): Promise<
    | Readonly<{ outcome: "settled"; receipt: SendingControlReceipt }>
    | Readonly<{ outcome: "unavailable" }>
  >;
}

/** A future sensitive worker reloads and validates the immutable subject payload
 * before binding these functions to the existing SendingCampaignPort. No payload
 * or SQL handle crosses this contract. Reconcile must use supported readback:
 * unsupported/partial/two-match evidence is indeterminate, never absent. */
export type SendingControlEffect = Readonly<{
  intent: SendingControlIntent;
  perform(
    context: ProviderCallContext,
  ): Promise<
    | ProviderCallOutcome
    | Readonly<{ outcome: "not_dispatched"; reasonCode: string }>
  >;
  reconcile(
    context: ProviderCallContext,
    acceptedExternalId: string | null,
    /** One-use gate for recovered create or scoped configure-day repair. The
     * effect must first prove its exact inactive target and safe repair scope.
     * Null refuses repair without disproving the original possible dispatch. */
    authorizeInactiveCampaignRepair?: () => Promise<number | null>,
  ): Promise<ProviderReconciliationOutcome>;
}>;

export type ExecuteSendingControlResult =
  | Readonly<{
      outcome: "settled";
      requestId: string;
      resolution: SendingControlResolution;
      /** Historical settlement disposition, never a fresh activation permit. */
      projection: "current" | "evidence_only";
      replayed: boolean;
    }>
  | Readonly<{ outcome: "blocked"; reason: SendingControlRefusal }>
  | Readonly<{ outcome: "unavailable" }>
  | Readonly<{
      outcome: "settlement_unknown";
      requestId: string;
      /** Exact receipt-read continuation; this cannot authorize a mutation. */
      settlementFence: SendingControlFence;
    }>;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  );
}
function instant(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function refusal(value: unknown): SendingControlRefusal | null {
  return refusals.find((item) => item === value) ?? null;
}
const unavailable = (): ExecuteSendingControlResult => ({
  outcome: "unavailable",
});
const unknown = (
  intent: SendingControlIntent,
  fence: SendingControlFence,
): ExecuteSendingControlResult => ({
  outcome: "settlement_unknown",
  requestId: intent.requestId,
  settlementFence: fence,
});

function observation(
  resolution: SendingControlResolution,
  reason: SendingControlObservation["reason"],
  externalId: string | null = null,
): SendingControlObservation {
  return Object.freeze({ resolution, reason, externalId });
}
function parseObservation(input: unknown): SendingControlObservation | null {
  const item = record(input);
  if (item === null || !exact(item, ["resolution", "reason", "externalId"]))
    return null;
  if (
    item.resolution === "confirmed" &&
    item.reason === "readback" &&
    uuid(item.externalId)
  )
    return observation(item.resolution, item.reason, item.externalId);
  if (
    item.resolution === "ambiguous" &&
    (item.reason === "readback_unknown" ||
      item.reason === "readback_mismatch") &&
    (item.externalId === null || uuid(item.externalId))
  )
    return observation(item.resolution, item.reason, item.externalId);
  if (item.externalId !== null) return null;
  if (item.resolution === "absent" && item.reason === "readback")
    return observation(item.resolution, item.reason);
  if (
    (item.resolution === "rejected_retryable" ||
      item.resolution === "rejected_permanently") &&
    item.reason === "definite_rejection"
  )
    return observation(item.resolution, item.reason);
  if (item.resolution === "not_dispatched" && item.reason === "not_dispatched")
    return observation(item.resolution, item.reason);
  if (item.resolution === "ambiguous" && item.reason === "provider_unknown")
    return observation(item.resolution, item.reason);
  return null;
}

export function parseSendingControlReceipt(
  input: unknown,
): SendingControlReceipt | null {
  const item = record(input);
  if (
    item === null ||
    !exact(item, ["intent", "fence", "observation", "projection"])
  )
    return null;
  const intent = parseSendingControlIntent(item.intent),
    fence = parseSendingControlFence(item.fence),
    observed = parseObservation(item.observation);
  if (
    intent === null ||
    fence === null ||
    observed === null ||
    (item.projection !== "current" && item.projection !== "evidence_only") ||
    (item.projection === "current" && observed.resolution !== "confirmed")
  )
    return null;
  return Object.freeze({
    intent,
    fence,
    observation: observed,
    projection: item.projection,
  });
}

function matches(
  receipt: SendingControlReceipt,
  intent: SendingControlIntent,
  fence?: SendingControlFence,
) {
  return (
    sameSendingControlIntent(receipt.intent, intent) &&
    (fence === undefined || sameSendingControlFence(receipt.fence, fence))
  );
}
function result(
  receipt: SendingControlReceipt,
  replayed: boolean,
): ExecuteSendingControlResult {
  return {
    outcome: "settled",
    requestId: receipt.intent.requestId,
    resolution: receipt.observation.resolution,
    projection: receipt.projection,
    replayed,
  };
}
function parseWindow(input: unknown): SendingWindow | null {
  const item = record(input);
  if (
    item === null ||
    !exact(item, ["policyDay", "timeZone", "opensAt", "closesAt"]) ||
    typeof item.policyDay !== "string" ||
    typeof item.timeZone !== "string" ||
    !instant(item.opensAt) ||
    !instant(item.closesAt) ||
    item.closesAt <= item.opensAt
  )
    return null;
  const openDay = sendingPolicyDayAt(new Date(item.opensAt), item.timeZone),
    closeDay = sendingPolicyDayAt(new Date(item.closesAt - 1), item.timeZone);
  if (
    openDay.status !== "available" ||
    closeDay.status !== "available" ||
    openDay.value !== item.policyDay ||
    closeDay.value !== item.policyDay
  )
    return null;
  return {
    policyDay: item.policyDay,
    timeZone: item.timeZone,
    opensAt: item.opensAt,
    closesAt: item.closesAt,
  };
}

function readinessDeadline(
  input: unknown,
  intent: SendingControlIntent,
  fence: SendingControlFence,
  now: number,
): number | SendingControlRefusal | null {
  const item = record(input);
  if (item === null) return null;
  if (item.outcome === "blocked" && exact(item, ["outcome", "reason"]))
    return refusal(item.reason);
  if (
    item.outcome !== "ready" ||
    !exact(item, [
      "outcome",
      "intent",
      "fence",
      "checkedAt",
      "validUntil",
      "headOrdinal",
      "desiredGeneration",
      "predecessorUnresolved",
      "dayControl",
      "configurationWindow",
    ])
  )
    return null;
  const currentIntent = parseSendingControlIntent(item.intent),
    currentFence = parseSendingControlFence(item.fence);
  if (
    currentIntent === null ||
    currentFence === null ||
    !instant(item.checkedAt) ||
    !instant(item.validUntil) ||
    typeof item.predecessorUnresolved !== "boolean"
  )
    return null;
  if (
    !sameSendingControlIntent(intent, currentIntent) ||
    !sameSendingControlFence(fence, currentFence) ||
    item.headOrdinal !== intent.controlOrdinal ||
    item.desiredGeneration !== intent.desiredGeneration ||
    item.checkedAt > now ||
    item.checkedAt < fence.acquiredAt ||
    now < fence.acquiredAt ||
    now >= fence.expiresAt ||
    now >= item.validUntil
  )
    return "stale";
  if (item.predecessorUnresolved) return "predecessor_unresolved";
  let deadline = Math.min(now + 30_000, item.validUntil, fence.expiresAt);
  if (
    intent.operation === "activate" ||
    intent.operation === "leads_add" ||
    intent.operation === "lead_resume"
  ) {
    const day = record(item.dayControl);
    if (
      day === null ||
      !exact(day, ["status", "window", "totalAllowance"]) ||
      day.status !== "eligible" ||
      !instant(day.totalAllowance)
    )
      return "day_authorization_required";
    const window = parseWindow(day.window);
    if (window === null || now < window.opensAt || now >= window.closesAt)
      return "day_authorization_required";
    deadline = Math.min(deadline, window.closesAt);
  }
  if (intent.operation === "configure_day") {
    const window = parseWindow(item.configurationWindow);
    if (window === null) return "day_authorization_required";
    const day = sendingPolicyDayAt(new Date(now), window.timeZone);
    if (
      day.status !== "available" ||
      day.value !== window.policyDay ||
      now >= window.closesAt
    )
      return "day_authorization_required";
    deadline = Math.min(deadline, window.closesAt);
  }
  return deadline > now ? deadline : "stale";
}

async function recoverSettlement(
  store: SendingControlStore,
  intent: SendingControlIntent,
  fence: SendingControlFence,
  correlationId: string,
  expectedObservation?: SendingControlObservation,
): Promise<ExecuteSendingControlResult> {
  try {
    const raw = record(
      await store.readSettlement({ intent, fence, correlationId }),
    );
    const receipt =
      raw?.outcome === "settled" && exact(raw, ["outcome", "receipt"])
        ? parseSendingControlReceipt(raw.receipt)
        : null;
    return receipt !== null &&
      matches(receipt, intent, fence) &&
      (expectedObservation === undefined ||
        JSON.stringify(receipt.observation) ===
          JSON.stringify(expectedObservation))
      ? result(receipt, true)
      : unknown(intent, fence);
  } catch {
    return unknown(intent, fence);
  }
}

async function settle(
  store: SendingControlStore,
  intent: SendingControlIntent,
  fence: SendingControlFence,
  observed: SendingControlObservation,
  correlationId: string,
): Promise<ExecuteSendingControlResult> {
  try {
    const raw = record(
      await store.settle({
        intent,
        fence,
        observation: observed,
        correlationId,
      }),
    );
    const receipt =
      raw?.outcome === "settled" && exact(raw, ["outcome", "receipt"])
        ? parseSendingControlReceipt(raw.receipt)
        : null;
    if (
      receipt !== null &&
      matches(receipt, intent, fence) &&
      JSON.stringify(receipt.observation) === JSON.stringify(observed)
    )
      return result(receipt, false);
  } catch {
    /* The commit may exist. Do not issue another settlement or call. */
  }
  return recoverSettlement(store, intent, fence, correlationId, observed);
}

/** One bounded sensitive operation. No generic store, network adapter or runtime
 * is composed here. Reconciliation cannot repeat the original mutation, even
 * after absence. Only create recovery may request a separately rechecked,
 * bounded repair of an identified inactive draft's safety switches.
 * A lost local settlement response performs one exact read, never a second write.
 * The worker must persist/pass a prior unknown fence on its retry so mutable
 * preflight refusals cannot erase an earlier successful commit. */
export async function executeSendingControl(
  ports: Readonly<{
    store: SendingControlStore;
    effect: SendingControlEffect;
  }>,
  rawInput: unknown,
  clock: Readonly<{ now(): Date }>,
): Promise<ExecuteSendingControlResult> {
  const input = record(rawInput);
  if (
    input === null ||
    !exact(input, ["intent", "correlationId", "priorUnknownSettlement"])
  )
    return unavailable();
  const intent = parseSendingControlIntent(input.intent);
  if (intent === null || !uuid(input.correlationId)) return unavailable();
  if (input.priorUnknownSettlement !== null) {
    const fence = parseSendingControlFence(input.priorUnknownSettlement);
    return fence === null
      ? unavailable()
      : recoverSettlement(ports.store, intent, fence, input.correlationId);
  }
  const bound = parseSendingControlIntent(ports.effect.intent);
  if (bound === null || !sameSendingControlIntent(intent, bound))
    return unavailable();
  const identity = deriveSendingControlEffect(intent);
  if (identity === null) return unavailable();
  let claim: Record<string, unknown> | null;
  try {
    claim = record(
      await ports.store.claim({ intent, correlationId: input.correlationId }),
    );
  } catch {
    return unavailable();
  }
  if (claim?.outcome === "blocked" && exact(claim, ["outcome", "reason"])) {
    const reason = refusal(claim.reason);
    return reason === null ? unavailable() : { outcome: "blocked", reason };
  }
  if (claim?.outcome === "completed" && exact(claim, ["outcome", "receipt"])) {
    const receipt = parseSendingControlReceipt(claim.receipt);
    return receipt !== null && matches(receipt, intent)
      ? result(receipt, true)
      : unavailable();
  }
  if (
    claim?.outcome !== "claimed" ||
    !exact(claim, ["outcome", "intent", "fence", "mode"]) ||
    (claim.mode !== "perform" && claim.mode !== "reconcile")
  )
    return unavailable();
  const claimedIntent = parseSendingControlIntent(claim.intent),
    fence = parseSendingControlFence(claim.fence);
  if (
    claimedIntent === null ||
    fence === null ||
    !sameSendingControlIntent(claimedIntent, intent)
  )
    return unavailable();
  let observed: SendingControlObservation;
  let now = clock.now().valueOf();
  if (!Number.isFinite(now) || now < fence.acquiredAt || now >= fence.expiresAt)
    return { outcome: "blocked", reason: "stale" };
  let deadline = Math.min(now + 30_000, fence.expiresAt);
  if (claim.mode === "perform") {
    let ready: unknown;
    try {
      ready = await ports.store.recheck({
        intent,
        fence,
        correlationId: input.correlationId,
      });
    } catch {
      return unavailable();
    }
    now = clock.now().valueOf();
    const checked = readinessDeadline(ready, intent, fence, now);
    if (typeof checked !== "number") {
      // This holder knows it has not invoked perform. Persist that exact-fence
      // evidence rather than leaving a normal hold/window wait as possible spend.
      const saved = await settle(
        ports.store,
        intent,
        fence,
        observation("not_dispatched", "not_dispatched"),
        input.correlationId,
      );
      if (saved.outcome !== "settled") return saved;
      return checked === null
        ? unavailable()
        : { outcome: "blocked", reason: checked };
    }
    deadline = checked;
    if (
      requiresSendingReleaseEffectAdmission(
        intent.operation,
        ports.store.admissionPolicy,
      )
    ) {
      const admission = await admitSendingReleaseEffect(ports.store, {
        operation: intent.operation,
        providerConnectionId: intent.providerConnectionId,
        controlRequestId: intent.requestId,
        effectSubjectId: intent.subject.id,
        effectKey: identity.idempotencyKey,
        ownerToken: fence.ownerToken,
        ownerGeneration: fence.ownerGeneration,
        effectToken: fence.effectToken,
        effectGeneration: fence.effectGeneration,
        correlationId: input.correlationId,
      });
      if (admission.outcome === "refused") {
        const saved = await settle(
          ports.store,
          intent,
          fence,
          observation("not_dispatched", "not_dispatched"),
          input.correlationId,
        );
        return saved.outcome === "settled"
          ? { outcome: "blocked", reason: admission.reason }
          : saved;
      }
      if (admission.validUntil !== undefined) {
        deadline = Math.min(deadline, admission.validUntil);
        const afterAdmission = clock.now().valueOf();
        if (
          !Number.isFinite(afterAdmission) ||
          afterAdmission < now ||
          afterAdmission >= deadline
        ) {
          const saved = await settle(
            ports.store,
            intent,
            fence,
            observation("not_dispatched", "not_dispatched"),
            input.correlationId,
          );
          return saved.outcome === "settled"
            ? {
                outcome: "blocked",
                reason: "release_authority_authorization_expired",
              }
            : saved;
        }
      }
    }
  }
  const context: ProviderCallContext = {
    correlationId: input.correlationId,
    deadline: new Date(deadline),
    idempotencyKey: identity.idempotencyKey,
    reconciliationTag: identity.reconciliationTag,
    providerConnectionId: intent.providerConnectionId,
  };
  let repairRequested = false;
  const repairCorrelationId = input.correlationId;
  const authorizeInactiveCampaignRepair =
    claim.mode === "reconcile" &&
    (intent.operation === "create" ||
      (intent.operation === "configure_day" &&
        ports.store.admissionPolicy === "scoped_acceptance_v1"))
      ? async (): Promise<number | null> => {
          if (repairRequested) return null;
          repairRequested = true;
          const before = clock.now().valueOf();
          if (!Number.isFinite(before) || before < now || before >= deadline)
            return null;
          try {
            const ready = await ports.store.recheck({
              intent,
              fence,
              correlationId: repairCorrelationId,
            });
            const checkedAt = clock.now().valueOf();
            if (!Number.isFinite(checkedAt) || checkedAt < before) return null;
            const checked = readinessDeadline(ready, intent, fence, checkedAt);
            if (typeof checked !== "number") return null;
            let repairDeadline = Math.min(deadline, checked);
            if (checkedAt >= repairDeadline) return null;
            if (
              requiresSendingReleaseEffectAdmission(
                intent.operation,
                ports.store.admissionPolicy,
              )
            ) {
              const admission = await admitSendingReleaseEffect(ports.store, {
                operation: intent.operation,
                providerConnectionId: intent.providerConnectionId,
                controlRequestId: intent.requestId,
                effectSubjectId: intent.subject.id,
                effectKey: identity.idempotencyKey,
                ownerToken: fence.ownerToken,
                ownerGeneration: fence.ownerGeneration,
                effectToken: fence.effectToken,
                effectGeneration: fence.effectGeneration,
                correlationId: repairCorrelationId,
              });
              if (admission.outcome === "refused") return null;
              if (admission.validUntil !== undefined)
                repairDeadline = Math.min(repairDeadline, admission.validUntil);
            }
            const after = clock.now().valueOf();
            if (
              !Number.isFinite(after) ||
              after < checkedAt ||
              after >= repairDeadline
            )
              return null;
            deadline = repairDeadline;
            return repairDeadline;
          } catch {
            // Never settle not_dispatched here: the original effect remains
            // an outstanding liability regardless of this repair's refusal.
            return null;
          }
        }
      : undefined;
  let acceptedId: string | null = null;
  let accepted = false;
  let needsReadback = true;
  observed = observation("ambiguous", "provider_unknown");
  if (claim.mode === "perform") {
    try {
      const raw = record(await ports.effect.perform(context));
      if (
        raw?.outcome === "accepted" &&
        exact(raw, ["outcome", "externalId"]) &&
        (raw.externalId === null || uuid(raw.externalId))
      ) {
        acceptedId = raw.externalId;
        accepted = true;
      } else if (
        raw?.outcome === "not_dispatched" &&
        exact(raw, ["outcome", "reasonCode"]) &&
        typeof raw.reasonCode === "string" &&
        raw.reasonCode.length > 0
      ) {
        observed = observation("not_dispatched", "not_dispatched");
        needsReadback = false;
      } else if (
        raw?.outcome === "rejected" &&
        exact(raw, ["outcome", "errorCode", "kind", "retryable"]) &&
        typeof raw.errorCode === "string" &&
        typeof raw.kind === "string" &&
        [
          "conflict",
          "invalid_request",
          "permanent",
          "rate_limited",
          "transient",
          "unauthorized",
          "unknown",
        ].includes(raw.kind) &&
        typeof raw.retryable === "boolean"
      ) {
        observed = observation(
          raw.retryable ? "rejected_retryable" : "rejected_permanently",
          "definite_rejection",
        );
        needsReadback = false;
      }
    } catch {
      /* A thrown call is possible dispatch, not definite rejection. */
    }
  }
  if (needsReadback) {
    // A late mutation remains a liability; do not initiate an expired read.
    const readAt = clock.now().valueOf();
    if (!Number.isFinite(readAt) || readAt >= deadline || readAt < now)
      observed = observation("ambiguous", "readback_unknown", acceptedId);
    else
      try {
        const raw = record(
          await ports.effect.reconcile(
            context,
            acceptedId,
            authorizeInactiveCampaignRepair,
          ),
        );
        if (
          raw?.state === "confirmed" &&
          exact(raw, ["state", "externalId", "observedAt"]) &&
          uuid(raw.externalId) &&
          raw.observedAt instanceof Date &&
          Number.isFinite(raw.observedAt.valueOf()) &&
          raw.observedAt.valueOf() >= readAt &&
          raw.observedAt.valueOf() <= clock.now().valueOf()
        ) {
          observed =
            acceptedId !== null && acceptedId !== raw.externalId
              ? observation("ambiguous", "readback_mismatch", acceptedId)
              : observation("confirmed", "readback", raw.externalId);
        } else if (
          raw?.state === "absent" &&
          exact(raw, ["state", "observedAt"]) &&
          raw.observedAt instanceof Date &&
          Number.isFinite(raw.observedAt.valueOf()) &&
          raw.observedAt.valueOf() >= readAt &&
          raw.observedAt.valueOf() <= clock.now().valueOf()
        ) {
          // A success response followed by absent readback contradicts itself.
          observed = accepted
            ? observation("ambiguous", "readback_mismatch", acceptedId)
            : observation("absent", "readback");
        } else
          observed = observation("ambiguous", "readback_unknown", acceptedId);
      } catch {
        observed = observation("ambiguous", "readback_unknown", acceptedId);
      }
  }
  return settle(ports.store, intent, fence, observed, input.correlationId);
}
