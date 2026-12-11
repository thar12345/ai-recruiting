import { createHash, randomUUID } from "node:crypto";

import {
  isCalendlyWebhookEvent,
  maximumCalendlyWebhookBodyBytes,
  parseCalendlyWebhookEnvelope,
  projectCalendlyInvitee,
  type CalendlyBookingProjection,
  type CalendlyWebhookEvent,
} from "@provena/contracts";
import { loadWorkflowsConfig } from "@provena/config/workflows";
import {
  createDatabase,
  type BookingWebhookIntakeStore,
} from "@provena/database";
import { createBookingSecretCipher } from "@provena/integrations/booking-sync/execution";
import { verifyCalendlyWebhookSignature } from "@provena/integrations/calendly/execution";

import { readBoundedRequestBytes } from "../../../../../lib/bounded-request-body";

const responseHeaders = { "Cache-Control": "no-store" } as const;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * What the route knows about a connection's webhook. `gone` is a connection
 * known to be disconnected or revoked; `unknown` is any id it cannot place.
 */
export type CalendlyWebhookTarget =
  | Readonly<{
      outcome: "live";
      connectionId: string;
      secretEnvelope: string;
      subscriptionCreator: string | null;
    }>
  | Readonly<{ outcome: "gone" }>
  | Readonly<{ outcome: "unknown" }>;

export type CalendlyWebhookAcceptInput = Readonly<{
  connectionPublicId: string;
  eventType: CalendlyWebhookEvent;
  payload: CalendlyBookingProjection;
  payloadSha256: string;
  dedupeKey: string;
  authenticatedAt: Date;
  receivedAt: Date;
  correlationId: string;
}>;

export type CalendlyWebhookAcceptOutcome =
  "accepted" | "duplicate" | "connection_not_found" | "invalid_request";

export type CalendlyWebhookIntakeStore = Readonly<{
  /** Throws when the lookup itself fails. */
  loadTarget: (publicId: string) => Promise<CalendlyWebhookTarget>;
  accept: (
    input: CalendlyWebhookAcceptInput,
  ) => Promise<CalendlyWebhookAcceptOutcome>;
  close: () => Promise<void>;
}>;

export type CalendlyWebhookHandlerDependencies = Readonly<{
  /** Throws when the store or its configuration is unavailable. */
  openStore: () => CalendlyWebhookIntakeStore;
  /** The plaintext signing key, or null when the envelope does not open. */
  decryptSigningKey: (envelope: string) => string | null;
  now: () => Date;
  randomId: () => string;
}>;

type Status = 202 | 400 | 401 | 410 | 413 | 503;

function response(status: Status): Response {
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

/**
 * Calendly invitee webhooks. The connection's own signing key is loaded and
 * the signature over the raw bytes is checked before the body is parsed; the
 * delivery must come from the subscription's creator, and only a minimized
 * projection is stored. Processing happens later from the inbox.
 */
export function createCalendlyWebhookHandler(
  dependencies: CalendlyWebhookHandlerDependencies,
) {
  return async function handle(
    request: Request,
    connectionPublicId: string,
  ): Promise<Response> {
    const publicId = connectionPublicId.toLowerCase();
    if (!uuidPattern.test(publicId)) return response(401);
    const body = await readBoundedRequestBytes(
      request,
      maximumCalendlyWebhookBodyBytes,
    );
    if (!body.ok) return response(413);

    let store: CalendlyWebhookIntakeStore;
    try {
      store = dependencies.openStore();
    } catch {
      return response(503);
    }
    try {
      const target = await store.loadTarget(publicId);
      // 410 makes Calendly delete the subscription, so it is kept for a
      // connection Provena knows it has let go of.
      if (target.outcome === "gone") return response(410);
      if (target.outcome === "unknown") return response(401);
      const signingKey = dependencies.decryptSigningKey(target.secretEnvelope);
      if (signingKey === null) return response(401);
      const receivedAt = dependencies.now();
      const signature = verifyCalendlyWebhookSignature({
        header: request.headers.get("calendly-webhook-signature"),
        signingKey,
        rawBody: body.bytes,
        now: receivedAt,
      });
      if (!signature.ok) return response(401);

      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(body.bytes),
        ) as unknown;
      } catch {
        return response(400);
      }
      const envelope = parseCalendlyWebhookEnvelope(parsedBody);
      if (envelope === null) return response(400);
      if (
        target.subscriptionCreator === null ||
        envelope.created_by !== target.subscriptionCreator
      )
        return response(401);
      // Any event Provena did not subscribe to is acknowledged so Calendly
      // does not retry it, and nothing is stored.
      if (!isCalendlyWebhookEvent(envelope.event)) return response(202);
      const booking = projectCalendlyInvitee(envelope.payload);
      if (booking === null) return response(400);

      const stored = JSON.stringify(booking);
      const accepted = await store.accept({
        connectionPublicId: publicId,
        eventType: envelope.event,
        payload: booking,
        payloadSha256: createHash("sha256").update(stored).digest("hex"),
        // Calendly sends no delivery id and recommends the event and payload URI.
        dedupeKey: createHash("sha256")
          .update(`${envelope.event}\u0000${booking.uid}`)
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

type CalendlyIntakeDatabase = Pick<
  BookingWebhookIntakeStore,
  "loadBookingWebhookTarget" | "acceptBookingWebhook"
> & { readonly close: () => Promise<void> };

export type CalendlyWebhookWiring = Readonly<{
  loadConfig: typeof loadWorkflowsConfig;
  createStore: (databaseUrl: string) => CalendlyIntakeDatabase;
  now: () => Date;
  randomId: () => string;
}>;

const productionWiring: CalendlyWebhookWiring = Object.freeze({
  loadConfig: loadWorkflowsConfig,
  createStore: (databaseUrl) =>
    createDatabase(databaseUrl, { runtime: "worker" }),
  now: () => new Date(),
  randomId: randomUUID,
});

/**
 * The dependencies for one delivery, from the worker configuration read for
 * that request. Without the Calendly key, or when the configuration does not
 * load, opening the store throws and the delivery is answered 503, which
 * Calendly retries, as cal.com's route does without its key.
 */
export function calendlyWebhookDependencies(
  wiring: CalendlyWebhookWiring = productionWiring,
): CalendlyWebhookHandlerDependencies {
  let config: ReturnType<typeof loadWorkflowsConfig> | null;
  try {
    config = wiring.loadConfig();
  } catch {
    config = null;
  }
  const key = config?.calendlyTokenEncryptionKey;
  const cipher =
    key === undefined
      ? null
      : createBookingSecretCipher("calendly", [{ version: 1, key }]);
  return {
    openStore: () => {
      if (config === null || cipher === null)
        throw new Error("calendly_webhook_unconfigured");
      const database = wiring.createStore(config.workerDatabaseUrl);
      return {
        loadTarget: (publicId) =>
          database.loadBookingWebhookTarget("calendly", publicId),
        accept: ({ payload, ...input }) =>
          database.acceptBookingWebhook("calendly", {
            ...input,
            booking: payload,
          }),
        close: () => database.close(),
      };
    },
    decryptSigningKey: (envelope) =>
      cipher?.decrypt("webhook_secret", envelope) ?? null,
    now: wiring.now,
    randomId: wiring.randomId,
  };
}
