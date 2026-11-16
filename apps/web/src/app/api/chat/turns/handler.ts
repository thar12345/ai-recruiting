import { randomUUID } from "node:crypto";

import {
  agentToolCatalogue,
  createAgentTurnToolbox,
  type AgentToolPorts,
  type RuntimeGate,
} from "@provena/agent-tools";
import {
  createAgentProposedAction,
  requestAgentTurn,
  runAgentTurn,
  type AgentAuditContextPort,
  type AgentModelPort,
  type AgentProposalCreationPort,
  type AgentTurnReport,
  type AgentTurnRunnerPort,
  type PublicJobDescriptionResolverPort,
  type RequestAgentTurnResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import type {
  AgentCompanyLookupRequest,
  AgentCompanyLookupResponse,
} from "@provena/contracts";
import { createDatabase } from "@provena/database";
import { createUIMessageStreamResponse } from "ai";

import {
  readActiveMember,
  type ActiveMemberRead,
} from "@/lib/auth/require-member";
import {
  readChatPilot,
  type ChatPilotRead,
} from "@/features/chat/chat-pilot.server";
import { requestAgentCompanyLookup } from "@/lib/workflows/company-lookup-client";
import { webLogger } from "@/observability";
import { agentChatModelFor } from "@/server/agent-chat-model";
import { openAgentRuntimeGates } from "@/server/agent-runtime-gates";
import { publicJobDescriptionResolver } from "@/server/job-description-resolver";
import {
  isJsonContentType,
  readTurnRequest,
} from "@/features/chat/runtime/turn-request";
import { createTurnStream } from "@/features/chat/runtime/turn-stream";

/**
 * `POST /api/chat/turns`: one agent turn, streamed. The handler authenticates,
 * checks the request, asks the database to start the turn and only then runs
 * it. The run belongs to the server, not to the response: it is held open by
 * `schedule`, so the turn finishes and is saved when the reader disconnects.
 */
const refusalHeaders = { "Cache-Control": "private, no-store" } as const;
const streamHeaders = {
  "Cache-Control": "private, no-store",
  "X-Accel-Buffering": "no",
} as const;
const keepAliveMilliseconds = 15_000;

export type ChatTurnDatabase = AgentAuditContextPort &
  AgentTurnRunnerPort &
  AgentToolPorts &
  AgentProposalCreationPort &
  Readonly<{ close: () => Promise<void> }>;

export type ChatTurnsConfig = Readonly<{
  appOrigin: string;
  databaseUrl: string;
  openAiApiKey?: string | undefined;
}>;

/** One content-free line per request: ids, closed codes and counts only. */
export type ChatTurnLogFields = Readonly<{
  code: string | null;
  conversation_id: string | null;
  correlation_id: string | null;
  elapsed_ms: number;
  outcome: string;
  steps: number | null;
  tool_calls: number | null;
  turn_id: string | null;
}>;

export type ChatTurnsHandlerDependencies = Readonly<{
  agentModel: (apiKey: string | undefined) => AgentModelPort;
  clock: Readonly<{ nowMs: () => number }>;
  /**
   * Searches companies for `company_lookup` through the workflows app, which
   * holds the provider key. It never throws.
   */
  companyLookup: (
    request: AgentCompanyLookupRequest,
    correlationId: string,
  ) => Promise<AgentCompanyLookupResponse>;
  /** Reads the public link a Member gives `roles_create_draft`. */
  jobDescriptions: PublicJobDescriptionResolverPort;
  loadConfig: () => ChatTurnsConfig;
  log: (fields: ChatTurnLogFields) => void;
  newId: () => string;
  openDatabase: (databaseUrl: string) => ChatTurnDatabase;
  openGates: () => readonly RuntimeGate[];
  readMember: () => Promise<ActiveMemberRead>;
  /** Whether the Member is in the chat pilot; a Member who is not gets not found. */
  readPilot: (
    member: Extract<ActiveMemberRead, { status: "active" }>["member"],
  ) => Promise<ChatPilotRead>;
  /** Keeps the run alive after the response, as Next's `after` does. */
  schedule: (task: () => Promise<unknown>) => void;
}>;

type RefusalCode =
  | "actor_forbidden"
  | "configuration_unavailable"
  | "conversation_archived"
  | "cross_origin"
  | "focus_not_found"
  | "idempotency_conflict"
  | "invalid_request"
  | "member_rate_limited"
  | "member_turn_limit"
  | "not_found"
  | "payload_too_large"
  | "prompt_unavailable"
  | "replayed"
  | "retry_not_allowed"
  | "turn_in_progress"
  | "unauthenticated"
  | "unavailable"
  | "unsupported_media_type";

const statusByCode: Readonly<Record<RefusalCode, number>> = {
  actor_forbidden: 403,
  configuration_unavailable: 503,
  conversation_archived: 409,
  cross_origin: 403,
  focus_not_found: 404,
  idempotency_conflict: 409,
  invalid_request: 400,
  member_rate_limited: 429,
  member_turn_limit: 429,
  not_found: 404,
  payload_too_large: 413,
  prompt_unavailable: 503,
  replayed: 409,
  retry_not_allowed: 409,
  turn_in_progress: 409,
  unauthenticated: 401,
  unavailable: 503,
  unsupported_media_type: 415,
};

function refuse(
  code: RefusalCode,
  extra: Readonly<Record<string, unknown>> = {},
): Response {
  return Response.json(
    { code, status: "refused", ...extra },
    { headers: refusalHeaders, status: statusByCode[code] },
  );
}

export function createChatTurnsHandler(
  dependencies: ChatTurnsHandlerDependencies,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const startedAt = dependencies.clock.nowMs();
    const ids: {
      conversation: string | null;
      correlation: string | null;
      turn: string | null;
    } = {
      conversation: null,
      correlation: null,
      turn: null,
    };
    const record = (
      outcome: string,
      code: string | null,
      report?: AgentTurnReport,
    ): void => {
      try {
        dependencies.log({
          code,
          conversation_id: ids.conversation,
          correlation_id: ids.correlation,
          elapsed_ms: dependencies.clock.nowMs() - startedAt,
          outcome,
          steps: report?.steps ?? null,
          tool_calls: report?.toolCalls ?? null,
          turn_id: ids.turn,
        });
      } catch {
        // Logging never changes an answer.
      }
    };
    const refused = (
      code: RefusalCode,
      extra?: Record<string, unknown>,
    ): Response => {
      record("refused", code);
      return refuse(code, extra);
    };

    try {
      const read = await dependencies.readMember();
      if (read.status === "unauthenticated") return refused("unauthenticated");
      if (read.status === "forbidden") return refused("actor_forbidden");
      if (read.status === "unavailable") return refused("unavailable");
      const member = read.member;
      const pilot = await dependencies.readPilot(member);
      if (pilot === "not_enrolled") return refused("not_found");
      if (pilot === "unavailable") return refused("unavailable");

      let config: ChatTurnsConfig;
      try {
        config = dependencies.loadConfig();
      } catch {
        return refused("configuration_unavailable");
      }
      if (request.headers.get("origin") !== config.appOrigin)
        return refused("cross_origin");
      if (!isJsonContentType(request.headers.get("content-type")))
        return refused("unsupported_media_type");

      const body = await readTurnRequest(request);
      if (!body.ok)
        return refused(
          body.reason === "too_large" ? "payload_too_large" : "invalid_request",
        );

      // A turn that no model can run must not leave a Member message behind.
      if (config.openAiApiKey === undefined)
        return refused("configuration_unavailable");

      ids.correlation = dependencies.newId();
      const database = dependencies.openDatabase(config.databaseUrl);
      let started: RequestAgentTurnResult;
      try {
        started = await requestAgentTurn(database, {
          actorAuthUserId: member.authUserId,
          actorMemberId: member.id,
          conversationId: body.request.conversationId,
          correlationId: ids.correlation,
          focusCompanyId: body.request.focus?.companyId ?? null,
          focusRoleId: body.request.focus?.roleId ?? null,
          idempotencyKey: body.request.idempotencyKey,
          messageText: body.request.message,
          retryOfTurnId: body.request.retryOfTurnId,
        });
      } catch {
        await database.close().catch(() => undefined);
        return refused("unavailable");
      }

      if (started.outcome !== "started") {
        await database.close().catch(() => undefined);
        if (started.outcome === "replayed") {
          ids.conversation = started.conversationId;
          ids.turn = started.turnId;
          return refused("replayed", {
            conversationId: started.conversationId,
            turnId: started.turnId,
            turnStatus: started.turnStatus,
          });
        }
        return refused(started.outcome);
      }

      ids.conversation = started.conversationId;
      ids.turn = started.turnId;
      const turnStream = createTurnStream({
        conversationId: started.conversationId,
        sequence: started.turnSequence,
        turnId: started.turnId,
      });
      const gates = dependencies.openGates();
      const correlationId = ids.correlation;
      const toolbox = createAgentTurnToolbox({
        // Each tool call's audit rows are attributed to this turn and call.
        auditContext: database,
        catalogue: agentToolCatalogue,
        createContext: ({ fence, focus }) => ({
          actor: {
            actorAuthUserId: member.authUserId,
            actorMemberId: member.id,
          },
          agent: {
            conversationId: started.conversationId,
            toolCallId: fence.toolCallId,
            turnId: fence.turnId,
          },
          correlationId,
          idempotencyKey: fence.toolCallId,
          jobDescriptions: dependencies.jobDescriptions,
          // The words this turn answers; a retried turn carries none here.
          memberMessage: body.request.message,
          now: () => new Date(dependencies.clock.nowMs()),
          ports: database,
          // A tool can propose for its own call and nothing more: the runner
          // token stays here, bound into the command, and never reaches it.
          proposals: {
            create: (proposal) =>
              createAgentProposedAction(database, {
                actorAuthUserId: member.authUserId,
                actorMemberId: member.id,
                bindingsJson: proposal.bindings,
                displayJson: proposal.display,
                payloadJson: proposal.payload,
                runnerToken: fence.runnerToken,
                tier: proposal.tier,
                toolCallId: fence.toolCallId,
                turnId: fence.turnId,
              }),
          },
          // A lookup is bound to its own turn and call, which is what lets the
          // worker admit it once and count it against the turn.
          providers: {
            companyLookup: {
              lookup: (lookup) =>
                dependencies.companyLookup(
                  {
                    numResults: lookup.numResults,
                    query: lookup.query,
                    toolCallId: fence.toolCallId,
                    turnId: fence.turnId,
                  },
                  correlationId,
                ),
            },
          },
          scope: focus,
        }),
        openGates: gates,
      });

      const run = runAgentTurn(
        {
          clock: dependencies.clock,
          doors: database,
          model: dependencies.agentModel(config.openAiApiKey),
          newId: dependencies.newId,
          sink: turnStream.sink,
          toolbox,
        },
        {
          actor: {
            actorAuthUserId: member.authUserId,
            actorMemberId: member.id,
          },
          conversationId: started.conversationId,
          correlationId,
          prompt: {
            model: started.prompt.model,
            reasoningEffort: started.prompt.reasoningEffort,
            template: started.prompt.template,
          },
          runnerToken: started.runnerToken,
          turnId: started.turnId,
        },
      )
        .then(
          (report) => record(report.outcome, report.errorCode, report),
          () => record("interrupted", "runner_failed"),
        )
        .finally(() => database.close().catch(() => undefined));
      try {
        dependencies.schedule(() => run);
      } catch {
        // The run has started and continues; only the keep-alive is missing.
      }

      return createUIMessageStreamResponse({
        headers: streamHeaders,
        keepAliveMs: keepAliveMilliseconds,
        stream: turnStream.stream,
      });
    } catch {
      return refused("unavailable");
    }
  };
}

export const productionChatTurnsDependencies: Omit<
  ChatTurnsHandlerDependencies,
  "schedule"
> = Object.freeze({
  agentModel: agentChatModelFor,
  clock: { nowMs: () => Date.now() },
  companyLookup: requestAgentCompanyLookup,
  jobDescriptions: publicJobDescriptionResolver,
  loadConfig: loadWebServerConfig,
  log: (fields: ChatTurnLogFields) => webLogger.info(fields, "agent_chat_turn"),
  newId: randomUUID,
  openDatabase: (databaseUrl: string): ChatTurnDatabase =>
    createDatabase(databaseUrl, { runtime: "web" }),
  openGates: () => openAgentRuntimeGates(loadWebServerConfig),
  readMember: readActiveMember,
  readPilot: readChatPilot,
});
