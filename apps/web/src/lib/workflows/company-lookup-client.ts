import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import {
  agentCompanyLookupResponseSchema,
  agentCompanyLookupWebTimeoutMilliseconds,
  type AgentCompanyLookupRequest,
  type AgentCompanyLookupResponse,
} from "@provena/contracts";

import { webLogger } from "@/observability";

/**
 * The web app's only way to search for companies for the agent chat: a call to
 * the workflows app's internal route, which holds the provider key and admits
 * each lookup once. The call is never retried, because the provider has no
 * idempotency key and a call that may have been served is not repeated.
 *
 * Nothing here throws. A fault of any kind is an `unavailable` answer, and the
 * log names the failure, never the query or a company.
 */

const companyLookupPath = "/api/internal/company-lookup";

/** Above the workflows route's whole lookup budget, so a slow call is answered, not abandoned. */
export const companyLookupTimeoutMs = agentCompanyLookupWebTimeoutMilliseconds;

export type CompanyLookupConnection = Readonly<{
  internalServiceToken: string;
  workflowsInternalBaseUrl: string;
}>;

export type CompanyLookupClientDependencies = Readonly<{
  fetchApi: typeof fetch;
  loadConnection: () => CompanyLookupConnection;
  timeoutMs: number;
}>;

const unavailable: AgentCompanyLookupResponse = Object.freeze({
  code: "unavailable",
  outcome: "failed",
});

const productionDependencies: CompanyLookupClientDependencies = Object.freeze({
  fetchApi: (input: string | URL | Request, init?: RequestInit) =>
    fetch(input, init),
  loadConnection: () => {
    const config = loadWebServerConfig();
    return Object.freeze({
      internalServiceToken: config.internalServiceToken,
      workflowsInternalBaseUrl: config.workflowsInternalBaseUrl,
    });
  },
  timeoutMs: companyLookupTimeoutMs,
});

type LookupFailure =
  | "configuration_unavailable"
  | "invalid_response"
  | "network_error"
  | "timeout"
  | { status: number };

function describeFetchFailure(error: unknown): LookupFailure {
  return error instanceof Error && error.name === "TimeoutError"
    ? "timeout"
    : "network_error";
}

function logUnavailable(correlationId: string, failure: LookupFailure): void {
  webLogger.warn(
    {
      correlation_id: correlationId,
      failure_code: typeof failure === "string" ? failure : "unexpected_status",
      ...(typeof failure === "string" ? {} : { status: failure.status }),
    },
    "agent_company_lookup_unavailable",
  );
}

export async function requestAgentCompanyLookup(
  request: AgentCompanyLookupRequest,
  correlationId: string,
  dependencies: CompanyLookupClientDependencies = productionDependencies,
): Promise<AgentCompanyLookupResponse> {
  let connection: CompanyLookupConnection;
  try {
    connection = dependencies.loadConnection();
  } catch {
    logUnavailable(correlationId, "configuration_unavailable");
    return unavailable;
  }

  let response: Response;
  try {
    response = await dependencies.fetchApi(
      new URL(companyLookupPath, connection.workflowsInternalBaseUrl).href,
      {
        body: JSON.stringify(request),
        cache: "no-store",
        headers: {
          authorization: `Bearer ${connection.internalServiceToken}`,
          "content-type": "application/json",
          "x-correlation-id": correlationId,
        },
        method: "POST",
        signal: AbortSignal.timeout(dependencies.timeoutMs),
      },
    );
  } catch (error) {
    logUnavailable(correlationId, describeFetchFailure(error));
    return unavailable;
  }

  if (!response.ok) {
    logUnavailable(correlationId, { status: response.status });
    return unavailable;
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    logUnavailable(correlationId, "invalid_response");
    return unavailable;
  }
  const parsed = agentCompanyLookupResponseSchema.safeParse(body);
  if (!parsed.success) {
    logUnavailable(correlationId, "invalid_response");
    return unavailable;
  }
  return parsed.data;
}
