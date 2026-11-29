import {
  isAcceptableRedirectUri,
  isClientMetadataDocumentUrl,
  isOAuthState,
  isOpaqueToken,
  isPkceVerifier,
  isS256Challenge,
  maximumMcpUrlLength,
  mcpOAuthLifetimeSeconds,
  mcpOAuthScopes,
  normalizeRequestedScopes,
  redirectUriAllowed,
  redirectUriMatches,
  type McpOAuthScope,
} from "@provena/domain";
import {
  mcpClientMetadataDocumentSchema,
  mcpClientRegistrationRequestSchema,
  mcpIssuer,
  mcpResourceUrl,
  type McpClientRegistrationResponse,
  type McpOAuthErrorCode,
  type McpTokenResponse,
} from "@provena/contracts";

export type McpClientKind = "cimd" | "dynamic";

export type McpOAuthClientRecord = Readonly<{
  clientId: string;
  kind: McpClientKind;
  clientName: string | null;
  redirectUris: readonly string[];
}>;

export type McpRegisterClientCommand = Readonly<{
  kind: McpClientKind;
  clientId: string | null;
  clientName: string | null;
  redirectUris: readonly string[];
  metadataChecksum: string;
}>;

export type McpRegisterClientResult =
  | (McpOAuthClientRecord &
      Readonly<{ outcome: "registered"; issuedAt: string }>)
  | Readonly<{ outcome: "invalid_request" }>;

export type McpLoadClientResult =
  | (McpOAuthClientRecord &
      Readonly<{ outcome: "loaded"; metadataFetchedAt: string | null }>)
  | Readonly<{ outcome: "not_found" }>;

export type McpBeginAuthorizationCommand = Readonly<{
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scopes: readonly McpOAuthScope[];
  state: string;
  handleHash: string;
}>;

export type McpBeginAuthorizationResult =
  | Readonly<{ outcome: "accepted"; expiresAt: string }>
  | Readonly<{ outcome: "unknown_client" | "invalid_request" }>;

export type McpExchangeCodeCommand = Readonly<{
  codeHash: string;
  clientId: string;
  redirectUri: string;
  /** The S256 of the verifier the client presented. */
  codeChallenge: string;
  resource: string;
  accessHash: string;
  refreshHash: string;
  correlationId: string;
}>;

export type McpIssuedTokens = Readonly<{
  outcome: "issued";
  scope: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
}>;

export type McpExchangeCodeResult =
  | McpIssuedTokens
  | Readonly<{
      outcome: "invalid_request" | "invalid_client" | "invalid_grant";
    }>;

export type McpRefreshTokenCommand = Readonly<{
  refreshHash: string;
  clientId: string;
  resource: string | null;
  scopes: readonly McpOAuthScope[] | null;
  accessHash: string;
  newRefreshHash: string;
  correlationId: string;
}>;

export type McpRefreshTokenResult =
  | McpIssuedTokens
  | Readonly<{
      outcome:
        | "invalid_request"
        | "invalid_client"
        | "invalid_grant"
        | "invalid_scope";
    }>;

export type McpRevokeGrantCommand = Readonly<{
  tokenHash: string;
  clientId: string | null;
  correlationId: string;
}>;

export type McpRevokeGrantResult = Readonly<{
  outcome: "revoked" | "ignored" | "invalid_request";
}>;

export type McpAuthenticateTokenResult =
  | Readonly<{
      outcome: "authenticated";
      grantId: string;
      connectionId: string;
      companyId: string;
      scopes: readonly McpOAuthScope[];
      accessExpiresAt: string;
    }>
  | Readonly<{ outcome: "unauthenticated" }>;

