import { randomUUID } from "node:crypto";

import {
  runSourcingChecklistRescoreBatch,
  runSourcingScanPage,
  unavailableSourcingRunSearch,
  type ClaimSourcingScanPagePortResult,
  type CompanyFactsAdmitOutcome,
  type CompanyFactsClockPort,
  type CompanyFactsProviderName,
  type CompanyFactsReserveOutcome,
  type CompanyFactsView,
  type CompanySnapshotWrite,
  type ExaSourcingRunSearchPort,
  type SettleExaScanPageCommand,
  type SettleSourcingScanPagePortResult,
  type SourcingChecklistRescorePort,
  type SourcingCompanyLookupPort,
  type SourcingExaRunScanStore,
  type SourcingRunScanCompanyFactsPorts,
  type SourcingRunScanCompanyFactsStore,
  type SourcingRunScanPort,
  type SourcingRunScoredRow,
} from "@provena/application";
import {
  sourcingQueryPlanProjectedCostMicroUsd,
  type SourcingScanStopReason,
} from "@provena/contracts";

/**
 * PRO-490. An in-memory `SourcingRunScanPort` plus `SourcingExaRunScanStore`:
 * the canary's stand-in for the SQL doors `execute-sourcing-scan-v1` calls, so
 * the real `runSourcingScanPage` (claim, shared Exa gate, dispatch, search,
 * normalizer, company facts, checklist, persist, settle) runs unchanged
 * against a real or fake Exa with nothing written to PostgreSQL.
 *
 * It does not invent stop rules. A page of an Exa run is one query variant of
 * the approved plan, and this port decides what `claim_sourcing_run_page_v2`
 * decides as `20261031000400` patched it, in the same order: a fresh page is
 * stopped on `target_reached` (Matches only, once a page has settled),
 * `pool_exhausted` (the previous page reported `provider_exhausted`),
 * `page_cap` (the page is past the run's variant cap, or the plan has no
 * variant left) and `credit_cap` (spent dollars plus the variant's projected
 * price would pass the run's cap). A variant's index is the previous page's
 * plus one, or the run's starting variant for its first page; the page keeps it
 * as its `cursor_in`, and its settlement stores the next index as `cursor_out`.
 *
 * "Find more" reproduces the Exa branch of `request_sourcing_run_unchecked`:
 * the child starts at the parent's cursor (the next variant), carries every
 * parent row forward, takes the parent's pool date and gets a fresh dollar
 * budget and a variant cap bounded by what is left of the plan. Its Match count
 * covers the whole lineage; its spend and pages are its own.
 *
 * Nothing here holds content beyond the rows a scan persists, which the canary
 * keeps in memory only for its own later rescore and judgement cases.
 */

/** `request_sourcing_run` offsets a carried row's provider rank out of the
 * child's own page range. */
const carriedProviderRankOffset = 1_000_000;

/** The id `ensure_global_provider_connection_id('exa')` would answer. */
const inMemoryExaConnectionId = "00000000-0000-4000-8000-0000000000e1";

type CursorState = "more_available" | "provider_exhausted" | "unreported";

export interface ExaScanVariant {
  readonly numResults: number;
  readonly query: string;
}

