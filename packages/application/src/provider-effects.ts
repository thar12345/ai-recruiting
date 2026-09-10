import {
  deriveProviderEffectIdentity,
  reconcileProviderEffect,
  type ProviderEffectFingerprint,
  type ProviderEffectIdentity,
  type ProviderEffectState,
  type ProviderReconciliationOutcome,
} from "@provena/domain";

import type {
  OperatorAlertPort,
  OperatorAlertSubjectType,
} from "./operator-alerts.ts";
import type {
  ProviderCallOutcome,
  ProviderErrorKind,
} from "./outreach-ports.ts";

/**
 * The durable side-effect sequence: claim the effect, call the provider outside
 * every transaction, and reconcile before anything is ever attempted twice.
 *
 * The whole module exists for one case. A provider accepts the request, the
 * response is lost, and the process dies. Nothing in the transport can tell the
 * next attempt whether a real person was emailed or messaged. The idempotency
 * claim makes that attempt visible, and reconciliation — not a retry — is what
 * resolves it.
 */

export type ProviderIdempotencyClaim =
  | Readonly<{ outcome: "claimed" }>
  | Readonly<{
      /** Another execution holds a live claim. No second call is made. */
      outcome: "in_flight";
    }>
  | Readonly<{
      /**
       * A previous holder's lease lapsed without finishing. The adapter has
       * already taken over the lease; its call may have reached the provider,
       * so the caller must reconcile before performing anything.
       */
      outcome: "expired_claim";
    }>
  | Readonly<{ externalId: string | null; outcome: "completed" }>
  | Readonly<{ errorCode: string; outcome: "failed_permanently" }>
  | Readonly<{
      /**
       * The stored request fingerprint differs from this one. Under the outbox
       * model the intent columns are immutable, so this cannot happen by design
       * and is treated as corruption: fail closed, never call.
       */
      outcome: "fingerprint_conflict";
    }>;

export interface ProviderIdempotencyPort {
  readonly claim: (
    request: Readonly<{
      idempotencyKey: string;
      leaseSeconds: number;
      now: Date;
      requestFingerprint: string;
      scope: string;
    }>,
  ) => Promise<ProviderIdempotencyClaim>;
  readonly complete: (
    request: Readonly<{
      externalId: string | null;
      idempotencyKey: string;
      now: Date;
      resourceType: string;
      scope: string;
    }>,
  ) => Promise<void>;
  readonly fail: (
    request: Readonly<{
      errorCode: string;
      idempotencyKey: string;
      now: Date;
      scope: string;
    }>,
  ) => Promise<void>;
  /**
   * Record that the held claim's outcome could not be reconciled. The claim
   * stays held — nothing may call the provider behind the operator's back —
   * but the store now says *why* it is stuck, so an operator can list ambiguous
   * effects with one query instead of inferring them from a lapsed lease. A
   * later takeover of the claim (`expired_claim`) clears the mark before it
   * reconciles again.
   */
  readonly markAmbiguous: (
    request: Readonly<{
      idempotencyKey: string;
      now: Date;
      reasonCode: string;
      scope: string;
    }>,
  ) => Promise<void>;
  /**
   * Drop a claim whose call provably caused no side effect. Legal only after a
   * definite provider rejection or a reconciliation that proved the effect
   * absent; releasing after an ambiguous outcome would reopen the double-contact
   * this module prevents.
   */
  readonly release: (
    request: Readonly<{ idempotencyKey: string; scope: string }>,
  ) => Promise<void>;
}

export type ProviderEffectAttempt = Readonly<{
  fingerprint: ProviderEffectFingerprint;
  /**
   * Optional immutable, non-secret UUID binding for effect inputs that are not
   * the business subject. It changes only the stored request fingerprint; the
   * idempotency key and reconciliation subject remain the business UUID.
   */
  requestFingerprintToken?: string;
  /** The provider resource kind recorded against a completed effect. */
  resourceType: string;
  /** Performs the provider call. Never invoked inside a database transaction. */
  perform: (identity: ProviderEffectIdentity) => Promise<ProviderCallOutcome>;
  /** Asks the provider whether a resource carrying the tag already exists. */
  reconcile: (
    identity: ProviderEffectIdentity,
  ) => Promise<ProviderReconciliationOutcome>;
}>;

