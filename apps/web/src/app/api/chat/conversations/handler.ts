import {
  agentConversationLimits,
  agentConversationViews,
  listAgentConversations,
  type AgentConversationPort,
  type ListAgentConversationsResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { z } from "zod";

import {
  readChatPilot,
  type ChatPilotRead,
} from "@/features/chat/chat-pilot.server";
import {
  isJsonContentType,
  readBoundedJson,
} from "@/features/chat/runtime/turn-request";
import {
  readActiveMember,
  type ActiveMemberRead,
} from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

/**
 * `POST /api/chat/conversations`: the Member's own chats, recent or archived,
 * optionally searched by title or by their own words. The query travels in the
 * body and is never logged, echoed or put in a URL.
 */
const refusalHeaders = { "Cache-Control": "private, no-store" } as const;
const maximumBodyBytes = 4 * 1024;

const requestSchema = z.strictObject({
  before: z
    .strictObject({ id: z.uuid(), lastActivityAt: z.string().max(64) })
    .nullable(),
  query: z
    .string()
    .refine(
      (value) =>
        Array.from(value).length <=
        agentConversationLimits.searchQueryMaximumCharacters,
    )
    .nullable(),
  view: z.enum(agentConversationViews),
});

export type ChatConversationsDatabase = Pick<
  AgentConversationPort,
  "listAgentConversations"
> &
  Readonly<{ close: () => Promise<void> }>;

export type ChatConversationsConfig = Readonly<{
  appOrigin: string;
  databaseUrl: string;
}>;

/** One content-free line per request: closed codes and counts, never the query. */
export type ChatConversationsLogFields = Readonly<{
  code: string | null;
  count: number | null;
  elapsed_ms: number;
  has_query: boolean | null;
  outcome: string;
  view: string | null;
}>;

export type ChatConversationsHandlerDependencies = Readonly<{
  clock: Readonly<{ nowMs: () => number }>;
  loadConfig: () => ChatConversationsConfig;
  log: (fields: ChatConversationsLogFields) => void;
  openDatabase: (databaseUrl: string) => ChatConversationsDatabase;
  readMember: () => Promise<ActiveMemberRead>;
  readPilot: (
    member: Extract<ActiveMemberRead, { status: "active" }>["member"],
  ) => Promise<ChatPilotRead>;
}>;

type RefusalCode =
  | "actor_forbidden"
  | "cross_origin"
  | "invalid_request"
  | "not_found"
  | "payload_too_large"
  | "unauthenticated"
  | "unavailable"
  | "unsupported_media_type";

const statusByCode: Readonly<Record<RefusalCode, number>> = {
  actor_forbidden: 403,
  cross_origin: 403,
  invalid_request: 400,
  not_found: 404,
  payload_too_large: 413,
  unauthenticated: 401,
  unavailable: 503,
  unsupported_media_type: 415,
};

export type ChatConversationsResponse = Readonly<{
  hasMore: boolean;
  items: readonly Readonly<{
    hasRunningTurn: boolean;
    id: string;
    title: string | null;
    unread: boolean;
  }>[];
  nextCursor: Readonly<{ id: string; lastActivityAt: string }> | null;
  status: "ok";
}>;

function refuse(code: RefusalCode): Response {
  return Response.json(
    { code, status: "refused" },
    { headers: refusalHeaders, status: statusByCode[code] },
  );
}

export function createChatConversationsHandler(
  dependencies: ChatConversationsHandlerDependencies,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const startedAt = dependencies.clock.nowMs();
    let view: string | null = null;
    let hasQuery: boolean | null = null;
    const record = (
      outcome: string,
      code: string | null,
      count: number | null = null,
    ): void => {
      try {
        dependencies.log({
          code,
          count,
          elapsed_ms: dependencies.clock.nowMs() - startedAt,
          has_query: hasQuery,
          outcome,
          view,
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

      let config: ChatConversationsConfig;
      try {
        config = dependencies.loadConfig();
      } catch {
        return refused("unavailable");
      }
      if (request.headers.get("origin") !== config.appOrigin)
        return refused("cross_origin");
      if (!isJsonContentType(request.headers.get("content-type")))
        return refused("unsupported_media_type");

      const body = await readBoundedJson(request, maximumBodyBytes);
      if (!body.ok)
        return refused(
          body.reason === "too_large" ? "payload_too_large" : "invalid_request",
        );
      const parsed = requestSchema.safeParse(body.json);
      if (!parsed.success) return refused("invalid_request");
      view = parsed.data.view;
      hasQuery = parsed.data.query !== null && parsed.data.query.trim() !== "";

      const database = dependencies.openDatabase(config.databaseUrl);
      let result: ListAgentConversationsResult;
      try {
        result = await listAgentConversations(database, {
          actorAuthUserId: member.authUserId,
          actorMemberId: member.id,
          before: parsed.data.before,
          limit: agentConversationLimits.listPageMaximum,
          query: hasQuery ? parsed.data.query : null,
          view: parsed.data.view,
        });
      } catch {
        return refused("unavailable");
      } finally {
        await database.close().catch(() => undefined);
      }

      if (result.outcome !== "loaded") return refused(result.outcome);

      record("listed", null, result.items.length);
      const response: ChatConversationsResponse = {
        hasMore: result.hasMore,
        items: result.items.map((item) => ({
          hasRunningTurn: item.hasRunningTurn,
          id: item.id,
          title: item.title,
          unread: item.unread,
        })),
        nextCursor: result.nextCursor,
        status: "ok",
      };
      return Response.json(response, { headers: refusalHeaders });
    } catch {
      return refused("unavailable");
    }
  };
}

export const productionChatConversationsDependencies: ChatConversationsHandlerDependencies =
  Object.freeze({
    clock: { nowMs: () => Date.now() },
    loadConfig: loadWebServerConfig,
    log: (fields: ChatConversationsLogFields) =>
      webLogger.info(fields, "agent_chat_conversations"),
    openDatabase: (databaseUrl: string): ChatConversationsDatabase =>
      createDatabase(databaseUrl, { runtime: "web" }),
    readMember: readActiveMember,
    readPilot: readChatPilot,
  });
