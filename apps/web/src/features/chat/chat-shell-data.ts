import "server-only";

import {
  agentConversationLimits,
  listAgentConversations,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

/** One chat in the sidebar's Recent list: what is drawn, never an id of anything else. */
export type ChatRecentItem = Readonly<{
  hasRunningTurn: boolean;
  id: string;
  title: string | null;
  unread: boolean;
}>;

export type ChatShellData =
  | Readonly<{
      hasMore: boolean;
      /** Where the next page of recent chats starts; set exactly when `hasMore` is. */
      nextCursor: Readonly<{ id: string; lastActivityAt: string }> | null;
      recent: readonly ChatRecentItem[];
      status: "ready";
    }>
  | Readonly<{ status: "unavailable" }>;

/** The newest chats the sidebar shows; search reaches the rest. */
export async function loadChatShellData(): Promise<ChatShellData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof listAgentConversations>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await listAgentConversations(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      before: null,
      limit: agentConversationLimits.listPageMaximum,
      query: null,
      view: "recent",
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome !== "loaded")
    return Object.freeze({ status: "unavailable" });
  return Object.freeze({
    hasMore: result.hasMore,
    nextCursor: result.nextCursor,
    recent: Object.freeze(
      result.items.map((item) =>
        Object.freeze({
          hasRunningTurn: item.hasRunningTurn,
          id: item.id,
          title: item.title,
          unread: item.unread,
        }),
      ),
    ),
    status: "ready" as const,
  });
}
