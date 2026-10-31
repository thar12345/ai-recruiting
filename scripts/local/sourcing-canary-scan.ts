import { randomUUID } from "node:crypto";

import {
  runSourcingChecklistRescoreBatch,
  runSourcingScanPage,
  sourcingChecklistScanPageCap,
  type ClaimSourcingScanPagePortResult,
  type SettleSourcingScanPageCommand,
  type SettleSourcingScanPagePortResult,
  type SourcingChecklistRescorePort,
  type SourcingRunScanCompanyFactsPorts,
  type SourcingRunScanPort,
  type SourcingRunScoredRow,
  type SourcingRunSearchPort,
} from "@provena/application";
import type { SourcingScanStopReason } from "@provena/contracts";

/**
 * S7 (PRO-306). An in-memory `SourcingRunScanPort`: the canary's stand-in for
 * the SQL doors `execute-sourcing-scan-v1` calls, so the real
 * `runSourcingScanPage` (claim, compile, paid search, company facts,
 * evaluate, persist, settle) runs unchanged against real providers with
 * nothing written to PostgreSQL.
 *
 * It reproduces `private.claim_sourcing_run_page`'s decisions rather than
 * approximating them, because a canary that stops for a different reason than
 * the product would prove nothing: a fresh page is stopped, in this order, on
 * `target_reached` (Matches only), `pool_exhausted` (the previous page's
 * cursor state, or a short page), `page_cap` (ordinal above the product's
 * page cap, forty) and `credit_cap`. The credit check uses the same
 * projection the migration `20261001000000` shares between the stop decision
 * and the company-facts budget: the price of a page is the largest reported
 * page cost floored at `page_size x 30` milli-credits, and every persisted
 * page whose cost the provider never reported is charged one price.
 * `remainingCreditMilli` is the headroom before that page's own search, exactly as the door returns it.
 *
 * A continuation ("Find N more") reproduces `private.request_sourcing_run`'s
 * 13-argument branch the same way: the child starts from the parent's stored
 * provider cursor, carries every parent row forward, and gets a fresh page
 * and credit budget -- its own spend and pages only, never the carried ones.
 * `requestedMatchCount` stays the lineage-wide total the run is asked to
 * reach, because the run's Match count is derived from every result row it
 * holds, carried rows included.
 *
 * Nothing here holds content beyond the rows a scan persists, which the
 * canary keeps in memory only for its own later rescore and judgement cases.
 */

const pagePriceMilliPerResult = 30;
/** `request_sourcing_run` offsets a carried row's provider rank out of the
 * child's own page range, so the child's first fresh people are not mistaken
 * for a rank it already holds. */
const carriedProviderRankOffset = 1_000_000;

type CursorState = "more_available" | "provider_exhausted" | "unreported";

export interface InMemoryScanOptions {
  /** The parent a "Find N more" continues; null or absent for a root run. */
  readonly continueFrom?: InMemoryScanContinuationSource | null;
  readonly creditCapMilli: number;
  readonly jobId: string;
  readonly pageSize: number;
  /** The UTC date the pool is compiled for. */
  readonly poolAsOfDate: string;
  readonly requestedMatchCount: number;
  readonly runId: string;
  readonly specJson: unknown;
}

export interface InMemoryScanRow {
  /** The parent row this one was carried from, or null for a person this run
   * scanned itself. */
  readonly carriedFromId: string | null;
  readonly id: string;
  /** Zero for a carried row: it belongs to none of this run's own pages. */
  readonly pageOrdinal: number;
  readonly row: SourcingRunScoredRow;
}

/** What a finished scan leaves behind for a continuation to read: the
 * parent-side operands of `request_sourcing_run`'s continuation checks. */
export interface InMemoryScanContinuationSource {
  readonly completed: boolean;
  /** The provider cursor the newest persisted page stored, or null. */
  readonly cursor: string | null;
  readonly cursorState: CursorState | null;
  readonly matchCount: number;
  readonly rows: readonly InMemoryScanRow[];
  readonly stopReason: SourcingScanStopReason | null;
}

export type InMemoryScanContinuationRefusal =
  "no_cursor" | "not_completed" | "stop_reason";

/**
 * Whether a finished scan may be continued, by the rules of the request
 * door's continuation branch: the parent completed, its newest paged run
 * stopped `target_reached`, `credit_cap` or `page_cap` (a `pool_exhausted` or
 * failed one has nothing more to find), and its stored cursor is a real token
 * whose state is still `more_available`. `null` means it may.
 */
