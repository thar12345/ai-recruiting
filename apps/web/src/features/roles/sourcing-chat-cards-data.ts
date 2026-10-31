import "server-only";

import {
  loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets,
} from "@provena/application";
import type { SourcingReviewFacetsRow } from "@provena/application";
import type { SourcingResultsBandFilter } from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  sourcingCardsPageSize,
  type SourcingCardsBand,
} from "@/features/roles/sourcing-cards-contract";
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
 * them and `nearMisses` is empty. `unavailable` says why nothing is drawn:
 * `read` is a database that could not answer, and `requirements` is a checklist
 * run pinned to an earlier version of the persona than the chat's current one,
 * whose requirement labels no read returns, so a fit list would have to name them
 * from a version that is not the one the person was evaluated against.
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
      review: SourcingResultsReviewRunView;
      run: SourcingResultsRunView;
    }>
  | Readonly<{ reason: "read" | "requirements"; status: "unavailable" }>;

const unavailable = Object.freeze({
  reason: "read" as const,
  status: "unavailable" as const,
});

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

/** What the chat knows of its current version, which is the one version whose
 * requirement labels the web can read. */
export type CurrentRequirementLabels = Readonly<{
  currentVersionId: string | null;
  /** Null when the current version is not a checklist. */
  labels: Readonly<Record<string, string>> | null;
}>;

/**
 * The labels a run's fit list names its requirements by: the run's own pinned
 * version's. A run written before the checklist has none to show. A checklist
 * run is labelled only when it is pinned to the chat's current version, whose
 * spec the workspace read returns; a requirement keeps its id across versions
 * but not its meaning (a refined persona can read "10+ years" under the id that
 * read "5+ years"), so the current version's labels are never lent to a run
 * pinned to another. Null says the labels cannot be read, and the cards are not
 * drawn rather than drawn with a sentence the person was not judged against.
 * Reading an earlier version's labels needs a door that returns a version's
 * requirements to the Member of its Role; none exists yet.
 */
export function requirementLabelsForRun(
  run: Readonly<{ kind: "checklist" | "legacy" }>,
  runVersionId: string | null,
  current: CurrentRequirementLabels,
): Readonly<Record<string, string>> | null {
  if (run.kind === "legacy") return Object.freeze({});
  if (
    runVersionId !== null &&
    runVersionId === current.currentVersionId &&
    current.labels !== null
  ) {
    return current.labels;
  }
  return null;
}

type RunPages = Readonly<{
  matches: Extract<SourcingCardsPageRead, { ok: true }>;
  nearMisses: Extract<SourcingCardsPageRead, { ok: true }> | null;
}>;

const emptyGroup = Object.freeze({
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

/** The version a run's rows were evaluated against, read from any of them. */
export function versionOfRows(
  rows: readonly SourcingResultsRowView[],
): string | null {
  return (
    rows.find((row) => row.review !== null)?.review?.strategyVersionId ?? null
  );
}

/**
 * The first hundred of a run's cards per band. A banded run reads its matches
 * and its near misses together; one that never banded its rows reads every row as
 * a single group. `banded` is the caller's guess from the counts it already
 * holds, and the first read corrects a wrong one at the cost of one more read.
 */
async function readRunCards(
  database: Database,
  actor: Actor,
  input: Readonly<{
    asOfUtc: string;
    banded: boolean;
    current: CurrentRequirementLabels;
    roleId: string;
    runId: string;
    runVersionId: string | null;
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
  const readBanded = async (): Promise<RunPages | null> => {
    const [matches, nearMisses] = await Promise.all([
      read("match"),
      read("near_miss"),
    ]);
    return matches.ok && nearMisses.ok ? { matches, nearMisses } : null;
  };
  const readWhole = async (): Promise<RunPages | null> => {
    const whole = await read("all");
    return whole.ok ? { matches: whole, nearMisses: null } : null;
  };

  let pages = input.banded ? await readBanded() : await readWhole();
  if (pages === null) return unavailable;
  // A wrong guess is corrected once: a run that banded nothing has an empty
  // matches page, and a run that did has an `all` page of both bands.
  if (input.banded && pages.matches.run.kind === "legacy") {
    pages = await readWhole();
  } else if (!input.banded && pages.matches.run.kind === "checklist") {
    pages = await readBanded();
  }
  if (pages === null) return unavailable;

  const { run } = pages.matches;
  const rows = [...pages.matches.rows, ...(pages.nearMisses?.rows ?? [])];
  // With no one to show there is nothing to label.
  const labels =
    rows.length === 0
      ? Object.freeze({})
      : requirementLabelsForRun(
          run,
          input.runVersionId ?? versionOfRows(rows),
          input.current,
        );
  if (labels === null) {
    return Object.freeze({
      reason: "requirements" as const,
      status: "unavailable" as const,
    });
  }
  return Object.freeze({
    asOfUtc: input.asOfUtc,
    matches: Object.freeze({
      pagination: pages.matches.pagination,
      rows: pages.matches.rows,
    }),
    nearMisses:
      pages.nearMisses === null
        ? emptyGroup
        : Object.freeze({
            pagination: pages.nearMisses.pagination,
            rows: pages.nearMisses.rows,
          }),
    requirementLabels: labels,
    review: pages.matches.review,
    run,
    status: "ready" as const,
  });
}

/**
 * The candidate cards of the chat's newest finished run, keyed by run id. Older
 * searches are not read here: their cards load when the Member opens their
 * group, through the cards route. It reads nothing but the two results doors and
 * never throws: a read that fails is `unavailable` and the chat says so in place
 * of the cards, without taking the transcript down. The Member guard's redirect
 * is the only thing that can propagate.
 */
export async function loadSourcingChatCardsData(
  roleId: string,
  threadId: string | null,
  runs: readonly Readonly<{
    banded: boolean;
    runId: string;
    strategyVersionId: string;
  }>[],
  current: CurrentRequirementLabels,
): Promise<Readonly<Record<string, SourcingChatCardsData>>> {
  const actor = await requireActiveMember();
  if (runs.length === 0 || threadId === null) return {};
  const asOfUtc = new Date().toISOString().slice(0, 10);

  let database: Database | undefined;
  try {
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
              banded: run.banded,
              current,
              roleId,
              runId: run.runId,
              runVersionId: run.strategyVersionId,
              strategyId: threadId,
            }).catch(() => unavailable),
          ] as const,
      ),
    );
    return Object.freeze(Object.fromEntries(entries));
  } catch {
    return Object.freeze(
      Object.fromEntries(runs.map((run) => [run.runId, unavailable])),
    );
  } finally {
    await database?.close().catch(() => undefined);
  }
}
