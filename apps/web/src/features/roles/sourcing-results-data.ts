import "server-only";

import {
  loadCandidateReviewQueue,
  loadSourcingRunResultsPage,
} from "@provena/application";
import type { CandidateReviewQueueOutcome } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  toSourcingResultsView,
  type SourcingResultsPageQuery,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

export type SourcingResultsData =
  | Readonly<{
      status: "ready";
      view: SourcingResultsView;
      review?: CandidateReviewQueueOutcome | null;
    }>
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
  page: SourcingResultsPageQuery &
    Readonly<{
      runId: string | null;
      runInvalid: boolean;
    }>,
): Promise<SourcingResultsData> {
  if (page.runInvalid) return Object.freeze({ status: "unavailable" });
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const command = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      page: page.page,
      pageSize: page.pageSize,
      company: page.company,
      tier: page.tier,
      score: page.score,
      roleId,
      runId: page.runId,
    } as const;
    let result = await loadSourcingRunResultsPage(database, command);
    // A reset can remove a run while a browser tab still has its pinned URL.
    // Keep exact pins for existing runs, but recover a deleted one to the
    // newest completed run so the persisted candidates stay visible.
    if (
      !result.ok &&
      result.error.code === "sourcing_run_results_run_not_found" &&
      page.runId !== null
    ) {
      result = await loadSourcingRunResultsPage(database, {
        ...command,
        runId: null,
      });
    }
    if (!result.ok) {
      await database.close();
      if (result.error.code === "sourcing_run_results_no_completed_run") {
        return Object.freeze({
          review: null,
          status: "ready",
          view: Object.freeze({ outcome: "no_completed_run" as const }),
        });
      }
      return Object.freeze({ status: "unavailable" });
    }

    const review = await loadCandidateReviewQueue(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
      runId: result.run.id,
      resultId: null,
    }).catch(() => null);
    await database.close();

    return Object.freeze({
      review,
      status: "ready",
      view: toSourcingResultsView(result),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
