import "server-only";

import {
  loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets,
} from "@provena/application";
import type { SourcingReviewFacetsRow } from "@provena/application";
import {
  isSourcingChecklistSpec,
  type SourcingSearchSpec,
} from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  toSourcingResultsReviewRunView,
  toSourcingResultsView,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import { readSourcingWorkspaceForThread } from "@/features/roles/sourcing-data";
import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

/** PRO-329. The run's review state, read beside the results page. A failed or
 * refused read is `unavailable`: the results still render and offer no
 * decision controls. */
export type SourcingResultsReviewData =
  | Readonly<{ status: "ready"; run: SourcingResultsReviewRunView }>
  | Readonly<{ status: "unavailable" }>;

export type SourcingResultsData =
  | Readonly<{
      status: "ready";
      view: SourcingResultsView;
      review: SourcingResultsReviewData;
      /** S1 (PRO-300): the current strategy version's requirement id ->
       * label map, for the Why column's chips. Best-effort: a failed or
       * stale-version read leaves this empty and the column falls back to
       * the raw requirement id rather than failing the whole results read. */
      requirementLabels: Readonly<Record<string, string>>;
      /** PRO-327. The chat the results belong to: the overlap badge reads a
       * person already found by this chat's own earlier run as "Run N", and
       * by any other chat as that chat's title. Null when the Role has none. */
      threadId: string | null;
      /** PRO-331 (P-1). Today's UTC calendar day, `YYYY-MM-DD`, read once on the
       * server so the card view's open-ended stint durations are measured
       * against one injected date rather than a clock in the browser. */
      asOfUtc: string;
    }>
  | Readonly<{ status: "unavailable" }>;

/** PRO-430. The signed-in Member, whom the Review step shows as the one who
 * made a decision the moment it is confirmed, before the server's receipt. The
 * session is verified once per request, so this adds no read. */
export async function loadSourcingReviewActor(): Promise<
  Readonly<{ displayName: string | null; memberId: string }>
> {
  const member = await requireActiveMember();
  return Object.freeze({
    displayName: member.displayName,
    memberId: member.id,
  });
}

/** The current strategy version's requirement id -> label map, read from the
 * workspace the thread was resolved from. Best-effort: a requirement can be
 * renamed or removed since a given run was searched, so a missing label is an
 * expected, harmless miss rather than a read failure. */
function checklistRequirementLabels(
  spec: SourcingSearchSpec | null,
): Readonly<Record<string, string>> {
  if (spec === null || !isSourcingChecklistSpec(spec)) return {};
  return Object.freeze(
    Object.fromEntries(
      spec.requirements.map((requirement) => [
        requirement.id,
        requirement.label,
      ]),
    ),
  );
}

/** The page's review facets, never throwing: a failure only withholds the
 * controls. Profiles are always requested: the Focus detail pane and the Cards
 * view both read them from the same page-scoped facet (PRO-370). Criteria are
 * requested only for a checklist run, whose verdict chips a Member can
 * correct. */
async function loadReviewFacets(
  database: Database,
  actor: Readonly<{ authUserId: string; id: string }>,
  roleId: string,
  runId: string,
  resultIds: readonly string[],
  includeCriteria: boolean,
): Promise<
  Readonly<{
    review: SourcingResultsReviewData;
    facets: ReadonlyMap<string, SourcingReviewFacetsRow> | null;
  }>
> {
  try {
    const outcome = await loadSourcingRunReviewFacets(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
      runId,
      resultIds,
      includeProfiles: true,
      includeCriteria,
    });
    if (outcome.outcome === "loaded") {
      return Object.freeze({
        review: Object.freeze({
          status: "ready" as const,
          run: toSourcingResultsReviewRunView(outcome.run),
        }),
        facets: new Map(outcome.rows.map((row) => [row.resultId, row])),
      });
    }
  } catch {
    // The results still render; the decision controls are withheld.
  }
  return Object.freeze({
    review: Object.freeze({ status: "unavailable" as const }),
    facets: null,
  });
}

/**
 * Load the Review step's results, independently of the strategy and
 * Run controls above it: a read failure here shows its own unavailable
 * state rather than taking the whole tab down, following
 * `loadSourcingWorkspaceData`. `no_completed_run` -- no `crust_search` run
 * for this Role has ever finished -- is an honest `ready` outcome, not a
 * failure.
 */
export async function loadSourcingResultsData(
  roleId: string,
  threadId: string | null,
  page: SourcingResultsPageQuery &
    Readonly<{
      runId: string | null;
      runInvalid: boolean;
    }>,
): Promise<SourcingResultsData> {
  if (page.runInvalid) return Object.freeze({ status: "unavailable" });
  const asOfUtc = new Date().toISOString().slice(0, 10);
  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    // PRO-327: the chat the URL names, resolved exactly as
    // loadSourcingWorkspaceData resolves it. A Role with no chat has no
    // results to show.
    const { result: workspace } = await readSourcingWorkspaceForThread(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      threadId,
    );
    if (
      !workspace.ok &&
      workspace.error.code !== "sourcing_workspace_thread_not_found"
    ) {
      await database.close();
      return Object.freeze({ status: "unavailable" });
    }
    const strategyId = workspace.ok ? workspace.snapshot.strategyId : null;
    if (strategyId === null) {
      await database.close();
      return Object.freeze({
        review: Object.freeze({ status: "unavailable" as const }),
        requirementLabels: {},
        status: "ready",
        threadId: null,
        asOfUtc,
        view: Object.freeze({ outcome: "no_completed_run" as const }),
      });
    }
    const command = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      page: page.page,
      pageSize: page.pageSize,
      company: page.company,
      tier: page.tier,
      score: page.score,
      band: page.band,
      review: page.review,
      roleId,
      runId: page.runId,
      strategyId,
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
          review: Object.freeze({ status: "unavailable" as const }),
          requirementLabels: {},
          status: "ready",
          threadId: strategyId,
          asOfUtc,
          view: Object.freeze({ outcome: "no_completed_run" as const }),
        });
      }
      return Object.freeze({ status: "unavailable" });
    }

    // S1 (PRO-300): "Matches" is a checklist run's default tab. The caller
    // cannot know a run's kind before this first read, so an unresolved
    // ("all") band on a run that turns out to be a checklist run re-reads
    // once, scoped to "match", so the initial render already carries the
    // right page and pagination rather than flashing every band merged.
    if (result.run.kind === "checklist" && page.band === "all") {
      const reband = await loadSourcingRunResultsPage(database, {
        ...command,
        band: "match",
        runId: result.run.id,
      });
      if (reband.ok) result = reband;
    }

    const [{ review, facets }, requirementLabels] = await Promise.all([
      loadReviewFacets(
        database,
        actor,
        roleId,
        result.run.id,
        result.rows.map((row) => row.resultId),
        result.run.kind === "checklist",
      ),
      result.run.kind === "checklist" && workspace.ok
        ? Promise.resolve(
            checklistRequirementLabels(
              workspace.snapshot.currentVersion?.spec ?? null,
            ),
          )
        : Promise.resolve({}),
    ]);
    await database.close();

    return Object.freeze({
      review,
      requirementLabels,
      status: "ready",
      threadId: strategyId,
      asOfUtc,
      view: toSourcingResultsView(result, facets),
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
