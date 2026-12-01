import { createHash, randomBytes } from "node:crypto";

import type { McpOAuthCrypto } from "@provena/application";

/**
 * Handles, codes and tokens are 32 random bytes as 43 base64url characters.
 * Only their SHA-256 is ever stored, and a PKCE challenge is the base64url
 * SHA-256 of its verifier (RFC 7636 section 4.2).
 */
export function createMcpOAuthCrypto(): McpOAuthCrypto {
  return Object.freeze({
    newToken: () => randomBytes(32).toString("base64url"),
    sha256Hex: (value: string) =>
      createHash("sha256").update(value, "utf8").digest("hex"),
    s256: (verifier: string) =>
      createHash("sha256").update(verifier, "ascii").digest("base64url"),
  });
}
