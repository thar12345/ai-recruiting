import { createHash, randomUUID } from "node:crypto";

import { loadWorkflowsConfig } from "@provena/config/workflows";
import {
  maximumInstantlyWebhookBodyBytes,
  parseInstantlyWebhookPayload,
} from "@provena/contracts";
import { createDatabase, type SendingWebhookStore } from "@provena/database";
import { deriveInstantlyDeliveryKey } from "@provena/domain";

import { bearerTokenMatches } from "../../../../../lib/bearer-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const responseHeaders = { "Cache-Control": "no-store" } as const;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type IntakeStore = Pick<
  SendingWebhookStore,
  "acceptInstantlyWebhook" | "hasInstantlyWebhookConnection"
> & { readonly close: () => Promise<void> };

export type InstantlyWebhookHandlerDependencies = Readonly<{
  createStore: (databaseUrl: string) => IntakeStore;
  loadConfig: typeof loadWorkflowsConfig;
  now: () => Date;
  randomId: () => string;
}>;

const productionDependencies: InstantlyWebhookHandlerDependencies =
  Object.freeze({
    createStore: (databaseUrl) =>
      createDatabase(databaseUrl, { runtime: "worker" }),
    loadConfig: loadWorkflowsConfig,
    now: () => new Date(),
    randomId: randomUUID,
  });

function response(status: 202 | 400 | 401 | 413 | 503): Response {
  if (status === 202) {
    return Response.json(
      { status: "accepted" },
      { headers: responseHeaders, status },
    );
  }
  if (status === 413) {
    return Response.json(
      { status: "too_large" },
      { headers: responseHeaders, status },
    );
  }
  if (status === 400) {
    return Response.json(
      { status: "invalid_request" },
      { headers: responseHeaders, status },
    );
  }
  if (status === 503) {
    return Response.json(
      { status: "unavailable" },
      { headers: responseHeaders, status },
    );
  }
  return new Response(null, { headers: responseHeaders, status });
}

type BoundedBody =
  | Readonly<{ bytes: Uint8Array; ok: true; text: string }>
  | Readonly<{ ok: false; reason: "invalid_utf8" | "too_large" }>;

async function readBoundedBody(request: Request): Promise<BoundedBody> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > maximumInstantlyWebhookBodyBytes
  ) {
    return Object.freeze({ ok: false, reason: "too_large" });
  }
  if (request.body === null) {
    return Object.freeze({ bytes: new Uint8Array(), ok: true, text: "" });
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maximumInstantlyWebhookBodyBytes) {
      await reader.cancel();
      return Object.freeze({ ok: false, reason: "too_large" });
    }
    chunks.push(chunk.value);
  }
  const bytes = Buffer.concat(chunks);
  try {
    return Object.freeze({
      bytes,
      ok: true,
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    });
  } catch {
    return Object.freeze({ ok: false, reason: "invalid_utf8" });
  }
}

export function createInstantlyWebhookHandler(
  dependencies: InstantlyWebhookHandlerDependencies = productionDependencies,
) {
  return async function handle(
    request: Request,
    connectionPublicId: string,
  ): Promise<Response> {
    let config;
    try {
      config = dependencies.loadConfig();
    } catch {
      return response(503);
    }
    if (config.instantlyWebhookSecret === undefined) return response(503);

    const normalizedPublicId = connectionPublicId.toLowerCase();
    const publicIdIsValid = uuidPattern.test(normalizedPublicId);
    const bearerIsValid = bearerTokenMatches(
      request.headers.get("authorization"),
      config.instantlyWebhookSecret,
    );
    if (!publicIdIsValid || !bearerIsValid) {
      return response(401);
    }

    let store: IntakeStore;
    try {
      store = dependencies.createStore(config.workerDatabaseUrl);
    } catch {
      return response(503);
    }
    try {
      if (!(await store.hasInstantlyWebhookConnection(normalizedPublicId))) {
        return response(401);
      }

      const body = await readBoundedBody(request);
      if (!body.ok) {
        return response(body.reason === "too_large" ? 413 : 400);
      }

      let payload: unknown;
      try {
        payload = JSON.parse(body.text) as unknown;
      } catch {
        return response(400);
      }
      const parsed = parseInstantlyWebhookPayload(payload);
      if (!parsed.ok) return response(400);

      const receivedAt = dependencies.now();
      const accepted = await store.acceptInstantlyWebhook({
        authenticatedAt: receivedAt,
        connectionPublicId: normalizedPublicId,
        correlationId: dependencies.randomId(),
        dedupeKey: await deriveInstantlyDeliveryKey(parsed.value),
        eventType: parsed.value.eventType,
        payload,
        payloadSha256: createHash("sha256").update(body.bytes).digest("hex"),
        receivedAt,
      });
      return accepted.outcome === "connection_not_found"
        ? response(401)
        : response(202);
    } catch {
      return response(503);
    } finally {
      await store.close().catch(() => undefined);
    }
  };
}

const handle = createInstantlyWebhookHandler();

export async function POST(
  request: Request,
  context: RouteContext<"/api/webhooks/instantly/[connectionPublicId]">,
): Promise<Response> {
  const { connectionPublicId } = await context.params;
  return handle(request, connectionPublicId);
}
