/**
 * S2 (PRO-301). A checklist run's scan: one Inngest step per provider page,
 * each claimed, evaluated and settled independently so a crash between
 * pages never re-issues a paid page. `runSourcingScanPage` is the whole
 * sensitive operation one worker step wraps -- claim, recompile the pinned
 * spec, one `search.search()` call for this page, normalize (offsetting
 * `providerRank` by the page ordinal), evaluate the checklist, persist in
 * chunks, then settle the page and, on a stop decision, complete the run.
 * Its result carries identifiers, counts and a closed status only -- never a
 * profile or a filter value -- because Inngest persists step outputs.
 *
 * `execute-sourcing-run-v1` and `runSourcingRun` are untouched: a legacy
 * (non-checklist) version keeps its single bounded request exactly as F6
 * built it.
 */

import type { PartialCalendarDate } from "@provena/domain";
import {
  isSourcingChecklistSpec,
  sourcingSearchSpecSchema,
  type SourcingRunFailFunctionCode,
  type SourcingRunFailureCode,
  type SourcingRunRequirementPassCount,
  type SourcingRunRowQuarantineReason,
  type SourcingRunScoredRow,
  type SourcingScanStopReason,
} from "@provena/contracts";

import { normalizeSourcingSearchRows } from "./sourcing-run-normalizer.ts";
import {
  exaSpecHasJudgement,
  recordExaRunStatus,
  runExaSourcingScanPage,
  type SourcingRunExaScanPorts,
} from "./sourcing-run-scan-exa.ts";
import {
  companyFactsDeadlineMilliseconds,
  requirementPassCountsForPage,
  sourcingChecklistSpecNeedsCompanyFacts,
} from "./sourcing-run-scan-support.ts";
import type {
  SourcingRunSearchCallContext,
  SourcingRunSearchOutcome,
  SourcingRunSearchPort,
} from "./sourcing-run-search-port.ts";
import {
  compileSourcingSearch,
  type CompileSourcingSearchOptions,
} from "./sourcing-search-compiler.ts";
import { evaluateSourcingChecklist } from "./sourcing-checklist-evaluator.ts";
import {
  companyHistoryReserveMilli,
  ensureCompanyFacts,
  peopleSearchMilliPerResult,
  planCompanyHistoryNeeds,
  type CompanyFactsAdmitEndpoint,
  type CompanyFactsAdmitOutcome,
  type CompanyFactsClockPort,
  type CompanyFactsProviderPort,
  type CompanyFactsStorePort,
  type CompanyFactsView,
} from "./sourcing-company-facts.ts";
import {
  collectSnapshotCompanyIds,
  selectRowsNeedingCompanyFacts,
} from "./sourcing-company-facts-selection.ts";
import {
  chunk,
  mapSearchErrorCode,
  type CompleteSourcingRunPortResult,
  type PersistSourcingRunChunkPortResult,
  type RunSourcingRunClock,
} from "./sourcing-run.ts";

/**
 * The company-facts store surface this module needs, matching
 * `packages/database/src/company-facts-repository.ts`'s
 * `CompanyFactsMaintenanceStore` minus `recordCompanyCreditsUsed` (that one
 * lives on `SourcingRunScanPort` instead, since it is settled once per page
 * rather than once per `ensureCompanyFacts` call). `admitCompanyFactFetch`
 * keeps its explicit `(jobId, claimToken, endpoint)` shape here -- unlike
 * `CompanyFactsStorePort.admit`, which `ensureCompanyFacts` calls already
 * bound to one claim -- because this port is supplied once, before any page
 * is claimed, and `runSourcingScanPage` is what binds it to the current
 * claim below.
 */
export type SourcingRunScanCompanyFactsStore = Readonly<{
  admitCompanyFactFetch: (
    jobId: string,
    claimToken: string,
    endpoint: CompanyFactsAdmitEndpoint,
  ) => Promise<CompanyFactsAdmitOutcome>;
  loadCompanyFacts: CompanyFactsStorePort["loadCompanyFacts"];
  recordHistory: CompanyFactsStorePort["recordHistory"];
  recordSnapshots: CompanyFactsStorePort["recordSnapshots"];
  reserveHistory: CompanyFactsStorePort["reserveHistory"];
  reserveSnapshots: CompanyFactsStorePort["reserveSnapshots"];
}>;

