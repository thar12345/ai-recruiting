import "server-only";
import { z } from "zod";
import type {
  LinkedInRemoteControlReadPort,
  OutreachActor,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { requireActiveMember } from "@/lib/auth/require-member";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import {
  linkedInControlExecutionsView,
  type LinkedInControlData,
  type LinkedInControlExecutionsView,
} from "./linkedin-control-view";

/**
 * The HeyReach read is separate from the local activation read: when it fails
 * the local pause state still renders, but Resume has no review to echo and
 * stays unavailable.
 */
async function loadExecutions(
  port: LinkedInRemoteControlReadPort,
  actor: OutreachActor,
  scope: Readonly<{ companyId: string; roleId: string }>,
): Promise<LinkedInControlExecutionsView> {
  try {
    const result = await port.loadLinkedInControlExecutions(actor, scope);
    if (result.outcome !== "loaded") return { status: "unavailable" };
    return linkedInControlExecutionsView(result);
  } catch {
    return { status: "unavailable" };
  }
}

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
    const requestActor = {
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
    };
    const scope = { roleId, companyId: workspace.view.companyId };
    const result = await database.loadLinkedInControlState(requestActor, scope);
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
        executions: await loadExecutions(database, requestActor, scope),
      },
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
