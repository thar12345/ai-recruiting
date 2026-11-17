import "server-only";

import { loadSourcingBrief } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { SourcingBriefContextValue } from "./sourcing-brief-context";

/**
 * The newest brief of the Role a chat is focused on, for the cards that ask and
 * show it. A chat with no Role, a Role with no brief, a brief that cannot be read
 * and a failed read are all null: the cards then draw what their own result says,
 * so the chat still opens.
 */
export async function loadSourcingBriefData(
  conversationId: string,
  roleId: string | null,
  isOwner: boolean,
): Promise<SourcingBriefContextValue | null> {
  if (roleId === null) return null;
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const loaded = await loadSourcingBrief(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
      roleId,
    });
    if (!loaded.ok || loaded.state !== "loaded") return null;
    return {
      brief: loaded.brief,
      canAnswer: isOwner,
      conversationId,
      roleId,
      versionNumber: loaded.versionNumber,
    };
  } catch {
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}
