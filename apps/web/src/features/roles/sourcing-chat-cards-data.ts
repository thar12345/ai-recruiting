import "server-only";

import {
  loadSourcingCardProfiles,
  loadSourcingDuplicateDecisionRows,
  loadSourcingRunResultsPage,
  loadSourcingRunReviewFacets,
  loadSourcingVersionRequirementLabels,
  sourcingCardsBandQuery,
} from "@provena/application";
import type {
  SourcingCardFace,
  SourcingReviewFacetsRow,
} from "@provena/application";
import type {
  SourcingResultsPageSize,
  SourcingResultsReviewFilter,
} from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  sourcingCardsPageSize,
  type SourcingCardsBand,
} from "@/features/roles/sourcing-cards-contract";
import {
  toDuplicateReviewRowView,
  toSourcingResultsReviewRunView,
  toSourcingResultsView,
  type SourcingResultsPaginationView,
  type SourcingResultsReviewRunView,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

/** One band of a run's cards: the first page of rows, and what is left. */
export type SourcingChatCardsGroup = Readonly<{
  pagination: SourcingResultsPaginationView;
  rows: readonly SourcingResultsRowView[];
}>;

/**
 * One run's candidate cards, as the chat's `candidate_cards` component draws
 * them. A run whose rows carry bands has `matches` and `nearMisses`; a run
 * written before the checklist never banded its rows, so `matches` holds all of
 * them and `nearMisses` is empty. `unavailable` is a database that could not
 * answer, or a version whose labels it could not read: a fit list is never drawn
 * with labels from a version the person was not evaluated against.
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
 * One page of one band of a run's results with each row's review state and
 * card face, read through the Member- and Role-scoped doors. The saved profile
 * stays in the database: a card's face needs only its photo and location, which
 * a slim door reads, and its experience and education are read when a Member
 * opens the card's details. Judged criteria come only for a checklist run,
 * whose verdict chips a Member can correct. A page is at most 100 rows, which
 * is also the most either door takes. Provider calls never happen here: every
 * door reads stored state. The chat's cards read every decision at the default
 * page size; the pack panel narrows to one decision filter and asks for its own
 * page size.
 */
export async function readSourcingCardsPage(
  database: Database,
  actor: Actor,
  input: Readonly<{
    band: SourcingCardsBand;
    page: number;
    pageSize?: SourcingResultsPageSize;
    review?: SourcingResultsReviewFilter;
    roleId: string;
    runId: string;
    strategyId: string;
  }>,
): Promise<SourcingCardsPageRead> {
  const result = await loadSourcingRunResultsPage(database, {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
    ...sourcingCardsBandQuery(
      input.band,
      input.page,
      input.pageSize ?? sourcingCardsPageSize,
      input.review ?? "all",
    ),
    roleId: input.roleId,
    runId: input.runId,
    strategyId: input.strategyId,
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
  const resultIds = result.rows.map((row) => row.resultId);
  const [facets, faces] = await Promise.all([
    loadSourcingRunReviewFacets(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      includeCriteria: result.run.kind === "checklist",
      includeProfiles: false,
      resultIds,
      roleId: input.roleId,
      runId: result.run.id,
    }),
    loadSourcingCardProfiles(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      includeProfile: false,
      resultIds,
      roleId: input.roleId,
      runId: result.run.id,
    }),
  ]);
  for (const read of [facets, faces]) {
    if (read.outcome === "actor_forbidden") {
      return Object.freeze({
        ok: false as const,
        refusal: "forbidden" as const,
      });
    }
    if (read.outcome === "role_not_found" || read.outcome === "run_not_found") {
      return Object.freeze({
        ok: false as const,
        refusal: "not_found" as const,
      });
    }
  }
  if (facets.outcome !== "loaded" || faces.outcome !== "loaded") {
    return Object.freeze({ ok: false as const, refusal: "failed" as const });
  }
  const rowsById: ReadonlyMap<string, SourcingReviewFacetsRow> = new Map(
    facets.rows.map((row) => [row.resultId, row]),
  );
  const facesById: ReadonlyMap<string, SourcingCardFace> = new Map(
    faces.rows.map((row) => [row.resultId, row]),
  );
  const view = toSourcingResultsView(result, rowsById, facesById);
  if (view.outcome !== "loaded") {
    return Object.freeze({ ok: false as const, refusal: "failed" as const });
  }
  return Object.freeze({
    ok: true as const,
    pagination: view.pagination,
    review: toSourcingResultsReviewRunView(facets.run),
    rows: await withDuplicateDecisions(database, actor, {
      roleId: input.roleId,
      rows: view.rows,
      runId: result.run.id,
    }),
    run: view.run,
  });
}

/**
 * PRO-501. A duplicate row holds no Candidacy of its own, so a person an
 * earlier run surfaced and nobody has decided yet is decided on that earlier
 * row: each such card takes the earlier row's review state, read from its own
 * run through the same facets door, and its controls post there. Every fence
 * the commands apply is the earlier run's. Once decided, the card reads the
 * decision from the row it was stored on. A read that fails leaves the cards
 * as they were, saying where the person was surfaced and offering no
 * controls, rather than taking the page down.
 */
async function withDuplicateDecisions(
  database: Database,
  actor: Actor,
  input: Readonly<{
    roleId: string;
    rows: readonly SourcingResultsRowView[];
    runId: string;
  }>,
): Promise<readonly SourcingResultsRowView[]> {
  const duplicates = input.rows.filter(
    (row) => row.eligibility === "duplicate" && row.alsoIn?.runId != null,
  );
  if (duplicates.length === 0) return input.rows;
  try {
    const named = await loadSourcingDuplicateDecisionRows(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      resultIds: duplicates.map((row) => row.resultId),
      roleId: input.roleId,
      runId: input.runId,
    });
    if (named.outcome !== "loaded" || named.rows.length === 0) {
      return input.rows;
    }
    const byRun = Map.groupBy(named.rows, (row) => row.decisionRunId);
    const facetReads = await Promise.all(
      [...byRun].map(([runId, rows]) =>
        loadSourcingRunReviewFacets(database, {
          actorAuthUserId: actor.authUserId,
          actorMemberId: actor.id,
          includeCriteria: false,
          includeProfiles: false,
          resultIds: rows.map((row) => row.decisionResultId),
          roleId: input.roleId,
          runId,
        }),
      ),
    );
    const facetsByResult = new Map(
      facetReads.flatMap((read) =>
        read.outcome === "loaded"
          ? read.rows.map((facet) => [facet.resultId, facet] as const)
          : [],
      ),
    );
    const reviews = new Map(
      named.rows.flatMap((target) => {
        const facet = facetsByResult.get(target.decisionResultId);
        return facet === undefined
          ? []
          : [
              [
                target.resultId,
                toDuplicateReviewRowView(
                  target.resultId,
                  {
                    resultId: target.decisionResultId,
                    runId: target.decisionRunId,
                  },
                  facet,
                ),
              ] as const,
            ];
      }),
    );
    return Object.freeze(
      input.rows.map((row) => {
        const review = reviews.get(row.resultId);
        return review === undefined ? row : Object.freeze({ ...row, review });
      }),
    );
  } catch {
    return input.rows;
  }
}