/** The worker doors behind the connector's OAuth endpoints. */
export interface McpOAuthStore {
  registerMcpOAuthClient(
    command: McpRegisterClientCommand,
  ): Promise<McpRegisterClientResult>;
  loadMcpOAuthClient(clientId: string): Promise<McpLoadClientResult>;
  beginMcpAuthorization(
    command: McpBeginAuthorizationCommand,
  ): Promise<McpBeginAuthorizationResult>;
  exchangeMcpAuthorizationCode(
    command: McpExchangeCodeCommand,
  ): Promise<McpExchangeCodeResult>;
  refreshMcpToken(
    command: McpRefreshTokenCommand,
  ): Promise<McpRefreshTokenResult>;
  revokeMcpGrant(command: McpRevokeGrantCommand): Promise<McpRevokeGrantResult>;
  authenticateMcpToken(
    command: Readonly<{ accessHash: string; resource: string }>,
  ): Promise<McpAuthenticateTokenResult>;
}

export type McpClientMetadataFetchFailure =
  | "blocked_destination"
  | "timeout"
  | "http_status"
  | "unsupported_type"
  | "too_large"
  | "invalid_json"
  | "fetch_failed";

export type McpClientMetadataFetchResult =
  | Readonly<{ ok: true; document: unknown }>
  | Readonly<{ ok: false; reason: McpClientMetadataFetchFailure }>;

/** A bounded read of a client's metadata document. It never runs inside a database transaction. */
export interface McpClientMetadataFetcher {
  fetch(url: string): Promise<McpClientMetadataFetchResult>;
}

export interface McpOAuthCrypto {
  /** 32 random bytes as 43 base64url characters. */
  newToken(): string;
  sha256Hex(value: string): string;
  /** The base64url SHA-256 of a PKCE verifier. */
  s256(verifier: string): string;
}

export type McpOAuthContext = Readonly<{
  /** `MCP_PUBLIC_ORIGIN`: the issuer and, with `/mcp`, the resource. */
  publicOrigin: string;
  /** `APP_ORIGIN`: where the consent page lives. */
  appOrigin: string;
  redirectAllowlist: readonly string[];
}>;

export type McpOAuthDependencies = Readonly<{
  store: McpOAuthStore;
  crypto: McpOAuthCrypto;
  now: () => Date;
}>;

/**
 * Runs `operation` against a store that exists only for the call and is closed
 * when it returns. The authorize command uses one scope per database step, so
 * no connection is held while the command waits on a client's metadata host.
 */
export type McpOAuthStoreScope = <T>(
  operation: (store: McpOAuthStore) => Promise<T>,
) => Promise<T>;

export type McpAuthorizeDependencies = Readonly<{
  withStore: McpOAuthStoreScope;
  crypto: McpOAuthCrypto;
  fetcher: McpClientMetadataFetcher;
  now: () => Date;
}>;

const maximumClientIdLength = maximumMcpUrlLength;
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const metadataMaxAgeMilliseconds =
  mcpOAuthLifetimeSeconds.clientMetadataMaxAge * 1000;

/** The kind a client id has by its shape alone. Safe to log. */
export function classifyMcpClientId(clientId: string): McpClientKind {
  return isClientMetadataDocumentUrl(clientId) ? "cimd" : "dynamic";
}

function isClientId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximumClientIdLength &&
    (isClientMetadataDocumentUrl(value) || uuidPattern.test(value))
  );
}

function uniqueSorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

function metadataChecksum(
  crypto: McpOAuthCrypto,
  name: string | null,
  redirectUris: readonly string[],
): string {
  return crypto.sha256Hex(JSON.stringify({ name, redirectUris }));
}

type ClientDeclaration = Readonly<{
  clientName: string | null;
  redirectUris: readonly string[];
}>;

/** Every redirect URI must be storable and on the configured allow-list. */
function declaration(
  clientName: string | undefined,
  redirectUris: readonly string[],
  context: McpOAuthContext,
): ClientDeclaration | null {
  const unique = uniqueSorted(redirectUris);
  return unique.every(
    (uri) =>
      isAcceptableRedirectUri(uri) &&
      redirectUriAllowed(uri, context.redirectAllowlist),
  )
    ? { clientName: clientName ?? null, redirectUris: unique }
    : null;
}

export type RegisterMcpClientResult =
  | Readonly<{
      outcome: "registered";
      response: McpClientRegistrationResponse;
    }>
  | Readonly<{
      outcome:
        "invalid_client_metadata" | "invalid_redirect_uri" | "unavailable";
    }>;

