import { describe, expect, it } from "vitest";

import {
  deriveProviderEffectIdentity,
  isLegalProviderEffectTransition,
  providerEffectPermitsCall,
  reconcileProviderEffect,
  type ProviderEffectFingerprint,
  type ProviderEffectState,
} from "../src/index.js";

const outboxEventId = "3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c";

function fingerprint(
  overrides: Partial<ProviderEffectFingerprint> = {},
): ProviderEffectFingerprint {
  return Object.freeze({
    effectName: "send_sequence_step",
    outboxEventId,
    provider: "instantly",
    ...overrides,
  });
}

describe("provider effect state machine", () => {
  it("never lets an ambiguous effect be resent", () => {
    expect(providerEffectPermitsCall("ambiguous")).toBe(false);
    expect(isLegalProviderEffectTransition("ambiguous", "accepted")).toBe(
      false,
    );
  });

  it("permits a call only from pending", () => {
    const states: readonly ProviderEffectState[] = [
      "accepted",
      "ambiguous",
      "confirmed",
      "failed",
      "pending",
    ];
    expect(states.filter(providerEffectPermitsCall)).toEqual(["pending"]);
  });

  it("treats confirmed and failed as terminal", () => {
    for (const to of [
      "accepted",
      "ambiguous",
      "confirmed",
      "failed",
      "pending",
    ] as const) {
      expect(isLegalProviderEffectTransition("confirmed", to)).toBe(false);
      expect(isLegalProviderEffectTransition("failed", to)).toBe(false);
    }
  });

  it("lets an accepted effect become ambiguous when its resource is never identified", () => {
    expect(isLegalProviderEffectTransition("accepted", "ambiguous")).toBe(true);
    expect(isLegalProviderEffectTransition("accepted", "confirmed")).toBe(true);
  });
});

describe("deriveProviderEffectIdentity", () => {
  it("is deterministic for the same intent and effect", () => {
    const first = deriveProviderEffectIdentity(fingerprint());
    const second = deriveProviderEffectIdentity(fingerprint());
    expect(first).toEqual(second);
    expect(first.ok).toBe(true);
  });

  it("separates two effects of one intent", () => {
    const send = deriveProviderEffectIdentity(fingerprint());
    const stop = deriveProviderEffectIdentity(
      fingerprint({ effectName: "stop_sequence" }),
    );
    expect(send.ok && stop.ok).toBe(true);
    if (send.ok && stop.ok) {
      expect(send.value.idempotencyKey).not.toBe(stop.value.idempotencyKey);
      expect(send.value.reconciliationTag).not.toBe(
        stop.value.reconciliationTag,
      );
    }
  });

  it("scopes by provider so one provider's record cannot satisfy another", () => {
    const instantly = deriveProviderEffectIdentity(fingerprint());
    const heyreach = deriveProviderEffectIdentity(
      fingerprint({ provider: "heyreach" }),
    );
    expect(instantly.ok && heyreach.ok).toBe(true);
    if (instantly.ok && heyreach.ok) {
      expect(instantly.value.scope).toBe("provider_effect:instantly");
      expect(heyreach.value.scope).toBe("provider_effect:heyreach");
    }
  });

  it("emits a provider-embeddable tag that carries no personal data", () => {
    const identity = deriveProviderEffectIdentity(fingerprint());
    expect(identity.ok).toBe(true);
    if (identity.ok) {
      expect(identity.value.reconciliationTag).toBe(
        "pvna1.send-sequence-step.3f1a5c7e9b2d4a6f8c110d2e4f6a8b3c",
      );
      expect(identity.value.reconciliationTag).toMatch(/^[a-z0-9.-]+$/u);
    }
  });

  it("rejects an effect name or intent id it cannot make stable", () => {
    expect(
      deriveProviderEffectIdentity(fingerprint({ effectName: "Send" })),
    ).toEqual({
      error: { code: "provider_effect_name_invalid", kind: "validation" },
      ok: false,
    });
    expect(
      deriveProviderEffectIdentity(
        fingerprint({ outboxEventId: "not-a-uuid" }),
      ),
    ).toEqual({
      error: {
        code: "provider_effect_outbox_event_id_invalid",
        kind: "validation",
      },
      ok: false,
    });
  });
});

describe("reconcileProviderEffect", () => {
  const observedAt = new Date("2026-08-31T12:00:00.000Z");

  it("confirms an effect whose provider resource carries the tag", () => {
    expect(
      reconcileProviderEffect({
        externalId: "msg-1",
        observedAt,
        state: "confirmed",
      }),
    ).toEqual({
      externalId: "msg-1",
      nextState: "confirmed",
      permitsCall: false,
    });
  });

  it("permits another call only when the provider proved the effect absent", () => {
    expect(reconcileProviderEffect({ observedAt, state: "absent" })).toEqual({
      externalId: null,
      nextState: "pending",
      permitsCall: true,
    });
  });

  it("holds an indeterminate answer ambiguous rather than retrying", () => {
    expect(
      reconcileProviderEffect({
        reasonCode: "provider_exposes_no_queryable_resource",
        state: "indeterminate",
      }),
    ).toEqual({ externalId: null, nextState: "ambiguous", permitsCall: false });
  });
});
