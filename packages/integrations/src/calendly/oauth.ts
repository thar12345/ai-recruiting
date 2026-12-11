import "server-only";

import { createHash } from "node:crypto";

import {
  calendlyAuthOrigin,
  calendlyAuthorizePath,
  calendlyOAuthScopes,
} from "./contract.ts";

/** RFC 7636 section 4.1: 43 to 128 unreserved characters. */
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/u;
const challengePattern = /^[A-Za-z0-9_-]{43}$/u;

/** The S256 `code_challenge` for a verifier (RFC 7636 section 4.2). */
export function calendlyCodeChallenge(verifier: string): string {
  if (!verifierPattern.test(verifier))
    throw new TypeError("calendly_pkce_verifier_invalid");
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/**
 * The Calendly consent URL. Web only redirects to it; it never calls
 * Calendly. The verifier stays server-side until the worker's code exchange.
 */
export function buildCalendlyAuthorizeUrl(
  input: Readonly<{
    clientId: string;
    redirectUri: string;
    state: string;
    codeChallenge: string;
  }>,
): `https://${string}` {
  if (!challengePattern.test(input.codeChallenge))
    throw new TypeError("calendly_pkce_challenge_invalid");
  const url = new URL(calendlyAuthorizePath, calendlyAuthOrigin);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("state", input.state);
  url.searchParams.set("scope", calendlyOAuthScopes.join(" "));
  // The origin is the fixed https Calendly auth origin above.
  return url.toString() as `https://${string}`;
}