export function inMemoryScanContinuationRefusal(
  source: InMemoryScanContinuationSource,
): InMemoryScanContinuationRefusal | null {
  if (!source.completed) return "not_completed";
  if (
    source.stopReason !== "target_reached" &&
    source.stopReason !== "credit_cap" &&
    source.stopReason !== "page_cap"
  ) {
    return "stop_reason";
  }
  if (source.cursor === null || source.cursorState !== "more_available") {
    return "no_cursor";
  }
  return null;
}

export interface InMemoryScanSnapshot {
  /** Rows carried in from the parent of a continuation; zero for a root run. */
  readonly carriedCount: number;
  readonly companyCreditsUsedMilli: number;
  readonly completed: boolean;
  /** People-search credits, charging every page whose cost was never
   * reported one conservative page price. */
  readonly peopleCreditsUsedMilli: number;
  readonly failed: boolean;
  /** Band counts cover every row the run holds, carried rows included -- the
   * run's own `match_count`, which is what its target is compared with. */
  readonly hiddenCount: number;
  readonly matchCount: number;
  readonly nearMissCount: number;
  /** Persisted pages of this run alone, as are `scannedCount` and the credit
   * totals: carried rows and their earlier spend are never counted again. */
  readonly pageCount: number;
  readonly requirementPassCounts: Readonly<Record<string, number>>;
  readonly scannedCount: number;
  readonly stopReason: SourcingScanStopReason | null;
}

export interface InMemoryScanRun extends SourcingRunScanPort {
  readonly continuationSource: () => InMemoryScanContinuationSource;
  readonly persistedRows: () => readonly InMemoryScanRow[];
  readonly snapshot: () => InMemoryScanSnapshot;
}

type PageState = {
  readonly ordinal: number;
  readonly id: string;
  creditsUsedMilli: number | null;
  cursorState: CursorState | null;
  returnedCount: number | null;
  status: "ambiguous" | "claimed" | "dispatched" | "failed" | "persisted";
};

function personKey(row: SourcingRunScoredRow): string {
  return row.providerPersonId ?? row.linkedinUrl ?? `rank:${row.providerRank}`;
}

