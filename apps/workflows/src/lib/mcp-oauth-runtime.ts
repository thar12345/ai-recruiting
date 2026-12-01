import { randomUUID } from "node:crypto";

import type {
  McpClientMetadataFetcher,
  McpOAuthContext,
  McpOAuthCrypto,
  McpOAuthStore,
} from "@provena/application";
import { loadWorkflowsConfig } from "@provena/config/workflows";
import { createDatabase } from "@provena/database";
import { createMcpClientMetadataFetcher } from "@provena/integrations/mcp-client-metadata";
import { runWithObservabilityContext } from "@provena/observability";

import { workflowsLogger } from "../observability";
import { createMcpOAuthCrypto } from "./mcp-oauth-crypto";
import {
  emptyResponse,
  errorPageResponse,
  notFound,
  oauthErrorResponse,
  type McpOAuthEndpoint,
  type McpOAuthLogEntry,
} from "./mcp-oauth-http";

export type McpOAuthDatabase = McpOAuthStore &
  Readonly<{ close: () => Promise<void> }>;

export type McpOAuthRuntime = Readonly<{
  context: McpOAuthContext;
  databaseUrl: string;
}>;

export type McpOAuthRouteDependencies = Readonly<{
  /** The runtime when the gate is exactly on and the configuration is valid; otherwise null. */
  loadRuntime: () => McpOAuthRuntime | null;
  openStore: (databaseUrl: string) => McpOAuthDatabase;
  fetcher: McpClientMetadataFetcher;
  crypto: McpOAuthCrypto;
  now: () => Date;
  /** Generated here, never read from a header: the public caller must not choose it. */
  newCorrelationId: () => string;
}>;

/**
 * The gate. Any other value than the exact `1`, and any configuration that
 * fails to load, is the same as off: the caller cannot tell them apart and
 * every route answers 404.
 */
export function loadMcpOAuthRuntime(): McpOAuthRuntime | null {
  try {
    const config = loadWorkflowsConfig();
    if (config.mcpConnect === undefined) return null;
    return Object.freeze({
      context: Object.freeze({
        publicOrigin: config.mcpConnect.publicOrigin,
        appOrigin: config.appOrigin,
        redirectAllowlist: config.mcpConnect.redirectAllowlist,
      }),
      databaseUrl: config.workerDatabaseUrl,
    });
  } catch {
    return null;
  }
}

export const productionMcpOAuthDependencies: McpOAuthRouteDependencies =
  Object.freeze({
    loadRuntime: loadMcpOAuthRuntime,
    openStore: (databaseUrl) =>
      createDatabase(databaseUrl, { runtime: "worker" }),
    fetcher: createMcpClientMetadataFetcher(),
    crypto: createMcpOAuthCrypto(),
    now: () => new Date(),
    newCorrelationId: randomUUID,
  });

/** One line per request. It names the endpoint and a closed outcome, never a value the caller sent. */
export function logMcpOAuthRequest(entry: McpOAuthLogEntry): void {
  workflowsLogger.info(
    {
      endpoint: entry.endpoint,
      outcome: entry.outcome,
      status: entry.status,
      client_kind: entry.clientKind,
      correlation_id: entry.correlationId,
    },
    "mcp_oauth_request_completed",
  );
}

export type McpOAuthResult = Readonly<{
  response: Response;
  outcome: string;
  clientKind: McpOAuthLogEntry["clientKind"];
}>;

/** What answers when nothing the route intended to say could be said. */
function unexpectedFailure(endpoint: McpOAuthEndpoint): Response {
  switch (endpoint) {
    case "authorize":
      return errorPageResponse(503);
    case "register":
    case "token":
    case "revoke":
      return oauthErrorResponse("server_error", 503);
    default:
      return emptyResponse(500);
  }
}

/**
 * The frame every OAuth route shares: the gate, one correlation id, one log
 * line, and a closed answer if the route itself throws.
 */
export async function handleMcpOAuthRequest(
  dependencies: McpOAuthRouteDependencies,
  endpoint: McpOAuthEndpoint,
  run: (
    runtime: McpOAuthRuntime,
    correlationId: string,
  ) => Promise<McpOAuthResult> | McpOAuthResult,
): Promise<Response> {
  const correlationId = dependencies.newCorrelationId();
  return runWithObservabilityContext(
    { correlation_id: correlationId, request_id: correlationId },
    async () => {
      const runtime = dependencies.loadRuntime();
      if (runtime === null) {
        logMcpOAuthRequest({
          endpoint,
          outcome: "gate_closed",
          status: 404,
          clientKind: null,
          correlationId,
        });
        return notFound();
      }
      let result: McpOAuthResult;
      try {
        result = await run(runtime, correlationId);
      } catch {
        const response = unexpectedFailure(endpoint);
        logMcpOAuthRequest({
          endpoint,
          outcome: "unexpected_failure",
          status: response.status,
          clientKind: null,
          correlationId,
        });
        return response;
      }
      logMcpOAuthRequest({
        endpoint,
        outcome: result.outcome,
        status: result.response.status,
        clientKind: result.clientKind,
        correlationId,
      });
      return result.response;
    },
  );
}

/** Run `operation` against a worker database that is always closed afterwards. */
export async function withMcpOAuthStore<T>(
  dependencies: McpOAuthRouteDependencies,
  runtime: McpOAuthRuntime,
  operation: (store: McpOAuthStore) => Promise<T>,
): Promise<T> {
  const database = dependencies.openStore(runtime.databaseUrl);
  try {
    return await operation(database);
  } finally {
    await database.close().catch(() => undefined);
  }
}
