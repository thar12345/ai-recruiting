import "server-only";

import { loadSourcingRunResultsPage } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  sourcingResultsPageSize,
  toSourcingResultsView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

export type SourcingResultsData =
  | Readonly<{ status: "ready"; view: SourcingResultsView }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Load the Sourcing tab's results table, independently of the strategy and
 * Run controls above it: a read failure here shows its own unavailable
 * state rather than taking the whole tab down, following
 * `loadSourcingWorkspaceData`. `no_completed_run` -- no `crust_search` run
 * for this Role has ever finished -- is an honest `ready` outcome, not a
 * failure.
 */
export async function loadSourcingResultsData(
  roleId: string,
  page: Readonly<{ afterRank: number | null; beforeRank: number | null }>,
): Promise<SourcingResultsData> {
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
      afterRank: page.afterRank,
      beforeRank: page.beforeRank,
      limit: sourcingResultsPageSize,
      roleId,
    });
    await database.close();

    if (!result.ok) {
      if (result.error.code === "sourcing_run_results_no_completed_run") {
        return Object.freeze({
          status: "ready",
          view: Object.freeze({ outcome: "no_completed_run" as const }),
        });
      }
      return Object.freeze({ status: "unavailable" });
    }

    return Object.freeze({
      status: "ready",
      view: toSourcingResultsView(result),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