export function createInMemoryScanRun(
  options: InMemoryScanOptions,
): InMemoryScanRun {
  const parent = options.continueFrom ?? null;
  if (parent !== null && inMemoryScanContinuationRefusal(parent) !== null) {
    throw new Error("The scan to continue is not continuable.");
  }
  const pages: PageState[] = [];
  const rows: InMemoryScanRow[] = [];
  const personKeys = new Set<string>();
  const requirementPassCounts = new Map<string, number>();
  let claimToken = randomUUID();
  let cursor: string | null = parent?.cursor ?? null;
  let cursorState: CursorState | null = parent?.cursorState ?? null;
  for (const entry of parent?.rows ?? []) {
    personKeys.add(personKey(entry.row));
    rows.push(
      Object.freeze({
        carriedFromId: entry.id,
        id: randomUUID(),
        pageOrdinal: 0,
        row: Object.freeze({
          ...entry.row,
          providerRank: entry.row.providerRank + carriedProviderRankOffset,
        }),
      }),
    );
  }
  const carriedCount = rows.length;
  let companyCreditsUsedMilli = 0;
  let completed = false;
  let failed = false;
  let stopReason: SourcingScanStopReason | null = null;
  let currentPage: PageState | null = null;

  const priceMilli = (): number =>
    Math.max(
      pages
        .filter((page) => page.status === "persisted")
        .reduce((max, page) => Math.max(max, page.creditsUsedMilli ?? 0), 0),
      options.pageSize * pagePriceMilliPerResult,
    );

  const unknownPages = (): number =>
    pages.filter(
      (page) => page.status === "persisted" && page.creditsUsedMilli === null,
    ).length;

  const knownPeopleMilli = (): number =>
    pages
      .filter((page) => page.status === "persisted")
      .reduce((sum, page) => sum + (page.creditsUsedMilli ?? 0), 0);

  const headroomMilli = (): number =>
    options.creditCapMilli -
    knownPeopleMilli() -
    companyCreditsUsedMilli -
    unknownPages() * priceMilli();

  const remainingCreditMilli = (): number =>
    Math.max(0, Math.min(headroomMilli(), 2_147_483_647));

  const countBand = (band: string): number =>
    rows.filter((entry) => entry.row.band === band).length;

  const totals = () => ({
    hiddenCount: countBand("hidden"),
    matchCount: countBand("match"),
    nearMissCount: countBand("near_miss"),
    scannedCount: pages
      .filter((page) => page.status === "persisted")
      .reduce((sum, page) => sum + (page.returnedCount ?? 0), 0),
  });

  const staleToken = (token: string): boolean => token !== claimToken;

  const pageClaim = (page: PageState): ClaimSourcingScanPagePortResult => {
    claimToken = randomUUID();
    return Object.freeze({
      claimToken,
      companyId: randomUUID(),
      cursorIn: cursor,
      jobId: options.jobId,
      outcome: "page" as const,
      pageId: page.id,
      pageOrdinal: page.ordinal,
      pageSize: options.pageSize,
      poolAsOfDate: options.poolAsOfDate,
      remainingCostMicroUsd: null,
      remainingCreditMilli: remainingCreditMilli(),
      roleId: randomUUID(),
      runId: options.runId,
      specJson: options.specJson,
      variant: null,
    });
  };

  return {
    claimSourcingScanPage: async (jobId, pageOrdinal) => {
      if (jobId !== options.jobId || pageOrdinal <= 0) {
        return Object.freeze({ outcome: "not_found" as const });
      }
      if (completed || failed) {
        return Object.freeze({ outcome: "already_settled" as const });
      }
      const maxOrdinal = pages.length;
      if (pageOrdinal <= maxOrdinal) {
        const existing = pages[pageOrdinal - 1]!;
        if (existing.status === "persisted") {
          return Object.freeze({ outcome: "already_persisted" as const });
        }
        if (existing.status === "failed" || existing.status === "ambiguous") {
          return Object.freeze({ outcome: "already_settled" as const });
        }
        if (existing.status === "dispatched") {
          existing.status = "ambiguous";
          failed = true;
          stopReason = "failed";
          return Object.freeze({ outcome: "ambiguous" as const });
        }
        currentPage = existing;
        return pageClaim(existing);
      }
      if (pageOrdinal !== maxOrdinal + 1) {
        return Object.freeze({ outcome: "not_found" as const });
      }

      let computedStop: SourcingScanStopReason | null = null;
      // The run's Match count is null until its first page settles, so a
      // continuation always issues at least one page of its own, even when
      // the rows it carried already meet the target.
      if (
        pages.some((page) => page.status === "persisted") &&
        totals().matchCount >= options.requestedMatchCount
      ) {
        computedStop = "target_reached";
      }
      if (computedStop === null && maxOrdinal > 0) {
        const previous = pages[maxOrdinal - 1]!;
        if (
          previous.cursorState === "provider_exhausted" ||
          previous.cursorState === "unreported" ||
          (previous.returnedCount ?? 0) < options.pageSize
        ) {
          computedStop = "pool_exhausted";
        }
      }
      if (computedStop === null && pageOrdinal > sourcingChecklistScanPageCap) {
        computedStop = "page_cap";
      }
      if (computedStop === null && headroomMilli() - priceMilli() < 0) {
        computedStop = "credit_cap";
      }
      if (computedStop !== null) {
        claimToken = randomUUID();
        return Object.freeze({
          claimToken,
          jobId: options.jobId,
          outcome: "stop" as const,
          runId: options.runId,
          stopReason: computedStop,
        });
      }

      const page: PageState = {
        creditsUsedMilli: null,
        cursorState: null,
        id: randomUUID(),
        ordinal: pageOrdinal,
        returnedCount: null,
        status: "claimed",
      };
      pages.push(page);
      currentPage = page;
      return pageClaim(page);
    },
    continuationSource: () =>
      Object.freeze({
        completed,
        cursor,
        cursorState,
        matchCount: totals().matchCount,
        rows: Object.freeze([...rows]),
        stopReason,
      }),
    completeSourcingRun: async (command) => {
      if (
        command.jobId !== options.jobId ||
        staleToken(command.claimToken) ||
        pages.some(
          (page) => page.status === "claimed" || page.status === "dispatched",
        )
      ) {
        return Object.freeze({
          netNewCount: null,
          outcome: "stale" as const,
          runId: null,
        });
      }
      completed = true;
      stopReason = command.stopReason ?? null;
      return Object.freeze({
        netNewCount: rows.length,
        outcome: "completed" as const,
        runId: options.runId,
      });
    },
    deadLetterSourcingScan: async () =>
      Object.freeze({ outcome: "dead_lettered" as const }),
    markSourcingScanPageDispatched: async (command) => {
      if (
        command.jobId !== options.jobId ||
        staleToken(command.claimToken) ||
        currentPage === null ||
        currentPage.id !== command.pageId
      ) {
        return Object.freeze({ outcome: "stale" as const });
      }
      if (currentPage.status === "dispatched") {
        return Object.freeze({ outcome: "replayed" as const });
      }
      currentPage.status = "dispatched";
      return Object.freeze({ outcome: "dispatched" as const });
    },
    persistSourcingRunChunk: async (command) => {
      if (
        command.jobId !== options.jobId ||
        staleToken(command.claimToken) ||
        currentPage === null
      ) {
        return Object.freeze({
          identityConflictCount: 0,
          outcome: "stale" as const,
          persistedCount: 0,
          runDuplicateCount: 0,
        });
      }
      let persistedCount = 0;
      let runDuplicateCount = 0;
      for (const row of command.rows) {
        const key = personKey(row);
        if (personKeys.has(key)) {
          runDuplicateCount += 1;
          continue;
        }
        personKeys.add(key);
        persistedCount += 1;
        rows.push(
          Object.freeze({
            carriedFromId: null,
            id: randomUUID(),
            pageOrdinal: currentPage.ordinal,
            row,
          }),
        );
      }
      return Object.freeze({
        identityConflictCount: 0,
        outcome: "persisted" as const,
        persistedCount,
        runDuplicateCount,
      });
    },
    persistedRows: () => Object.freeze([...rows]),
    recordCompanyCreditsUsed: async (command) => {
      if (command.jobId !== options.jobId || staleToken(command.claimToken)) {
        return false;
      }
      companyCreditsUsedMilli += command.companyCreditsUsedMilli;
      return true;
    },
    settleSourcingScanPage: async (
      command: SettleSourcingScanPageCommand,
    ): Promise<SettleSourcingScanPagePortResult> => {
      const page = pages.find((entry) => entry.id === command.pageId);
      const empty = {
        hiddenCount: null,
        matchCount: null,
        nearMissCount: null,
        scannedCount: null,
      };
      if (
        command.jobId !== options.jobId ||
        staleToken(command.claimToken) ||
        page === undefined
      ) {
        return Object.freeze({ ...empty, outcome: "stale" as const });
      }
      if (page.status === "persisted") {
        return Object.freeze({ ...empty, outcome: "replayed" as const });
      }
      if (command.outcome !== "persisted") {
        page.status = command.outcome === "failed" ? "failed" : "ambiguous";
        page.creditsUsedMilli = command.creditsUsedMilli;
        failed = true;
        stopReason = "failed";
        return Object.freeze({ ...empty, outcome: command.outcome });
      }
      page.status = "persisted";
      page.creditsUsedMilli = command.creditsUsedMilli;
      page.cursorState = command.cursorState;
      page.returnedCount = command.returnedCount;
      cursor = command.cursorOut;
      cursorState = command.cursorState;
      for (const entry of command.requirementPassCounts ?? []) {
        requirementPassCounts.set(
          entry.id,
          (requirementPassCounts.get(entry.id) ?? 0) + entry.passedCount,
        );
      }
      return Object.freeze({
        ...totals(),
        outcome: "persisted" as const,
      });
    },
    snapshot: () =>
      Object.freeze({
        ...totals(),
        carriedCount,
        companyCreditsUsedMilli,
        completed,
        failed,
        pageCount: pages.filter((page) => page.status === "persisted").length,
        peopleCreditsUsedMilli:
          knownPeopleMilli() + unknownPages() * priceMilli(),
        requirementPassCounts: Object.freeze(
          Object.fromEntries(requirementPassCounts),
        ),
        stopReason,
      }),
  };
}