/**
 * The company-facts ports `execute-sourcing-scan-v1` composes once for every
 * job (S3, PRO-302): the worker-only database doors and the Crust adapter,
 * plus a clock satisfying `ensureCompanyFacts`'s own `now`/`sleep` shape --
 * `RunSourcingRunClock` only has `now`, so this is a distinct clock rather
 * than a widening of that existing type.
 */
export type SourcingRunScanCompanyFactsPorts = Readonly<{
  clock: CompanyFactsClockPort;
  provider: CompanyFactsProviderPort;
  store: SourcingRunScanCompanyFactsStore;
}>;

export { requirementPassCountsForPage, sourcingChecklistSpecNeedsCompanyFacts };

// -----------------------------------------------------------------------
// Claiming one page
// -----------------------------------------------------------------------

export type ClaimSourcingScanPagePortResult =
  | Readonly<{
      outcome:
        | "not_found"
        | "already_settled"
        | "role_inactive"
        /** PRO-572. The Member who requested the run is no longer active: the
         * claim has settled the run and its job failed, so nothing more is
         * claimed. */
        | "requester_inactive";
    }>
  /** The page at this ordinal already settled `persisted` -- move on to the
   * next ordinal without touching the provider or the database again. */
  | Readonly<{ outcome: "already_persisted" }>
  /** The page at this ordinal was `dispatched` when the worker last saw it
   * (a crash between the provider call and settlement): the run is now
   * settled failed by this same call, with `sourcing_search_outcome_unknown`. */
  | Readonly<{ outcome: "ambiguous" }>
  | Readonly<{
      claimToken: string;
      jobId: string;
      outcome: "stop";
      runId: string;
      /** The pinned version's spec, which an Exa run reads to learn whether a
       * judgement stage follows the scan. Null for a Crust run. */
      specJson?: unknown;
      stopReason: SourcingScanStopReason;
    }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>
  | CrustScanPageClaim
  | ExaScanPageClaim;

type ScanPageClaimBase = Readonly<{
  claimToken: string;
  companyId: string;
  cursorIn: string | null;
  jobId: string;
  outcome: "page";
  pageId: string;
  pageOrdinal: number;
  pageSize: number;
  /** S5a (PRO-303): the run's pinned compile date. Null for a run from
   * before that migration -- `runSourcingScanPage` falls back to today. */
  poolAsOfDate: string | null;
  roleId: string;
  runId: string;
  specJson: unknown;
}>;

export type CrustScanPageClaim = ScanPageClaimBase &
  Readonly<{
    /** S7 (PRO-306): the run's credit-cap headroom, in milli-credits,
     * before this page's own people search -- cap minus people-search
     * spend, company-facts spend and the price of every persisted page
     * whose cost was never reported. `runSourcingScanPage` subtracts this
     * page's search cost from it to budget company-facts spend. */
    remainingCreditMilli: number;
    remainingCostMicroUsd: null;
    variant: null;
  }>;

/** PRO-485: a page of an Exa run is one query variant of the plan, capped in
 * dollars rather than credits. */
export type ExaScanPageClaim = ScanPageClaimBase &
  Readonly<{
    remainingCreditMilli: null;
    /** Micro-dollars left under the run's cap before this page's search. */
    remainingCostMicroUsd: number;
    variant: Readonly<{ index: number; numResults: number; query: string }>;
  }>;

export type MarkSourcingScanPageDispatchedPortResult = Readonly<{
  outcome: "dispatched" | "lease_expired" | "replayed" | "stale";
}>;

export type SettleSourcingScanPageCommand = Readonly<{
  claimToken: string;
  creditsUsedMilli: number | null;
  cursorOut: string | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported" | null;
  failureCode: SourcingRunFailFunctionCode | null;
  jobId: string;
  outcome: "ambiguous" | "failed" | "persisted";
  pageId: string;
  poolTotalCount: number | null;
  requirementPassCounts: readonly SourcingRunRequirementPassCount[] | null;
  returnedCount: number | null;
}>;

