import "server-only";

import {
  loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets,
} from "@provena/application";
import type {
  SourcingReviewFacetsRow,
  SourcingRunSummarySnapshot,
} from "@provena/application";
import {
  isSourcingChecklistSpec,
  type SourcingResultsBandFilter,
  type SourcingSearchSpec,
} from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  focusSelection,
  toSourcingResultsReviewRunView,
  toSourcingResultsView,
  type SourcingResultsPageQuery,
  type SourcingResultsProfileView,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import { readSourcingWorkspace } from "@/features/roles/sourcing-data";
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
      /** The Focus view's first selection and its saved profile. A Focus page
       * carries no profile in its rows, so the pane opens with this one and
       * reads any other from the profile route. Null on Cards, which read
       * every profile from the rows, on an empty page, and when the read
       * failed: the pane then asks for the profile itself. */
      selectedProfile: SelectedProfile | null;
    }>
  | Readonly<{ status: "unavailable" }>;

export type SelectedProfile = Readonly<{
  resultId: string;
  profile: SourcingResultsProfileView;
}>;

export type SourcingReviewActor = Readonly<{
  displayName: string | null;
  memberId: string;
}>;

/** PRO-430. The signed-in Member, whom the Review step shows as the one who
 * made a decision the moment it is confirmed, before the server's receipt. The
 * session is verified once per request, so this adds no read. */
