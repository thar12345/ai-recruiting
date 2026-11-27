import "server-only";

import { createHash, randomBytes } from "node:crypto";

import {
  calcomAppOrigin,
  calcomAuthorizePath,
  calcomOAuthScopes,
} from "./contract.ts";

export { calcomApiKeySchema, calcomOAuthCallbackSchema } from "./contract.ts";
export {
  createCalcomSecretCipher,
  isCalcomEncryptionKey,
  type CalcomCipherKey,
} from "./secret-cipher.ts";

/** A fresh OAuth state and PKCE verifier for one authorization attempt. */
export function createCalcomOAuthAttempt(): Readonly<{
  state: string;
  verifier: string;
  challenge: string;
}> {
  const verifier = randomBytes(32).toString("base64url");
  return Object.freeze({
    state: randomBytes(32).toString("base64url"),
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
}

/** The cal.com consent URL. Web only redirects to it; it never calls cal.com. */
export function calcomAuthorizationUrl(
  input: Readonly<{
    clientId: string;
    redirectUri: string;
    state: string;
    challenge: string;
  }>,
): `https://${string}` {
  const url = new URL(calcomAuthorizePath, calcomAppOrigin);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", calcomOAuthScopes.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  // The origin is the fixed https cal.com app origin above.
  return url.toString() as `https://${string}`;
}
