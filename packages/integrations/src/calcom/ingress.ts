import "server-only";

import { randomBytes } from "node:crypto";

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

/**
 * A fresh OAuth state and PKCE verifier for one authorization attempt. The
 * verifier is recorded but not yet sent; see calcomAuthorizationUrl.
 */
export function createCalcomOAuthAttempt(): Readonly<{
  state: string;
  verifier: string;
}> {
  return Object.freeze({
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(32).toString("base64url"),
  });
}

/**
 * The cal.com consent URL. Web only redirects to it; it never calls cal.com.
 * It carries no PKCE challenge: Provena is a confidential client, and cal.com
 * enforces PKCE on a confidential code that has a challenge while refusing a
 * `code_verifier` beside a `client_secret`, so such a code can never be
 * exchanged. The client secret and the hashed one-time state protect the grant.
 */
export function calcomAuthorizationUrl(
  input: Readonly<{
    clientId: string;
    redirectUri: string;
    state: string;
  }>,
): `https://${string}` {
  const url = new URL(calcomAuthorizePath, calcomAppOrigin);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", calcomOAuthScopes.join(" "));
  url.searchParams.set("state", input.state);
  // The origin is the fixed https cal.com app origin above.
  return url.toString() as `https://${string}`;
}
