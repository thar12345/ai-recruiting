import { randomUUID } from "node:crypto";

import { createMcpHandler } from "@modelcontextprotocol/server";
import {
  authenticateMcpBearer,
  type ClientConnectionCallPort,
  type McpOAuthCrypto,
  type McpOAuthStore,
} from "@provena/application";
import { createDatabase } from "@provena/database";
import { mcpScopeContextWrite } from "@provena/domain";
import { runWithObservabilityContext } from "@provena/observability";

import { createMcpOAuthCrypto } from "../../lib/mcp-oauth-crypto";
import {
  loadMcpOAuthRuntime,
  type McpOAuthRuntime,
} from "../../lib/mcp-oauth-runtime";
import { readBoundedBody } from "../../lib/bounded-body";
import { newMcpRequestTrace, type McpRequestTrace } from "../../mcp/contract";
import {
  bufferedNoStoreResponse,
  forbiddenOriginResponse,
  insufficientScopeResponse,
  internalErrorResponse,
  notFoundResponse,
  tooLargeResponse,
  unauthenticatedResponse,
} from "../../mcp/http";
import { createProvenaMcpServer } from "../../mcp/server";
import { workflowsLogger } from "../../observability";

/** Requests over this are refused before anything is parsed or any database is opened. */
export const maximumMcpRequestBytes = 512 * 1024;

export type McpEndpointDatabase = Pick<McpOAuthStore, "authenticateMcpToken"> &
  ClientConnectionCallPort &
  Readonly<{ close: () => Promise<void> }>;

/** A closed code for how a request ended. Never a value the caller sent. */
export type McpRequestOutcome =
  | "not_found"
  | "forbidden_origin"
  | "too_large"
  | "unauthenticated"
  | "insufficient_scope"
  | "served"
  | "error";

export type McpRequestLogEntry = Readonly<{
  correlationId: string;
  status: number;
  outcome: McpRequestOutcome;
  durationMs: number;
  trace: Readonly<McpRequestTrace>;
}>;

export type McpEndpointDependencies = Readonly<{
  /** The runtime when the gate is exactly on and the configuration is valid; otherwise null. */
  loadRuntime: () => McpOAuthRuntime | null;
  openDatabase: (databaseUrl: string) => McpEndpointDatabase;
  crypto: Pick<McpOAuthCrypto, "sha256Hex">;
  now: () => Date;
  /** Generated here, never read from a header: the public caller must not choose it. */
  newCorrelationId: () => string;
  log: (entry: McpRequestLogEntry) => void;
}>;

/** One line per request. It carries closed codes and counts, never an argument, a token or a header. */
export function logMcpRequest(entry: McpRequestLogEntry): void {
  workflowsLogger.info(
    {
      correlation_id: entry.correlationId,
      status: entry.status,
      outcome: entry.outcome,
      era: entry.trace.era,
      tool: entry.trace.tool,
      tool_outcome: entry.trace.toolOutcome,
      tool_call_count: entry.trace.toolCallCount,
      record_failure_count: entry.trace.recordFailureCount,
      sdk_error: entry.trace.sdkError,
      duration_ms: entry.durationMs,
    },
    "mcp_request_completed",
  );
}

export const productionMcpEndpointDependencies: McpEndpointDependencies =
  Object.freeze({
    loadRuntime: loadMcpOAuthRuntime,
    openDatabase: (databaseUrl) =>
      createDatabase(databaseUrl, { runtime: "worker" }),
    crypto: createMcpOAuthCrypto(),
    now: () => new Date(),
    newCorrelationId: randomUUID,
    log: logMcpRequest,
  });

type Answer = Readonly<{ response: Response; outcome: McpRequestOutcome }>;

/** The headers the SDK sees: never the credential, a cookie or a length that no longer matches. */
function forwardedHeaders(headers: Headers): Headers {
  const forwarded = new Headers(headers);
  for (const name of [
    "authorization",
    "cookie",
    "content-length",
    "transfer-encoding",
  ]) {
    forwarded.delete(name);
  }
  return forwarded;
}

