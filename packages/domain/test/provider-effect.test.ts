import { describe, expect, it } from "vitest";

import {
  deriveEffectSubject,
  deriveProviderEffectIdentity,
  isLegalProviderEffectTransition,
  provenaEffectSubjectNamespace,
  providerEffectPermitsCall,
  reconcileProviderEffect,
  type ProviderEffectFingerprint,
  type ProviderEffectState,
} from "../src/index.js";

const subjectId = "3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c";
const mailboxId = "11111111-1111-4111-8111-111111111111";
/** RFC 4122 Appendix C: the DNS namespace, a version-1 UUID. */
const dnsNamespace = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

function fingerprint(
  overrides: Partial<ProviderEffectFingerprint> = {},
): ProviderEffectFingerprint {
  return Object.freeze({
    effectName: "send_sequence_step",
    subjectId,
    provider: "instantly",
    ...overrides,
  });
}

it("derives Crust admission identity from the immutable attempt, preserving other providers", () => {
  expect(
    deriveProviderEffectIdentity(
      fingerprint({ provider: "crust", effectName: "enrich_personal_email" }),
    ),
  ).toEqual({
    ok: true,
    value: {
      idempotencyKey: `v1|enrich_personal_email|${subjectId}`,
      requestFingerprint: `v1|enrich_personal_email|${subjectId}`,
      reconciliationTag: `pvna1.enrich-personal-email.${subjectId.replaceAll("-", "")}`,
      scope: "provider_effect:crust",
    },
  });
});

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

describe("deriveEffectSubject", () => {
  it("matches the published RFC 4122 version-5 example", () => {
    // Python's `uuid.uuid5(NAMESPACE_DNS, "www.example.com")`.
    expect(deriveEffectSubject(dnsNamespace, ["www.example.com"])).toBe(
      "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    );
  });

  it("uses a Provena namespace that is itself the v5 UUID of the product domain", () => {
    expect(deriveEffectSubject(dnsNamespace, ["useprovena.ai"])).toBe(
      provenaEffectSubjectNamespace,
    );
  });

  it("is deterministic and carries the version and variant bits", () => {
    const parts = [mailboxId, "identity-hash"];
    const first = deriveEffectSubject(provenaEffectSubjectNamespace, parts);
    const second = deriveEffectSubject(provenaEffectSubjectNamespace, parts);

    expect(first).toBe(second);
    expect(first).toBe("9568969f-1ef4-577b-a439-13dedc7ffc6b");
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
  });

  it("separates parts so that a shifted boundary is a different subject", () => {
    expect(
      deriveEffectSubject(provenaEffectSubjectNamespace, ["ab", "c"]),
    ).not.toBe(deriveEffectSubject(provenaEffectSubjectNamespace, ["a", "bc"]));
    expect(
      deriveEffectSubject(provenaEffectSubjectNamespace, ["abc"]),
    ).not.toBe(deriveEffectSubject(provenaEffectSubjectNamespace, ["ab", "c"]));
  });

  it("hashes the UTF-8 bytes of the parts, including astral characters", () => {
    expect(
      deriveEffectSubject(provenaEffectSubjectNamespace, ["héllo\u{1F600}"]),
    ).toBe("74718610-23f7-5275-93cd-57d4a309e35d");
  });

  it("handles names that span more than one SHA-1 block", () => {
    expect(
      deriveEffectSubject(provenaEffectSubjectNamespace, ["a".repeat(120)]),
    ).toBe("eba2ae3b-50cd-52d4-99cd-1ddb55fa8dd2");
  });

  it("refuses a namespace that is not a UUID or an empty part list", () => {
    expect(() => deriveEffectSubject("provena", [mailboxId])).toThrow(
      RangeError,
    );
    expect(() =>
      deriveEffectSubject(provenaEffectSubjectNamespace, []),
    ).toThrow(RangeError);
  });
});

describe("deriveProviderEffectIdentity", () => {
  it("is deterministic for the same subject and effect", () => {
    const first = deriveProviderEffectIdentity(fingerprint());
    const second = deriveProviderEffectIdentity(fingerprint());
    expect(first).toEqual(second);
    expect(first.ok).toBe(true);
  });

  it("separates two effects of one subject", () => {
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

  it("accepts a derived subject and formats its identity the same way", () => {
    const derived = deriveEffectSubject(provenaEffectSubjectNamespace, [
      mailboxId,
      "identity-hash",
    ]);
    const identity = deriveProviderEffectIdentity(
      fingerprint({
        effectName: "instantly_mailbox_configure",
        subjectId: derived,
      }),
    );

    expect(identity).toEqual({
      ok: true,
      value: {
        idempotencyKey:
          "v1|instantly_mailbox_configure|9568969f-1ef4-577b-a439-13dedc7ffc6b",
        reconciliationTag:
          "pvna1.instantly-mailbox-configure.9568969f1ef4577ba43913dedc7ffc6b",
        requestFingerprint:
          "v1|instantly_mailbox_configure|9568969f-1ef4-577b-a439-13dedc7ffc6b",
        scope: "provider_effect:instantly",
      },
    });
  });

  it("rejects an effect name or subject id it cannot make stable", () => {
    expect(
      deriveProviderEffectIdentity(fingerprint({ effectName: "Send" })),
    ).toEqual({
      error: { code: "provider_effect_name_invalid", kind: "validation" },
      ok: false,
    });
    expect(
      deriveProviderEffectIdentity(fingerprint({ subjectId: "not-a-uuid" })),
    ).toEqual({
      error: {
        code: "provider_effect_subject_id_invalid",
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
