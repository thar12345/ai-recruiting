import "server-only";

import {
  loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets,
} from "@provena/application";
import type { SourcingReviewFacetsRow } from "@provena/application";
import {
  isSourcingChecklistAnySpec,
  type SourcingResultsBandFilter,
  type SourcingSearchSpec,
} from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  sourcingCardsPageSize,
  type SourcingCardsBand,
} from "@/features/roles/sourcing-cards-contract";
import { readSourcingWorkspace } from "@/features/roles/sourcing-data";
import {
  toSourcingResultsReviewRunView,
  toSourcingResultsView,
  type SourcingResultsPaginationView,
  type SourcingResultsReviewRunView,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

/** One band of a run's cards: the first hundred rows, and what is left. */
export type SourcingChatCardsGroup = Readonly<{
  pagination: SourcingResultsPaginationView;
  rows: readonly SourcingResultsRowView[];
}>;

/**
 * One run's candidate cards, as the chat's `candidate_cards` component draws
 * them. A run whose rows carry bands has `matches` and `nearMisses`; a run
 * written before the checklist never banded its rows, so `matches` holds all of
 * them and `nearMisses` is empty. `review` is null when the run's review state
 * could not be read: the cards still show and offer no decision.
 */
export type SourcingChatCardsData =
  | Readonly<{
      status: "ready";
      /** Today's UTC calendar day, `YYYY-MM-DD`, read once on the server so
       * open-ended stint durations are measured against one injected date
       * rather than a clock in the browser. */
      asOfUtc: string;
      matches: SourcingChatCardsGroup;
      nearMisses: SourcingChatCardsGroup;
      requirementLabels: Readonly<Record<string, string>>;
      review: SourcingResultsReviewRunView | null;
      run: SourcingResultsRunView;
    }>
  | Readonly<{ status: "unavailable" }>;

const unavailable = Object.freeze({ status: "unavailable" as const });

export type SourcingReviewActor = Readonly<{
  displayName: string | null;
  memberId: string;
}>;

/** The signed-in Member, whom a card shows as the one who made a decision the
 * moment it is confirmed, before the server's receipt. The session is verified
 * once per request, so this adds no read. */
export async function loadSourcingReviewActor(): Promise<SourcingReviewActor> {
  const member = await requireActiveMember();
  return Object.freeze({
    displayName: member.displayName,
    memberId: member.id,
  });
}

type Actor = Readonly<{ authUserId: string; id: string }>;

/** Why a page of cards was not read: the Member may not see the run, there is
 * no such run, or the database could not answer. */
export type SourcingCardsPageRefusal = "forbidden" | "not_found" | "failed";

export type SourcingCardsPageRead =
  | Readonly<{
      ok: true;
      pagination: SourcingResultsPaginationView;
      review: SourcingResultsReviewRunView;
      rows: readonly SourcingResultsRowView[];
      run: SourcingResultsRunView;
    }>
  | Readonly<{ ok: false; refusal: SourcingCardsPageRefusal }>;

/**
 * One page of one band of a run's results with each row's review state, read
 * through the Member- and Role-scoped doors. Profiles come with the rows (a card
 * shows its location and an expandable history from the saved snapshot), and
 * judged criteria only for a checklist run, whose verdict chips a Member can
 * correct. A page is at most 100 rows, which is also the most the facets door
 * takes. Provider calls never happen here: both doors read stored state.
 */
export async function readSourcingCardsPage(
  database: Database,
  actor: Actor,
  input: Readonly<{
    band: SourcingCardsBand;
    page: number;
    roleId: string;
    runId: string;
    strategyId: string;
  }>,
): Promise<SourcingCardsPageRead> {
  const result = await loadSourcingRunResultsPage(database, {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
    band: input.band satisfies SourcingResultsBandFilter,
    company: null,
    page: input.page,
    pageSize: sourcingCardsPageSize,
    review: "all",
    roleId: input.roleId,
    runId: input.runId,
    score: "all",
    strategyId: input.strategyId,
    tier: "all",
  });
  if (!result.ok) {
    return Object.freeze({
      ok: false as const,
      refusal:
        result.error.kind === "forbidden"
          ? ("forbidden" as const)
          : ("not_found" as const),
    });
  }
  const facets = await loadSourcingRunReviewFacets(database, {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
    includeCriteria: result.run.kind === "checklist",
    includeProfiles: true,
    resultIds: result.rows.map((row) => row.resultId),
    roleId: input.roleId,
    runId: result.run.id,
  });
  if (facets.outcome === "actor_forbidden") {
    return Object.freeze({ ok: false as const, refusal: "forbidden" as const });
  }
  if (
    facets.outcome === "role_not_found" ||
    facets.outcome === "run_not_found"
  ) {
    return Object.freeze({ ok: false as const, refusal: "not_found" as const });
  }
  if (facets.outcome !== "loaded") {
    return Object.freeze({ ok: false as const, refusal: "failed" as const });
  }
  const rowsById: ReadonlyMap<string, SourcingReviewFacetsRow> = new Map(
    facets.rows.map((row) => [row.resultId, row]),
  );
  const view = toSourcingResultsView(result, rowsById);
  if (view.outcome !== "loaded") {
    return Object.freeze({ ok: false as const, refusal: "failed" as const });
  }
  return Object.freeze({
    ok: true as const,
    pagination: view.pagination,
    review: toSourcingResultsReviewRunView(facets.run),
    rows: view.rows,
    run: view.run,
  });
}

/** The requirement id -> label map of a checklist spec of either schema
 * version (Exa-era chats write v2), for the fit list and the shortfall line.
 * Best-effort: a requirement can be renamed or removed since a run was
 * searched, so a missing label is an expected, harmless miss. */
function checklistRequirementLabels(
  spec: SourcingSearchSpec | null,
): Readonly<Record<string, string>> {
  if (spec === null || !isSourcingChecklistAnySpec(spec)) return {};
  return Object.freeze(
    Object.fromEntries(
      spec.requirements.map((requirement) => [
        requirement.id,
        requirement.label,
      ]),
    ),
  );
}

/** The first hundred of a run's cards per band, or `null` when the run could
 * not be read. A run of banded rows reads matches then near misses; one that
 * never banded its rows reads as a single group of every row. */
async function readRunCards(
  database: Database,
  actor: Actor,
  input: Readonly<{
    asOfUtc: string;
    requirementLabels: Readonly<Record<string, string>>;
    roleId: string;
    runId: string;
    strategyId: string;
  }>,
): Promise<SourcingChatCardsData> {
  const read = (band: SourcingCardsBand) =>
    readSourcingCardsPage(database, actor, {
      band,
      page: 1,
      roleId: input.roleId,
      runId: input.runId,
      strategyId: input.strategyId,
    });
  const matches = await read("match");
  if (!matches.ok) return unavailable;
  const empty = Object.freeze({
    pagination: Object.freeze({
      hasNext: false,
      hasPrevious: false,
      page: 1,
      pageSize: sourcingCardsPageSize,
      rangeEnd: 0,
      rangeStart: 0,
      totalCount: 0,
      totalPages: 0,
    }),
    rows: Object.freeze([]),
  });
  if (matches.run.kind === "legacy") {
    // A band the run does not have reads as an empty page: the whole run is
    // the one group.
    const whole = await read("all");
    if (!whole.ok) return unavailable;
    return Object.freeze({
      asOfUtc: input.asOfUtc,
      matches: Object.freeze({
        pagination: whole.pagination,
        rows: whole.rows,
      }),
      nearMisses: empty,
      requirementLabels: {},
      review: whole.review,
      run: whole.run,
      status: "ready" as const,
    });
  }
  const nearMisses = await read("near_miss");
  if (!nearMisses.ok) return unavailable;
  return Object.freeze({
    asOfUtc: input.asOfUtc,
    matches: Object.freeze({
      pagination: matches.pagination,
      rows: matches.rows,
    }),
    nearMisses: Object.freeze({
      pagination: nearMisses.pagination,
      rows: nearMisses.rows,
    }),
    requirementLabels: input.requirementLabels,
    review: matches.review,
    run: matches.run,
    status: "ready" as const,
  });
}

/**
 * The candidate cards of the chat's runs, keyed by run id. Only the viewed
 * chat's newest run is asked for in release 1: the cards of a superseded run's
 * rows were carried forward into the newer run. Each run reads independently
 * and never throws: a read that fails is `unavailable` and the chat says so in
 * place of that run's cards, without taking the transcript down. The
 * Member guard's redirect is the only thing that can propagate.
 */
export async function loadSourcingChatCardsData(
  roleId: string,
  threadId: string | null,
  runs: readonly Readonly<{ runId: string; strategyVersionId: string }>[],
): Promise<Readonly<Record<string, SourcingChatCardsData>>> {
  const actor = await requireActiveMember();
  if (runs.length === 0 || threadId === null) return {};
  const asOfUtc = new Date().toISOString().slice(0, 10);
  const unavailableAll = () =>
    Object.freeze(
      Object.fromEntries(runs.map((run) => [run.runId, unavailable])),
    );

  let database: Database | undefined;
  try {
    const workspace = await readSourcingWorkspace(roleId, threadId);
    // The labels come from the strategy version the run was pinned to when the
    // workspace holds it, and from the chat's current version otherwise: a
    // requirement keeps its id across versions, and a missing one reads as its
    // id.
    const currentVersion =
      workspace.status === "read" && workspace.result.ok
        ? workspace.result.snapshot.currentVersion
        : null;
    const requirementLabels = checklistRequirementLabels(
      currentVersion?.spec ?? null,
    );
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    const handle = database;
    const entries = await Promise.all(
      runs.map(
        async (run) =>
          [
            run.runId,
            await readRunCards(handle, actor, {
              asOfUtc,
              requirementLabels,
              roleId,
              runId: run.runId,
              strategyId: threadId,
            }).catch(() => unavailable),
          ] as const,
      ),
    );
    return Object.freeze(Object.fromEntries(entries));
  } catch {
    return unavailableAll();
  } finally {
    await database?.close().catch(() => undefined);
  }
}