export async function loadSourcingReviewActor(): Promise<SourcingReviewActor> {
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

/**
 * The band to ask the first results read for, decided from the workspace
 * already in hand so a checklist run opens on "match" without a second read.
 * An explicit band is the Member's. For an unset band the newest run is the
 * one the results door would default to when it is a state the door shows
 * (completed, evaluating, or failed on incomplete scoring), the URL pins no
 * other run, and it carries banded rows: only a checklist run does. Anything
 * else stays "all", and the fallbacks after the read correct a wrong guess.
 */
function hintedBand(
  latestRun: SourcingRunSummarySnapshot | null,
  page: Readonly<{ band: SourcingResultsBandFilter; runId: string | null }>,
): SourcingResultsBandFilter {
  if (page.band !== "all") return page.band;
  if (latestRun === null) return "all";
  if (page.runId !== null && page.runId !== latestRun.id) return "all";
  const shownByTheDoor =
    latestRun.status === "completed" ||
    latestRun.status === "evaluating" ||
    (latestRun.status === "failed" &&
      latestRun.failureCode === "sourcing_scoring_incomplete");
  if (!shownByTheDoor) return "all";
  const bandedRows =
    latestRun.resultMatchCount +
    latestRun.resultNearMissCount +
    (latestRun.hiddenCount ?? 0);
  return bandedRows > 0 ? "match" : "all";
}

/** The page's review facets, never throwing: a failure only withholds the
 * controls. Profiles are requested only for the Cards view, which draws every
 * row's; the Focus view's list draws none, and its pane reads the selected
 * candidate's alone (`loadSelectedProfile`). Criteria are requested only for a
 * checklist run, whose verdict chips a Member can correct. */
async function loadReviewFacets(
  database: Database,
  actor: Readonly<{ authUserId: string; id: string }>,
  roleId: string,
  runId: string,
  resultIds: readonly string[],
  includeProfiles: boolean,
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
      includeProfiles,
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

/** The saved profile of the candidate the Focus view opens on, from the same
 * Member- and Role-scoped door as the page's facets. It never throws: a failure
 * leaves the pane to ask for the profile itself. */
async function loadSelectedProfile(
  database: Database,
  actor: Readonly<{ authUserId: string; id: string }>,
  roleId: string,
  runId: string,
  resultId: string,
): Promise<SelectedProfile | null> {
  try {
    const outcome = await loadSourcingRunReviewFacets(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
      runId,
      resultIds: [resultId],
      includeProfiles: true,
      includeCriteria: false,
    });
    if (outcome.outcome === "loaded") {
      const profile = outcome.rows.find(
        (row) => row.resultId === resultId,
      )?.profile;
      if (profile !== null && profile !== undefined) {
        return Object.freeze({ resultId, profile });
      }
    }
  } catch {
    // The pane asks for the profile itself.
  }
  return null;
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
      /** The `?candidate=` the Focus view opens on. */
      candidateId?: string | null;
      runId: string | null;
      runInvalid: boolean;
    }>,
): Promise<SourcingResultsData> {
  if (page.runInvalid) return Object.freeze({ status: "unavailable" });
  const asOfUtc = new Date().toISOString().slice(0, 10);
  const actor = await requireActiveMember();
  // PRO-327: the chat the URL names, resolved exactly as
  // loadSourcingWorkspaceData resolves it, from the one read this request
  // makes. A Role with no chat has no results to show.
  const read = await readSourcingWorkspace(roleId, threadId);
  if (read.status === "failed") return Object.freeze({ status: "unavailable" });
  const workspace = read.result;
  if (
    !workspace.ok &&
    workspace.error.code !== "sourcing_workspace_thread_not_found"
  ) {
    return Object.freeze({ status: "unavailable" });
  }
  const strategyId = workspace.ok ? workspace.snapshot.strategyId : null;
  if (strategyId === null) {
    return Object.freeze({
      review: Object.freeze({ status: "unavailable" as const }),
      requirementLabels: {},
      status: "ready",
      threadId: null,
      asOfUtc,
      view: Object.freeze({ outcome: "no_completed_run" as const }),
      selectedProfile: null,
    });
  }
  const latestRun = workspace.ok ? workspace.snapshot.latestRun : null;
  let database: Database | undefined;

  try {
    const handle = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    database = handle;
    // A band and a tier are two different runs' own vocabulary: the port
    // refuses a request that narrows both, so a band fixes the tier to "all".
    const readPage = (band: SourcingResultsBandFilter, runId: string | null) =>
      loadSourcingRunResultsPage(handle, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        page: page.page,
        pageSize: page.pageSize,
        company: page.company,
        tier: band === "all" ? page.tier : "all",
        score: page.score,
        band,
        review: page.review,
        roleId,
        runId,
        strategyId,
      });
    let band = hintedBand(latestRun, page);
    let result = await readPage(band, page.runId);
    // A reset can remove a run while a browser tab still has its pinned URL.
    // Keep exact pins for existing runs, but recover a deleted one to the
    // newest completed run so the persisted candidates stay visible.
    if (
      !result.ok &&
      result.error.code === "sourcing_run_results_run_not_found" &&
      page.runId !== null
    ) {
      band = hintedBand(latestRun, { band: page.band, runId: null });
      result = await readPage(band, null);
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
          selectedProfile: null,
        });
      }
      return Object.freeze({ status: "unavailable" });
    }

    // S1 (PRO-300): "Matches" is a checklist run's default tab. The hint
    // above usually knows the run's kind from the workspace; when it guessed
    // wrong (the workspace was stale, or counted rows the run does not own),
    // the unset band is re-read once on the right side, so the initial render
    // already carries the right page and pagination rather than flashing
    // every band merged.
    if (page.band === "all") {
      if (result.run.kind === "checklist" && band === "all") {
        // The first page was read without a band, so it is a readable page
        // of the whole run if this correction is refused.
        const rebanded = await readPage("match", result.run.id);
        if (rebanded.ok) result = rebanded;
      } else if (result.run.kind === "legacy" && band === "match") {
        // The first page was filtered to a band this run does not have: an
        // empty page that would read as "no candidates". Without the whole
        // run it is not a page to show.
        const whole = await readPage("all", result.run.id);
        if (!whole.ok) {
          await database.close();
          return Object.freeze({ status: "unavailable" });
        }
        result = whole;
      }
    }

    const [{ review, facets }, requirementLabels] = await Promise.all([
      loadReviewFacets(
        database,
        actor,
        roleId,
        result.run.id,
        result.rows.map((row) => row.resultId),
        page.view === "cards",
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
    const view = toSourcingResultsView(result, facets);
    const selectedId =
      page.view === "focus" && facets !== null && view.outcome === "loaded"
        ? focusSelection(view.rows, page.candidateId ?? null).selectedId
        : null;
    const selectedProfile =
      selectedId === null
        ? null
        : await loadSelectedProfile(
            database,
            actor,
            roleId,
            result.run.id,
            selectedId,
          );
    await database.close();

    return Object.freeze({
      review,
      requirementLabels,
      status: "ready",
      threadId: strategyId,
      asOfUtc,
      view,
      selectedProfile,
    });
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
}
