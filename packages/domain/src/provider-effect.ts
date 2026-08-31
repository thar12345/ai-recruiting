/**
 * None of Provena's outreach providers documents an idempotency key. Instantly's
 * order, bulk lead add, and reply endpoints, and HeyReach's SendMessage — which
 * answers HTTP 200 with an empty body and no created-message ID — all share one
 * failure: the provider accepts the request, the response is lost, and the
 * caller cannot tell whether a real person was contacted. A blind retry
 * double-contacts them.
 *
 * This module is the Provena-side substitute. It gives every intended side
 * effect a deterministic name derived from durable identifiers, and a state
 * machine in which the lost-response case is its own state (`ambiguous`) that
 * only reconciliation can leave. There is no edge from `ambiguous` back to a
 * send.
 */

export type OutreachProvider = "heyreach" | "instantly" | "slack";

/**
 * `accepted` and `confirmed` are separate on purpose. `accepted` means the
 * provider answered success; `confirmed` means Provena holds an identified
 * provider resource for the effect. HeyReach's empty 200 can reach `accepted`
 * and never reach `confirmed`, and a canonical candidate transition is gated on
 * `confirmed`.
 */
export type ProviderEffectState =
  "accepted" | "ambiguous" | "confirmed" | "failed" | "pending";

const legalEffectTransitions = Object.freeze({
  accepted: Object.freeze(["ambiguous", "confirmed", "failed"] as const),
  ambiguous: Object.freeze(["confirmed", "failed", "pending"] as const),
  confirmed: Object.freeze([] as const),
  failed: Object.freeze([] as const),
  pending: Object.freeze(["accepted", "ambiguous", "failed"] as const),
} as const satisfies Record<
  ProviderEffectState,
  readonly ProviderEffectState[]
>);

export function isLegalProviderEffectTransition(
  from: ProviderEffectState,
  to: ProviderEffectState,
): boolean {
  const allowed: readonly ProviderEffectState[] = legalEffectTransitions[from];
  return allowed.includes(to);
}

/**
 * Whether a new provider call may be made for an effect in this state.
 *
 * `ambiguous` is false, and that is the whole point of the module. The single
 * `ambiguous -> pending` edge exists so a reconciliation that *proved the effect
 * absent* can reopen the effect; nothing else may take it, which is why
 * `reconcileProviderEffect` below is the only function that produces it.
 */
export function providerEffectPermitsCall(state: ProviderEffectState): boolean {
  return state === "pending";
}

export type ProviderEffectFingerprint = Readonly<{
  /**
   * The effect this intent causes. One outbox row may cause more than one
   * effect — a send and then a stop — so the row's UUID alone does not name it.
   */
  effectName: string;
  /**
   * The committed intent. It is the content identity as well: the outbox intent
   * columns are immutable by database trigger, so one UUID can never come to
   * describe a different request.
   */
  outboxEventId: string;
  provider: OutreachProvider;
}>;

export type FingerprintError = Readonly<{
  code:
    "provider_effect_name_invalid" | "provider_effect_outbox_event_id_invalid";
  kind: "validation";
}>;

export type ProviderEffectIdentity = Readonly<{
  /**
   * `app.idempotency_records.idempotency_key`. Unique with `scope`, so the same
   * intent can never produce two effects of the same name.
   */
  idempotencyKey: string;
  /**
   * An opaque, provider-embeddable token. An adapter writes it into a field the
   * provider echoes back — a lead custom variable, a campaign name suffix, a
   * message reference — so that after a lost response Provena can ask the
   * provider "does a resource carrying this tag exist?" without ever having sent
   * the provider an identifier of the person.
   */
  reconciliationTag: string;
  /**
   * `app.idempotency_records.request_hash`. It is the canonical identity string
   * rather than a digest: every input is already an opaque UUID or a controlled
   * enum, so hashing would add no confidentiality and would cost an operator the
   * ability to read which intent a stuck record belongs to.
   */
  requestFingerprint: string;
  /** `app.idempotency_records.scope`. */
  scope: string;
}>;

