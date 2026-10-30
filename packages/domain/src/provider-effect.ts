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

/**
 * `exa` is a paid read rather than a send. It shares the provider-effect
 * fence (`provider_effect:exa`) because Exa documents no idempotency key, so a
 * lost response after dispatch is as unrecoverable as a lost send.
 */
export type OutreachProvider =
  "crust" | "exa" | "heyreach" | "instantly" | "slack";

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
   * The effect this subject causes. One subject may cause more than one
   * effect — a send and then a stop — so the subject's UUID alone does not
   * name it.
   */
  effectName: string;
  /**
   * The durable thing the effect is about, as any RFC 4122 UUID: an outbox
   * event id, a mailbox id, or a subject derived by `deriveEffectSubject`. It
   * is the content identity as well. An outbox row's intent columns are
   * immutable by database trigger, and a derived subject changes whenever its
   * parts do, so one UUID can never come to describe a different request.
   */
  subjectId: string;
  provider: OutreachProvider;
}>;

export type FingerprintError = Readonly<{
  code: "provider_effect_name_invalid" | "provider_effect_subject_id_invalid";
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

const subjectIdInvalid = Object.freeze({
  code: "provider_effect_subject_id_invalid",
  kind: "validation",
} as const satisfies FingerprintError);

/**
 * The namespace under which Provena derives effect subjects. It is the RFC
 * 4122 version-5 UUID of `useprovena.ai` in the DNS namespace, fixed forever:
 * every derived subject is stored as an idempotency key, so changing it would
 * make every held or completed effect unrecognisable to its next attempt.
 */
export const provenaEffectSubjectNamespace =
  "b7a82264-f916-5d63-9988-65c8a3455d32";

/**
 * The parts of a subject are joined with the ASCII unit separator before
 * hashing. The parts are identifiers and digests, which never contain that
 * byte, so two different part lists cannot produce the same name by
 * concatenation (`["ab", "c"]` and `["a", "bc"]` stay distinct).
 */
const effectSubjectPartSeparator = "\u001f";

function encodeUtf8(text: string): number[] {
  const bytes: number[] = [];
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x1_0000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

function rotateLeft(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

/**
 * SHA-1 as FIPS 180-4 specifies it, written here because version-5 UUIDs are
 * defined over it and the domain package depends on the language alone. It
 * names an effect; it protects nothing, so SHA-1's collision weakness is not a
 * concern for this use.
 */
function sha1(message: readonly number[]): number[] {
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64;
  const block = new DataView(new ArrayBuffer(paddedLength));
  message.forEach((byte, index) => {
    block.setUint8(index, byte);
  });
  block.setUint8(message.length, 0x80);
  const bitLength = message.length * 8;
  block.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000));
  block.setUint32(paddedLength - 4, bitLength >>> 0);

  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const schedule = new DataView(new ArrayBuffer(80 * 4));

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      schedule.setUint32(index * 4, block.getUint32(offset + index * 4));
    }
    for (let index = 16; index < 80; index += 1) {
      const word =
        schedule.getUint32((index - 3) * 4) ^
        schedule.getUint32((index - 8) * 4) ^
        schedule.getUint32((index - 14) * 4) ^
        schedule.getUint32((index - 16) * 4);
      schedule.setUint32(index * 4, rotateLeft(word, 1));
    }

    let [a = 0, b = 0, c = 0, d = 0, e = 0] = state;
    for (let index = 0; index < 80; index += 1) {
      let mixed: number;
      let constant: number;
      if (index < 20) {
        mixed = (b & c) | (~b & d);
        constant = 0x5a827999;
      } else if (index < 40) {
        mixed = b ^ c ^ d;
        constant = 0x6ed9eba1;
      } else if (index < 60) {
        mixed = (b & c) | (b & d) | (c & d);
        constant = 0x8f1bbcdc;
      } else {
        mixed = b ^ c ^ d;
        constant = 0xca62c1d6;
      }
      const next =
        (rotateLeft(a, 5) +
          mixed +
          e +
          constant +
          schedule.getUint32(index * 4)) >>>
        0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = next;
    }
    state[0] = ((state[0] ?? 0) + a) >>> 0;
    state[1] = ((state[1] ?? 0) + b) >>> 0;
    state[2] = ((state[2] ?? 0) + c) >>> 0;
    state[3] = ((state[3] ?? 0) + d) >>> 0;
    state[4] = ((state[4] ?? 0) + e) >>> 0;
  }

  return state.flatMap((word) => [
    (word >>> 24) & 0xff,
    (word >>> 16) & 0xff,
    (word >>> 8) & 0xff,
    word & 0xff,
  ]);
}

function uuidBytes(uuid: string): number[] {
  const hex = uuid.replaceAll("-", "");
  const bytes: number[] = [];
  for (let index = 0; index < hex.length; index += 2) {
    bytes.push(Number.parseInt(hex.slice(index, index + 2), 16));
  }
  return bytes;
}

function formatUuid(bytes: readonly number[]): string {
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20,
  )}-${hex.slice(20, 32)}`;
}

/**
 * Derive a deterministic RFC 4122 version-5 UUID for an effect whose subject
 * is not a stored row on its own — "this mailbox carrying this identity", for
 * example — so that it can stand in `ProviderEffectFingerprint.subjectId`.
 *
 * The result is SHA-1 over the namespace's 16 bytes followed by the UTF-8
 * parts joined by `effectSubjectPartSeparator`, with the version and variant
 * bits set as the RFC requires. The namespace is normally
 * `provenaEffectSubjectNamespace`; it is a parameter so a test can check the
 * derivation against the RFC's published DNS example.
 */
export function deriveEffectSubject(
  namespace: string,
  parts: readonly string[],
): string {
  if (!uuidPattern.test(namespace)) {
    throw new RangeError("effect subject namespace must be an RFC 4122 UUID");
  }
  if (parts.length === 0) {
    throw new RangeError("effect subject needs at least one part");
  }

  const digest = sha1([
    ...uuidBytes(namespace),
    ...encodeUtf8(parts.join(effectSubjectPartSeparator)),
  ]).slice(0, 16);
  digest[6] = ((digest[6] ?? 0) & 0x0f) | 0x50;
  digest[8] = ((digest[8] ?? 0) & 0x3f) | 0x80;
  return formatUuid(digest);
}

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
  if (!uuidPattern.test(fingerprint.subjectId)) {
    return Object.freeze({ error: subjectIdInvalid, ok: false });
  }

  const identity = `v1|${fingerprint.effectName}|${fingerprint.subjectId}`;

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      idempotencyKey: identity,
      reconciliationTag: `pvna1.${fingerprint.effectName.replaceAll(
        "_",
        "-",
      )}.${fingerprint.subjectId.replaceAll("-", "")}`,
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
