import "server-only";

import {
  loadSourcingRunResultsPage,
  loadSourcingWorkspace,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { cache } from "react";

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

/**
 * The outcome of the one workspace read a request makes per chat. `failed`
 * means the database could not answer; a refusal it did answer is a `read`
 * whose result is not ok.
 */
export type SourcingWorkspaceRead =
  | Readonly<{
      status: "read";
      result: Awaited<
        ReturnType<typeof readSourcingWorkspaceForThread>
      >["result"];
      threadNotFound: boolean;
    }>
  | Readonly<{ status: "failed" }>;

const failedWorkspaceRead = Object.freeze({ status: "failed" as const });

/**
 * Reads the chat's workspace once per request. The Sourcing tab's strategy,
 * activation and results loaders all start from this one snapshot, so keying
 * it on the Role and the chat keeps `load_sourcing_workspace` to a single
 * call per render. Callers always pass the thread explicitly (`null` for the
 * default chat) so equal reads share one entry. It never throws except for the
 * Member guard's redirect, which runs before the read.
 */
export const readSourcingWorkspace = cache(async function readSourcingWorkspace(
  roleId: string,
  threadId: string | null,
): Promise<SourcingWorkspaceRead> {
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const { result, threadNotFound } = await readSourcingWorkspaceForThread(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      threadId,
    );
    await database.close();
    return Object.freeze({ status: "read", result, threadNotFound });
  } catch {
    await database?.close().catch(() => undefined);
    return failedWorkspaceRead;
  }
});

/**
 * PRO-488. The evaluation job the scoring repair names, read only for a run
 * that failed scoring: the repair door refuses a request that does not name
 * the run's latest evaluation job, so the Member's Try again carries the one
 * the page shows. Any failure to read it is null, and the door then refuses
 * the repair honestly rather than acting on a guess.
 */
async function readEvaluationJobId(
  roleId: string,
  strategyId: string,
  runId: string,
): Promise<string | null> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const result = await loadSourcingRunResultsPage(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      band: "all",
      company: null,
      page: 1,
      pageSize: 25,
      review: "all",
      roleId,
      runId,
      score: "all",
      strategyId,
      tier: "all",
    });
    await database.close();
    return result.ok ? result.run.evaluationJobId : null;
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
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
  const read = await readSourcingWorkspace(roleId, threadId ?? null);
  if (read.status === "failed") return Object.freeze({ status: "unavailable" });
  if (!read.result.ok) return Object.freeze({ status: "not_found" });

  const snapshot = read.result.snapshot;
  const evaluationJobId =
    snapshot.latestRun?.failureCode === "sourcing_scoring_incomplete" &&
    snapshot.strategyId !== null
      ? await readEvaluationJobId(
          roleId,
          snapshot.strategyId,
          snapshot.latestRun.id,
        )
      : null;

  try {
    return Object.freeze({
      status: "ready",
      view: toSourcingWorkspaceView(snapshot, roleId, {
        evaluationJobId,
        threadNotFound: read.threadNotFound,
      }),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  }
}