/**
 * Dynamic client registration for a public client. Anything the allow-list
 * does not admit is refused before a row is written, and an identical
 * registration returns the client it already created.
 */
export async function registerMcpClient(
  dependencies: McpOAuthDependencies,
  context: McpOAuthContext,
  body: unknown,
): Promise<RegisterMcpClientResult> {
  const parsed = mcpClientRegistrationRequestSchema.safeParse(body);
  if (!parsed.success) return { outcome: "invalid_client_metadata" };
  const declared = declaration(
    parsed.data.client_name,
    parsed.data.redirect_uris,
    context,
  );
  if (declared === null) return { outcome: "invalid_redirect_uri" };
  let result: McpRegisterClientResult;
  try {
    result = await dependencies.store.registerMcpOAuthClient({
      kind: "dynamic",
      clientId: null,
      clientName: declared.clientName,
      redirectUris: declared.redirectUris,
      metadataChecksum: metadataChecksum(
        dependencies.crypto,
        declared.clientName,
        declared.redirectUris,
      ),
    });
  } catch {
    return { outcome: "unavailable" };
  }
  if (result.outcome !== "registered") {
    return { outcome: "invalid_client_metadata" };
  }
  return {
    outcome: "registered",
    response: {
      client_id: result.clientId,
      client_id_issued_at: Math.floor(Date.parse(result.issuedAt) / 1000),
      ...(result.clientName === null ? {} : { client_name: result.clientName }),
      redirect_uris: [...result.redirectUris],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
  };
}

export type McpAuthorizePageReason =
  | "invalid_client"
  | "invalid_redirect_uri"
  | "client_metadata_unavailable"
  | "temporarily_unavailable";

export type BeginMcpAuthorizationResult =
  | Readonly<{
      outcome: "redirect";
      location: string;
      clientKind: McpClientKind;
    }>
  | Readonly<{
      outcome: "redirect_error";
      redirectUri: string;
      error: McpOAuthErrorCode;
      state: string | null;
      issuer: string;
      clientKind: McpClientKind;
    }>
  | Readonly<{
      outcome: "error_page";
      reason: McpAuthorizePageReason;
      clientKind: McpClientKind | null;
    }>;

type ResolvedClient =
  | Readonly<{ ok: true; redirectUris: readonly string[] }>
  | Readonly<{ ok: false; reason: McpAuthorizePageReason }>;

function isFresh(fetchedAt: string | null, now: Date): boolean {
  if (fetchedAt === null) return false;
  const age = now.getTime() - Date.parse(fetchedAt);
  return Number.isFinite(age) && age >= 0 && age < metadataMaxAgeMilliseconds;
}

/** Reuse a stored document until it is a day old; otherwise fetch it again. A failed fetch never falls back to the stale copy. */
async function resolveMetadataDocumentClient(
  dependencies: McpAuthorizeDependencies,
  context: McpOAuthContext,
  clientId: string,
): Promise<ResolvedClient> {
  const stored = await dependencies.withStore((store) =>
    store.loadMcpOAuthClient(clientId),
  );
  if (
    stored.outcome === "loaded" &&
    stored.kind === "cimd" &&
    isFresh(stored.metadataFetchedAt, dependencies.now())
  ) {
    return { ok: true, redirectUris: stored.redirectUris };
  }
  // No store is open here: the fetch may wait on a host the caller chose.
  const fetched = await dependencies.fetcher.fetch(clientId);
  if (!fetched.ok) return { ok: false, reason: "client_metadata_unavailable" };
  const document = mcpClientMetadataDocumentSchema.safeParse(fetched.document);
  if (!document.success || document.data.client_id !== clientId) {
    return { ok: false, reason: "invalid_client" };
  }
  const declared = declaration(
    document.data.client_name,
    document.data.redirect_uris,
    context,
  );
  if (declared === null) return { ok: false, reason: "invalid_redirect_uri" };
  const registered = await dependencies.withStore((store) =>
    store.registerMcpOAuthClient({
      kind: "cimd",
      clientId,
      clientName: declared.clientName,
      redirectUris: declared.redirectUris,
      metadataChecksum: metadataChecksum(
        dependencies.crypto,
        declared.clientName,
        declared.redirectUris,
      ),
    }),
  );
  return registered.outcome === "registered"
    ? { ok: true, redirectUris: registered.redirectUris }
    : { ok: false, reason: "invalid_client" };
}

async function resolveClient(
  dependencies: McpAuthorizeDependencies,
  context: McpOAuthContext,
  clientId: string,
): Promise<ResolvedClient> {
  if (classifyMcpClientId(clientId) === "cimd") {
    return resolveMetadataDocumentClient(dependencies, context, clientId);
  }
  const stored = await dependencies.withStore((store) =>
    store.loadMcpOAuthClient(clientId),
  );
  return stored.outcome === "loaded" && stored.kind === "dynamic"
    ? { ok: true, redirectUris: stored.redirectUris }
    : { ok: false, reason: "invalid_client" };
}

const authorizeParameters = Object.freeze([
  "client_id",
  "redirect_uri",
  "response_type",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
  "scope",
] as const);

type AuthorizeParameter = (typeof authorizeParameters)[number];

/** One value per recognised name; a name sent twice is a refusal, not a choice. */
function readAuthorizeQuery(query: URLSearchParams): Readonly<{
  values: Readonly<Partial<Record<AuthorizeParameter, string>>>;
  duplicated: ReadonlySet<AuthorizeParameter>;
}> {
  const values: Partial<Record<AuthorizeParameter, string>> = {};
  const duplicated = new Set<AuthorizeParameter>();
  for (const name of authorizeParameters) {
    const all = query.getAll(name);
    if (all.length > 1) duplicated.add(name);
    const first = all[0];
    if (first !== undefined) values[name] = first;
  }
  return { values, duplicated };
}

/**
 * The browser's entry to sign-in. A client or redirect URI that cannot be
 * trusted ends on an error page and never redirects. Once both are trusted,
 * every other refusal goes back to the client's own redirect URI with the
 * standard error, its state and the issuer. Success stores the request under
 * the hash of a fresh handle and sends the browser to the consent page.
 */
export async function beginMcpAuthorization(
  dependencies: McpAuthorizeDependencies,
  context: McpOAuthContext,
  query: URLSearchParams,
): Promise<BeginMcpAuthorizationResult> {
  const { values, duplicated } = readAuthorizeQuery(query);
  const clientId = values.client_id;
  const redirectUri = values.redirect_uri;
  if (
    duplicated.has("client_id") ||
    duplicated.has("redirect_uri") ||
    !isClientId(clientId)
  ) {
    return {
      outcome: "error_page",
      reason: "invalid_client",
      clientKind: null,
    };
  }
  const clientKind = classifyMcpClientId(clientId);
  let client: ResolvedClient;
  try {
    client = await resolveClient(dependencies, context, clientId);
  } catch {
    return {
      outcome: "error_page",
      reason: "temporarily_unavailable",
      clientKind,
    };
  }
  if (!client.ok) {
    return { outcome: "error_page", reason: client.reason, clientKind };
  }
  if (
    redirectUri === undefined ||
    !isAcceptableRedirectUri(redirectUri) ||
    !redirectUriAllowed(redirectUri, context.redirectAllowlist) ||
    !client.redirectUris.some((registered) =>
      redirectUriMatches(redirectUri, registered),
    )
  ) {
    return {
      outcome: "error_page",
      reason: "invalid_redirect_uri",
      clientKind,
    };
  }

  const issuer = mcpIssuer(context.publicOrigin);
  const state = isOAuthState(values.state) ? values.state : null;
  const refuse = (error: McpOAuthErrorCode): BeginMcpAuthorizationResult => ({
    outcome: "redirect_error",
    redirectUri,
    error,
    state,
    issuer,
    clientKind,
  });
  const challenge = values.code_challenge;
  const resource = values.resource;
  if (duplicated.size > 0) return refuse("invalid_request");
  if (values.response_type !== "code") {
    return refuse(
      values.response_type === undefined
        ? "invalid_request"
        : "unsupported_response_type",
    );
  }
  if (state === null) return refuse("invalid_request");
  if (
    !isS256Challenge(challenge) ||
    values.code_challenge_method !== "S256" ||
    resource === undefined
  ) {
    return refuse("invalid_request");
  }
  if (resource !== mcpResourceUrl(context.publicOrigin)) {
    return refuse("invalid_target");
  }
  const scopes = normalizeRequestedScopes(values.scope);
  if (!scopes.ok) return refuse("invalid_scope");

  const handle = dependencies.crypto.newToken();
  let begun: McpBeginAuthorizationResult;
  try {
    begun = await dependencies.withStore((store) =>
      store.beginMcpAuthorization({
        clientId,
        redirectUri,
        codeChallenge: challenge,
        resource,
        scopes: scopes.scopes,
        state,
        handleHash: dependencies.crypto.sha256Hex(handle),
      }),
    );
  } catch {
    return refuse("temporarily_unavailable");
  }
  if (begun.outcome === "unknown_client") {
    return { outcome: "error_page", reason: "invalid_client", clientKind };
  }
  if (begun.outcome !== "accepted") return refuse("server_error");
  return {
    outcome: "redirect",
    location: `${context.appOrigin}/connect/mcp/authorize/${handle}`,
    clientKind,
  };
}

export type McpTokenErrorCode = Extract<
  McpOAuthErrorCode,
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "invalid_scope"
  | "unsupported_grant_type"
  | "server_error"
>;

export type ExchangeMcpTokenResult =
  | Readonly<{
      outcome: "issued";
      response: McpTokenResponse;
      clientKind: McpClientKind;
    }>
  | Readonly<{
      outcome: "error";
      error: McpTokenErrorCode;
      clientKind: McpClientKind | null;
    }>;

function tokenError(
  error: McpTokenErrorCode,
  clientKind: McpClientKind | null,
): ExchangeMcpTokenResult {
  return { outcome: "error", error, clientKind };
}

function tokenResponse(
  accessToken: string,
  refreshToken: string,
  scope: string,
): McpTokenResponse {
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: mcpOAuthLifetimeSeconds.accessToken,
    refresh_token: refreshToken,
    scope,
  };
}

