import {
  loadAgentJobWatches,
  type AgentJobWatchPort,
  type LoadAgentJobWatchesResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { z } from "zod";

import {
  readChatPilot,
  type ChatPilotRead,
} from "@/features/chat/chat-pilot.server";
import {
  chatJobWatchesResponseSchema,
  isJobWatchSettled,
  toChatJobWatch,
  type ChatJobWatchesResponse,
} from "@/features/chat/job-watch-contract";
import {
  readActiveMember,
  type ActiveMemberRead,
} from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

/**
 * `GET /api/chat/conversations/[conversationId]/jobs`: the background jobs one
 * chat started and where each is, for the status card's poll. The database door
 * applies the Member and conversation scope (the owner, or any Member when the
 * chat is shared by link). The answer is identifiers, tokens, counts and times.
 */
const answerHeaders = { "Cache-Control": "private, no-store" } as const;
const conversationIdSchema = z.uuid();

export type ChatJobsDatabase = Pick<AgentJobWatchPort, "loadAgentJobWatches"> &
  Readonly<{ close: () => Promise<void> }>;

export type ChatJobsConfig = Readonly<{ databaseUrl: string }>;

/** One content-free line per request: closed codes and counts. */
export type ChatJobsLogFields = Readonly<{
  code: string | null;
  count: number | null;
  elapsed_ms: number;
  outcome: string;
  settled_count: number | null;
}>;

export type ChatJobsHandlerDependencies = Readonly<{
  clock: Readonly<{ nowMs: () => number }>;
  loadConfig: () => ChatJobsConfig;
  log: (fields: ChatJobsLogFields) => void;
  openDatabase: (databaseUrl: string) => ChatJobsDatabase;
  readMember: () => Promise<ActiveMemberRead>;
  readPilot: (
    member: Extract<ActiveMemberRead, { status: "active" }>["member"],
  ) => Promise<ChatPilotRead>;
}>;

type RefusalCode =
  | "actor_forbidden"
  | "invalid_request"
  | "not_found"
  | "unauthenticated"
  | "unavailable";

const statusByCode: Readonly<Record<RefusalCode, number>> = {
  actor_forbidden: 403,
  invalid_request: 400,
  not_found: 404,
  unauthenticated: 401,
  unavailable: 503,
};

function refuse(code: RefusalCode): Response {
  return Response.json(
    { code, status: "refused" },
    { headers: answerHeaders, status: statusByCode[code] },
  );
}

export function createChatJobsHandler(
  dependencies: ChatJobsHandlerDependencies,
): (request: Request, conversationId: string) => Promise<Response> {
  return async (_request, rawConversationId) => {
    const startedAt = dependencies.clock.nowMs();
    const record = (
      outcome: string,
      code: string | null,
      counts: Readonly<{ count: number; settled: number }> | null = null,
    ): void => {
      try {
        dependencies.log({
          code,
          count: counts?.count ?? null,
          elapsed_ms: dependencies.clock.nowMs() - startedAt,
          outcome,
          settled_count: counts?.settled ?? null,
        });
      } catch {
        // Logging never changes an answer.
      }
    };
    const refused = (code: RefusalCode): Response => {
      record("refused", code);
      return refuse(code);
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

      const conversationId = conversationIdSchema.safeParse(rawConversationId);
      if (!conversationId.success) return refused("not_found");

      let config: ChatJobsConfig;
      try {
        config = dependencies.loadConfig();
      } catch {
        return refused("unavailable");
      }

      const database = dependencies.openDatabase(config.databaseUrl);
      let result: LoadAgentJobWatchesResult;
      try {
        result = await loadAgentJobWatches(database, {
          actorAuthUserId: member.authUserId,
          actorMemberId: member.id,
          conversationId: conversationId.data,
        });
      } catch {
        return refused("unavailable");
      } finally {
        await database.close().catch(() => undefined);
      }

      if (result.outcome !== "loaded") return refused(result.outcome);

      const body: ChatJobWatchesResponse = chatJobWatchesResponseSchema.parse({
        status: "ok",
        watches: result.watches.map(toChatJobWatch),
      });
      record("loaded", null, {
        count: body.watches.length,
        settled: body.watches.filter((watch) => isJobWatchSettled(watch.state))
          .length,
      });
      return Response.json(body, { headers: answerHeaders });
    } catch {
      return refused("unavailable");
    }
  };
}

export const productionChatJobsDependencies: ChatJobsHandlerDependencies =
  Object.freeze({
    clock: { nowMs: () => Date.now() },
    loadConfig: loadWebServerConfig,
    log: (fields: ChatJobsLogFields) =>
      webLogger.info(fields, "agent_chat_jobs"),
    openDatabase: (databaseUrl: string): ChatJobsDatabase =>
      createDatabase(databaseUrl, { runtime: "web" }),
    readMember: readActiveMember,
    readPilot: readChatPilot,
  });