export type InMemoryScanOutcome =
  | Readonly<{ outcome: "completed"; stopReason: SourcingScanStopReason }>
  | Readonly<{ outcome: "failed" }>;

/** Twice the claims a full scan makes (one per page and the stop claim), so
 * every claim may wait on the rate gate once. A backstop, not a product
 * limit. */
const maximumScanIterations = (sourcingChecklistScanPageCap + 1) * 2;

/**
 * Drives `runSourcingScanPage` page by page exactly as
 * `execute-sourcing-scan-v1` does -- one call per ordinal, sleeping out a
 * rate-gate wait and retrying the same ordinal -- until the run completes or
 * a page fails. The iteration guard is a backstop against a port that never
 * settles, not a product limit: the page cap and the credit cap end a healthy
 * scan long before it.
 */
export async function runInMemoryScan(
  port: InMemoryScanRun,
  search: SourcingRunSearchPort,
  companyFacts: SourcingRunScanCompanyFactsPorts | undefined,
  clock: Readonly<{
    now: () => Date;
    sleepUntil: (instant: Date) => Promise<void>;
  }>,
  jobId: string,
): Promise<InMemoryScanOutcome> {
  let ordinal = 1;
  for (let iteration = 0; iteration < maximumScanIterations; iteration += 1) {
    const result = await runSourcingScanPage(
      port,
      search,
      jobId,
      ordinal,
      clock,
      undefined,
      companyFacts,
    );
    if (result.outcome === "continue") {
      ordinal += 1;
      continue;
    }
    if (result.outcome === "waiting") {
      await clock.sleepUntil(new Date(result.nextEligibleAt));
      continue;
    }
    if (result.outcome === "completed") {
      return Object.freeze({
        outcome: "completed" as const,
        stopReason: result.stopReason,
      });
    }
    return Object.freeze({ outcome: "failed" as const });
  }
  return Object.freeze({ outcome: "failed" as const });
}