export type ExecuteProviderEffectResult =
  | Readonly<{
      externalId: string | null;
      outcome: "accepted" | "confirmed";
      /** True when no provider call was made because the effect already existed. */
      replayed: boolean;
      state: ProviderEffectState;
    }>
  | Readonly<{ outcome: "in_flight"; state: "pending" }>
  | Readonly<{
      /** Reconciliation proved the effect absent. A further attempt is safe. */
      outcome: "reconciled_absent";
      state: "pending";
    }>
  | Readonly<{
      /** Unresolvable. An operator decides; the machine does not try again. */
      outcome: "ambiguous";
      reasonCode: string;
      state: "ambiguous";
    }>
  | Readonly<{
      errorCode: string;
      kind: ProviderErrorKind;
      outcome: "failed";
      retryable: boolean;
      state: "failed" | "pending";
    }>
  | Readonly<{
      outcome: "blocked";
      reason: "fingerprint_conflict" | "invalid_fingerprint";
      state: "pending";
    }>;

export type ExecuteProviderEffectOptions = Readonly<{
  /**
   * How long the claim is held. It bounds how quickly a crashed attempt is
   * retried, and every takeover after it reconciles first, so a longer lease
   * costs latency and never safety.
   */
  leaseSeconds: number;
  now: Date;
}>;

function completedResult(
  externalId: string | null,
  replayed: boolean,
): ExecuteProviderEffectResult {
  return Object.freeze({
    externalId,
    outcome: externalId === null ? "accepted" : "confirmed",
    replayed,
    state: externalId === null ? "accepted" : "confirmed",
  });
}

async function settleReconciliation(
  idempotency: ProviderIdempotencyPort,
  attempt: ProviderEffectAttempt,
  identity: ProviderEffectIdentity,
  options: ExecuteProviderEffectOptions,
): Promise<ExecuteProviderEffectResult | null> {
  const observation = await attempt.reconcile(identity);
  const reconciled = reconcileProviderEffect(observation);

  if (reconciled.nextState === "confirmed") {
    await idempotency.complete({
      externalId: reconciled.externalId,
      idempotencyKey: identity.idempotencyKey,
      now: options.now,
      resourceType: attempt.resourceType,
      scope: identity.scope,
    });
    return completedResult(reconciled.externalId, true);
  }

  if (reconciled.nextState === "ambiguous") {
    const reasonCode =
      observation.state === "indeterminate"
        ? observation.reasonCode
        : "provider_reconciliation_indeterminate";
    await idempotency.markAmbiguous({
      idempotencyKey: identity.idempotencyKey,
      now: options.now,
      reasonCode,
      scope: identity.scope,
    });
    return Object.freeze({
      outcome: "ambiguous",
      reasonCode,
      state: "ambiguous",
    });
  }

  return null;
}

/**
 * Execute one intended provider effect at most once.
 *
 * The provider call happens between two separate port calls and is never handed
 * a transaction, which is the mechanical form of "a provider network call never
 * runs inside a database transaction".
 */
