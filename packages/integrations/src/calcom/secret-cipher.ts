import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import type {
  CalcomSecretCipher,
  CalcomSecretPurpose,
} from "@provena/application";

const envelopePattern =
  /^v1\.([0-9]{1,4})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,8192})$/u;
const keyPattern = /^[A-Za-z0-9+/]{43}=$/u;
const tagBytes = 16;

export type CalcomCipherKey = Readonly<{ version: number; key: string }>;

/** A 32-byte key in standard base64, as `CALCOM_TOKEN_ENCRYPTION_KEY` holds it. */
export function isCalcomEncryptionKey(value: string): boolean {
  return (
    keyPattern.test(value) && Buffer.from(value, "base64").byteLength === 32
  );
}

function additionalData(purpose: CalcomSecretPurpose, version: number) {
  return Buffer.from(`provena.calcom.${purpose}.v1.${version}`, "utf8");
}

/**
 * AES-256-GCM with a random 96-bit nonce. The envelope is
 * `v1.<key version>.<nonce>.<ciphertext and tag>` in base64url, and the
 * purpose is bound as additional data. `keys` holds the current key first and
 * any retired keys after it, so a rotation can still read older envelopes.
 */
export function createCalcomSecretCipher(
  keys: readonly CalcomCipherKey[],
): CalcomSecretCipher {
  const [current] = keys;
  if (
    current === undefined ||
    keys.some(
      (entry) =>
        !Number.isInteger(entry.version) ||
        entry.version < 1 ||
        entry.version > 9999 ||
        !isCalcomEncryptionKey(entry.key),
    )
  )
    throw new Error("calcom_cipher_key_invalid");
  const byVersion = new Map(
    keys.map((entry) => [entry.version, Buffer.from(entry.key, "base64")]),
  );
  const currentKey = byVersion.get(current.version);
  if (currentKey === undefined) throw new Error("calcom_cipher_key_invalid");
  return Object.freeze({
    encrypt(purpose: CalcomSecretPurpose, plaintext: string): string {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", currentKey, nonce);
      cipher.setAAD(additionalData(purpose, current.version));
      const body = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      return `v1.${current.version}.${nonce.toString("base64url")}.${body.toString("base64url")}`;
    },
    decrypt(purpose: CalcomSecretPurpose, envelope: string): string | null {
      const match = envelopePattern.exec(envelope);
      if (match === null) return null;
      const version = Number(match[1]);
      const key = byVersion.get(version);
      if (key === undefined) return null;
      const nonce = Buffer.from(match[2] ?? "", "base64url");
      const body = Buffer.from(match[3] ?? "", "base64url");
      if (nonce.byteLength !== 12 || body.byteLength <= tagBytes) return null;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, nonce);
        decipher.setAAD(additionalData(purpose, version));
        decipher.setAuthTag(body.subarray(body.byteLength - tagBytes));
        return Buffer.concat([
          decipher.update(body.subarray(0, body.byteLength - tagBytes)),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        return null;
      }
    },
  });
}
