import "server-only";

import {
  loadRoleBrainDiffWorkspace,
  loadRoleBrainWorkspace,
  type RoleBrainDiffWorkspaceSnapshot,
  type RoleBrainWorkspaceSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type RoleBrainWorkspaceDataState =
  | Readonly<{
      diffWorkspace: RoleBrainDiffWorkspaceSnapshot;
      status: "ready";
      workspace: RoleBrainWorkspaceSnapshot;
    }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/** Load Role Brain state only for the Overview surface that owns it. */
export async function loadRoleBrainWorkspaceData(
  roleId: string,
): Promise<RoleBrainWorkspaceDataState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadRoleBrainWorkspace>>;
  let diffResult: Awaited<ReturnType<typeof loadRoleBrainDiffWorkspace>>;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const query = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    };
    [result, diffResult] = await Promise.all([
      loadRoleBrainWorkspace(database, query),
      loadRoleBrainDiffWorkspace(database, query),
    ]);
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (!result.ok || !diffResult.ok) {
    if (
      (!result.ok && result.error.kind === "forbidden") ||
      (!diffResult.ok && diffResult.error.kind === "forbidden")
    ) {
      redirect("/not-authorized");
    }
    return Object.freeze({ status: "not_found" });
  }

  return Object.freeze({
    diffWorkspace: diffResult.workspace,
    status: "ready",
    workspace: result.workspace,
  });
}
