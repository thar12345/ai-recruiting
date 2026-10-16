import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import {
  sendingOrderResponseSchema,
  type SendingOrderRequest,
  type SendingOrderResponse,
} from "@provena/contracts";

import { webLogger } from "@/observability";

/**
 * The web app's only way to ask the provider anything about a sending order:
 * a call to the workflows app's internal route, which holds the provider key.
 * The route's response carries no price, and the strict contract schema here
 * refuses any body that tries to add one.
 *
 * Nothing here throws. A provider or network fault is an `unverified` answer,
 * because the worker re-checks the order when it places it, so an outage must
 * never keep a CPL from recording the intent.
 */

const sendingOrdersPath = "/api/internal/sending-orders";

/** Below Next's action budget so an outage answers before the form gives up. */
export const sendingOrdersTimeoutMs = 4_000;
// The optional suggestions request runs outside the action queue. Allow the
// worker's ten-second provider deadline plus transport time without delaying
// the availability verdict or subsequent domain checks.
export const sendingSuggestionsTimeoutMs = 12_000;

export type SendingOrdersConnection = Readonly<{
  internalServiceToken: string;
  workflowsInternalBaseUrl: string;
}>;

export type SendingOrdersClientDependencies = Readonly<{
  fetchApi: typeof fetch;
  loadConnection: () => SendingOrdersConnection;
  timeoutMs: number;
  suggestionsTimeoutMs: number;
}>;

const providerUnavailable: SendingOrderResponse = Object.freeze({
  outcome: "unverified",
  reason: "provider_unavailable",
});

const productionDependencies: SendingOrdersClientDependencies = Object.freeze({
  fetchApi: (input: string | URL | Request, init?: RequestInit) =>
    fetch(input, init),
  loadConnection: () => {
    const config = loadWebServerConfig();
    return Object.freeze({
      internalServiceToken: config.internalServiceToken,
      workflowsInternalBaseUrl: config.workflowsInternalBaseUrl,
    });
  },
  timeoutMs: sendingOrdersTimeoutMs,
  suggestionsTimeoutMs: sendingSuggestionsTimeoutMs,
});

type CheckFailure =
  | "configuration_unavailable"
  | "invalid_response"
  | "network_error"
  | "timeout"
  | { status: number };

function describeFetchFailure(error: unknown): CheckFailure {
  return error instanceof Error && error.name === "TimeoutError"
    ? "timeout"
    : "network_error";
}

/** The log names the mode and the failure, never the domain or the people. */
function logUnverified(
  correlationId: string,
  mode: SendingOrderRequest["mode"],
  failure: CheckFailure,
): void {
  webLogger.warn(
    {
      correlation_id: correlationId,
      failure_code: typeof failure === "string" ? failure : "unexpected_status",
      mode,
      ...(typeof failure === "string" ? {} : { status: failure.status }),
    },
    "sending_orders_check_unverified",
  );
}

async function parseResponse(
  response: Response,
): Promise<SendingOrderResponse | null> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return null;
  }
  const parsed = sendingOrderResponseSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

export async function requestSendingOrderCheck(
  request: SendingOrderRequest,
  correlationId: string,
  dependencies: SendingOrdersClientDependencies = productionDependencies,
): Promise<SendingOrderResponse> {
  let connection: SendingOrdersConnection;
  try {
    connection = dependencies.loadConnection();
  } catch {
    logUnverified(correlationId, request.mode, "configuration_unavailable");
    return providerUnavailable;
  }

  let response: Response;
  try {
    response = await dependencies.fetchApi(
      new URL(sendingOrdersPath, connection.workflowsInternalBaseUrl).href,
      {
        body: JSON.stringify(request),
        cache: "no-store",
        headers: {
          authorization: `Bearer ${connection.internalServiceToken}`,
          "content-type": "application/json",
          "x-correlation-id": correlationId,
        },
        method: "POST",
        signal: AbortSignal.timeout(
          request.mode === "suggestions"
            ? dependencies.suggestionsTimeoutMs
            : dependencies.timeoutMs,
        ),
      },
    );
  } catch (error) {
    logUnverified(correlationId, request.mode, describeFetchFailure(error));
    return providerUnavailable;
  }

  if (!response.ok) {
    logUnverified(correlationId, request.mode, { status: response.status });
    return providerUnavailable;
  }

  const parsed = await parseResponse(response);
  if (parsed === null) {
    logUnverified(correlationId, request.mode, "invalid_response");
    return providerUnavailable;
  }
  return parsed;
}