function parseRefreshScopes(
  raw: string | undefined,
): readonly McpOAuthScope[] | null | "invalid" {
  if (raw === undefined) return null;
  const known = new Set<McpOAuthScope>();
  for (const token of raw.split(" ")) {
    const scope = mcpOAuthScopes.find((candidate) => candidate === token);
    if (scope === undefined) return "invalid";
    known.add(scope);
  }
  return [...known];
}

/**
 * The token endpoint for a public client: a single-use authorization code
 * with its PKCE verifier, or a refresh token. The raw secrets stop here; the
 * store only ever sees their SHA-256.
 */
export async function exchangeMcpToken(
  dependencies: McpOAuthDependencies,
  parameters: Readonly<Record<string, string>>,
  correlationId: string,
): Promise<ExchangeMcpTokenResult> {
  const clientId = parameters.client_id;
  const grantType = parameters.grant_type;
  if (grantType === undefined || !isClientId(clientId)) {
    return tokenError("invalid_request", null);
  }
  const clientKind = classifyMcpClientId(clientId);
  const { crypto, store } = dependencies;
  const accessToken = crypto.newToken();
  const refreshToken = crypto.newToken();

  if (grantType === "authorization_code") {
    const { code, redirect_uri, code_verifier, resource } = parameters;
    if (
      code === undefined ||
      redirect_uri === "" ||
      redirect_uri === undefined ||
      code_verifier === undefined ||
      resource === "" ||
      resource === undefined
    ) {
      return tokenError("invalid_request", clientKind);
    }
    // A value this long can never equal a stored redirect URI or resource.
    if (
      !isOpaqueToken(code) ||
      !isPkceVerifier(code_verifier) ||
      redirect_uri.length > maximumMcpUrlLength ||
      resource.length > maximumMcpUrlLength
    ) {
      return tokenError("invalid_grant", clientKind);
    }
    let result: McpExchangeCodeResult;
    try {
      result = await store.exchangeMcpAuthorizationCode({
        codeHash: crypto.sha256Hex(code),
        clientId,
        redirectUri: redirect_uri,
        codeChallenge: crypto.s256(code_verifier),
        resource,
        accessHash: crypto.sha256Hex(accessToken),
        refreshHash: crypto.sha256Hex(refreshToken),
        correlationId,
      });
    } catch {
      return tokenError("server_error", clientKind);
    }
    return result.outcome === "issued"
      ? {
          outcome: "issued",
          response: tokenResponse(accessToken, refreshToken, result.scope),
          clientKind,
        }
      : tokenError(result.outcome, clientKind);
  }

  if (grantType === "refresh_token") {
    const presented = parameters.refresh_token;
    if (presented === undefined)
      return tokenError("invalid_request", clientKind);
    const scopes = parseRefreshScopes(parameters.scope);
    if (scopes === "invalid") return tokenError("invalid_scope", clientKind);
    const resource = parameters.resource;
    if (resource === "") return tokenError("invalid_request", clientKind);
    if (
      !isOpaqueToken(presented) ||
      (resource !== undefined && resource.length > maximumMcpUrlLength)
    )
      return tokenError("invalid_grant", clientKind);
    let result: McpRefreshTokenResult;
    try {
      result = await store.refreshMcpToken({
        refreshHash: crypto.sha256Hex(presented),
        clientId,
        resource: resource ?? null,
        scopes,
        accessHash: crypto.sha256Hex(accessToken),
        newRefreshHash: crypto.sha256Hex(refreshToken),
        correlationId,
      });
    } catch {
      return tokenError("server_error", clientKind);
    }
    return result.outcome === "issued"
      ? {
          outcome: "issued",
          response: tokenResponse(accessToken, refreshToken, result.scope),
          clientKind,
        }
      : tokenError(result.outcome, clientKind);
  }

  return tokenError("unsupported_grant_type", clientKind);
}

