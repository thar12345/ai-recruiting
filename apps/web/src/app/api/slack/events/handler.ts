import { createHash, randomUUID } from "node:crypto";

import { slackInboxEventType } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { maximumSlackRequestBodyBytes } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import {
  parseSlackRequest,
  readBoundedBody,
  verifySlackSignature,
} from "@provena/integrations/slack/ingress";
import { createSlackInteractive } from "@provena/integrations/slack/interactive";
import {
  handleSlackButton,
  handleSlackView,
  type SlackInteractionDependencies,
} from "./interactions";

import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const responseHeaders = { "Cache-Control": "no-store" } as const;

type IntakeConfig = Readonly<{
  databaseUrl: string;
  slackBotToken?: string | undefined;
  slackClientApprovalEnabled: boolean;
  slackSigningSecret?: string | undefined;
}>;

type IntakeStore = Pick<Database, "acceptSlackEvent" | "close">;

/** One content-free line per request: no body, no Slack id, no secret. */
export type SlackIngressLogFields = Readonly<{
  elapsed_ms: number;
  event_type: string | null;
  outcome: string;
  reason: string | null;
}>;

export type SlackEventsHandlerDependencies = SlackInteractionDependencies &
  Readonly<{
    createStore: (databaseUrl: string) => IntakeStore;
    loadConfig: () => IntakeConfig;
    log: (fields: SlackIngressLogFields) => void;
    now: () => Date;
    randomId: () => string;
    /**
     * Runs a task after the response has been sent. The route passes Next's
     * `after`, so Slack's three-second acknowledgement never waits on a reply.
     */
    schedule: (task: () => Promise<void>) => void;
  }>;

export const productionSlackEventsDependencies: Omit<
  SlackEventsHandlerDependencies,
  "schedule"
> = Object.freeze({
  createInteractive: (botToken: string, timeoutMs?: number) =>
    createSlackInteractive({
      botToken,
      fetchApi: fetch,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }),
  createDecisionStore: (databaseUrl: string) =>
    createDatabase(databaseUrl, {
      runtime: "web",
      executionProfile: "slack-interaction",
    }),
  createStore: (databaseUrl: string) =>
    createDatabase(databaseUrl, { runtime: "web" }),
  loadConfig: loadWebServerConfig,
  scheduleOutboxWake: scheduleCommittedOutboxWake,
  log: (fields: SlackIngressLogFields) =>
    webLogger.info(fields, "slack_ingress"),
  now: () => new Date(),
  randomId: randomUUID,
});

function empty(status: 200 | 202 | 400 | 401 | 413 | 503): Response {
  return new Response(null, { headers: responseHeaders, status });
}

type Settled = Readonly<{
  eventType: string | null;
  outcome: string;
  reason: string | null;
  response: Response;
}>;

function settle(
  response: Response,
  outcome: string,
  reason: string | null = null,
  eventType: string | null = null,
): Settled {
  return Object.freeze({ eventType, outcome, reason, response });
}

async function acceptEventCallback(
  dependencies: SlackEventsHandlerDependencies,
  config: IntakeConfig,
  body: Readonly<{ bytes: Uint8Array; text: string }>,
  payload: Parameters<typeof slackInboxEventType>[0],
): Promise<Settled> {
  const eventType = slackInboxEventType(payload);
  let store: IntakeStore;
  try {
    store = dependencies.createStore(config.databaseUrl);
  } catch {
    return settle(empty(503), "unavailable", "database_unavailable", eventType);
  }
  try {
    const receivedAt = dependencies.now();
    const accepted = await store.acceptSlackEvent({
      correlationId: dependencies.randomId(),
      eventType,
      externalEventId: payload.event_id,
      // The whole verified body, parsed once, so the processor reads exactly
      // what Slack signed rather than the fields the schema kept.
      payload: JSON.parse(body.text) as unknown,
      payloadSha256: createHash("sha256").update(body.bytes).digest("hex"),
      receivedAt,
    });
    // A revoked global Slack connection, or a message outside every client
    // channel, stores nothing. Slack is still told 202: a retry would be
    // refused the same way, and repeated failures would make Slack stop
    // delivering to a connection an operator may restore.
    return accepted.outcome === "connection_not_found" ||
      accepted.outcome === "not_client_channel"
      ? settle(empty(202), "dropped", accepted.outcome, eventType)
      : settle(empty(202), accepted.outcome, null, eventType);
  } catch {
    return settle(empty(503), "unavailable", "accept_failed", eventType);
  } finally {
    await store.close().catch(() => undefined);
  }
}

async function handleRequest(
  dependencies: SlackEventsHandlerDependencies,
  request: Request,
  startedAt: number,
): Promise<Settled> {
  let config: IntakeConfig;
  try {
    config = dependencies.loadConfig();
  } catch {
    return settle(empty(503), "unavailable", "configuration_unavailable");
  }
  const signingSecret = config.slackSigningSecret;
  if (!config.slackClientApprovalEnabled || signingSecret === undefined) {
    return settle(empty(503), "unavailable", "gate_closed");
  }

  const body = await readBoundedBody(request, maximumSlackRequestBodyBytes);
  if (!body.ok) {
    return body.reason === "too_large"
      ? settle(empty(413), "refused", "too_large")
      : settle(empty(400), "refused", "invalid_utf8");
  }

  const verified = verifySlackSignature(
    signingSecret,
    {
      signature: request.headers.get("x-slack-signature"),
      timestamp: request.headers.get("x-slack-request-timestamp"),
    },
    body.bytes,
    dependencies.now(),
  );
  if (!verified.ok) {
    return settle(empty(401), "refused", verified.reason);
  }

  const parsed = parseSlackRequest({
    contentType: request.headers.get("content-type"),
    rawBody: body.text,
  });
  switch (parsed.kind) {
    case "url_verification":
      return settle(
        Response.json(
          { challenge: parsed.payload.challenge },
          { headers: responseHeaders, status: 200 },
        ),
        "challenge_answered",
        null,
        parsed.kind,
      );
    case "event_callback":
      return acceptEventCallback(dependencies, config, body, parsed.payload);
    case "block_actions":
      return handleSlackButton(parsed.payload, config, dependencies, startedAt);
    case "view_submission":
      return handleSlackView(parsed.payload, config, dependencies, startedAt);
    case "unknown":
      return settle(empty(200), "ignored", parsed.reason);
    default:
      return unreachable(parsed);
  }
}

function unreachable(value: never): never {
  throw new Error(`Unhandled Slack request: ${String(value)}`);
}

/**
 * `POST /api/slack/events`: bounded raw body, signature over those exact
 * bytes, then classification. A refusal at any step stores nothing and
 * answers with an empty status; an accepted or duplicate event answers 202
 * before any worker runs. Interactions open their window synchronously and
 * commit a decision before acknowledgement; private replies run afterwards.
 */
export function createSlackEventsHandler(
  dependencies: SlackEventsHandlerDependencies,
) {
  return async function handle(request: Request): Promise<Response> {
    const startedAt = dependencies.now();
    const settled = await handleRequest(
      dependencies,
      request,
      startedAt.getTime(),
    );
    dependencies.log({
      elapsed_ms: dependencies.now().getTime() - startedAt.getTime(),
      event_type: settled.eventType,
      outcome: settled.outcome,
      reason: settled.reason,
    });
    return settled.response;
  };
}
