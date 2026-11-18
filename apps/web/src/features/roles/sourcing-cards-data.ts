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
  SourcingRunResultsPageCommand,
} from "@provena/application";
import type { SourcingResultsPageSize } from "@provena/contracts";
import type { Database } from "@provena/database";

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

export type SourcingCardsActor = Readonly<{ authUserId: string; id: string }>;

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
  actor: SourcingCardsActor,
  input: Readonly<{
    band: SourcingCardsBand;
    page: number;
    pageSize?: SourcingResultsPageSize;
    review?: SourcingRunResultsPageCommand["review"];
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
  actor: SourcingCardsActor,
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
  actor: SourcingCardsActor,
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

/** The version a run's rows were evaluated against, read from any of them. */
export function versionOfRows(
  rows: readonly SourcingResultsRowView[],
): string | null {
  return (
    rows.find((row) => row.review !== null)?.review?.strategyVersionId ?? null
  );
}
