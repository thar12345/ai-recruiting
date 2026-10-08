import "server-only";

import { loadSourcingWorkspace } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import {
  toSourcingWorkspaceView,
  type SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

export type SourcingWorkspaceData =
  | Readonly<{ status: "ready"; view: SourcingWorkspaceView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Load the Sourcing tab's stored strategy.
 *
 * A Role that cannot be named, or a Member who may not see it, both read as
 * `not_found`: the door's forbidden and missing outcomes are indistinguishable
 * from here, and the caller's own Role read is what decides whether the route
 * 404s. This loader never throws: a database that cannot answer returns
 * `unavailable`, and the tab shows an honest error state rather than crashing
 * the route.
 */
export async function loadSourcingWorkspaceData(
  roleId: string,
): Promise<SourcingWorkspaceData> {
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const session = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const result = await loadSourcingWorkspace(
      database,
      session,
      roleId,
      // PRO-326 (T1): the tab does not yet let a Member choose a thread, so it
      // reads the Role's default one: the open thread with the most recent
      // activity, which is its only one until a second can be opened.
      null,
    );
    await database.close();

    if (!result.ok) return Object.freeze({ status: "not_found" });

    return Object.freeze({
      status: "ready",
      view: toSourcingWorkspaceView(result.snapshot, roleId),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
