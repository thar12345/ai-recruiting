import type {
  ProviderCallContext,
  SendingInfrastructureCallFailure,
  SendingInfrastructurePort,
} from "@provena/application";
import {
  loadWorkflowsConfig,
  type WorkflowsConfig,
} from "@provena/config/workflows";
import {
  selectSuggestedDomains,
  sendingOrderRequestSchema,
  sendingOrderResponseSchema,
  type SendingOrderRequest,
  type SendingOrderResponse,
} from "@provena/contracts";
import {
  contextFromHeaders,
  runWithObservabilityContext,
} from "@provena/observability";

import { bearerTokenMatches } from "../../../../lib/bearer-token";
import {
  createSendingInfrastructure,
  instantlyTelemetry,
} from "../../../../lib/sending-infrastructure";
import { workflowsLogger } from "../../../../observability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Above the provider deadline so a slow call still answers `unverified`. */
export const maxDuration = 15;

const maximumBodyBytes = 8 * 1024;
const providerDeadlineMs = 10_000;

const responseHeaders = { "Cache-Control": "no-store" } as const;

type CompletedRequest = Readonly<{
  mode: SendingOrderRequest["mode"] | null;
  outcome: SendingOrderResponse["outcome"] | null;
  status: 200 | 400 | 401 | 413 | 500 | 503;
}>;

type BoundedBody =
  | Readonly<{ ok: true; text: string }>
  | Readonly<{ ok: false; reason: "too_large" }>;

function log(correlationId: string, completed: CompletedRequest): void {
  workflowsLogger.info(
    {
      correlation_id: correlationId,
      mode: completed.mode,
      outcome: completed.outcome,
      status: completed.status,
    },
    "sending_orders_request_completed",
  );
}

function fixedResponse(
  status: CompletedRequest["status"],
  body: Readonly<Record<string, string>> | null,
): Response {
  if (body === null) {
    return new Response(null, { status, headers: responseHeaders });
  }
  return Response.json(body, { status, headers: responseHeaders });
}

/**
 * Read at most `maximumBodyBytes` from the stream. A declared length above the
 * cap is refused before any byte is read; an undeclared or understated length
 * is caught as the stream is drained.
 */
async function readBoundedBody(request: Request): Promise<BoundedBody> {
  const tooLarge = Object.freeze({ ok: false, reason: "too_large" } as const);
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBodyBytes) {
    return tooLarge;
  }
  if (request.body === null) {
    return Object.freeze({ ok: true, text: "" });
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    receivedBytes += value.byteLength;
    if (receivedBytes > maximumBodyBytes) {
      await reader.cancel();
      return tooLarge;
    }
    chunks.push(value);
  }
  return Object.freeze({
    ok: true,
    text: new TextDecoder().decode(Buffer.concat(chunks)),
  });
}

function parseRequest(text: string): SendingOrderRequest | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = sendingOrderRequestSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

function unverified(
  reason: "not_configured" | "provider_unavailable" | "rate_limited",
): SendingOrderResponse {
  return Object.freeze({ outcome: "unverified" as const, reason });
}

/**
 * A call that did not answer is reported as unverifiable rather than as a
 * product outcome. The worker re-checks at order time, so a transient or
 * unclassified rejection here costs the operator a retry, never a wrong order.
 */
function unverifiedFrom(
  failure: SendingInfrastructureCallFailure,
): SendingOrderResponse {
  if (failure.outcome === "rejected" && failure.kind === "rate_limited") {
    return unverified("rate_limited");
  }
  return unverified("provider_unavailable");
}

/**
 * These calls have no side effect, so the idempotency key and reconciliation
 * tag exist only to satisfy the port; deriving them from the correlation ID
 * keeps a request's calls traceable without inventing a durable claim.
 */
function callContext(
  correlationId: string,
  call: "availability" | "simulation" | "suggestions",
  startedAt: number,
): ProviderCallContext {
  return Object.freeze({
    correlationId,
    deadline: new Date(startedAt + providerDeadlineMs),
    idempotencyKey: `sending-orders:${correlationId}:${call}`,
    providerConnectionId: "instantly-workspace",
    reconciliationTag: `sending-orders:${correlationId}:${call}`,
  });
}

