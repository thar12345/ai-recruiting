import "server-only";

import {
  loadRoleBrainWorkspace,
  type RoleBrainWorkspaceSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type RoleBrainWorkspaceDataState =
  | Readonly<{ status: "ready"; workspace: RoleBrainWorkspaceSnapshot }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/** Load Role Brain state only for the Overview surface that owns it. */
export async function loadRoleBrainWorkspaceData(
  roleId: string,
): Promise<RoleBrainWorkspaceDataState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadRoleBrainWorkspace>>;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await loadRoleBrainWorkspace(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "not_found" });
  }

  return Object.freeze({ status: "ready", workspace: result.workspace });
}