export type ProviderEffectIdentityResult =
  | Readonly<{ ok: true; value: ProviderEffectIdentity }>
  | Readonly<{ error: FingerprintError; ok: false }>;

const effectNamePattern = /^[a-z][a-z0-9_]{2,47}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const effectNameInvalid = Object.freeze({
  code: "provider_effect_name_invalid",
  kind: "validation",
} as const satisfies FingerprintError);

const outboxEventIdInvalid = Object.freeze({
  code: "provider_effect_outbox_event_id_invalid",
  kind: "validation",
} as const satisfies FingerprintError);

/**
 * Derive the durable names for one intended provider effect.
 *
 * The provider connection is deliberately *not* an input. Reconnecting an
 * account is the case where including it would be actively dangerous: the same
 * committed intent would produce a second key, and the send would run again
 * against a new mailbox after the first message had already reached the person.
 * Identity therefore describes the effect on the human, not the account it went
 * through. The connection is recorded on the effect row for reconciliation, and
 * reconciliation is scoped by it.
 */
export function deriveProviderEffectIdentity(
  fingerprint: ProviderEffectFingerprint,
): ProviderEffectIdentityResult {
  if (!effectNamePattern.test(fingerprint.effectName)) {
    return Object.freeze({ error: effectNameInvalid, ok: false });
  }
  if (!uuidPattern.test(fingerprint.outboxEventId)) {
    return Object.freeze({ error: outboxEventIdInvalid, ok: false });
  }

  const identity = `v1|${fingerprint.effectName}|${fingerprint.outboxEventId}`;

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      idempotencyKey: identity,
      reconciliationTag: `pvna1.${fingerprint.effectName.replaceAll(
        "_",
        "-",
      )}.${fingerprint.outboxEventId.replaceAll("-", "")}`,
      requestFingerprint: identity,
      scope: `provider_effect:${fingerprint.provider}`,
    }),
  });
}

/**
 * What an adapter must be able to answer about an effect whose outcome was
 * lost. Every V1 sending provider has to implement it, because none of them
 * offers idempotency.
 */
export type ProviderReconciliationOutcome =
  | Readonly<{
      /** The provider resource carrying the reconciliation tag. */
      externalId: string | null;
      observedAt: Date;
      state: "confirmed";
    }>
  | Readonly<{
      /**
       * The provider was queried over a window that covers the attempt and
       * holds no resource carrying the tag. This is the only outcome that
       * permits another call.
       */
      observedAt: Date;
      state: "absent";
    }>
  | Readonly<{
      /**
       * The provider cannot answer: it exposes no queryable resource for the
       * operation, or the retention window that would hold the answer has
       * expired. HeyReach's SendMessage is expected to land here.
       */
      reasonCode: string;
      state: "indeterminate";
    }>;

export type ProviderEffectReconciliation = Readonly<{
  externalId: string | null;
  nextState: ProviderEffectState;
  /**
   * False for `indeterminate`. An effect that could not be reconciled is an
   * operator problem; it is never a retry.
   */
  permitsCall: boolean;
}>;

/**
 * Turn a reconciliation observation into the effect's next state. Written as
 * one function so no caller can invent a fourth reading of "we do not know".
 */
export function reconcileProviderEffect(
  outcome: ProviderReconciliationOutcome,
): ProviderEffectReconciliation {
  switch (outcome.state) {
    case "confirmed":
      return Object.freeze({
        externalId: outcome.externalId,
        nextState: "confirmed",
        permitsCall: false,
      });
    case "absent":
      return Object.freeze({
        externalId: null,
        nextState: "pending",
        permitsCall: true,
      });
    case "indeterminate":
      return Object.freeze({
        externalId: null,
        nextState: "ambiguous",
        permitsCall: false,
      });
  }
}
