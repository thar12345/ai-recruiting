import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import {
  readRunRequirementLabels,
  readSourcingCardsPage,
  type SourcingCardsActor,
  type SourcingCardsPageRead,
} from "@/features/roles/sourcing-cards-data";
import {
  sourcingCardsPageSize,
  type SourcingCardsBand,
} from "@/features/roles/sourcing-cards-contract";
import type {
  SourcingResultsPaginationView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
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

/**
 * The first page of a run's cards per band. A banded run reads its matches
 * and its near misses together; one that never banded its rows reads every row as
 * a single group. `banded` is the caller's guess from the counts it already
 * holds, and the first read corrects a wrong one at the cost of one more read.
 */
async function readRunCards(
  database: Database,
  actor: SourcingCardsActor,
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
