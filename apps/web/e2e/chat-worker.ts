import { randomUUID } from "node:crypto";

import {
  agentToolCatalogue,
  createAgentTurnToolbox,
  type RuntimeGate,
} from "@provena/agent-tools";
import {
  createAgentProposedAction,
  requestAgentTurn,
  runAgentTurn,
  setAgentConversationVisibility,
  type AgentTurnSink,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import {
  FakeAgentModel,
  FakeJobDescriptionResolver,
  FakeToolCompanyLookup,
  type FakeAgentStep,
} from "@provena/testkit";
import { createUIMessageStreamResponse } from "ai";

import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";
import { readTurnRequest } from "../src/features/chat/runtime/turn-request";
import { createTurnStream } from "../src/features/chat/runtime/turn-stream";
import { syntheticJobDescriptionPages } from "./chat-job-descriptions";
import type {
  ChatActor,
  ChatWorkerReply,
  ChatWorkerRequest,
  RoutedTurn,
} from "./chat-worker-client";

/**
 * The server-only half of the chat browser fixtures, run in a child process
 * under the `react-server` condition because Playwright's own process cannot
 * import the database package. It writes every row through the same doors and
 * the same runner the app uses, with a scripted model standing in for the
 * provider, so a seeded or answered chat has the rows a real one has.
 */

const refusalStatus: Readonly<Record<string, number>> = {
  conversation_archived: 409,
  focus_not_found: 404,
  idempotency_conflict: 409,
  invalid_request: 400,
  member_rate_limited: 429,
  member_turn_limit: 429,
  not_found: 404,
  prompt_unavailable: 503,
  retry_not_allowed: 409,
  turn_in_progress: 409,
};

const silentSink: AgentTurnSink = {
  finished: () => undefined,
  stepFinished: () => undefined,
  stepStarted: () => undefined,
  textDelta: () => undefined,
  toolSettled: () => undefined,
  toolStarted: () => undefined,
};

const database: Database = createDatabase(localWebDatabaseUrl, {
  runtime: "web",
});

const jobDescriptions = new FakeJobDescriptionResolver(
  syntheticJobDescriptionPages,
);

function actorFields(actor: ChatActor) {
  return {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.memberId,
  };
}

async function runStarted(
  actor: ChatActor,
  started: Extract<
    Awaited<ReturnType<typeof requestAgentTurn>>,
    { outcome: "started" }
  >,
  script: readonly FakeAgentStep[],
  sink: AgentTurnSink,
  openGates: readonly RuntimeGate[] = [],
  memberMessage: string | null = null,
): Promise<boolean> {
  const toolbox = createAgentTurnToolbox({
    auditContext: database,
    catalogue: agentToolCatalogue,
    createContext: ({ fence, focus }) => ({
      actor: actorFields(actor),
      agent: {
        conversationId: started.conversationId,
        toolCallId: fence.toolCallId,
        turnId: fence.turnId,
      },
      correlationId: randomUUID(),
      idempotencyKey: fence.toolCallId,
      jobDescriptions,
      memberMessage,
      now: () => new Date(),
      ports: database,
      // The browser stories never reach the search provider: a lookup answers
      // the synthetic companies the fake holds.
      providers: { companyLookup: new FakeToolCompanyLookup() },
      proposals: {
        create: (proposal) =>
          createAgentProposedAction(database, {
            ...actorFields(actor),
            bindingsJson: proposal.bindings,
            displayJson: proposal.display,
            payloadJson: proposal.payload,
            runnerToken: fence.runnerToken,
            tier: proposal.tier,
            toolCallId: fence.toolCallId,
            turnId: fence.turnId,
          }),
      },
      scope: focus,
    }),
    openGates,
  });
  const report = await runAgentTurn(
    {
      clock: { nowMs: () => Date.now() },
      doors: database,
      model: new FakeAgentModel(script),
      newId: randomUUID,
      sink,
      toolbox,
    },
    {
      actor: actorFields(actor),
      conversationId: started.conversationId,
      correlationId: randomUUID(),
      prompt: {
        model: started.prompt.model,
        reasoningEffort: started.prompt.reasoningEffort,
        template: started.prompt.template,
      },
      runnerToken: started.runnerToken,
      turnId: started.turnId,
    },
  );
  return report.outcome === "succeeded";
}

async function scriptedTurn(
  payload: Extract<ChatWorkerRequest, { op: "scripted-turn" }>["payload"],
) {
  const started = await requestAgentTurn(database, {
    ...actorFields(payload.actor),
    conversationId: payload.conversationId,
    correlationId: randomUUID(),
    focusCompanyId: payload.focus?.companyId ?? null,
    focusRoleId: payload.focus?.roleId ?? null,
    idempotencyKey: randomUUID(),
    messageText: payload.message,
    retryOfTurnId: null,
  });
  if (started.outcome !== "started") throw new Error("not started");
  if (
    !(await runStarted(
      payload.actor,
      started,
      payload.script,
      silentSink,
      payload.openGates,
      payload.message,
    ))
  ) {
    throw new Error("not succeeded");
  }
  return { conversationId: started.conversationId, turnId: started.turnId };
}

/** Starts a turn and leaves it unfinished: its runner never writes again. */
async function unfinishedTurn(
  payload: Extract<ChatWorkerRequest, { op: "unfinished-turn" }>["payload"],
) {
  const started = await requestAgentTurn(database, {
    ...actorFields(payload.actor),
    conversationId: null,
    correlationId: randomUUID(),
    focusCompanyId: null,
    focusRoleId: null,
    idempotencyKey: randomUUID(),
    messageText: payload.message,
    retryOfTurnId: null,
  });
  if (started.outcome !== "started") throw new Error("not started");
  return { conversationId: started.conversationId, turnId: started.turnId };
}

async function setVisibility(
  payload: Extract<ChatWorkerRequest, { op: "set-visibility" }>["payload"],
) {
  const result = await setAgentConversationVisibility(database, {
    ...actorFields(payload.actor),
    conversationId: payload.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: payload.expectedLockVersion,
    visibility: payload.visibility,
  });
  if (result.outcome !== "updated") throw new Error("not updated");
  return null;
}

/** Answers one `POST /api/chat/turns` the way the route would, scripted. */
async function routeTurn(
  payload: Extract<ChatWorkerRequest, { op: "route-turn" }>["payload"],
): Promise<RoutedTurn> {
  const body = await readTurnRequest(
    new Request("http://127.0.0.1/api/chat/turns", {
      body: payload.body,
      headers: { "content-type": "application/json" },
      method: "POST",
    }),
  );
  if (!body.ok) {
    return {
      body: JSON.stringify({ code: "invalid_request", status: "refused" }),
      contentType: "application/json",
      retryOfTurnId: null,
      status: 400,
    };
  }
  const { request } = body;
  const started = await requestAgentTurn(database, {
    ...actorFields(payload.actor),
    conversationId: request.conversationId,
    correlationId: randomUUID(),
    focusCompanyId: request.focus?.companyId ?? null,
    focusRoleId: request.focus?.roleId ?? null,
    idempotencyKey: request.idempotencyKey,
    messageText: request.message,
    retryOfTurnId: request.retryOfTurnId,
  });
  if (started.outcome !== "started") {
    return {
      body: JSON.stringify({
        code: started.outcome,
        status: "refused",
        ...(started.outcome === "replayed"
          ? { conversationId: started.conversationId, turnId: started.turnId }
          : {}),
      }),
      contentType: "application/json",
      retryOfTurnId: request.retryOfTurnId,
      status:
        started.outcome === "replayed"
          ? 409
          : (refusalStatus[started.outcome] ?? 503),
    };
  }
  const stream = createTurnStream({
    conversationId: started.conversationId,
    sequence: started.turnSequence,
    turnId: started.turnId,
  });
  await runStarted(
    payload.actor,
    started,
    payload.script,
    stream.sink,
    payload.openGates,
    request.message,
  );
  const response = createUIMessageStreamResponse({ stream: stream.stream });
  return {
    body: await response.text(),
    contentType: "text/event-stream",
    retryOfTurnId: request.retryOfTurnId,
    status: 200,
  };
}

async function handle(request: ChatWorkerRequest): Promise<unknown> {
  switch (request.op) {
    case "close":
      await database.close();
      return null;
    case "route-turn":
      return routeTurn(request.payload);
    case "scripted-turn":
      return scriptedTurn(request.payload);
    case "set-visibility":
      return setVisibility(request.payload);
    case "unfinished-turn":
      return unfinishedTurn(request.payload);
  }
}

function isRequest(value: unknown): value is ChatWorkerRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "op" in value &&
    typeof value.op === "string"
  );
}

process.on("message", (message: unknown) => {
  if (!isRequest(message)) return;
  const { id } = message;
  const reply = (value: ChatWorkerReply): void => {
    process.send?.(value, (error) => {
      if (error !== null) process.exit(1);
    });
  };
  void handle(message).then(
    (result) => {
      reply({ id, ok: true, result });
      if (message.op === "close") process.exit(0);
    },
    () => reply({ id, ok: false }),
  );
});
