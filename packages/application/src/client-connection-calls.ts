import {
  isClientConnectionCallOutcome,
  isMcpToolName,
  isOpaqueToken,
  maximumClientConnectionCallDurationMilliseconds,
  type ClientConnectionCallOutcome,
  type ClientContextSourceGroup,
  type McpOAuthScope,
} from "@provena/domain";
import { mcpResourceUrl } from "@provena/contracts";

import type { McpOAuthCrypto, McpOAuthStore } from "./mcp-oauth.ts";

/**
 * The only identity tool code ever receives. It comes from the access token's
 * grant, never from anything the assistant sent.
 */
export type McpConnectionScope = Readonly<{
  connectionId: string;
  companyId: string;
}>;

export type AdmitClientConnectionCallResult =
  | Readonly<{ outcome: "admitted" }>
  | Readonly<{
      outcome: "rate_limited";
      window: "minute" | "day";
      retryAfterSeconds: number;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export type RecordClientConnectionCallCommand = McpConnectionScope &
  Readonly<{
    tool: string;
    outcome: ClientConnectionCallOutcome;
    durationMs: number;
    correlationId: string;
  }>;

export type RecordClientConnectionCallResult = Readonly<{
  outcome: "recorded" | "not_found" | "invalid_request";
}>;

export type ClientConnectionStatusLoaded = Readonly<{
  outcome: "loaded";
  companyName: string;
  contactName: string;
  sourceGroups: readonly ClientContextSourceGroup[];
  openRequest: boolean;
}>;

export type LoadClientConnectionStatusResult =
  | ClientConnectionStatusLoaded
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export type RecordReportedContextSourcesCommand = McpConnectionScope &
  Readonly<{
    /** The kinds of source the assistant says it can reach, with no repeats. */
    sourceGroups: readonly ClientContextSourceGroup[];
  }>;

export type RecordReportedContextSourcesResult =
  | Readonly<{
      outcome: "recorded";
      /** What the database stored, sorted by name. */
      sourceGroups: readonly ClientContextSourceGroup[];
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

/** The worker doors behind a connector tool call. */
export interface ClientConnectionCallPort {
  admitClientConnectionCall(
    command: McpConnectionScope,
  ): Promise<AdmitClientConnectionCallResult>;
  recordClientConnectionCall(
    command: RecordClientConnectionCallCommand,
  ): Promise<RecordClientConnectionCallResult>;
  loadClientConnectionStatus(
    command: McpConnectionScope,
  ): Promise<LoadClientConnectionStatusResult>;
  recordReportedContextSources(
    command: RecordReportedContextSourcesCommand,
  ): Promise<RecordReportedContextSourcesResult>;
}

const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isScope(scope: McpConnectionScope): boolean {
  return isUuid(scope.connectionId) && isUuid(scope.companyId);
}

export type McpBearerResult =
  | Readonly<{
      ok: true;
      scope: McpConnectionScope;
      scopes: readonly McpOAuthScope[];
    }>
  | Readonly<{ ok: false; reason: "missing" | "invalid" }>;

const bearerPattern = /^bearer (\S+)$/iu;

/**
 * Resolve an `Authorization` header to one connection and Company. A missing
 * header is told apart from every other failure only so the response can omit
 * the error parameter (RFC 6750 section 3.1); an unknown, expired, revoked,
 * mis-targeted or inactive token is one `invalid`. The raw token goes no
 * further than its hash.
 */
export async function authenticateMcpBearer(
  dependencies: Readonly<{
    store: Pick<McpOAuthStore, "authenticateMcpToken">;
    crypto: Pick<McpOAuthCrypto, "sha256Hex">;
  }>,
  context: Readonly<{ publicOrigin: string }>,
  authorization: string | null,
): Promise<McpBearerResult> {
  if (authorization === null || authorization.trim() === "") {
    return { ok: false, reason: "missing" };
  }
  const token = bearerPattern.exec(authorization)?.[1];
  if (token === undefined || !isOpaqueToken(token)) {
    return { ok: false, reason: "invalid" };
  }
  const result = await dependencies.store.authenticateMcpToken({
    accessHash: dependencies.crypto.sha256Hex(token),
    resource: mcpResourceUrl(context.publicOrigin),
  });
  if (result.outcome !== "authenticated") {
    return { ok: false, reason: "invalid" };
  }
  return {
    ok: true,
    scope: { connectionId: result.connectionId, companyId: result.companyId },
    scopes: result.scopes,
  };
}

export function admitClientConnectionCall(
  port: Pick<ClientConnectionCallPort, "admitClientConnectionCall">,
  scope: McpConnectionScope,
): Promise<AdmitClientConnectionCallResult> {
  if (!isScope(scope)) return Promise.resolve({ outcome: "invalid_request" });
  return port.admitClientConnectionCall({
    connectionId: scope.connectionId,
    companyId: scope.companyId,
  });
}

export function recordClientConnectionCall(
  port: Pick<ClientConnectionCallPort, "recordClientConnectionCall">,
  command: RecordClientConnectionCallCommand,
): Promise<RecordClientConnectionCallResult> {
  if (
    !isScope(command) ||
    !isUuid(command.correlationId) ||
    !isMcpToolName(command.tool) ||
    !isClientConnectionCallOutcome(command.outcome) ||
    !Number.isInteger(command.durationMs) ||
    command.durationMs < 0 ||
    command.durationMs > maximumClientConnectionCallDurationMilliseconds
  ) {
    return Promise.resolve({ outcome: "invalid_request" });
  }
  return port.recordClientConnectionCall({
    connectionId: command.connectionId,
    companyId: command.companyId,
    tool: command.tool,
    outcome: command.outcome,
    durationMs: command.durationMs,
    correlationId: command.correlationId,
  });
}

export function loadClientConnectionStatus(
  port: Pick<ClientConnectionCallPort, "loadClientConnectionStatus">,
  scope: McpConnectionScope,
): Promise<LoadClientConnectionStatusResult> {
  if (!isScope(scope)) return Promise.resolve({ outcome: "invalid_request" });
  return port.loadClientConnectionStatus({
    connectionId: scope.connectionId,
    companyId: scope.companyId,
  });
}
