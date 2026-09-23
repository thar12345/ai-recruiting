/**
 * The value behind a card's Approve and Pass buttons.
 *
 * Slack echoes a button's `value` back verbatim in the interaction payload,
 * and nothing else in that payload proves which submission the click was
 * about: the message could be edited, forwarded or forged by anyone in the
 * channel. So the value is a signed reference — the submission, a nonce
 * that ties it to the exact card posted, and an expiry — and the handler
 * trusts nothing it names until the signature verifies.
 *
 * The signed string is `${submissionId}.${nonce}.${expiresAt}` with the
 * expiry in whole epoch seconds, the tag is HMAC-SHA256 over it, and the
 * reference is `base64url(submissionId.nonce.expiresAt.tagHex)`. The tag is
 * compared in constant time; an expiry is only read once the tag holds, so
 * a forged reference never learns which of its parts was wrong.
 *
 * WebCrypto rather than `node:crypto`, as the rest of this package: the
 * reference is verified in the web deployable's interaction handler and
 * signed in the worker, and both run where `crypto.subtle` is.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

const referenceSeparator = ".";
const sha256HexLength = 64;
const hexPattern = /^[0-9a-f]+$/u;
const epochSecondsPattern = /^(?:0|[1-9][0-9]*)$/u;

const base64UrlAlphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const base64UrlValues = new Map(
  Array.from(base64UrlAlphabet, (character, value) => [character, value]),
);

function encodeBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    const chunk = (first << 16) | ((second ?? 0) << 8) | (third ?? 0);
    out += base64UrlAlphabet.charAt((chunk >> 18) & 63);
    out += base64UrlAlphabet.charAt((chunk >> 12) & 63);
    if (second !== undefined)
      out += base64UrlAlphabet.charAt((chunk >> 6) & 63);
    if (third !== undefined) out += base64UrlAlphabet.charAt(chunk & 63);
  }
  return out;
}

/** Strict: no padding, no character outside the alphabet, no dangling sextet. */
function decodeBase64Url(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;
  const bytes = new Uint8Array(Math.floor((text.length * 3) / 4));
  let written = 0;
  let buffer = 0;
  let bits = 0;
  for (const character of text) {
    const value = base64UrlValues.get(character);
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[written] = (buffer >> bits) & 0xff;
      written += 1;
    }
  }
  if ((buffer & ((1 << bits) - 1)) !== 0) return null;
  return bytes.subarray(0, written);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function fromHex(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/** Every byte is visited whichever one differs first. */
function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

async function hmacSha256(
  secret: string,
  message: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(message),
  );
  return new Uint8Array(signature);
}

export type SlackActionReferenceClaims = Readonly<{
  submissionId: string;
  nonce: string;
  expiresAt: Date;
}>;

export type SlackActionReferenceRefusalReason =
  "malformed" | "bad_signature" | "expired";

export type SlackActionReferenceVerification =
  | Readonly<{ ok: true; submissionId: string; nonce: string }>
  | Readonly<{ ok: false; reason: SlackActionReferenceRefusalReason }>;

function signedText(
  submissionId: string,
  nonce: string,
  expiresAtSeconds: number,
): string {
  return [submissionId, nonce, String(expiresAtSeconds)].join(
    referenceSeparator,
  );
}

/**
 * The submission id and nonce are the caller's own identifiers, never user
 * text; one that is empty or carries the separator cannot be signed without
 * making the reference ambiguous, and is a programming error.
 */
export async function signActionReference(
  claims: SlackActionReferenceClaims,
  secret: string,
): Promise<string> {
  for (const part of [claims.submissionId, claims.nonce]) {
    if (part === "" || part.includes(referenceSeparator)) {
      throw new RangeError(
        "An action reference part must be non-empty and carry no '.'",
      );
    }
  }
  if (secret === "")
    throw new RangeError("An action reference needs a secret.");
  const expiresAtSeconds = Math.floor(claims.expiresAt.getTime() / 1000);
  if (!Number.isSafeInteger(expiresAtSeconds) || expiresAtSeconds < 0) {
    throw new RangeError("An action reference expiry must be a valid time.");
  }
  const text = signedText(claims.submissionId, claims.nonce, expiresAtSeconds);
  const tag = toHex(await hmacSha256(secret, text));
  return encodeBase64Url(encoder.encode(`${text}${referenceSeparator}${tag}`));
}

export async function verifyActionReference(
  reference: string,
  secret: string,
  now: Date,
): Promise<SlackActionReferenceVerification> {
  const bytes = decodeBase64Url(reference);
  if (bytes === null) return Object.freeze({ ok: false, reason: "malformed" });
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return Object.freeze({ ok: false, reason: "malformed" });
  }

  const parts = text.split(referenceSeparator);
  const [submissionId, nonce, expiresAtText, tag] = parts;
  if (
    parts.length !== 4 ||
    submissionId === undefined ||
    nonce === undefined ||
    expiresAtText === undefined ||
    tag === undefined ||
    submissionId === "" ||
    nonce === "" ||
    !epochSecondsPattern.test(expiresAtText) ||
    tag.length !== sha256HexLength ||
    !hexPattern.test(tag)
  ) {
    return Object.freeze({ ok: false, reason: "malformed" });
  }
  const expiresAtSeconds = Number(expiresAtText);
  if (!Number.isSafeInteger(expiresAtSeconds)) {
    return Object.freeze({ ok: false, reason: "malformed" });
  }

  // No secret can have signed anything; refusing here rather than letting
  // WebCrypto throw keeps the handler's failure closed and named.
  if (secret === "") {
    return Object.freeze({ ok: false, reason: "bad_signature" });
  }
  const expected = await hmacSha256(
    secret,
    signedText(submissionId, nonce, expiresAtSeconds),
  );
  if (!constantTimeEqual(fromHex(tag), expected)) {
    return Object.freeze({ ok: false, reason: "bad_signature" });
  }
  if (Math.floor(now.getTime() / 1000) >= expiresAtSeconds) {
    return Object.freeze({ ok: false, reason: "expired" });
  }
  return Object.freeze({ ok: true, submissionId, nonce });
}