// ---------------------------------------------------------------------------
// The rescore: every persisted row re-evaluated from its stored profile and
// the company-facts cache, with no provider call.
// ---------------------------------------------------------------------------

export interface InMemoryRescore extends Pick<
  SourcingChecklistRescorePort,
  "loadSourcingChecklistRescoreBatch" | "persistSourcingChecklistRescoreChunk"
> {
  readonly batchCount: () => number;
  readonly rescoredBands: () => Readonly<Record<string, number>>;
}

const rescoreBatchSize = 100;

export function createInMemoryRescore(
  scanned: readonly InMemoryScanRow[],
  claimToken: string,
): InMemoryRescore {
  const bands = new Map<string, string | null>();
  const batchCount = Math.ceil(scanned.length / rescoreBatchSize);
  return {
    batchCount: () => batchCount,
    loadSourcingChecklistRescoreBatch: async (command) => {
      if (command.claimToken !== claimToken) return [];
      return Object.freeze(
        scanned
          .slice(
            command.batchIndex * rescoreBatchSize,
            (command.batchIndex + 1) * rescoreBatchSize,
          )
          .map((entry) =>
            Object.freeze({
              personId: randomUUID(),
              profileJson: entry.row.profileJson,
              profileSnapshotId: randomUUID(),
              providerRank: entry.row.providerRank,
              redacted: false,
              sourcingRunResultId: entry.id,
            }),
          ),
      );
    },
    persistSourcingChecklistRescoreChunk: async (command) => {
      if (command.claimToken !== claimToken) {
        return Object.freeze({
          notRecheckedCount: null,
          outcome: "stale" as const,
          persistedCount: null,
        });
      }
      for (const row of command.rows) {
        bands.set(row.sourcingRunResultId, row.band);
      }
      return Object.freeze({
        notRecheckedCount: 0,
        outcome: "persisted" as const,
        persistedCount: command.rows.length,
      });
    },
    rescoredBands: () => {
      const histogram: Record<string, number> = {};
      for (const band of bands.values()) {
        const key = band ?? "not_rechecked";
        histogram[key] = (histogram[key] ?? 0) + 1;
      }
      return Object.freeze(histogram);
    },
  };
}

/** Runs every batch of the rescore through the real
 * `runSourcingChecklistRescoreBatch` and returns whether all of them
 * persisted. */
export async function runInMemoryRescore(
  rescore: InMemoryRescore,
  companyFacts: Pick<
    SourcingRunScanCompanyFactsPorts["store"],
    "loadCompanyFacts"
  >,
  jobId: string,
  claimToken: string,
  specJson: unknown,
  asOfDateUtc: string,
): Promise<boolean> {
  for (let batchIndex = 0; batchIndex < rescore.batchCount(); batchIndex += 1) {
    const outcome = await runSourcingChecklistRescoreBatch(
      rescore,
      companyFacts,
      jobId,
      claimToken,
      specJson,
      batchIndex,
      { asOfDateUtc },
    );
    if (outcome.outcome !== "persisted") return false;
  }
  return true;
}