/**
 * The labels a run's fit list names its requirements by, read from the run's own
 * pinned version through the Member- and Role-scoped door. A requirement keeps
 * its id across versions but not its meaning (a refined persona can read "10+
 * years" under the id that read "5+ years"), so the chat's current version is
 * never lent to a run pinned to another. A run written before the checklist has
 * no labels, and a run with no rows has nothing to label. Null says the labels
 * could not be read; the cards are then not drawn.
 */
export async function readRunRequirementLabels(
  database: Database,
  actor: Actor,
  input: Readonly<{
    rows: readonly SourcingResultsRowView[];
    roleId: string;
    run: Readonly<{ kind: "checklist" | "legacy" }>;
    runVersionId: string | null;
  }>,
): Promise<Readonly<Record<string, string>> | null> {
  if (input.run.kind === "legacy" || input.rows.length === 0) {
    return Object.freeze({});
  }
  const versionId = input.runVersionId ?? versionOfRows(input.rows);
  if (versionId === null) return null;
  try {
    const result = await loadSourcingVersionRequirementLabels(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.roleId,
      versionIds: [versionId],
    });
    if (result.outcome !== "loaded") return null;
    const version = result.versions.find(
      (candidate) => candidate.versionId === versionId,
    );
    if (version === undefined) return null;
    return Object.freeze(
      Object.fromEntries(
        version.requirements.map((requirement) => [
          requirement.id,
          requirement.label,
        ]),
      ),
    );
  } catch {
    return null;
  }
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
 * The first page of a run's cards per band. A banded run reads its matches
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
  const labels = await readRunRequirementLabels(database, actor, {
    roleId: input.roleId,
    rows,
    run,
    runVersionId: input.runVersionId,
  });
  if (labels === null) return unavailable;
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
 * The candidate cards of the chat's newest finished run, and of its LinkedIn
 * imports, keyed by run id. Older
 * searches are not read here: their cards load when the Member opens their
 * group, through the cards route. It reads nothing but stored state, through the
 * results, review facets, card faces and requirement labels doors, and never
 * throws: a read that fails is `unavailable` and the chat says so in place
 * of the cards, without taking the transcript down. The Member guard's redirect
 * is the only thing that can propagate.
 */
export async function loadSourcingChatCardsData(
  roleId: string,
  threadId: string | null,
  runs: readonly Readonly<{
    banded: boolean;
    runId: string;
    /** Null for a run whose pinned version the caller does not hold (a
     * LinkedIn import): its labels are then read from the version its rows
     * were evaluated against. */
    strategyVersionId: string | null;
  }>[],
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