export interface InMemoryExaScanOptions {
  /** The parent a "Find more" continues; null or absent for a root run. */
  readonly continueFrom?: InMemoryExaScanContinuationSource | null;
  /** The run's dollar cap in micro-dollars. */
  readonly costCapMicroUsd: number;
  readonly jobId: string;
  readonly pageSize: number;
  /** The UTC date the pool is compiled for. */
  readonly poolAsOfDate: string;
  readonly requestedMatchCount: number;
  readonly runId: string;
  readonly specJson: unknown;
  /** The most variants this run may issue; a continuation is further bounded
   * by what the plan has left after its starting variant. */
  readonly variantCap: number;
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
 * parent-side operands of the continuation door's checks. */
export interface InMemoryExaScanContinuationSource {
  readonly completed: boolean;
  /** The next variant index the newest persisted page stored, or null. */
  readonly cursor: string | null;
  readonly cursorState: CursorState | null;
  readonly matchCount: number;
  readonly poolAsOfDate: string;
  readonly rows: readonly InMemoryScanRow[];
  readonly stopReason: SourcingScanStopReason | null;
}

export type InMemoryExaScanContinuationRefusal =
  "continuation_unavailable" | "plan_exhausted";

function planVariants(specJson: unknown): readonly ExaScanVariant[] {
  const plan = (specJson as { queryPlan?: { variants?: unknown } } | null)
    ?.queryPlan;
  return Array.isArray(plan?.variants)
    ? (plan.variants as readonly ExaScanVariant[])
    : [];
}

/**
 * Whether a finished scan may be continued, by the Exa branch of the request
 * door: the parent completed and holds a real cursor in the `more_available`
 * state whose index still names a variant of the plan. A run that exhausted its
 * plan or its pool holds no cursor and has nothing more to find.
 */
export function inMemoryExaScanContinuationRefusal(
  source: InMemoryExaScanContinuationSource,
  specJson: unknown,
): InMemoryExaScanContinuationRefusal | null {
  if (!source.completed) return "continuation_unavailable";
  if (
    source.cursorState !== "more_available" &&
    source.cursorState !== "provider_exhausted"
  ) {
    return "continuation_unavailable";
  }
  if (source.cursorState !== "more_available" || source.cursor === null) {
    return "plan_exhausted";
  }
  if (!/^[0-9]{1,3}$/u.test(source.cursor)) return "continuation_unavailable";
  return Number(source.cursor) >= planVariants(specJson).length
    ? "plan_exhausted"
    : null;
}

export interface InMemoryExaScanSnapshot {
  /** Rows carried in from the parent of a continuation; zero for a root run. */
  readonly carriedCount: number;
  readonly completed: boolean;
  readonly failed: boolean;
  /** Band counts cover every row the run holds, carried rows included -- the
   * run's own `match_count`, which is what its target is compared with. */
  readonly hiddenCount: number;
  readonly matchCount: number;
  readonly nearMissCount: number;
  /** Persisted pages of this run alone, as are `scannedCount` and the costs:
   * carried rows and their earlier spend are never counted again. */
  readonly pageCount: number;
  /** Dollars the run's pages cost, search and company lookups together. */
  readonly costMicroUsd: number;
  readonly requirementPassCounts: Readonly<Record<string, number>>;
  readonly scannedCount: number;
  readonly stopReason: SourcingScanStopReason | null;
  /** The variant indices the persisted pages issued, in order. */
  readonly variantIndices: readonly number[];
}

export interface InMemoryExaScanRun
  extends SourcingRunScanPort, SourcingExaRunScanStore {
  readonly continuationSource: () => InMemoryExaScanContinuationSource;
  readonly persistedRows: () => readonly InMemoryScanRow[];
  readonly snapshot: () => InMemoryExaScanSnapshot;
  /** Lifecycle entries the run recorded, as closed codes. */
  readonly systemTurnCodes: () => readonly string[];
}

type PageState = {
  readonly id: string;
  readonly ordinal: number;
  readonly variantIndex: number;
  costMicroUsd: number | null;
  cursorState: CursorState | null;
  returnedCount: number | null;
  status: "ambiguous" | "claimed" | "dispatched" | "failed" | "persisted";
};

function variantPriceMicroUsd(variant: ExaScanVariant): number {
  return sourcingQueryPlanProjectedCostMicroUsd({ variants: [variant] });
}

export function createInMemoryExaScanRun(
  options: InMemoryExaScanOptions,
): InMemoryExaScanRun {
  const parent = options.continueFrom ?? null;
  const variants = planVariants(options.specJson);
  if (
    parent !== null &&
    inMemoryExaScanContinuationRefusal(parent, options.specJson) !== null
  ) {
    throw new Error("The scan to continue is not continuable.");
  }
  const startVariant = parent === null ? 0 : Number(parent.cursor);
  const variantCap = Math.min(
    options.variantCap,
    variants.length - startVariant,
  );
  const pages: PageState[] = [];
  const rows: InMemoryScanRow[] = [];
  const personIds = new Set<string>();
  const linkedinUrls = new Set<string>();
  const requirementPassCounts = new Map<string, number>();
  const systemTurnCodes: string[] = [];
  let claimToken = randomUUID();
  let cursor: string | null = parent?.cursor ?? null;
  let cursorState: CursorState | null = parent?.cursorState ?? null;
  const remember = (row: SourcingRunScoredRow): void => {
    if (row.providerPersonId !== null) personIds.add(row.providerPersonId);
    if (row.linkedinUrl !== null) linkedinUrls.add(row.linkedinUrl);
  };
  for (const entry of parent?.rows ?? []) {
    remember(entry.row);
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
  let completed = false;
  let failed = false;
  let stopReason: SourcingScanStopReason | null = null;
  let currentPage: PageState | null = null;

  const settledPages = () =>
    pages.filter((page) => page.status === "persisted");
  const spentMicroUsd = (): number =>
    pages.reduce((sum, page) => sum + (page.costMicroUsd ?? 0), 0);
  const countBand = (band: string): number =>
    rows.filter((entry) => entry.row.band === band).length;
  const totals = () => ({
    hiddenCount: countBand("hidden"),
    matchCount: countBand("match"),
    nearMissCount: countBand("near_miss"),
    scannedCount: settledPages().reduce(
      (sum, page) => sum + (page.returnedCount ?? 0),
      0,
    ),
  });
  const staleToken = (token: string): boolean => token !== claimToken;

  const pageClaim = (page: PageState): ClaimSourcingScanPagePortResult => {
    claimToken = randomUUID();
    const variant = variants[page.variantIndex]!;
    return Object.freeze({
      claimToken,
      companyId: randomUUID(),
      cursorIn: String(page.variantIndex),
      jobId: options.jobId,
      outcome: "page" as const,
      pageId: page.id,
      pageOrdinal: page.ordinal,
      pageSize: options.pageSize,
      poolAsOfDate: options.poolAsOfDate,
      remainingCostMicroUsd: Math.max(
        0,
        options.costCapMicroUsd - spentMicroUsd(),
      ),
      remainingCreditMilli: null,
      roleId: randomUUID(),
      runId: options.runId,
      specJson: options.specJson,
      variant: Object.freeze({
        index: page.variantIndex,
        numResults: variant.numResults,
        query: variant.query,
      }),
    });
  };

  const stopClaim = (reason: SourcingScanStopReason) => {
    claimToken = randomUUID();
    return Object.freeze({
      claimToken,
      jobId: options.jobId,
      outcome: "stop" as const,
      runId: options.runId,
      specJson: options.specJson,
      stopReason: reason,
    });
  };

  const exaStore: SourcingExaRunScanStore = {
    admitExaRequest: async () =>
      Object.freeze({
        nextEligibleAt: new Date(),
        outcome: "admitted" as const,
      }),
    ensureGlobalProviderConnectionId: async () => inMemoryExaConnectionId,
    persistExaSourcingRunChunk: async (command) => {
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
          suppressedBeforeStorageCount: 0,
        });
      }
      let persistedCount = 0;
      let runDuplicateCount = 0;
      for (const row of command.rows) {
        // The same person is the same Exa person id, or the same LinkedIn URL.
        if (
          (row.providerPersonId !== null &&
            personIds.has(row.providerPersonId)) ||
          (row.linkedinUrl !== null && linkedinUrls.has(row.linkedinUrl))
        ) {
          runDuplicateCount += 1;
          continue;
        }
        remember(row);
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
        suppressedBeforeStorageCount: 0,
      });
    },
    recordExaRateCooldown: async () => undefined,
    recordSourcingSystemTurn: async (command) => {
      if (command.jobId !== options.jobId || staleToken(command.claimToken)) {
        return null;
      }
      for (const component of command.components) {
        for (const step of component.steps) systemTurnCodes.push(step.code);
      }
      return randomUUID();
    },
    settleExaSourcingRunPage: async (
      command: SettleExaScanPageCommand,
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
      // The settlement charges the reported dollars; a request that may have
      // been billed with none reported is charged the variant's price, a
      // refused one nothing.
      const charged =
        command.costMicroUsd ??
        (command.outcome === "failed"
          ? 0
          : variantPriceMicroUsd(variants[page.variantIndex]!));
      page.costMicroUsd = charged;
      if (command.outcome !== "persisted") {
        page.status = command.outcome === "failed" ? "failed" : "ambiguous";
        failed = true;
        stopReason = "failed";
        return Object.freeze({ ...empty, outcome: command.outcome });
      }
      page.status = "persisted";
      page.cursorState = command.cursorState;
      page.returnedCount = command.returnedCount;
      cursor = command.cursorOut;
      cursorState = command.cursorState;
      for (const entry of command.requirementPassCounts) {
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
  };

  const scanPort: SourcingRunScanPort = {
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
          // A page found dispatched at a re-claim was lost after its request
          // may have been billed: it is charged once and ends the run.
          existing.status = "ambiguous";
          existing.costMicroUsd ??= variantPriceMicroUsd(
            variants[existing.variantIndex]!,
          );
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

      // The run's Match count is null until its first page settles, so a
      // continuation always issues at least one page of its own, even when
      // the rows it carried already meet the target.
      if (
        settledPages().length > 0 &&
        totals().matchCount >= options.requestedMatchCount
      ) {
        return stopClaim("target_reached");
      }
      if (maxOrdinal > 0) {
        const previous = pages[maxOrdinal - 1]!;
        if (previous.cursorState === "provider_exhausted") {
          return stopClaim("pool_exhausted");
        }
      }
      const variantIndex =
        maxOrdinal === 0
          ? startVariant
          : pages[maxOrdinal - 1]!.variantIndex + 1;
      const variant = variants[variantIndex];
      if (pageOrdinal > variantCap || variant === undefined) {
        return stopClaim("page_cap");
      }
      if (
        spentMicroUsd() + variantPriceMicroUsd(variant) >
        options.costCapMicroUsd
      ) {
        return stopClaim("credit_cap");
      }

      const page: PageState = {
        costMicroUsd: null,
        cursorState: null,
        id: randomUUID(),
        ordinal: pageOrdinal,
        returnedCount: null,
        status: "claimed",
        variantIndex,
      };
      pages.push(page);
      currentPage = page;
      return pageClaim(page);
    },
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
    // The Crust persist, company-credit and settlement doors: an Exa run never
    // reaches them, and one that did would be a defect to surface.
    persistSourcingRunChunk: async () => {
      throw new Error("An Exa scan page used the Crust persist door.");
    },
    recordCompanyCreditsUsed: async () => {
      throw new Error("An Exa scan page recorded Crust company credits.");
    },
    settleSourcingScanPage: async () => {
      throw new Error("An Exa scan page used the Crust settlement door.");
    },
  };

  return {
    ...scanPort,
    ...exaStore,
    continuationSource: () =>
      Object.freeze({
        completed,
        cursor,
        cursorState,
        matchCount: totals().matchCount,
        poolAsOfDate: options.poolAsOfDate,
        rows: Object.freeze([...rows]),
        stopReason,
      }),
    persistedRows: () => Object.freeze([...rows]),
    snapshot: () => {
      const costMicroUsd = spentMicroUsd();
      return Object.freeze({
        ...totals(),
        carriedCount,
        completed,
        costMicroUsd,
        failed,
        pageCount: settledPages().length,
        requirementPassCounts: Object.freeze(
          Object.fromEntries(requirementPassCounts),
        ),
        stopReason,
        variantIndices: Object.freeze(
          settledPages().map((page) => page.variantIndex),
        ),
      });
    },
    systemTurnCodes: () => Object.freeze([...systemTurnCodes]),
  };
}

