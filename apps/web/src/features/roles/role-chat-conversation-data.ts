import "server-only";

import { findAgentConversationForRole } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * The Member's own newest chat about a Role. A Role the door does not know
 * (including one of an archived Company) is `not_found`; a read that failed is
 * `unavailable`, which the landing treats as no chat found because the read is
 * not a security boundary.
 */
export type RoleChatConversationData =
  | Readonly<{ conversationId: string | null; status: "ready" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadRoleChatConversation(
  roleId: string,
): Promise<RoleChatConversationData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof findAgentConversationForRole>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await findAgentConversationForRole(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "role_not_found")
    return Object.freeze({ status: "not_found" });
  if (result.outcome !== "loaded")
    return Object.freeze({ status: "unavailable" });
  return Object.freeze({
    conversationId: result.conversationId,
    status: "ready",
  });
}
