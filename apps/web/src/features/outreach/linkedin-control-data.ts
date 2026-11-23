import "server-only";
import { z } from "zod";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { requireActiveMember } from "@/lib/auth/require-member";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import type { LinkedInControlData } from "./linkedin-control-view";

export async function loadLinkedInControlData(
  roleId: string,
): Promise<LinkedInControlData> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(roleId).success) return { status: "not_found" };
  const workspace = await loadRoleWorkspaceData(roleId);
  if (workspace.status !== "ready") return { status: workspace.status };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadLinkedInControlState(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { roleId, companyId: workspace.view.companyId },
    );
    if (result.outcome !== "loaded")
      return {
        status: result.outcome === "not_found" ? "not_found" : "unavailable",
      };
    return {
      status: "ready",
      view: {
        generation: result.generation,
        enabled: result.enabled,
        pauseKind: result.pauseKind,
        pausedAt: result.pausedAt,
      },
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