export type SettleSourcingScanPagePortResult = Readonly<{
  hiddenCount: number | null;
  matchCount: number | null;
  nearMissCount: number | null;
  outcome:
    | "ambiguous"
    | "failed"
    | "lease_expired"
    | "persisted"
    | "replayed"
    | "stale";
  scannedCount: number | null;
}>;

export interface SourcingRunScanPort {
  readonly claimSourcingScanPage: (
    jobId: string,
    pageOrdinal: number,
  ) => Promise<ClaimSourcingScanPagePortResult>;
  readonly completeSourcingRun: (
    command: Readonly<{
      claimToken: string;
      creditsUsedMilli: number | null;
      jobId: string;
      quarantinedCount: number;
      returnedCount: number;
      stopReason?: SourcingScanStopReason | null;
    }>,
  ) => Promise<CompleteSourcingRunPortResult>;
  readonly deadLetterSourcingScan: (
    jobId: string,
    failureCode?: SourcingRunFailureCode,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly markSourcingScanPageDispatched: (
    command: Readonly<{ claimToken: string; jobId: string; pageId: string }>,
  ) => Promise<MarkSourcingScanPageDispatchedPortResult>;
  readonly persistSourcingRunChunk: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      rows: readonly SourcingRunScoredRow[];
    }>,
  ) => Promise<PersistSourcingRunChunkPortResult>;
  /** S3 (PRO-302): adds this page's company-facts credit spend to the page
   * and run totals. A separate door from `settleSourcingScanPage` (see
   * `20260927120000_company_facts.sql` §6), called only when `companyFacts`
   * was supplied and actually spent a credit -- `packages/database/src/
   * client.ts` implements this from its `companyFacts` repository, not
   * `sourcingRun` (`createSourcingRunRepository` is typed against
   * `Omit<SourcingRunScanPort, "recordCompanyCreditsUsed">` for exactly this
   * reason). */
  readonly recordCompanyCreditsUsed: (
    command: Readonly<{
      claimToken: string;
      companyCreditsUsedMilli: number;
      jobId: string;
      pageId: string;
    }>,
  ) => Promise<boolean>;
  readonly settleSourcingScanPage: (
    command: SettleSourcingScanPageCommand,
  ) => Promise<SettleSourcingScanPagePortResult>;
}

// -----------------------------------------------------------------------
// Running one page (worker)
// -----------------------------------------------------------------------

/** What an Exa page did, as counts only: identifiers, counts and codes are the
 * only things a step output may carry. */
export type ExaScanPageSummary = Readonly<{
  persistedCount: number;
  quarantinedByReason: Readonly<Record<SourcingRunRowQuarantineReason, number>>;
  returnedCount: number;
  suppressedCount: number;
}>;

export type RunSourcingScanPageOutcome =
  | Readonly<{ exaPage?: ExaScanPageSummary; outcome: "continue" }>
  | Readonly<{
      outcome: "completed";
      runId: string;
      stopReason: SourcingScanStopReason;
    }>
  | Readonly<{
      outcome:
        | "already_settled"
        | "busy"
        | "failed"
        | "not_found"
        | "requester_inactive"
        | "role_inactive";
    }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>;

/**
 * Claims one page of a checklist scan, evaluates it and persists its rows,
 * or completes the run when the claim itself decided to stop. Every branch
 * returns a closed status; nothing here throws for an outcome the claim,
 * dispatch or settle door already named -- a throw would only spend this
 * step's retry budget for something the database already recorded.
 */
