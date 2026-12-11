import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

/** How far a signature's timestamp may sit from Provena's clock, either way. */
export const calendlySignatureToleranceSeconds = 300;

const timestampPattern = /^[1-9][0-9]{0,11}$/u;
const digestPattern = /^[0-9a-f]{64}$/iu;
const partPattern = /^([a-z0-9]{1,16})=(.*)$/u;

export type CalendlySignatureHeader = Readonly<{
  timestamp: number;
  digest: Buffer;
}>;

/**
 * Parses `Calendly-Webhook-Signature: t=<unix seconds>,v1=<hex>`. `t` and `v1`
 * must each appear exactly once; other well-formed keys are ignored so a
 * scheme Calendly adds later does not break delivery.
 */
export function parseCalendlySignatureHeader(
  header: string | null,
): CalendlySignatureHeader | null {
  if (header === null || header.length > 512) return null;
  let timestamp: string | undefined;
  let digest: string | undefined;
  for (const part of header.split(",")) {
    const match = partPattern.exec(part.trim());
    if (match === null) return null;
    const [, key, value] = match;
    if (key === "t") {
      if (timestamp !== undefined) return null;
      timestamp = value;
    } else if (key === "v1") {
      if (digest !== undefined) return null;
      digest = value;
    }
  }
  if (
    timestamp === undefined ||
    digest === undefined ||
    !timestampPattern.test(timestamp) ||
    !digestPattern.test(digest)
  )
    return null;
  return Object.freeze({
    timestamp: Number(timestamp),
    digest: Buffer.from(digest, "hex"),
  });
}

export type CalendlySignatureVerdict =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: "malformed" | "stale" | "mismatch" }>;

/**
 * Calendly signs `<t>.<raw body>` with HMAC-SHA256 under the subscription's
 * signing key. The check runs on the raw bytes, before anything is parsed.
 */
export function verifyCalendlyWebhookSignature(
  input: Readonly<{
    header: string | null;
    signingKey: string;
    rawBody: Uint8Array;
    now: Date;
  }>,
): CalendlySignatureVerdict {
  const parsed = parseCalendlySignatureHeader(input.header);
  if (parsed === null) return { ok: false, reason: "malformed" };
  const nowSeconds = Math.floor(input.now.getTime() / 1000);
  if (
    !Number.isFinite(nowSeconds) ||
    Math.abs(nowSeconds - parsed.timestamp) > calendlySignatureToleranceSeconds
  )
    return { ok: false, reason: "stale" };
  const expected = createHmac("sha256", input.signingKey)
    .update(`${parsed.timestamp}.`)
    .update(input.rawBody)
    .digest();
  return parsed.digest.byteLength === expected.byteLength &&
    timingSafeEqual(parsed.digest, expected)
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}
