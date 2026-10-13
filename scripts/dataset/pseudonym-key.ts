import { createHash, createHmac } from "node:crypto";

import {
  trainingDatasetPseudonymKeyId,
  type HmacSha256Hex,
} from "@provena/domain";

const keyPattern = /^[0-9a-f]{64}$/u;

/**
 * The key a dry run pseudonymises with. Dry runs read only the local
 * disposable database, so their pseudonyms protect nothing and must not need
 * the production key; a fixed key keeps two dry runs over the same data
 * byte-identical. It is the SHA-256 of a fixed label, not a secret.
 */
export const trainingDatasetDryRunPseudonymKey = createHash("sha256")
  .update("provena-training-dataset-dry-run", "utf8")
  .digest("hex");

function keyBytes(keyHex: string): Buffer {
  if (!keyPattern.test(keyHex)) {
    throw new TypeError("invalid_training_dataset_pseudonym_key");
  }
  return Buffer.from(keyHex, "hex");
}

/** HMAC-SHA256 under the 32-byte release key, as lowercase hex. */
export function trainingDatasetHmac(keyHex: string): HmacSha256Hex {
  const key = keyBytes(keyHex);
  return (message) =>
    createHmac("sha256", key).update(message, "utf8").digest("hex");
}

/** `sha256(key)[0:16]`, recorded so releases with one key can be joined. */
export function trainingDatasetKeyId(keyHex: string): string {
  return trainingDatasetPseudonymKeyId(
    createHash("sha256").update(keyBytes(keyHex)).digest("hex"),
  );
}
