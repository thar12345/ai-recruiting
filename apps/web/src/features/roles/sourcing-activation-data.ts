import "server-only";

import {
  loadRoleSourcingActivation,
  loadSourcingWorkspace,
  type RoleSourcingActivationSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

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
): Promise<SourcingActivationData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const session = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    // PRO-326 (T1): readiness is the Role's default thread's, the one the
    // strategy card above shows. A Role with no thread has no strategy.
    const workspace = await loadSourcingWorkspace(
      database,
      session,
      roleId,
      null,
    );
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