export async function runSourcingScanPage(
  port: SourcingRunScanPort,
  search: SourcingRunSearchPort,
  jobId: string,
  pageOrdinal: number,
  clock: RunSourcingRunClock,
  compileOptions?: CompileSourcingSearchOptions,
  companyFacts?: SourcingRunScanCompanyFactsPorts,
  exa?: SourcingRunExaScanPorts,
): Promise<RunSourcingScanPageOutcome> {
  const claim = await port.claimSourcingScanPage(jobId, pageOrdinal);

  if (claim.outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: claim.nextEligibleAt,
      outcome: "waiting" as const,
    });
  }
  if (claim.outcome === "already_persisted") {
    return Object.freeze({ outcome: "continue" as const });
  }
  if (claim.outcome === "ambiguous") {
    return Object.freeze({ outcome: "failed" as const });
  }
  if (claim.outcome === "stop") {
    // An Exa run with no judgement stage ends here, so its last turn is
    // written now: completing the run ends the claim the turn is fenced by.
    // A run that goes on to judgement is finished by that stage.
    if (
      exa !== undefined &&
      claim.specJson != null &&
      exaSpecHasJudgement(claim.specJson) === false
    ) {
      await recordExaRunStatus(
        exa.store,
        {
          claimToken: claim.claimToken,
          jobId: claim.jobId,
          runId: claim.runId,
        },
        "done",
        null,
      );
    }
    const completeResult = await port.completeSourcingRun({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      jobId: claim.jobId,
      quarantinedCount: 0,
      returnedCount: 0,
      stopReason: claim.stopReason,
    });
    if (completeResult.outcome === "role_inactive") {
      return Object.freeze({ outcome: "role_inactive" as const });
    }
    if (
      (completeResult.outcome === "completed" ||
        completeResult.outcome === "evaluating" ||
        completeResult.outcome === "replayed") &&
      completeResult.runId !== null
    ) {
      return Object.freeze({
        outcome: "completed" as const,
        runId: completeResult.runId,
        stopReason: claim.stopReason,
      });
    }
    return Object.freeze({ outcome: "failed" as const });
  }
  // Every other single-outcome member is eliminated above; checking the
  // remaining wide member's discriminant equalities directly would not
  // narrow it away from the union (TS cannot eliminate a member by
  // exhausting its own union-typed discriminant), so this checks the last
  // narrow member ("page") instead -- the same technique
  // `claimResult.outcome !== "claimed"` uses in `sourcing-run.ts`.
  if (claim.outcome !== "page") {
    return Object.freeze({ outcome: claim.outcome });
  }
  if (claim.variant !== null) {
    if (exa === undefined) {
      // A worker without the Exa ports reached an Exa run: the page is
      // failed rather than left claimed, and no request is made.
      const dispatchResult = await port.markSourcingScanPageDispatched({
        claimToken: claim.claimToken,
        jobId: claim.jobId,
        pageId: claim.pageId,
      });
      if (
        dispatchResult.outcome === "stale" ||
        dispatchResult.outcome === "lease_expired"
      ) {
        return Object.freeze({ outcome: "busy" as const });
      }
      await port.settleSourcingScanPage({
        claimToken: claim.claimToken,
        creditsUsedMilli: null,
        cursorOut: null,
        cursorState: null,
        failureCode: "configuration_unavailable" as const,
        jobId: claim.jobId,
        outcome: "failed" as const,
        pageId: claim.pageId,
        poolTotalCount: null,
        requirementPassCounts: null,
        returnedCount: null,
      });
      return Object.freeze({ outcome: "failed" as const });
    }
    return runExaSourcingScanPage(port, exa, claim, clock, companyFacts);
  }
  const now = clock.now();
  // S5a (PRO-303): an explicit override wins (tests, mainly); otherwise a
  // continuation compiles at its inherited pool_as_of_date rather than
  // today's, and a pre-S5a run (null) falls back to today exactly as before.
  const asOfDateUtc =
    compileOptions?.asOfDateUtc ??
    claim.poolAsOfDate ??
    now.toISOString().slice(0, 10);
  const compiled = compileSourcingSearch(claim.specJson, { asOfDateUtc });

  if (!compiled.ok) {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_run_spec_invalid" as const,
      jobId: claim.jobId,
      outcome: "failed" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  const parsedSpec = sourcingSearchSpecSchema.parse(claim.specJson);
  if (!isSourcingChecklistSpec(parsedSpec)) {
    // execute-sourcing-scan-v1 only ever claims a paged (checklist) run;
    // a legacy spec reaching here is corrupted state, not a normal outcome.
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_run_spec_invalid" as const,
      jobId: claim.jobId,
      outcome: "failed" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  const dispatchResult = await port.markSourcingScanPageDispatched({
    claimToken: claim.claimToken,
    jobId: claim.jobId,
    pageId: claim.pageId,
  });
  if (
    dispatchResult.outcome === "stale" ||
    dispatchResult.outcome === "lease_expired"
  ) {
    return Object.freeze({ outcome: "busy" as const });
  }

  const callContext: SourcingRunSearchCallContext = Object.freeze({
    correlationId: jobId,
    deadline: new Date(now.getTime() + 30_000),
  });

  let searchOutcome: SourcingRunSearchOutcome;
  try {
    searchOutcome = await search.search(
      {
        compiled: compiled.value,
        cursor: claim.cursorIn,
        limit: claim.pageSize,
      },
      callContext,
    );
  } catch {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: null,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_search_outcome_unknown" as const,
      jobId: claim.jobId,
      outcome: "ambiguous" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  if (searchOutcome.outcome === "ambiguous") {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
      cursorOut: null,
      cursorState: null,
      failureCode: "sourcing_search_outcome_unknown" as const,
      jobId: claim.jobId,
      outcome: "ambiguous" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  if (searchOutcome.outcome === "failed") {
    await port.settleSourcingScanPage({
      claimToken: claim.claimToken,
      creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
      cursorOut: null,
      cursorState: null,
      failureCode: mapSearchErrorCode(searchOutcome.errorCode),
      jobId: claim.jobId,
      outcome: "failed" as const,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: null,
      returnedCount: null,
    });
    return Object.freeze({ outcome: "failed" as const });
  }

  const firstProviderRank = (claim.pageOrdinal - 1) * claim.pageSize + 1;
  const normalized = await normalizeSourcingSearchRows(searchOutcome.profiles, {
    firstProviderRank,
  });

  const inputRows = normalized.accepted.map((row) => ({
    profileJson: row.profileJson,
    providerRank: row.providerRank,
  }));

  // S3 (PRO-302): fetch/cache whatever this page's employers still need
  // before an `employer_definition` requirement or `employer_growth`
  // preference can be evaluated confidently. A spec with neither, or a
  // caller that wired no company-facts ports (the legacy `execute-sourcing-
  // run-v1` path never does), makes zero company-facts calls.
  let companyFactsView: ReadonlyMap<string, CompanyFactsView> | undefined;
  // S7 (PRO-306): company-facts spend may never carry the run past its
  // credit cap. The claim reports the headroom before this page's search;
  // this page's own search cost comes off it, whatever the provider said or
  // failed to say.
  const companyFactsBudgetMilli = Math.max(
    0,
    claim.remainingCreditMilli -
      (searchOutcome.metadata.creditsUsedMilli ??
        claim.pageSize * peopleSearchMilliPerResult),
  );
  if (
    companyFacts !== undefined &&
    sourcingChecklistSpecNeedsCompanyFacts(parsedSpec)
  ) {
    // Only the rows whose pass/fail company facts can still change need any
    // (plan 8.2): a row already failing on person facts, or already passing
    // its named-employer sibling, costs no lookup -- and, within those rows,
    // only the employers the spec's definition quantifiers (or an
    // `employer_growth` preference) read (PRO-324).
    const selection = selectRowsNeedingCompanyFacts(
      parsedSpec,
      inputRows,
      asOfDateUtc,
    );
    const companyIds = collectSnapshotCompanyIds(
      parsedSpec,
      selection,
      asOfDateUtc,
    );
    const asOf: PartialCalendarDate = Object.freeze({
      precision: "day" as const,
      value: asOfDateUtc,
    });
    const ensured = await ensureCompanyFacts({
      budgetMilli: companyFactsBudgetMilli,
      claimToken: claim.claimToken,
      clock: companyFacts.clock,
      companyIds,
      deadline: new Date(now.getTime() + companyFactsDeadlineMilliseconds),
      historyReserveMilli: companyHistoryReserveMilli(claim),
      jobId: claim.jobId,
      planHistory: (facts) =>
        planCompanyHistoryNeeds(
          parsedSpec,
          selection.decidingRows,
          facts,
          asOf,
        ),
      provider: companyFacts.provider,
      runId: claim.runId,
      // Binds the store's job-agnostic `admitCompanyFactFetch` to this
      // page's own claim, since `CompanyFactsStorePort.admit` (unlike every
      // other store method here) carries no job/claim identity of its own.
      store: {
        admit: (endpoint) =>
          companyFacts.store.admitCompanyFactFetch(
            claim.jobId,
            claim.claimToken,
            endpoint,
          ),
        loadCompanyFacts: companyFacts.store.loadCompanyFacts,
        recordHistory: companyFacts.store.recordHistory,
        recordSnapshots: companyFacts.store.recordSnapshots,
        reserveHistory: companyFacts.store.reserveHistory,
        reserveSnapshots: companyFacts.store.reserveSnapshots,
      },
    });
    companyFactsView = ensured.facts;
    if (ensured.companyCreditsUsedMilli > 0) {
      await port.recordCompanyCreditsUsed({
        claimToken: claim.claimToken,
        companyCreditsUsedMilli: ensured.companyCreditsUsedMilli,
        jobId: claim.jobId,
        pageId: claim.pageId,
      });
    }
  }

  const evaluated = evaluateSourcingChecklist(parsedSpec, inputRows, {
    asOfDateUtc,
    ...(companyFactsView === undefined
      ? {}
      : { companyFacts: companyFactsView }),
  });
  const scoreByProviderRank = new Map(
    evaluated.map((row) => [row.providerRank, row]),
  );

  const matchRankOffset = (claim.pageOrdinal - 1) * claim.pageSize;
  const scoredRows: readonly SourcingRunScoredRow[] = normalized.accepted.map(
    (row) => {
      const score = scoreByProviderRank.get(row.providerRank);
      if (score === undefined) {
        throw new Error("Sourcing scan page evaluator dropped a row.");
      }
      return Object.freeze({
        ...row,
        band: score.band,
        checklistEvidence: score.checklistEvidence,
        matchRank:
          score.matchRank === null ? null : score.matchRank + matchRankOffset,
        matchScore: score.matchScore,
        signalScores: score.signalScores,
      });
    },
  );

  const requirementPassCounts = requirementPassCountsForPage(
    parsedSpec.requirements.map((requirement) => requirement.id),
    evaluated,
  );

  const persistedSettlement = {
    claimToken: claim.claimToken,
    creditsUsedMilli: searchOutcome.metadata.creditsUsedMilli,
    cursorOut: searchOutcome.nextCursor,
    cursorState: searchOutcome.cursorState,
    failureCode: null,
    jobId: claim.jobId,
    outcome: "persisted" as const,
    pageId: claim.pageId,
    poolTotalCount: searchOutcome.totalCount,
    requirementPassCounts,
    returnedCount: searchOutcome.profiles.length,
  };

  for (const rowsChunk of chunk(scoredRows, 100)) {
    const chunkResult = await port.persistSourcingRunChunk({
      claimToken: claim.claimToken,
      jobId: claim.jobId,
      rows: rowsChunk,
    });
    if (chunkResult.outcome !== "persisted") {
      // A stale/expired lease mid-chunk: the paid call already ran, so this
      // page's fate is left to onFailure's dead-letter or a later request's
      // lazy recovery rather than resumed here. A stale claim can also mean
      // the Member stopped the run while the call was in flight; the provider
      // charged for it all the same, so the settlement is still offered, and
      // the database records the credits only for a stopped run.
      if (chunkResult.outcome === "stale") {
        await port.settleSourcingScanPage(persistedSettlement);
      }
      return Object.freeze({ outcome: "busy" as const });
    }
  }

  const settleResult = await port.settleSourcingScanPage(persistedSettlement);

  if (
    settleResult.outcome === "stale" ||
    settleResult.outcome === "lease_expired"
  ) {
    return Object.freeze({ outcome: "busy" as const });
  }

  return Object.freeze({ outcome: "continue" as const });
}
