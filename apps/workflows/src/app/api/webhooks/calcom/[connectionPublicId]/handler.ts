import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import { loadWorkflowsConfig } from "@provena/config/workflows";
import {
  maximumCalcomWebhookBodyBytes,
  projectCalcomWebhook,
} from "@provena/contracts";
import {
  createDatabase,
  type BookingWebhookIntakeStore,
} from "@provena/database";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";
import { createCalcomBookingAdapter } from "@provena/integrations/calcom/execution";

const responseHeaders = { "Cache-Control": "no-store" } as const;
/** Only the projection is used here: it makes no provider call. */
const calcomAdapter = createCalcomBookingAdapter({
  fetchApi: fetch,
  oauth: null,
});
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const signaturePattern = /^(?:sha256=)?([0-9a-f]{64})$/iu;

type IntakeStore = Pick<
  BookingWebhookIntakeStore,
  "loadBookingWebhookSecret" | "acceptBookingWebhook"
> & {
  readonly close: () => Promise<void>;
};

export type CalcomWebhookHandlerDependencies = Readonly<{
  createStore: (databaseUrl: string) => IntakeStore;
  loadConfig: typeof loadWorkflowsConfig;
  now: () => Date;
  randomId: () => string;
}>;

const productionDependencies: CalcomWebhookHandlerDependencies = Object.freeze({
  createStore: (databaseUrl) =>
    createDatabase(databaseUrl, { runtime: "worker" }),
  loadConfig: loadWorkflowsConfig,
  now: () => new Date(),
  randomId: randomUUID,
});

function response(status: 202 | 400 | 401 | 413 | 503): Response {
  const body =
    status === 202
      ? { status: "accepted" }
      : status === 400
        ? { status: "invalid_request" }
        : status === 413
          ? { status: "too_large" }
          : status === 503
            ? { status: "unavailable" }
            : null;
  return body === null
    ? new Response(null, { headers: responseHeaders, status })
    : Response.json(body, { headers: responseHeaders, status });
}

async function readBoundedBody(
  request: Request,
): Promise<Readonly<{ ok: true; bytes: Buffer }> | Readonly<{ ok: false }>> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumCalcomWebhookBodyBytes)
    return { ok: false };
  if (request.body === null) return { ok: true, bytes: Buffer.alloc(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maximumCalcomWebhookBodyBytes) {
      await reader.cancel();
      return { ok: false };
    }
    chunks.push(chunk.value);
  }
  return { ok: true, bytes: Buffer.concat(chunks) };
}

/** cal.com signs the raw body with HMAC-SHA256 under the webhook's secret. */
export function calcomSignatureMatches(
  header: string | null,
  secret: string,
  body: Buffer,
): boolean {
  const match = header === null ? null : signaturePattern.exec(header.trim());
  if (match?.[1] === undefined) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const received = Buffer.from(match[1], "hex");
  return (
    received.byteLength === expected.byteLength &&
    timingSafeEqual(received, expected)
  );
}

/**
 * cal.com booking webhooks. The connection's own secret is loaded and the
 * signature over the raw bytes is checked before the body is parsed; only a
 * minimized projection is stored, and processing happens later from the inbox.
 */
export function createCalcomWebhookHandler(
  dependencies: CalcomWebhookHandlerDependencies = productionDependencies,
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
    if (config.calcomTokenEncryptionKey === undefined) return response(503);
    const publicId = connectionPublicId.toLowerCase();
    if (!uuidPattern.test(publicId)) return response(401);
    const body = await readBoundedBody(request);
    if (!body.ok) return response(413);

    let store: IntakeStore;
    try {
      store = dependencies.createStore(config.workerDatabaseUrl);
    } catch {
      return response(503);
    }
    try {
      const envelope = await store.loadBookingWebhookSecret("calcom", publicId);
      if (envelope === null) return response(401);
      const secret = createBookingSecretCipher("calcom", [
        { version: 1, key: config.calcomTokenEncryptionKey },
      ]).decrypt("webhook_secret", envelope);
      if (
        secret === null ||
        !calcomSignatureMatches(
          request.headers.get("x-cal-signature-256"),
          secret,
          body.bytes,
        )
      )
        return response(401);

      let payload: unknown;
      try {
        payload = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(body.bytes),
        ) as unknown;
      } catch {
        return response(400);
      }
      const delivery = projectCalcomWebhook(payload);
      // cal.com's ping and any trigger Provena did not subscribe to are
      // acknowledged so cal.com does not retry them, and nothing is stored.
      if (!delivery.ok)
        return delivery.reason === "unsupported_trigger"
          ? response(202)
          : response(400);
      // The inbox holds the booking in the common shape every provider's
      // adapter projects to; the SQL that applies it reads either shape, so
      // workers on both sides of a release process the same rows.
      const booking = calcomAdapter.projectPayload(payload);
      if (booking === null) return response(400);
      const receivedAt = dependencies.now();
      const stored = JSON.stringify(booking);
      const accepted = await store.acceptBookingWebhook("calcom", {
        connectionPublicId: publicId,
        eventType: delivery.trigger,
        booking,
        payloadSha256: createHash("sha256").update(stored).digest("hex"),
        dedupeKey: createHash("sha256")
          .update(
            [
              delivery.trigger,
              delivery.booking.uid,
              delivery.booking.providerUpdatedAt ??
                delivery.createdAt ??
                stored,
            ].join("\u0000"),
          )
          .digest("hex"),
        authenticatedAt: receivedAt,
        receivedAt,
        correlationId: dependencies.randomId(),
      });
      if (accepted === "connection_not_found") return response(401);
      if (accepted === "invalid_request") return response(400);
      return response(202);
    } catch {
      return response(503);
    } finally {
      await store.close().catch(() => undefined);
    }
  };
}
