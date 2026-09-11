import "server-only";

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import {
  canonicalLiveLocalOutreachPermitClaimsBytes,
  canonicalLiveLocalSendingPlanBytes,
  canonicalLiveLocalTestRecipientAddress,
  parseLiveLocalOutreachPermitClaimsV1,
  type LiveLocalOutreachPermitClaimsV1,
  type LiveLocalSendingPlanV1,
} from "@provena/domain";

/**
 * A signed value, not a transport. Callers must load this structured envelope
 * from server-controlled configuration or a private file. It must not be
 * accepted from a URL, query string, form field, cookie, or browser bearer.
 * The signing secret is injected separately and is never part of this value.
 */
export type SignedLiveLocalOutreachPermitV1 = Readonly<{
  claims: LiveLocalOutreachPermitClaimsV1;
  signature: string;
}>;

export type LiveLocalPermitFailureReason =
  | "expired"
  | "invalid_environment"
  | "invalid_secret"
  | "invalid_signature"
  | "malformed"
  | "not_yet_valid";

export type VerifyLiveLocalOutreachPermitResult =
  | Readonly<{ claims: LiveLocalOutreachPermitClaimsV1; ok: true }>
  | Readonly<{ ok: false; reason: LiveLocalPermitFailureReason }>;

const signaturePattern = /^[0-9a-f]{64}$/;
const hmacDomainSeparator = "provena.live-local-outreach-permit.v1\u0000";
const recipientDigestDomainSeparator =
  "provena.live-local-outreach-recipient.v1\u0000";
const databaseLabelDigestDomainSeparator =
  "provena.live-local-outreach-database-label.v1\u0000";
const signingSecretPattern = /^[A-Za-z0-9_-]{43}$/;
const localDatabaseIdentityPattern = /^provena-os-[0-9a-f]{29}$/;

function signingKey(secret: string): Buffer | null {
  if (!signingSecretPattern.test(secret)) return null;
  const key = Buffer.from(secret, "base64url");
  return key.length === 32 &&
    key.toString("base64url") === secret &&
    new Set(key).size >= 16
    ? key
    : null;
}

function runtimeIsPermitted(): boolean {
  const appEnv = process.env.APP_ENV;
  const nodeEnv = process.env.NODE_ENV;
  const hostedRuntimePresent = [
    process.env.AWS_LAMBDA_FUNCTION_NAME,
    process.env.FLY_APP_NAME,
    process.env.K_SERVICE,
    process.env.RAILWAY_ENVIRONMENT,
    process.env.RENDER,
    process.env.VERCEL_ENV,
  ].some((value) => typeof value === "string" && value !== "");
  if (nodeEnv === "production" || hostedRuntimePresent) return false;
  if (appEnv === "local") return true;
  return (
    appEnv === "test" && nodeEnv === "test" && process.env.VITEST === "true"
  );
}

function signBytes(bytes: Uint8Array, key: Buffer): Buffer {
  return createHmac("sha256", key)
    .update(hmacDomainSeparator, "utf8")
    .update(bytes)
    .digest();
}

/** Generate the required representation: 32 random bytes in canonical base64url. */
export function generateLiveLocalPermitSigningSecret(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Digest the canonical, non-secret local Supabase project identity, never a
 * connection URL. This is the explicit conversion from the zero-authority
 * snapshot's database label into permit claims. The digest grants no database
 * authority: verification must compare it exactly to the identity recorded by
 * the local database acceptance ledger.
 */
export function digestLiveLocalDatabaseIdentity(operatorLabel: string): string {
  if (!localDatabaseIdentityPattern.test(operatorLabel))
    throw new TypeError("invalid_database_operator_label");
  return `sha256:${createHash("sha256")
    .update(databaseLabelDigestDomainSeparator, "utf8")
    .update(operatorLabel, "utf8")
    .digest("hex")}`;
}

/** Key the canonical private address before comparing it with permit claims. */
export function digestLiveLocalTestRecipientAddress(
  address: string,
  signingSecret: string,
): string {
  const canonical = canonicalLiveLocalTestRecipientAddress(address);
  if (canonical === null) throw new TypeError("invalid_test_recipient_address");
  const key = signingKey(signingSecret);
  if (key === null) throw new TypeError("live_local_permit_invalid_secret");
  return `hmac-sha256:${createHmac("sha256", key)
    .update(recipientDigestDomainSeparator, "utf8")
    .update(canonical, "utf8")
    .digest("hex")}`;
}

/** Hash the canonical, normalized phase-one domain/mailbox order plan. */
export function digestLiveLocalSendingPlanV1(
  input: LiveLocalSendingPlanV1,
): string {
  return `sha256:${createHash("sha256")
    .update(canonicalLiveLocalSendingPlanBytes(input))
    .digest("hex")}`;
}

export function signLiveLocalOutreachPermitV1(
  input: unknown,
  options: Readonly<{
    signingSecret: string;
  }>,
): SignedLiveLocalOutreachPermitV1 {
  if (!runtimeIsPermitted())
    throw new Error("live_local_permit_invalid_environment");
  const key = signingKey(options.signingSecret);
  if (key === null) throw new Error("live_local_permit_invalid_secret");
  const claims = parseLiveLocalOutreachPermitClaimsV1(input);
  if (claims === null) throw new TypeError("invalid_live_local_permit_claims");
  const signature = signBytes(
    canonicalLiveLocalOutreachPermitClaimsBytes(claims),
    key,
  ).toString("hex");
  return Object.freeze({ claims, signature });
}

/**
 * Verify an untrusted structured envelope. `now` is injected by callers/tests;
 * production code should omit it. A hosted runtime is rejected before claims
 * or signature admission, even if it holds a valid local signing secret.
 */
export function verifyLiveLocalOutreachPermitV1(
  input: unknown,
  options: Readonly<{
    now?: Date;
    signingSecret: string;
  }>,
): VerifyLiveLocalOutreachPermitResult {
  if (!runtimeIsPermitted())
    return Object.freeze({ ok: false, reason: "invalid_environment" });
  const key = signingKey(options.signingSecret);
  if (key === null)
    return Object.freeze({ ok: false, reason: "invalid_secret" });
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    Object.keys(input).length !== 2 ||
    !("claims" in input) ||
    !("signature" in input)
  )
    return Object.freeze({ ok: false, reason: "malformed" });

  const envelope = input as Record<string, unknown>;
  const claims = parseLiveLocalOutreachPermitClaimsV1(envelope.claims);
  if (claims === null || typeof envelope.signature !== "string")
    return Object.freeze({ ok: false, reason: "malformed" });

  const expected = signBytes(
    canonicalLiveLocalOutreachPermitClaimsBytes(claims),
    key,
  );
  const signatureIsWellFormed = signaturePattern.test(envelope.signature);
  const received = signatureIsWellFormed
    ? Buffer.from(envelope.signature, "hex")
    : Buffer.alloc(expected.length);
  const signatureMatches = timingSafeEqual(expected, received);
  if (!signatureIsWellFormed || !signatureMatches)
    return Object.freeze({ ok: false, reason: "invalid_signature" });

  const nowMs = (options.now ?? new Date()).getTime();
  if (!Number.isFinite(nowMs))
    return Object.freeze({ ok: false, reason: "malformed" });
  if (nowMs < Date.parse(claims.issuedAt))
    return Object.freeze({ ok: false, reason: "not_yet_valid" });
  if (nowMs >= Date.parse(claims.expiresAt))
    return Object.freeze({ ok: false, reason: "expired" });
  return Object.freeze({ claims, ok: true });
}
