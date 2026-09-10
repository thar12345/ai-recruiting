import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  digestLiveLocalDatabaseIdentity,
  digestLiveLocalSendingPlanV1,
  digestLiveLocalTestRecipientAddress,
  generateLiveLocalPermitSigningSecret,
  signLiveLocalOutreachPermitV1,
  verifyLiveLocalOutreachPermitV1,
} from "../src/outreach/execution.js";

const signingSecret = Buffer.from(
  Array.from({ length: 32 }, (_, index) => index + 1),
).toString("base64url");
const differentSigningSecret = Buffer.from(
  Array.from({ length: 32 }, (_, index) => 255 - index),
).toString("base64url");
const now = new Date("2026-09-10T12:05:00.000Z");

function claims() {
  return {
    actorMemberId: "88888888-8888-4888-8888-888888888888",
    audience: "provena-live-local-outreach",
    bounds: {
      campaignMutations: 0,
      contactEnrichmentCalls: 0,
      contactEnrichmentCredits: 0,
      orders: 0,
      recipients: 1,
      sends: 1,
    },
    campaignId: "44444444-4444-4444-8444-444444444444",
    campaignVersionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    capabilities: ["email_send", "recipient_release"],
    companyId: "22222222-2222-4222-8222-222222222222",
    databaseIdentity: digestLiveLocalDatabaseIdentity(
      `provena-os-${"a".repeat(29)}`,
    ),
    expiresAt: "2026-09-10T12:10:00.000Z",
    issuedAt: "2026-09-10T12:00:00.000Z",
    phase: "outreach_execution",
    roleId: "33333333-3333-4333-8333-333333333333",
    runId: "11111111-1111-4111-8111-111111111111",
    schemaVersion: 1,
    sendingInboxId: "77777777-7777-4777-8777-777777777777",
    subjects: [
      {
        candidacyId: "55555555-5555-4555-8555-555555555555",
        personId: "66666666-6666-4666-8666-666666666666",
        testRecipient: {
          digest: digestLiveLocalTestRecipientAddress(
            "Owner@Example.com",
            signingSecret,
          ),
          kind: "hmac-sha256",
        },
      },
      {
        candidacyId: "99999999-9999-4999-8999-999999999999",
        personId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        testRecipient: {
          digest: digestLiveLocalTestRecipientAddress(
            "second@example.com",
            signingSecret,
          ),
          kind: "hmac-sha256",
        },
      },
      {
        candidacyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        personId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        testRecipient: {
          digest: digestLiveLocalTestRecipientAddress(
            "third@example.com",
            signingSecret,
          ),
          kind: "hmac-sha256",
        },
      },
    ],
  };
}

