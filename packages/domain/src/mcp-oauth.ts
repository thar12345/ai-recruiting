/**
 * Rules of the connector's OAuth sign-in for assistants: scopes, lifetimes,
 * the shapes of its public values, and how a redirect URI is matched. Pure
 * code. Hashing and randomness are injected by the caller, because the domain
 * loads no runtime dependency.
 */

export const mcpScopeContextWrite = "context:write" as const;
export const mcpScopeOfflineAccess = "offline_access" as const;

export const mcpOAuthScopes = Object.freeze([
  mcpScopeContextWrite,
  mcpScopeOfflineAccess,
] as const);

export type McpOAuthScope = (typeof mcpOAuthScopes)[number];

/** Seconds. The database checks the same values, so a change needs a migration. */
export const mcpOAuthLifetimeSeconds = Object.freeze({
  authorizationHandle: 10 * 60,
  authorizationCode: 5 * 60,
  accessToken: 60 * 60,
  refreshToken: 60 * 24 * 60 * 60,
  clientMetadataMaxAge: 24 * 60 * 60,
});

export const mcpGrantRevokeReasons = Object.freeze([
  "client_revocation",
  "authorization_code_reuse",
  "refresh_token_reuse",
  "member_disconnect",
] as const);

export type McpGrantRevokeReason = (typeof mcpGrantRevokeReasons)[number];

export const maximumMcpUrlLength = 2048;

export type McpScopeResult =
  | Readonly<{ ok: true; scopes: readonly McpOAuthScope[] }>
  | Readonly<{ ok: false; reason: "invalid_scope" }>;

/**
 * An absent scope means `context:write`. A listed scope must be known, and
 * `context:write` must be among them: the connector has nothing to grant
 * without it. The result is canonical, so the database sees two shapes only.
 */
export function normalizeRequestedScopes(
  raw: string | null | undefined,
): McpScopeResult {
  if (raw === null || raw === undefined) {
    return { ok: true, scopes: [mcpScopeContextWrite] };
  }
  const requested = new Set<string>();
  for (const token of raw.split(" ")) {
    if (!(mcpOAuthScopes as readonly string[]).includes(token)) {
      return { ok: false, reason: "invalid_scope" };
    }
    requested.add(token);
  }
  if (!requested.has(mcpScopeContextWrite)) {
    return { ok: false, reason: "invalid_scope" };
  }
  return {
    ok: true,
    scopes: requested.has(mcpScopeOfflineAccess)
      ? [mcpScopeContextWrite, mcpScopeOfflineAccess]
      : [mcpScopeContextWrite],
  };
}

/** RFC 7636 section 4.1: 43 to 128 unreserved characters. */
export function isPkceVerifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9\-._~]{43,128}$/u.test(value);
}

/** An S256 challenge is the base64url of a SHA-256 digest: 43 characters. */
export function isS256Challenge(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
}

/** One to 1024 visible ASCII characters, so it survives a redirect untouched. */
export function isOAuthState(value: unknown): value is string {
  return typeof value === "string" && /^[ -~]{1,1024}$/u.test(value);
}

/** A handle, code or token: 32 random bytes as base64url. */
export function isOpaqueToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
}

const loopbackHostnames: readonly string[] = [
  "127.0.0.1",
  "localhost",
  "[::1]",
];
const unsafeCharacterPattern = /[\s\p{Cc}]/u;

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isValidPort(port: string): boolean {
  if (port === "") return true;
  const number = Number(port);
  return /^[0-9]{1,5}$/u.test(port) && number >= 1 && number <= 65535;
}

type LoopbackRedirect = Readonly<{ hostname: string; pathname: string }>;

/**
 * `http://<loopback host>[:port]/<path>` with no query, fragment or userinfo.
 * The text must be exactly what the URL parser would write back, so a
 * look-alike such as `http://localhost.evil.com/` or a trailing `?` is not one.
 */
function parseLoopbackRedirect(value: string): LoopbackRedirect | null {
  if (
    value.length > maximumMcpUrlLength ||
    unsafeCharacterPattern.test(value) ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }
  const url = parseUrl(value);
  if (
    url === null ||
    url.protocol !== "http:" ||
    !loopbackHostnames.includes(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    !isValidPort(url.port) ||
    url.href !== value
  ) {
    return null;
  }
  return { hostname: url.hostname, pathname: url.pathname };
}

/** Whether a URI is stored as a redirect: https, or http on a loopback host. */
export function isAcceptableRedirectUri(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (parseLoopbackRedirect(value) !== null) return true;
  if (
    value.length > maximumMcpUrlLength ||
    unsafeCharacterPattern.test(value) ||
    value.includes("#")
  ) {
    return false;
  }
  const url = parseUrl(value);
  return (
    url !== null &&
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === ""
  );
}

/**
 * Whether `candidate` is the redirect URI the client registered. Exact string
 * equality, except on loopback, where RFC 8252 section 7.3 lets the client
 * choose a free port at run time: a registered `http://localhost/callback`
 * matches the same host and path on any port.
 */
export function redirectUriMatches(
  candidate: string,
  registered: string,
): boolean {
  const candidateLoopback = parseLoopbackRedirect(candidate);
  const registeredLoopback = parseLoopbackRedirect(registered);
  if (candidateLoopback !== null || registeredLoopback !== null) {
    return (
      candidateLoopback !== null &&
      registeredLoopback !== null &&
      candidateLoopback.hostname === registeredLoopback.hostname &&
      candidateLoopback.pathname === registeredLoopback.pathname
    );
  }
  return candidate === registered && isAcceptableRedirectUri(candidate);
}

/** Whether the configured allow-list admits `candidate`. */
export function redirectUriAllowed(
  candidate: string,
  allowlist: readonly string[],
): boolean {
  return allowlist.some((entry) => redirectUriMatches(candidate, entry));
}

/**
 * A client identifier that names its own metadata document: a canonical https
 * URL with a path, no explicit port, query, fragment or userinfo.
 */
export function isClientMetadataDocumentUrl(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > maximumMcpUrlLength ||
    unsafeCharacterPattern.test(value) ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return false;
  }
  const url = parseUrl(value);
  return (
    url !== null &&
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    url.pathname.length > 1 &&
    url.href === value
  );
}