async function checkDomain(
  port: SendingInfrastructurePort,
  domainName: string,
  correlationId: string,
  startedAt: number,
): Promise<SendingOrderResponse> {
  const availability = await port.checkDomainAvailability(
    { domainName },
    callContext(correlationId, "availability", startedAt),
  );
  if (availability.outcome !== "accepted") {
    return unverifiedFrom(availability);
  }
  if (availability.value.available) {
    return Object.freeze({ outcome: "available" as const });
  }
  if (availability.value.reason === "restricted") {
    return Object.freeze({ outcome: "restricted" as const });
  }

  // Suggestions have their own request so their latency cannot hide a known
  // taken verdict behind the web availability deadline.
  return Object.freeze({ outcome: "taken" as const, suggestions: [] });
}

async function suggestDomains(
  port: SendingInfrastructurePort,
  domainName: string,
  correlationId: string,
  startedAt: number,
): Promise<SendingOrderResponse> {
  const suggestions = await port.suggestSimilarDomains(
    { domainName },
    callContext(correlationId, "suggestions", startedAt),
  );
  return Object.freeze({
    outcome: "suggestions" as const,
    suggestions:
      suggestions.outcome === "accepted"
        ? selectSuggestedDomains(suggestions.value)
        : [],
  });
}

async function simulateOrder(
  port: SendingInfrastructurePort,
  request: Extract<SendingOrderRequest, { mode: "simulate" }>,
  correlationId: string,
  startedAt: number,
): Promise<SendingOrderResponse> {
  const simulation = await port.simulateDomainOrder(
    {
      domainName: request.domainName,
      forwardingDomain: request.forwardingDomain,
      mailboxes: request.mailboxes,
      orderType: "dfy",
      product: request.product,
    },
    callContext(correlationId, "simulation", startedAt),
  );
  if (simulation.outcome !== "accepted") {
    return unverifiedFrom(simulation);
  }
  if (simulation.value.valid) {
    return Object.freeze({ outcome: "valid" as const });
  }
  if (simulation.value.reason === "provider_unavailable") {
    return unverified("provider_unavailable");
  }
  return Object.freeze({
    mailboxReasons: simulation.value.mailboxReasons.map(
      ({ localPart, reason }) => Object.freeze({ localPart, reason }),
    ),
    outcome: "invalid" as const,
    reason: simulation.value.reason,
  });
}

async function answer(
  config: WorkflowsConfig,
  request: SendingOrderRequest,
  correlationId: string,
): Promise<SendingOrderResponse> {
  const port = createSendingInfrastructure(config, {
    fetchApi: fetch,
    telemetry: instantlyTelemetry,
  });
  if (port === null) {
    return unverified("not_configured");
  }
  const startedAt = Date.now();
  switch (request.mode) {
    case "domain":
      return checkDomain(port, request.domainName, correlationId, startedAt);
    case "suggestions":
      return suggestDomains(port, request.domainName, correlationId, startedAt);
    case "simulate":
      return simulateOrder(port, request, correlationId, startedAt);
  }
}

async function handle(
  request: Request,
  correlationId: string,
): Promise<Response> {
  let config: WorkflowsConfig;
  try {
    config = loadWorkflowsConfig();
  } catch {
    log(correlationId, { mode: null, outcome: null, status: 503 });
    return fixedResponse(503, { status: "unavailable" });
  }

  if (
    !bearerTokenMatches(
      request.headers.get("authorization"),
      config.internalServiceToken,
    )
  ) {
    log(correlationId, { mode: null, outcome: null, status: 401 });
    return fixedResponse(401, null);
  }

  const body = await readBoundedBody(request);
  if (!body.ok) {
    log(correlationId, { mode: null, outcome: null, status: 413 });
    return fixedResponse(413, { status: "too_large" });
  }

  const parsed = parseRequest(body.text);
  if (parsed === null) {
    log(correlationId, { mode: null, outcome: null, status: 400 });
    return fixedResponse(400, { status: "invalid_request" });
  }

  const response = sendingOrderResponseSchema.safeParse(
    await answer(config, parsed, correlationId),
  );
  if (!response.success) {
    log(correlationId, { mode: parsed.mode, outcome: null, status: 500 });
    return fixedResponse(500, { status: "error" });
  }

  log(correlationId, {
    mode: parsed.mode,
    outcome: response.data.outcome,
    status: 200,
  });
  return Response.json(response.data, {
    status: 200,
    headers: responseHeaders,
  });
}

export function POST(request: Request): Promise<Response> {
  const observability = contextFromHeaders(request.headers);
  return runWithObservabilityContext(observability, () =>
    handle(request, observability.correlation_id),
  );
}