describe("signed live-local outreach permits", () => {
  beforeEach(() => {
    vi.stubEnv("APP_ENV", "test");
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("VITEST", "true");
    for (const name of [
      "AWS_LAMBDA_FUNCTION_NAME",
      "FLY_APP_NAME",
      "K_SERVICE",
      "RAILWAY_ENVIRONMENT",
      "RENDER",
      "VERCEL_ENV",
    ])
      vi.stubEnv(name, "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("derives local/test admission from server process facts", () => {
    const permit = signLiveLocalOutreachPermitV1(claims(), {
      signingSecret,
    });
    expect(
      verifyLiveLocalOutreachPermitV1(permit, {
        now,
        signingSecret,
      }),
    ).toEqual({
      claims: permit.claims,
      ok: true,
    });
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VITEST", "");
    expect(
      verifyLiveLocalOutreachPermitV1(permit, { now, signingSecret }).ok,
    ).toBe(true);
    expect(JSON.stringify(permit)).not.toContain(signingSecret);
    expect(Object.keys(permit)).toEqual(["claims", "signature"]);
    // Fixed vector covers the explicit permit-v1 MAC domain separator and the
    // canonical claims bytes; changing either is a versioned contract change.
    expect(permit.signature).toBe(
      "e3047a6e0f2004a7c94f48d9e5e339558c85695072b7113596d8e6334432dade",
    );
  });

  it("generates and accepts exactly 32 random canonical base64url bytes", () => {
    const generated = generateLiveLocalPermitSigningSecret();
    expect(generated).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(generated, "base64url")).toHaveLength(32);
    const input = claims();
    input.subjects[0]!.testRecipient.digest =
      digestLiveLocalTestRecipientAddress("owner@example.com", generated);
    expect(
      signLiveLocalOutreachPermitV1(input, { signingSecret: generated })
        .signature,
    ).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keys recipient digests and canonicalizes only at the private boundary", () => {
    expect(
      digestLiveLocalTestRecipientAddress(" OWNER@EXAMPLE.COM ", signingSecret),
    ).toBe(
      digestLiveLocalTestRecipientAddress("owner@example.com", signingSecret),
    );
    expect(
      digestLiveLocalTestRecipientAddress(
        "owner@example.com",
        differentSigningSecret,
      ),
    ).not.toBe(
      digestLiveLocalTestRecipientAddress("owner@example.com", signingSecret),
    );
  });

  it("treats database identity as a canonical operator label only", () => {
    expect(
      digestLiveLocalDatabaseIdentity(`provena-os-${"a".repeat(29)}`),
    ).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(() =>
      digestLiveLocalDatabaseIdentity("postgres://secret@host/db"),
    ).toThrow("invalid_database_operator_label");
    expect(() => digestLiveLocalDatabaseIdentity(" Local DB ")).toThrow(
      "invalid_database_operator_label",
    );
  });

  it("digests a normalized sending plan without putting its PII in claims", () => {
    expect(
      digestLiveLocalSendingPlanV1({
        domainName: "careers.example.com",
        mailboxes: [
          {
            firstName: "Test",
            lastName: "Sender",
            localPart: "test",
            title: "Talent Lead",
          },
        ],
        orderType: "dfy",
        product: "google",
        schemaVersion: 1,
      }),
    ).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it.each([
    ["staging", "production", ""],
    ["production", "production", ""],
    ["local", "production", ""],
    ["test", "development", "true"],
    ["test", "test", ""],
    ["", "test", "true"],
  ])(
    "fails closed for APP_ENV=%s NODE_ENV=%s VITEST=%s",
    (appEnv, nodeEnv, vitest) => {
      vi.stubEnv("APP_ENV", appEnv);
      vi.stubEnv("NODE_ENV", nodeEnv);
      vi.stubEnv("VITEST", vitest);
      expect(() =>
        signLiveLocalOutreachPermitV1(claims(), { signingSecret }),
      ).toThrow("live_local_permit_invalid_environment");
      expect(
        verifyLiveLocalOutreachPermitV1({}, { now, signingSecret }),
      ).toEqual({ ok: false, reason: "invalid_environment" });
    },
  );

  it("rejects a hosted-runtime fact even when APP_ENV is mislabeled local", () => {
    vi.stubEnv("APP_ENV", "local");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(() =>
      signLiveLocalOutreachPermitV1(claims(), { signingSecret }),
    ).toThrow("live_local_permit_invalid_environment");
  });

  it("rejects tampered claims, signatures, and a different secret", () => {
    const permit = signLiveLocalOutreachPermitV1(claims(), {
      signingSecret,
    });
    expect(
      verifyLiveLocalOutreachPermitV1(
        {
          ...permit,
          claims: { ...permit.claims, roleId: permit.claims.companyId },
        },
        { now, signingSecret },
      ),
    ).toEqual({ ok: false, reason: "invalid_signature" });
    expect(
      verifyLiveLocalOutreachPermitV1(
        {
          ...permit,
          signature: `${permit.signature.slice(0, -1)}${permit.signature.endsWith("0") ? "1" : "0"}`,
        },
        { now, signingSecret },
      ).ok,
    ).toBe(false);
    expect(
      verifyLiveLocalOutreachPermitV1(permit, {
        now,
        signingSecret: differentSigningSecret,
      }),
    ).toEqual({ ok: false, reason: "invalid_signature" });
  });

  it.each([
    null,
    {},
    { claims: claims() },
    { claims: claims(), signature: "not-hex" },
    { claims: claims(), extra: true, signature: "0".repeat(64) },
  ])("rejects a malformed envelope %#", (input) => {
    expect(
      verifyLiveLocalOutreachPermitV1(input, {
        now,
        signingSecret,
      }).ok,
    ).toBe(false);
  });

  it("rejects not-yet-valid and expired permits at exact boundaries", () => {
    const permit = signLiveLocalOutreachPermitV1(claims(), {
      signingSecret,
    });
    expect(
      verifyLiveLocalOutreachPermitV1(permit, {
        now: new Date("2026-09-10T11:59:59.999Z"),
        signingSecret,
      }),
    ).toEqual({ ok: false, reason: "not_yet_valid" });
    expect(
      verifyLiveLocalOutreachPermitV1(permit, {
        now: new Date("2026-09-10T12:10:00.000Z"),
        signingSecret,
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it.each([
    "",
    "short",
    Buffer.alloc(31, 1).toString("base64url"),
    Buffer.alloc(33, 1).toString("base64url"),
    Buffer.alloc(32, 1).toString("base64url"),
    `${signingSecret}=`,
  ])(
    "rejects an unsafe injected secret without serializing it",
    (unsafeSecret) => {
      expect(() =>
        signLiveLocalOutreachPermitV1(claims(), {
          signingSecret: unsafeSecret,
        }),
      ).toThrow("live_local_permit_invalid_secret");
      expect(
        verifyLiveLocalOutreachPermitV1(
          {},
          {
            now,
            signingSecret: unsafeSecret,
          },
        ),
      ).toEqual({ ok: false, reason: "invalid_secret" });
    },
  );
});