export type InMemoryExaScanOutcome =
  | Readonly<{ outcome: "completed"; stopReason: SourcingScanStopReason }>
  | Readonly<{ outcome: "failed" }>;

/** Twice the claims a full scan makes (one per variant and the stop claim), so
 * every claim may wait on the rate gate once. A backstop, not a product
 * limit. */
const maximumScanIterations = 2 * 2 * 26;

/**
 * Drives `runSourcingScanPage` page by page exactly as
 * `execute-sourcing-scan-v1` does -- one call per ordinal, sleeping out a
 * rate-gate wait and retrying the same ordinal -- until the run completes or a
 * page fails.
 */
export async function runInMemoryExaScan(
  port: InMemoryExaScanRun,
  exa: Readonly<{
    companyLookup: SourcingCompanyLookupPort;
    search: ExaSourcingRunSearchPort;
  }>,
  companyFacts: SourcingRunScanCompanyFactsPorts | undefined,
  clock: Readonly<{
    now: () => Date;
    sleepUntil: (instant: Date) => Promise<void>;
  }>,
  jobId: string,
): Promise<InMemoryExaScanOutcome> {
  let ordinal = 1;
  for (let iteration = 0; iteration < maximumScanIterations; iteration += 1) {
    const result = await runSourcingScanPage(
      port,
      unavailableSourcingRunSearch,
      jobId,
      ordinal,
      clock,
      undefined,
      companyFacts,
      Object.freeze({ ...exa, store: port }),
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
// The company-facts cache: an Exa snapshot per employer, in memory.
// ---------------------------------------------------------------------------

export interface InMemoryCompanyFactsStore extends SourcingRunScanCompanyFactsStore {
  /** Distinct companies with a stored snapshot. */
  readonly snapshotCount: () => number;
}

const snapshotFreshMilliseconds = 30 * 24 * 60 * 60 * 1000;

export function createInMemoryCompanyFactsStore(
  clock: CompanyFactsClockPort,
): InMemoryCompanyFactsStore {
  const facts = new Map<string, CompanyFactsView>();

  const blank = (providerCompanyId: string): CompanyFactsView =>
    Object.freeze({
      acquisitionStatus: null,
      description: null,
      descriptionObservedAt: null,
      fundingRounds: Object.freeze([]),
      growthPctTwelveMonthToday: null,
      headcountTotal: null,
      history: Object.freeze([]),
      historyStatus: "none" as const,
      ipoOn: null,
      lastFundraiseOn: null,
      lastRoundType: null,
      provider: "exa" as const,
      providerCompanyId,
      snapshotObservedAt: null,
      totalInvestmentUsd: null,
      yearFounded: null,
    });

  return Object.freeze({
    // An Exa page admits each lookup through the shared Exa gate, not here.
    admitCompanyFactFetch: async (): Promise<CompanyFactsAdmitOutcome> =>
      Object.freeze({ outcome: "admitted" as const }),
    loadCompanyFacts: async (
      _provider: CompanyFactsProviderName,
      companyIds: readonly string[],
    ) => {
      const result = new Map<string, CompanyFactsView>();
      for (const id of companyIds) {
        const existing = facts.get(id);
        if (existing !== undefined) result.set(id, existing);
      }
      return result as ReadonlyMap<string, CompanyFactsView>;
    },
    // Exa returns no history to record.
    recordHistory: async () => undefined,
    recordSnapshots: async (params: {
      snapshots: readonly CompanySnapshotWrite[];
    }) => {
      const observedAt = clock.now().toISOString();
      for (const snapshot of params.snapshots) {
        const existing =
          facts.get(snapshot.providerCompanyId) ??
          blank(snapshot.providerCompanyId);
        // The store's rule: a lookup that found nothing, for a company whose
        // facts are fresh, only records that the description was looked up.
        if (
          snapshot.matched === false &&
          existing.snapshotObservedAt !== null &&
          Date.parse(existing.snapshotObservedAt) >
            Date.parse(observedAt) - snapshotFreshMilliseconds
        ) {
          facts.set(
            snapshot.providerCompanyId,
            Object.freeze({ ...existing, descriptionObservedAt: observedAt }),
          );
          continue;
        }
        facts.set(
          snapshot.providerCompanyId,
          Object.freeze({
            ...existing,
            acquisitionStatus: snapshot.acquisitionStatus,
            description: snapshot.description ?? null,
            descriptionObservedAt: observedAt,
            growthPctTwelveMonthToday: snapshot.growthPctTwelveMonthToday,
            headcountTotal: snapshot.headcountTotal,
            ipoOn: snapshot.ipoOn,
            lastFundraiseOn: snapshot.lastFundraiseOn,
            lastRoundType: snapshot.lastRoundType,
            snapshotObservedAt: observedAt,
            totalInvestmentUsd: snapshot.totalInvestmentUsd,
            yearFounded: snapshot.yearFounded,
          }),
        );
      }
    },
    reserveHistory: async (params: { companyIds: readonly string[] }) =>
      new Map(
        params.companyIds.map((id) => [id, "fresh" as const]),
      ) as ReadonlyMap<string, CompanyFactsReserveOutcome>,
    reserveSnapshots: async (params: {
      companyIds: readonly string[];
      kind?: "description" | "snapshot";
    }) => {
      const now = clock.now().getTime();
      const outcomes = new Map<string, CompanyFactsReserveOutcome>();
      for (const id of params.companyIds) {
        const observedAt =
          (params.kind === "description"
            ? facts.get(id)?.descriptionObservedAt
            : facts.get(id)?.snapshotObservedAt) ?? null;
        outcomes.set(
          id,
          observedAt !== null &&
            Date.parse(observedAt) > now - snapshotFreshMilliseconds
            ? "fresh"
            : "reserve",
        );
      }
      return outcomes as ReadonlyMap<string, CompanyFactsReserveOutcome>;
    },
    snapshotCount: () =>
      [...facts.values()].filter((view) => view.snapshotObservedAt !== null)
        .length,
  });
}

/** The real-clock `{now, sleep}` an ensure pass needs. */
export const systemCompanyFactsClock: CompanyFactsClockPort = Object.freeze({
  now: () => new Date(),
  sleep: (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
});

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