export type RevokeMcpTokenResult =
  | Readonly<{ outcome: "ok"; clientKind: McpClientKind | null }>
  | Readonly<{
      outcome: "invalid_request" | "server_error";
      clientKind: McpClientKind | null;
    }>;

/**
 * RFC 7009. Either token revokes its whole grant. Whether the token existed,
 * was already revoked or belonged to another client is never visible: every
 * well-formed request is answered the same way.
 */
export async function revokeMcpToken(
  dependencies: McpOAuthDependencies,
  parameters: Readonly<Record<string, string>>,
  correlationId: string,
): Promise<RevokeMcpTokenResult> {
  const token = parameters.token;
  const clientId = parameters.client_id;
  const clientKind = isClientId(clientId)
    ? classifyMcpClientId(clientId)
    : null;
  if (token === undefined || token === "") {
    return { outcome: "invalid_request", clientKind };
  }
  if (!isOpaqueToken(token)) return { outcome: "ok", clientKind };
  try {
    const result = await dependencies.store.revokeMcpGrant({
      tokenHash: dependencies.crypto.sha256Hex(token),
      clientId: isClientId(clientId) ? clientId : null,
      correlationId,
    });
    return result.outcome === "invalid_request"
      ? { outcome: "invalid_request", clientKind }
      : { outcome: "ok", clientKind };
  } catch {
    return { outcome: "server_error", clientKind };
  }
}

/**
 * Resolve an access token for the connector endpoint. The token is bound to
 * the connection, Company and resource of its grant; any other case is the
 * same answer.
 */
export async function authenticateMcpToken(
  dependencies: McpOAuthDependencies,
  context: McpOAuthContext,
  accessToken: unknown,
): Promise<McpAuthenticateTokenResult> {
  if (!isOpaqueToken(accessToken)) return { outcome: "unauthenticated" };
  return dependencies.store.authenticateMcpToken({
    accessHash: dependencies.crypto.sha256Hex(accessToken),
    resource: mcpResourceUrl(context.publicOrigin),
  });
}
