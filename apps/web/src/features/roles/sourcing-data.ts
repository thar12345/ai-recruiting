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

/**
 * PRO-327. Reads a Role's workspace scoped to the chat the URL names. `null`
 * reads the Role's default chat (the open one with the most recent activity).
 * A chat id that is not this Role's reads the default chat instead and says so
 * through `threadNotFound`, so a stale bookmark shows a notice rather than an
 * error. The results and activation loaders resolve the chat the same way, so
 * every region of the tab is about the same one.
 */
export async function readSourcingWorkspaceForThread(
  database: Database,
  session: Readonly<{ actorAuthUserId: string; actorMemberId: string }>,
  roleId: string,
  requestedThreadId: string | null,
) {
  const requested = await loadSourcingWorkspace(
    database,
    session,
    roleId,
    requestedThreadId,
  );
  if (
    !requested.ok &&
    requestedThreadId !== null &&
    requested.error.code === "sourcing_workspace_thread_not_found"
  ) {
    return Object.freeze({
      result: await loadSourcingWorkspace(database, session, roleId, null),
      threadNotFound: true as const,
    });
  }
  return Object.freeze({ result: requested, threadNotFound: false as const });
}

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
  threadId: string | null = null,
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
    const { result, threadNotFound } = await readSourcingWorkspaceForThread(
      database,
      session,
      roleId,
      threadId,
    );
    await database.close();

    if (!result.ok) return Object.freeze({ status: "not_found" });

    return Object.freeze({
      status: "ready",
      view: toSourcingWorkspaceView(result.snapshot, roleId, {
        threadNotFound,
      }),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
