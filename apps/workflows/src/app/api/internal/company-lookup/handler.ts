import { randomUUID } from "node:crypto";

import {
  runAgentCompanyLookup,
  type AgentCompanyLookupPort,
  type SourcingChatExaAdmission,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import {
  loadWorkflowsConfig,
  type WorkflowsConfig,
} from "@provena/config/workflows";
import {
  agentCompanyLookupRequestSchema,
  agentCompanyLookupResponseSchema,
  type AgentCompanyLookupRequest,
  type AgentCompanyLookupResponse,
} from "@provena/contracts";
import { createDatabase } from "@provena/database";
import {
  contextFromHeaders,
  runWithObservabilityContext,
} from "@provena/observability";

import { bearerTokenMatches } from "../../../../lib/bearer-token";
import { readBoundedBody } from "../../../../lib/bounded-body";
import { createExaSourcingPorts } from "../../../../lib/exa-sourcing-search";
import { workflowsLogger } from "../../../../observability";

const maximumBodyBytes = 4 * 1024;
const responseHeaders = { "Cache-Control": "no-store" } as const;

type CompletedRequest = Readonly<{
  companyCount: number | null;
  costRecorded: boolean | null;
  droppedCount: number | null;
  outcome: AgentCompanyLookupResponse["outcome"] | null;
  reason: string | null;
  status: 200 | 400 | 401 | 413 | 500 | 503;
}>;

/** What the lookup needs from the worker database, and how it is closed. */
type LookupDatabase = AgentCompanyLookupPort &
  SourcingChatExaAdmission &
  Readonly<{ close: () => Promise<void> }>;

export type CompanyLookupRouteDependencies = Readonly<{
  createLookup: (config: WorkflowsConfig) => SourcingCompanyLookupPort;
  loadConfig: typeof loadWorkflowsConfig;
  newCorrelationId: () => string;
  openDatabase: (databaseUrl: string) => LookupDatabase;
}>;

export const productionCompanyLookupDependencies: CompanyLookupRouteDependencies =
  Object.freeze({
    createLookup: (config) => createExaSourcingPorts(config).companyLookup,
    loadConfig: loadWorkflowsConfig,
    newCorrelationId: randomUUID,
    openDatabase: (databaseUrl) =>
      createDatabase(databaseUrl, { runtime: "worker" }),
  });

/** The log names the outcome and counts, never the query or a company. */
function log(correlationId: string, completed: CompletedRequest): void {
  workflowsLogger.info(
    {
      company_count: completed.companyCount,
      correlation_id: correlationId,
      cost_recorded: completed.costRecorded,
      dropped_count: completed.droppedCount,
      outcome: completed.outcome,
      reason: completed.reason,
      status: completed.status,
    },
    "agent_company_lookup_completed",
  );
}

const none = Object.freeze({
  companyCount: null,
  costRecorded: null,
  droppedCount: null,
  outcome: null,
  reason: null,
});

function fixedResponse(
  status: CompletedRequest["status"],
  body: Readonly<Record<string, string>> | null,
): Response {
  if (body === null) {
    return new Response(null, { status, headers: responseHeaders });
  }
  return Response.json(body, { status, headers: responseHeaders });
}

function parseRequest(text: string): AgentCompanyLookupRequest | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = agentCompanyLookupRequestSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

type Answer = Readonly<{
  costRecorded: boolean | null;
  response: AgentCompanyLookupResponse;
}>;

async function answer(
  dependencies: CompanyLookupRouteDependencies,
  config: WorkflowsConfig,
  request: AgentCompanyLookupRequest,
  correlationId: string,
): Promise<Answer> {
  // No key means no provider: answer before the gate or the turn's cap is
  // touched, so a lookup that cannot be sent is never counted as sent.
  if (config.exaApiKey === undefined) {
    return {
      costRecorded: null,
      response: { code: "unavailable", outcome: "failed" },
    };
  }
  const database = dependencies.openDatabase(config.workerDatabaseUrl);
  try {
    const result = await runAgentCompanyLookup(
      {
        admission: database,
        doors: database,
        lookup: dependencies.createLookup(config),
      },
      { ...request, correlationId },
    );
    return {
      costRecorded: result.costRecorded,
      response: result.ok
        ? {
            companies: [...result.companies],
            droppedCount: result.droppedCount,
            outcome: "found",
          }
        : { code: result.code, outcome: "failed" },
    };
  } finally {
    await database.close().catch(() => undefined);
  }
}

async function handle(
  dependencies: CompanyLookupRouteDependencies,
  request: Request,
  correlationId: string,
): Promise<Response> {
  let config: WorkflowsConfig;
  try {
    config = dependencies.loadConfig();
  } catch {
    log(correlationId, { ...none, status: 503 });
    return fixedResponse(503, { status: "unavailable" });
  }

  if (
    !bearerTokenMatches(
      request.headers.get("authorization"),
      config.internalServiceToken,
    )
  ) {
    log(correlationId, { ...none, status: 401 });
    return fixedResponse(401, null);
  }

  const body = await readBoundedBody(request, maximumBodyBytes);
  if (!body.ok) {
    log(correlationId, { ...none, status: 413 });
    return fixedResponse(413, { status: "too_large" });
  }

  const parsed = parseRequest(body.text);
  if (parsed === null) {
    log(correlationId, { ...none, status: 400 });
    return fixedResponse(400, { status: "invalid_request" });
  }

  let completed: Answer;
  try {
    completed = await answer(dependencies, config, parsed, correlationId);
  } catch {
    log(correlationId, { ...none, reason: "lookup_failed", status: 500 });
    return fixedResponse(500, { status: "error" });
  }
  const response = agentCompanyLookupResponseSchema.safeParse(
    completed.response,
  );
  if (!response.success) {
    log(correlationId, { ...none, reason: "response_invalid", status: 500 });
    return fixedResponse(500, { status: "error" });
  }

  log(correlationId, {
    companyCount:
      response.data.outcome === "found" ? response.data.companies.length : null,
    costRecorded: completed.costRecorded,
    droppedCount:
      response.data.outcome === "found" ? response.data.droppedCount : null,
    outcome: response.data.outcome,
    reason: response.data.outcome === "failed" ? response.data.code : null,
    status: 200,
  });
  return Response.json(response.data, {
    status: 200,
    headers: responseHeaders,
  });
}

export function createCompanyLookupHandler(
  dependencies: CompanyLookupRouteDependencies,
): (request: Request) => Promise<Response> {
  return (request) => {
    const observability = contextFromHeaders(request.headers);
    return runWithObservabilityContext(observability, () =>
      handle(dependencies, request, observability.correlation_id),
    );
  };
}
