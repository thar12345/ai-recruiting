import "server-only";

import {
  loadCompanyBrainState,
  loadCompanyRoles,
  type CompanyBrainView,
  type CompanyRoleSnapshot,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

export type CompanyBrainPanelState =
  | Readonly<{ status: "ready"; view: CompanyBrainView }>
  | Readonly<{ status: "unavailable" }>;

export type CompanyRolesPanelState =
  | Readonly<{ roles: readonly CompanyRoleSnapshot[]; status: "ready" }>
  | Readonly<{ status: "unavailable" }>;

async function withCompanyDatabase<T>(
  run: (
    database: Database,
    actor: Readonly<{ authUserId: string; id: string }>,
  ) => Promise<T>,
): Promise<T> {
  const actor = await requireActiveMember();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  try {
    const result = await run(database, actor);
    await database.close();
    return result;
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
}

export async function loadCompanyBrainPanelData(
  companyId: string,
  asOf = new Date(),
): Promise<CompanyBrainPanelState> {
  try {
    return await withCompanyDatabase(async (database, actor) => {
      const result = await loadCompanyBrainState(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        asOf,
        companyId,
      });
      return result.ok
        ? Object.freeze({ status: "ready" as const, view: result.view })
        : Object.freeze({ status: "unavailable" as const });
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  }
}

export async function loadCompanyRolesPanelData(
  companyId: string,
): Promise<CompanyRolesPanelState> {
  try {
    return await withCompanyDatabase(async (database, actor) => {
      const result = await loadCompanyRoles(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        companyId,
      });
      return result.ok
        ? Object.freeze({ roles: result.roles, status: "ready" as const })
        : Object.freeze({ status: "unavailable" as const });
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  }
}
