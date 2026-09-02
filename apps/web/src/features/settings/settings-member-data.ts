import "server-only";

import {
  listActiveAllowlistMembers,
  type ListActiveAllowlistMembersResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { redirect } from "next/navigation";

import type { SettingsMember } from "@/features/settings/components/member-allowlist";
import {
  projectMemberIdentity,
  requireActiveMember,
} from "@/lib/auth/require-member";

export type SettingsMemberData = Readonly<{
  currentMemberId: string;
  members: readonly SettingsMember[] | null;
}>;

async function listMembers(
  actorMemberId: string,
  actorAuthUserId: string,
): Promise<ListActiveAllowlistMembersResult | null> {
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await listActiveAllowlistMembers(database, {
      actorAuthUserId,
      actorMemberId,
    });
    await database.close();
    return result;
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
}

function toSettingsMember(
  member: Extract<
    ListActiveAllowlistMembersResult,
    { ok: true }
  >["members"][number],
): SettingsMember {
  const identity = projectMemberIdentity(member);
  return Object.freeze({
    avatarUrl: identity.avatarUrl,
    displayName: identity.displayName,
    email: member.email,
    id: member.id,
    initials: identity.initials,
    lockVersion: member.lockVersion.toString(),
  });
}

/** Load the authoritative Settings projection after a fresh Member check. */
export async function loadSettingsMemberData(): Promise<SettingsMemberData> {
  const actor = await requireActiveMember();
  const result = await listMembers(actor.id, actor.authUserId);
  if (result !== null && !result.ok) redirect("/not-authorized");

  return Object.freeze({
    currentMemberId: actor.id,
    members:
      result?.ok === true
        ? Object.freeze(result.members.map(toSettingsMember))
        : null,
  });
}
