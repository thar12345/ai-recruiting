import "server-only";

import {
  loadRoleSourcingActivation,
  type RoleSourcingActivationSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { readSourcingWorkspace } from "@/features/roles/sourcing-data";
import { requireActiveMember } from "@/lib/auth/require-member";

export type SourcingActivationData =
  | Readonly<{
      status: "ready";
      view: Readonly<{
        roleId: string;
        roleStatus: "draft" | "active" | "paused" | "archived";
        roleLockVersion: string;
        timeZone: string | null;
        companyId: string;
        roleBrainVersionId: string | null;
        companyBrainVersionId: string | null;
        strategyId: string | null;
        strategyVersionId: string | null;
        strategyLockVersion: string | null;
        readiness: RoleSourcingActivationSnapshot["readiness"];
      }>;
    }>
  | Readonly<{ status: "unavailable" | "not_found" }>;

export async function loadSourcingActivationData(
  roleId: string,
  threadId: string | null = null,
): Promise<SourcingActivationData> {
  const actor = await requireActiveMember();
  // PRO-327: readiness is the viewed chat's, the one the Set up step
  // shows. A Role with no chat has no strategy.
  const read = await readSourcingWorkspace(roleId, threadId ?? null);
  if (read.status === "failed") return Object.freeze({ status: "unavailable" });
  const workspace = read.result;
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const session = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const result = await loadRoleSourcingActivation(
      database,
      session,
      roleId,
      workspace.ok ? workspace.snapshot.strategyId : null,
    );
    await database.close();
    if (result.outcome !== "loaded")
      return Object.freeze({ status: "not_found" });
    const snapshot = result.snapshot;
    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        ...snapshot,
        roleLockVersion: snapshot.roleLockVersion.toString(),
        strategyLockVersion: snapshot.strategyLockVersion?.toString() ?? null,
      }),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
