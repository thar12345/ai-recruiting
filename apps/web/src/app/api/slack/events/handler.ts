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
import {
  composeCouldNotRecordReply,
  createSlackInteractive,
  type SlackInteractive,
} from "@provena/integrations/slack/interactive";

import { webLogger } from "@/observability";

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

export type SlackEventsHandlerDependencies = Readonly<{
  createInteractive: (
    botToken: string,
  ) => Pick<SlackInteractive, "postEphemeral">;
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
  createInteractive: (botToken: string) =>
    createSlackInteractive({ botToken, fetchApi: fetch }),
  createStore: (databaseUrl: string) =>
    createDatabase(databaseUrl, { runtime: "web" }),
  loadConfig: loadWebServerConfig,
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
    // A revoked global Slack connection stores nothing. Slack is still told
    // 202: a retry would land on the same revoked row, and repeated failures
    // would make Slack stop delivering to a connection an operator may restore.
    return accepted.outcome === "connection_not_found"
      ? settle(empty(202), "dropped", "connection_not_found", eventType)
      : settle(empty(202), accepted.outcome, null, eventType);
  } catch {
    return settle(empty(503), "unavailable", "accept_failed", eventType);
  } finally {
    await store.close().catch(() => undefined);
  }
}

/**
 * A button press or window submission before SLK-10 lands: acknowledged, then
 * privately told nothing was recorded, so a client who presses early is not
 * left with a silent button. Nothing is stored. The reply is best effort and
 * runs after the acknowledgement; a channel-less submission has nowhere to
 * post, so it is acknowledged alone.
 */
function refuseInteraction(
  dependencies: SlackEventsHandlerDependencies,
  config: IntakeConfig,
  kind: "block_actions" | "view_submission",
  target: Readonly<{ channelId: string | null; userId: string }>,
): Settled {
  const botToken = config.slackBotToken;
  if (botToken === undefined || target.channelId === null) {
    return settle(empty(200), "interaction_refused", "no_reply_target", kind);
  }
  const channelId = target.channelId;
  dependencies.schedule(async () => {
    const startedAt = dependencies.now();
    let outcome = "ephemeral_posted";
    let reason: string | null = null;
    try {
      const posted = await dependencies
        .createInteractive(botToken)
        .postEphemeral({
          channelId,
          text: composeCouldNotRecordReply(),
          userId: target.userId,
        });
      if (!posted.ok) {
        outcome = "ephemeral_refused";
        reason = posted.error;
      }
    } catch {
      outcome = "ephemeral_failed";
      reason = "post_threw";
    }
    dependencies.log({
      elapsed_ms: dependencies.now().getTime() - startedAt.getTime(),
      event_type: kind,
      outcome,
      reason,
    });
  });
  return settle(empty(200), "interaction_refused", "not_available_yet", kind);
}

async function handleRequest(
  dependencies: SlackEventsHandlerDependencies,
  request: Request,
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
      return refuseInteraction(dependencies, config, parsed.kind, {
        channelId: parsed.payload.channel?.id ?? null,
        userId: parsed.payload.user.id,
      });
    case "view_submission":
      return refuseInteraction(dependencies, config, parsed.kind, {
        channelId: null,
        userId: parsed.payload.user.id,
      });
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
 * before any worker runs; nothing here calls Slack except the deferred
 * private reply to an early button press.
 */
export function createSlackEventsHandler(
  dependencies: SlackEventsHandlerDependencies,
) {
  return async function handle(request: Request): Promise<Response> {
    const startedAt = dependencies.now();
    const settled = await handleRequest(dependencies, request);
    dependencies.log({
      elapsed_ms: dependencies.now().getTime() - startedAt.getTime(),
      event_type: settled.eventType,
      outcome: settled.outcome,
      reason: settled.reason,
    });
    return settled.response;
  };
}