export async function executeProviderEffect(
  ports: Readonly<{ idempotency: ProviderIdempotencyPort }>,
  attempt: ProviderEffectAttempt,
  options: ExecuteProviderEffectOptions,
): Promise<ExecuteProviderEffectResult> {
  const derived = deriveProviderEffectIdentity(attempt.fingerprint);
  if (!derived.ok) {
    return Object.freeze({
      outcome: "blocked",
      reason: "invalid_fingerprint",
      state: "pending",
    });
  }
  const identity = derived.value;
  if (
    attempt.requestFingerprintToken !== undefined &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      attempt.requestFingerprintToken,
    )
  ) {
    return Object.freeze({
      outcome: "blocked",
      reason: "invalid_fingerprint",
      state: "pending",
    });
  }
  const requestFingerprint =
    attempt.requestFingerprintToken === undefined
      ? identity.requestFingerprint
      : `${identity.requestFingerprint}|${attempt.requestFingerprintToken}`;

  const claim = await ports.idempotency.claim({
    idempotencyKey: identity.idempotencyKey,
    leaseSeconds: options.leaseSeconds,
    now: options.now,
    requestFingerprint,
    scope: identity.scope,
  });

  switch (claim.outcome) {
    case "completed":
      return completedResult(claim.externalId, true);
    case "in_flight":
      return Object.freeze({ outcome: "in_flight", state: "pending" });
    case "failed_permanently":
      return Object.freeze({
        errorCode: claim.errorCode,
        kind: "permanent",
        outcome: "failed",
        retryable: false,
        state: "failed",
      });
    case "fingerprint_conflict":
      return Object.freeze({
        outcome: "blocked",
        reason: "fingerprint_conflict",
        state: "pending",
      });
    case "expired_claim": {
      const settled = await settleReconciliation(
        ports.idempotency,
        attempt,
        identity,
        options,
      );
      if (settled !== null) {
        return settled;
      }
      break;
    }
    case "claimed":
      break;
  }

  const call = await attempt.perform(identity);

  switch (call.outcome) {
    case "accepted":
      await ports.idempotency.complete({
        externalId: call.externalId,
        idempotencyKey: identity.idempotencyKey,
        now: options.now,
        resourceType: attempt.resourceType,
        scope: identity.scope,
      });
      return completedResult(call.externalId, false);

    case "rejected":
      if (call.retryable) {
        await ports.idempotency.release({
          idempotencyKey: identity.idempotencyKey,
          scope: identity.scope,
        });
        return Object.freeze({
          errorCode: call.errorCode,
          kind: call.kind,
          outcome: "failed",
          retryable: true,
          state: "pending",
        });
      }
      await ports.idempotency.fail({
        errorCode: call.errorCode,
        idempotencyKey: identity.idempotencyKey,
        now: options.now,
        scope: identity.scope,
      });
      return Object.freeze({
        errorCode: call.errorCode,
        kind: call.kind,
        outcome: "failed",
        retryable: false,
        state: "failed",
      });

    case "ambiguous": {
      const settled = await settleReconciliation(
        ports.idempotency,
        attempt,
        identity,
        options,
      );
      if (settled !== null) {
        return settled;
      }
      await ports.idempotency.release({
        idempotencyKey: identity.idempotencyKey,
        scope: identity.scope,
      });
      return Object.freeze({ outcome: "reconciled_absent", state: "pending" });
    }
  }
}

export type ProviderEffectFollowUp =
  "alert_operator" | "done" | "retry_through_outbox";

/**
 * What the caller does next. Written as one function so that "we do not know
 * what happened" can only ever mean "stop and tell a human" — there is no path
 * from `ambiguous` to a retry.
 */
export function providerEffectFollowUp(
  result: ExecuteProviderEffectResult,
): ProviderEffectFollowUp {
  switch (result.outcome) {
    case "accepted":
    case "confirmed":
      return "done";
    case "in_flight":
    case "reconciled_absent":
      return "retry_through_outbox";
    case "failed":
      return result.retryable ? "retry_through_outbox" : "alert_operator";
    case "ambiguous":
    case "blocked":
      return "alert_operator";
  }
}

export type RaiseProviderEffectAlertCommand = Readonly<{
  effectName: string;
  reasonCode: string;
  /** `ProviderEffectFingerprint.subjectId` of the stuck effect. */
  subjectId: string;
  /** What the subject names; an outbox event unless the caller says otherwise. */
  subjectType?: OperatorAlertSubjectType;
}>;

/**
 * Record the operator task an unresolvable effect requires. The dedupe key is
 * the effect's own identity, so a repeated sweep over the same stuck effect
 * cannot bury the queue.
 */
export async function raiseProviderEffectAlert(
  ports: Readonly<{ alerts: OperatorAlertPort }>,
  command: RaiseProviderEffectAlertCommand,
): Promise<void> {
  await ports.alerts.raise({
    dedupeKey: `provider_effect:${command.effectName}:${command.subjectId}`,
    reasonCode: command.reasonCode,
    subjectId: command.subjectId,
    subjectType: command.subjectType ?? "outbox_event",
    type: "provider_failure",
  });
}
