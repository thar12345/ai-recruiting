import "server-only";

import {
  agentConversationLimits,
  loadAgentConversation,
  loadCompanyIdentityById,
  loadRoleIdentity,
  type AgentConversationPage,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

/** The names the header's focus labels show; null when the read could not name it. */
export type ConversationFocusNames = Readonly<{
  company: string | null;
  role: string | null;
}>;

export type ConversationData =
  | Readonly<{
      focusNames: ConversationFocusNames;
      page: AgentConversationPage;
      status: "ready";
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

async function readFocusNames(
  database: Database,
  actor: Readonly<{ actorAuthUserId: string; actorMemberId: string }>,
  page: AgentConversationPage,
): Promise<ConversationFocusNames> {
  const { companyId, roleId } = page.conversation;
  try {
    const [company, role] = await Promise.all([
      companyId === null
        ? null
        : loadCompanyIdentityById(database, { ...actor, companyId }),
      roleId === null ? null : loadRoleIdentity(database, { ...actor, roleId }),
    ]);
    return {
      company: company?.ok ? company.identity.name : null,
      role: role?.ok ? role.identity.title : null,
    };
  } catch {
    // The labels are a courtesy; the conversation still opens without them.
    return { company: null, role: null };
  }
}

/**
 * The newest items of one conversation the Member may read, with the names of
 * its focus. The owner's read also moves the chat's last-viewed time on every
 * load, the poll of a running turn included: the Member has the chat open, so a
 * chat that finishes while they watch it is read, not unread.
 */
export async function loadConversationData(
  conversationId: string,
): Promise<ConversationData> {
  const actor = await requireActiveMember();
  const command = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadAgentConversation>>;
  let focusNames: ConversationFocusNames = { company: null, role: null };
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await loadAgentConversation(database, {
      ...command,
      beforeOrdinal: null,
      conversationId,
      limit: agentConversationLimits.loadPageMaximum,
    });
    if (result.outcome === "loaded")
      focusNames = await readFocusNames(database, command, result.page);
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome !== "loaded")
    return Object.freeze({ status: "not_found" });
  return Object.freeze({
    focusNames,
    page: result.page,
    status: "ready" as const,
  });
}
