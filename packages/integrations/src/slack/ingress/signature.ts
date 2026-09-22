import { createHmac, timingSafeEqual } from "node:crypto";

/** Slack rejects a request whose timestamp is more than five minutes old. */
export const slackSignatureWindowSeconds = 300;

export type SlackSignatureHeaders = Readonly<{
  /** `X-Slack-Signature` */
  signature: string | null;
  /** `X-Slack-Request-Timestamp` */
  timestamp: string | null;
}>;

export type SlackSignatureCheck =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      reason: "bad_signature" | "missing_headers" | "stale_timestamp";
    }>;

/**
 * Slack's `v0` request signature over the raw body. `rawBody` is the exact
 * bytes Slack sent, as `readBoundedBody` returns them; hashing a decoded and
 * re-encoded string would verify a body Slack never signed. The comparison
 * is constant time, and the timestamp is checked first so a replayed request
 * is refused before any hashing.
 */
export function verifySlackSignature(
  signingSecret: string,
  headers: SlackSignatureHeaders,
  rawBody: Uint8Array,
  now: Date,
): SlackSignatureCheck {
  if (
    headers.signature === null ||
    headers.signature === "" ||
    headers.timestamp === null ||
    headers.timestamp === ""
  ) {
    return Object.freeze({ ok: false, reason: "missing_headers" });
  }
  const timestamp = Number(headers.timestamp);
  if (
    !Number.isFinite(timestamp) ||
    Math.abs(now.getTime() / 1000 - timestamp) > slackSignatureWindowSeconds
  ) {
    return Object.freeze({ ok: false, reason: "stale_timestamp" });
  }
  const expected = Buffer.from(
    `v0=${createHmac("sha256", signingSecret)
      .update(`v0:${headers.timestamp}:`, "utf8")
      .update(rawBody)
      .digest("hex")}`,
    "utf8",
  );
  const received = Buffer.from(headers.signature, "utf8");
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    return Object.freeze({ ok: false, reason: "bad_signature" });
  }
  return Object.freeze({ ok: true });
}
