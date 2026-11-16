import {
  loadAgentConversationHead,
  verifyAgentPackProvenance,
  type AgentConversationPort,
  type AgentPackProvenancePort,
  type VerifyAgentPackProvenanceResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import {
  readChatPilot,
  type ChatPilotRead,
} from "@/features/chat/chat-pilot.server";
import {
  packPanelQuerySchema,
  packPanelResponseSchema,
  type PackPanelRefusalCode,
  type PackPanelResponse,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";
import {
  readPackPanel,
  type PackPanelRead,
} from "@/features/chat/pack-panel-data";
import {
  readActiveMember,
  type ActiveMemberRead,
} from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

/**
 * `GET /api/chat/conversations/[conversationId]/packs/[packId]`: one tab of a
 * candidate pack for the chat's side panel. Only the owner of the chat reads it:
 * the head door answers `not_found` to anyone else, and a Member outside the
 * pilot gets the same. An archived chat answers its pack with `readOnly`. The
 * pack itself is read through the Member- and Role-scoped doors by
 * `readPackPanel`. The answer is the card rows the Sourcing tab reads, so a
 * Member sees here what that tab shows; it is never cached.
 *
 * The URL names the tool call the panel was opened from and a Member can edit
 * it, so the answer also says whether the chat's own record shows this pack at
 * that call (`bound`): a pack the call never showed is still the Member's to
 * read, but opens with no decision controls.
 */
const answerHeaders = { "Cache-Control": "private, no-store" } as const;
const idSchema = z.uuid();

export type ChatPackPanelDatabase = Pick<
  AgentConversationPort,
  "loadAgentConversationHead"
> &
  AgentPackProvenancePort &
  Readonly<{ close: () => Promise<void> }>;

export type ChatPackPanelConfig = Readonly<{ databaseUrl: string }>;

/** One content-free line per request: closed codes, the tab and a count. */
export type ChatPackPanelLogFields = Readonly<{
  code: string | null;
  elapsed_ms: number;
  outcome: string;
  row_count: number | null;
  tab: PackPanelTab | null;
}>;

export type ChatPackPanelHandlerDependencies<
  Db extends ChatPackPanelDatabase = ChatPackPanelDatabase,
> = Readonly<{
  clock: Readonly<{ nowMs: () => number }>;
  loadConfig: () => ChatPackPanelConfig;
  log: (fields: ChatPackPanelLogFields) => void;
  openDatabase: (databaseUrl: string) => Db;
  readMember: () => Promise<ActiveMemberRead>;
  readPack: (
    database: Db,
    member: Readonly<{ authUserId: string; id: string }>,
    input: Readonly<{
      packId: string;
      page: number;
      roleId: string;
      tab: PackPanelTab;
    }>,
  ) => Promise<PackPanelRead>;
  readPilot: (
    member: Extract<ActiveMemberRead, { status: "active" }>["member"],
  ) => Promise<ChatPilotRead>;
  /** Whether the chat's record shows the pack at the tool call. */
  readProvenance: (
    database: Db,
    member: Readonly<{ authUserId: string; id: string }>,
    input: Readonly<{
      conversationId: string;
      packId: string;
      roleId: string;
      toolCallId: string;
    }>,
  ) => Promise<VerifyAgentPackProvenanceResult>;
}>;

const statusByCode: Readonly<Record<PackPanelRefusalCode, number>> = {
  actor_forbidden: 403,
  invalid_request: 400,
  not_found: 404,
  not_ready: 409,
  unauthenticated: 401,
  unavailable: 503,
};

function refuse(code: PackPanelRefusalCode): Response {
  return Response.json(
    { code, status: "refused" },
    { headers: answerHeaders, status: statusByCode[code] },
  );
}

/** A repeated key is refused rather than resolved to one of its values. */
function readQuery(url: string) {
  const { searchParams } = new URL(url);
  const entries: [string, string][] = [];
  for (const key of new Set(searchParams.keys())) {
    const values = searchParams.getAll(key);
    if (values.length !== 1) return null;
    entries.push([key, values[0] ?? ""]);
  }
  const parsed = packPanelQuerySchema.safeParse(Object.fromEntries(entries));
  return parsed.success ? parsed.data : null;
}

export function createChatPackPanelHandler<Db extends ChatPackPanelDatabase>(
  dependencies: ChatPackPanelHandlerDependencies<Db>,
): (
  request: Request,
  ids: Readonly<{ conversationId: string; packId: string }>,
) => Promise<Response> {
  return async (request, ids) => {
    const startedAt = dependencies.clock.nowMs();
    let tab: PackPanelTab | null = null;
    const record = (
      outcome: string,
      code: string | null,
      rowCount: number | null = null,
    ): void => {
      try {
        dependencies.log({
          code,
          elapsed_ms: dependencies.clock.nowMs() - startedAt,
          outcome,
          row_count: rowCount,
          tab,
        });
      } catch {
        // Logging never changes an answer.
      }
    };
    const refused = (code: PackPanelRefusalCode): Response => {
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

      const conversationId = idSchema.safeParse(ids.conversationId);
      const packId = idSchema.safeParse(ids.packId);
      if (!conversationId.success || !packId.success)
        return refused("not_found");
      const query = readQuery(request.url);
      if (query === null) return refused("invalid_request");
      tab = query.tab;

      let config: ChatPackPanelConfig;
      try {
        config = dependencies.loadConfig();
      } catch {
        return refused("unavailable");
      }

      const database = dependencies.openDatabase(config.databaseUrl);
      let archived: boolean;
      let pack: PackPanelRead;
      let provenance: VerifyAgentPackProvenanceResult;
      try {
        const head = await loadAgentConversationHead(database, {
          actorAuthUserId: member.authUserId,
          actorMemberId: member.id,
          conversationId: conversationId.data,
        });
        if (head.outcome === "actor_forbidden")
          return refused("actor_forbidden");
        // The owner's own chat, or nothing: a teammate's chat is not found.
        if (head.outcome !== "loaded") return refused("not_found");
        archived = head.head.archivedAt !== null;
        [pack, provenance] = await Promise.all([
          dependencies.readPack(database, member, {
            packId: packId.data,
            page: Number(query.page),
            roleId: query.role,
            tab: query.tab,
          }),
          dependencies.readProvenance(database, member, {
            conversationId: conversationId.data,
            packId: packId.data,
            roleId: query.role,
            toolCallId: query.call,
          }),
        ]);
      } catch {
        return refused("unavailable");
      } finally {
        await database.close().catch(() => undefined);
      }

      if (!pack.ok) {
        switch (pack.refusal) {
          case "forbidden":
            return refused("actor_forbidden");
          case "not_found":
            return refused("not_found");
          case "not_ready":
            return refused("not_ready");
          case "unavailable":
            return refused("unavailable");
        }
      }

      // Anything but a clear yes opens the pack to read: a read that could not
      // be made is not a pack the call showed.
      if (provenance.outcome === "actor_forbidden")
        return refused("actor_forbidden");
      if (provenance.outcome === "invalid_request")
        return refused("invalid_request");

      const body: PackPanelResponse = packPanelResponseSchema.parse({
        ...pack.data,
        bound: provenance.outcome === "bound",
        readOnly: archived,
        status: "ok",
      });
      record("loaded", null, body.rows.length);
      return Response.json(body, { headers: answerHeaders });
    } catch {
      return refused("unavailable");
    }
  };
}

export const productionChatPackPanelDependencies: ChatPackPanelHandlerDependencies<Database> =
  Object.freeze({
    clock: { nowMs: () => Date.now() },
    loadConfig: loadWebServerConfig,
    log: (fields: ChatPackPanelLogFields) =>
      webLogger.info(fields, "agent_chat_pack_panel"),
    openDatabase: (databaseUrl: string): Database =>
      createDatabase(databaseUrl, { runtime: "web" }),
    readMember: readActiveMember,
    readPack: readPackPanel,
    readPilot: readChatPilot,
    readProvenance: (database, member, input) =>
      verifyAgentPackProvenance(database, {
        actorAuthUserId: member.authUserId,
        actorMemberId: member.id,
        ...input,
        turnId: null,
      }),
  });