async function answer(
  dependencies: McpEndpointDependencies,
  request: Request,
  correlationId: string,
  trace: McpRequestTrace,
  open: (databaseUrl: string) => McpEndpointDatabase,
): Promise<Answer> {
  const runtime = dependencies.loadRuntime();
  if (runtime === null) {
    return { response: notFoundResponse(), outcome: "not_found" };
  }
  const { publicOrigin } = runtime.context;

  const origin = request.headers.get("origin");
  if (origin !== null && origin !== publicOrigin) {
    return { response: forbiddenOriginResponse(), outcome: "forbidden_origin" };
  }

  let text = "";
  if (request.method === "POST") {
    const body = await readBoundedBody(request, maximumMcpRequestBytes);
    if (!body.ok) {
      return { response: tooLargeResponse(), outcome: "too_large" };
    }
    text = body.text;
  }

  const database = open(runtime.databaseUrl);
  const authorization = request.headers.get("authorization");
  const bearer = await authenticateMcpBearer(
    { store: database, crypto: dependencies.crypto },
    { publicOrigin },
    authorization,
  );
  if (!bearer.ok) {
    return {
      response: unauthenticatedResponse(
        publicOrigin,
        bearer.reason === "invalid",
      ),
      outcome: "unauthenticated",
    };
  }
  if (!bearer.scopes.includes(mcpScopeContextWrite)) {
    return {
      response: insufficientScopeResponse(publicOrigin),
      outcome: "insufficient_scope",
    };
  }

  // A handler and a server are built for this request alone: nothing lives
  // between requests, so any instance can serve the next call.
  const handler = createMcpHandler(
    (context) =>
      createProvenaMcpServer({
        scope: bearer.scope,
        ports: database,
        trace,
        correlationId,
        now: dependencies.now,
        era: context.era,
      }),
    {
      legacy: "stateless",
      maxRequestBodySize: maximumMcpRequestBytes,
      maxSubscriptions: 0,
      keepAliveMs: 0,
      onerror: () => {
        trace.sdkError = true;
      },
    },
  );
  const forwarded = new Request(request.url, {
    method: request.method,
    headers: forwardedHeaders(request.headers),
    ...(request.method === "POST" ? { body: text } : {}),
    signal: request.signal,
  });
  return {
    response: await bufferedNoStoreResponse(await handler.fetch(forwarded)),
    outcome: "served",
  };
}

/**
 * The connector endpoint. The order is fixed: the gate, the origin, the size
 * cap, the bearer token and its scope, then the protocol. Each request opens a
 * worker database that is always closed, builds its own protocol handler, and
 * writes one log line. It never throws.
 */
export function createMcpEndpointHandler(
  dependencies: McpEndpointDependencies,
): (request: Request) => Promise<Response> {
  return (request) => {
    const correlationId = dependencies.newCorrelationId();
    return runWithObservabilityContext(
      { correlation_id: correlationId, request_id: correlationId },
      async () => {
        const started = dependencies.now().getTime();
        const trace = newMcpRequestTrace();
        const opened: { database: McpEndpointDatabase | null } = {
          database: null,
        };
        let result: Answer;
        try {
          result = await answer(
            dependencies,
            request,
            correlationId,
            trace,
            (databaseUrl) => {
              opened.database = dependencies.openDatabase(databaseUrl);
              return opened.database;
            },
          );
        } catch {
          result = { response: internalErrorResponse(), outcome: "error" };
        } finally {
          await opened.database?.close().catch(() => undefined);
        }
        try {
          dependencies.log({
            correlationId,
            status: result.response.status,
            outcome: result.outcome,
            durationMs: Math.max(0, dependencies.now().getTime() - started),
            trace,
          });
        } catch {
          // A failing log sink must not change what the caller is told.
        }
        return result.response;
      },
    );
  };
}
