import "server-only";

import type { ReadyPoolResult } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";
import {
  membersPageSize,
  toMembersView,
  type MembersData,
} from "./members-view-model";

export async function loadMembersData(
  roleId: string,
  page: number,
): Promise<MembersData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const query = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    };
    const result = await database.loadCampaignMembersSnapshot({
      ...query,
      offset: (page - 1) * membersPageSize,
      limit: membersPageSize,
    });
    if (result.outcome === "role_not_found") return { status: "not_found" };
    if (result.outcome !== "loaded") return { status: "unavailable" };
    // The Ready pool is not a member count or an authority for the member snapshot.
    // Failure here leaves all stored members readable.
    let readyPool: ReadyPoolResult = { outcome: "unavailable" };
    if (
      result.snapshot.base.summary.totalMembers === 0 &&
      !result.snapshot.base.roleArchived
    ) {
      try {
        readyPool = await database.loadReadyPool(query);
      } catch {
        /* Independent optional read. */
      }
    }
    return {
      status: "ready",
      view: toMembersView(result.snapshot, readyPool, new Date()),
    };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
