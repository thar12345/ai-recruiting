/**
 * PRO-485. One page of an Exa checklist scan: a page is one natural-language
 * query variant from the approved version's plan. Claim, admission through the
 * shared Exa gate, durable dispatch intent, one search outside any
 * transaction, normalization to profile schema v5, company facts, the code
 * checklist, persistence (the door drops suppressed profiles before it stores
 * anything) and settlement in dollars. It never throws for an outcome the
 * database already recorded; its result carries identifiers, counts and a
 * closed status only, because Inngest persists step outputs.
 *
 * An Exa request has no idempotency key, so a crash after dispatch is never
 * retried: the page reads `ambiguous`, the run fails and the variant is not
 * issued again. A 429 is treated the same way a Crust one is: the Retry-After
 * is recorded on the shared gate and the page, and with it the run, fails
 * `provider_rate_limited` instead of reissuing a request.
 *
 * When the spec has a judgement requirement, the page also looks up the current
 * employer of every person the code stage left standing, so the judge can read
 * a description of that employer. That spend comes out of the same per-page
 * dollar budget as the lookups the code rules need, and what the budget or the
 * deadline cannot cover is left without a description, never a failed page.
 */

import {
  isSourcingChecklistV2Spec,
  queryPlanMentionsProtectedAttribute,
  sourcingChatComponentSchema,
  sourcingChecklistJudgementCriteria,
  sourcingQueryPlanBaseCostMicroUsd,
  sourcingQueryPlanExtraResultCostMicroUsd,
  sourcingQueryPlanIncludedResults,
  sourcingQueryPlanProjectedCostMicroUsd,
  sourcingRunScanPageSize,
  sourcingSearchSpecSchema,
  type SourcingChatComponent,
  type SourcingChatRunStatusCode,
  type SourcingChecklistSpecV2,
  type SourcingRunFailFunctionCode,
  type SourcingRunRequirementPassCount,
  type SourcingRunRowQuarantineReason,
  type SourcingRunScoredRow,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "./sourcing-checklist-evaluator.ts";
import { createExaCompanyFactsProvider } from "./sourcing-company-facts-exa.ts";
import {
  ensureCompanyFacts,
  type CompanyFactsAdmitOutcome,
  type CompanyFactsView,
} from "./sourcing-company-facts.ts";
import {
  collectSnapshotCompanyIds,
  selectRowsNeedingCompanyFacts,
} from "./sourcing-company-facts-selection.ts";
import type { SourcingCompanyLookupPort } from "./sourcing-company-lookup-port.ts";
import type { SourcingEvidenceWarningSink } from "./sourcing-evidence-warning.ts";
import { currentEmployerEntry, readProfile } from "./sourcing-profile-facts.ts";
import { normalizeExaSearchRows } from "./sourcing-run-normalizer.ts";
import {
  companyFactsDeadlineMilliseconds,
  requirementPassCountsForPage,
  sourcingChecklistSpecNeedsCompanyFacts,
} from "./sourcing-run-scan-support.ts";
import type {
  ExaScanPageClaim,
  RunSourcingScanPageOutcome,
  SettleSourcingScanPagePortResult,
  SourcingRunScanCompanyFactsPorts,
  SourcingRunScanPort,
} from "./sourcing-run-scan.ts";
import type {
  ExaSourcingRunSearchPort,
  SourcingRunSearchCallContext,
} from "./sourcing-run-search-port.ts";
import { chunk, mapSearchErrorCode } from "./sourcing-run.ts";

/** What Exa's gate admits: the account's documented ten requests a second. */
export const exaRequestsPerSecond = 10;

/** How many company lookups a page keeps in flight: the gate's own request
 * rate, so the gate, not this count, is what paces them. Within one page
 * pass admission is one request at a time; passes of other pages admit
 * independently and the gate's SQL keeps the global rate. */
const exaCompanyLookupConcurrency = exaRequestsPerSecond;

/** Ids per `reserve_company_fact_fetches` call, the door's cap. */
const exaCompanyReserveBatchSize = 25;

const searchDeadlineMilliseconds = 30_000;

export type ExaScanAdmission =
  | Readonly<{ nextEligibleAt: Date; outcome: "admitted" | "waiting" }>
  | Readonly<{ outcome: "locked" | "unavailable" }>;

export type ExaScanPersistChunkResult = Readonly<{
  identityConflictCount: number | null;
  outcome: "connection_unavailable" | "lease_expired" | "persisted" | "stale";
  persistedCount: number | null;
  runDuplicateCount: number | null;
  suppressedBeforeStorageCount: number | null;
}>;

export type SettleExaScanPageCommand = Readonly<{
  claimToken: string;
  /** Micro-dollars the page cost; null when the provider reported none. */
  costMicroUsd: number | null;
  cursorOut: string | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported" | null;
  failureCode: SourcingRunFailFunctionCode | null;
  jobId: string;
  outcome: "ambiguous" | "failed" | "persisted";
  pageId: string;
  poolTotalCount: number | null;
  requirementPassCounts: readonly SourcingRunRequirementPassCount[];
  returnedCount: number | null;
  suppressedBeforeStorageCount: number;
}>;

/**
 * The worker doors an Exa page uses beyond the claim, dispatch and completion
 * doors every scan page shares (`SourcingRunScanPort`). Implemented by
 * `packages/database/src/sourcing-exa-run-repository.ts`.
 */
export interface SourcingExaRunScanStore {
  readonly admitExaRequest: (
    command: Readonly<{
      admissionId: string;
      consume: boolean;
      endpoint: "company_search" | "search";
      queriesPerSecond: number;
    }>,
  ) => Promise<ExaScanAdmission>;
  readonly ensureGlobalProviderConnectionId: (
    provider: "exa",
  ) => Promise<string | null>;
  readonly persistExaSourcingRunChunk: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      providerConnectionId: string;
      rows: readonly SourcingRunScoredRow[];
    }>,
  ) => Promise<ExaScanPersistChunkResult>;
  readonly recordExaRateCooldown: (
    command: Readonly<{ admissionId: string; retryAfterMs: number }>,
  ) => Promise<void>;
  /** The id of the recorded turn, or null when the claim fence no longer
   * holds. A transition recorded twice is recorded once. */
  readonly recordSourcingSystemTurn: (
    command: Readonly<{
      claimToken: string;
      components: readonly Extract<
        SourcingChatComponent,
        { kind: "run_status" }
      >[];
      jobId: string;
      runId: string;
    }>,
  ) => Promise<string | null>;
  readonly settleExaSourcingRunPage: (
    command: SettleExaScanPageCommand,
  ) => Promise<SettleSourcingScanPagePortResult>;
}

export type SourcingRunExaScanPorts = Readonly<{
  companyLookup: SourcingCompanyLookupPort;
  search: ExaSourcingRunSearchPort;
  store: SourcingExaRunScanStore;
  /** Told, with a closed code and identifiers only, when the description pass
   * fails and the page goes on without it. */
  warn?: SourcingEvidenceWarningSink;
}>;

/** A lifecycle entry of the run's thread: one `run_status` component, with
 * codes and counts only. */
export function runStatusComponent(
  runId: string,
  code: SourcingChatRunStatusCode,
  detailCount: number | null,
) {
  const component = sourcingChatComponentSchema.parse({
    kind: "run_status",
    runId,
    steps: [{ code, detailCount }],
  });
  if (component.kind !== "run_status") {
    throw new Error("A run status entry must be a run_status component.");
  }
  return component;
}

export async function recordExaRunStatus(
  store: Pick<SourcingExaRunScanStore, "recordSourcingSystemTurn">,
  scope: Readonly<{ claimToken: string; jobId: string; runId: string }>,
  code: SourcingChatRunStatusCode,
  detailCount: number | null,
): Promise<void> {
  await store.recordSourcingSystemTurn({
    claimToken: scope.claimToken,
    components: [runStatusComponent(scope.runId, code, detailCount)],
    jobId: scope.jobId,
    runId: scope.runId,
  });
}

/** The same price the settlement door charges a page that reported none. */
function variantPriceMicroUsd(numResults: number): number {
  return (
    sourcingQueryPlanBaseCostMicroUsd +
    Math.max(0, numResults - sourcingQueryPlanIncludedResults) *
      sourcingQueryPlanExtraResultCostMicroUsd
  );
}

function parseV2Spec(specJson: unknown): SourcingChecklistSpecV2 | null {
  const parsed = sourcingSearchSpecSchema.safeParse(specJson);
  return parsed.success && isSourcingChecklistV2Spec(parsed.data)
    ? parsed.data
    : null;
}

/** Whether a run on this spec has a judgement stage after the scan, which then
 * owns the run's last turn. Null when the spec is not a v2 checklist. */
export function exaSpecHasJudgement(specJson: unknown): boolean | null {
  const spec = parseV2Spec(specJson);
  return spec === null
    ? null
    : sourcingChecklistJudgementCriteria(spec).length > 0;
}

function employerNamesById(
  rows: readonly Readonly<{ profileJson: unknown }>[],
): ReadonlyMap<string, string | null> {
  const names = new Map<string, string | null>();
  for (const row of rows) {
    const profile = readProfile(row.profileJson);
    for (const entry of [
      ...profile.currentEmployment,
      ...profile.pastEmployment,
    ]) {
      if (
        entry.providerCompanyId !== null &&
        names.get(entry.providerCompanyId) == null
      ) {
        names.set(entry.providerCompanyId, entry.employerName);
      }
    }
  }
  return names;
}

/** Whether the judge will read this spec's people at all: a judgement
 * requirement or a judgement preference. */
function specHasJudgement(spec: SourcingChecklistSpecV2): boolean {
  return sourcingChecklistJudgementCriteria(spec).length > 0;
}

const descriptionWindowMilliseconds = 30 * 24 * 60 * 60 * 1000;

/** A description needs a lookup when none has been asked for, or the last
 * answer, a no-match one included, is older than the thirty-day window. */
function descriptionNeedsLookup(
  view: CompanyFactsView | undefined,
  now: Date,
): boolean {
  const observed =
    view?.descriptionObservedAt === null || view === undefined
      ? Number.NaN
      : Date.parse(view.descriptionObservedAt);
  return (
    Number.isNaN(observed) ||
    observed <= now.getTime() - descriptionWindowMilliseconds
  );
}

/** The distinct provider company ids of these rows' current employers, in
 * first-seen order. */
function currentEmployerCompanyIds(
  rows: readonly Readonly<{ profileJson: unknown }>[],
): readonly string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    const id =
      currentEmployerEntry(readProfile(row.profileJson))?.providerCompanyId ??
      null;
    if (id !== null) ids.add(id);
  }
  return Object.freeze([...ids]);
}

export async function runExaSourcingScanPage(
  port: Pick<SourcingRunScanPort, "markSourcingScanPageDispatched">,
  exa: SourcingRunExaScanPorts,
  claim: ExaScanPageClaim,
  clock: Readonly<{ now: () => Date }>,
  companyFacts: SourcingRunScanCompanyFactsPorts | undefined,
): Promise<RunSourcingScanPageOutcome> {
  const { store } = exa;
  const scope = {
    claimToken: claim.claimToken,
    jobId: claim.jobId,
    runId: claim.runId,
  } as const;
  const now = clock.now();

  const settle = (
    overrides: Pick<
      SettleExaScanPageCommand,
      "costMicroUsd" | "failureCode" | "outcome"
    >,
  ) =>
    store.settleExaSourcingRunPage({
      claimToken: claim.claimToken,
      cursorOut: null,
      cursorState: null,
      jobId: claim.jobId,
      pageId: claim.pageId,
      poolTotalCount: null,
      requirementPassCounts: [],
      returnedCount: null,
      suppressedBeforeStorageCount: 0,
      ...overrides,
    });

  /** The run's last turn is written before the settlement that fails it,
   * because that settlement ends the claim the turn is fenced by. */
  const failPage = async (
    failureCode: SourcingRunFailFunctionCode,
    costMicroUsd: number | null,
    outcome: "ambiguous" | "failed" = "failed",
  ): Promise<RunSourcingScanPageOutcome> => {
    await recordExaRunStatus(store, scope, "failed", null);
    await settle({ costMicroUsd, failureCode, outcome });
    return Object.freeze({ outcome: "failed" as const });
  };

  /** A page refused before any request: the settlement door only settles a
   * dispatched page, so the intent is recorded first and the page then fails
   * without a provider call. */
  const failBeforeSearch = async (
    failureCode: SourcingRunFailFunctionCode,
  ): Promise<RunSourcingScanPageOutcome> => {
    const dispatch = await port.markSourcingScanPageDispatched({
      claimToken: claim.claimToken,
      jobId: claim.jobId,
      pageId: claim.pageId,
    });
    if (dispatch.outcome === "stale" || dispatch.outcome === "lease_expired") {
      return Object.freeze({ outcome: "busy" as const });
    }
    return failPage(failureCode, null);
  };

  if (claim.pageOrdinal === 1) {
    await recordExaRunStatus(store, scope, "searching", null);
  }

  const spec = parseV2Spec(claim.specJson);
  if (
    spec === null ||
    // D4: age and gender are checked in code and never sent to the provider.
    queryPlanMentionsProtectedAttribute({ variants: [claim.variant] })
  ) {
    return failBeforeSearch("sourcing_run_spec_invalid");
  }

  const connectionId = await store.ensureGlobalProviderConnectionId("exa");
  if (connectionId === null)
    return failBeforeSearch("configuration_unavailable");

  const admission = await store.admitExaRequest({
    admissionId: claim.pageId,
    consume: true,
    endpoint: "search",
    queriesPerSecond: exaRequestsPerSecond,
  });
  if (admission.outcome === "waiting") {
    return Object.freeze({
      nextEligibleAt: admission.nextEligibleAt.toISOString(),
      outcome: "waiting" as const,
    });
  }
  if (admission.outcome !== "admitted") {
    return failBeforeSearch("configuration_unavailable");
  }

  const dispatch = await port.markSourcingScanPageDispatched({
    claimToken: claim.claimToken,
    jobId: claim.jobId,
    pageId: claim.pageId,
  });
  if (dispatch.outcome === "stale" || dispatch.outcome === "lease_expired") {
    return Object.freeze({ outcome: "busy" as const });
  }

  const callContext: SourcingRunSearchCallContext = Object.freeze({
    correlationId: claim.jobId,
    deadline: new Date(now.getTime() + searchDeadlineMilliseconds),
  });

  let searchOutcome;
  try {
    searchOutcome = await exa.search.search(
      { numResults: claim.variant.numResults, query: claim.variant.query },
      callContext,
    );
  } catch {
    return failPage("sourcing_search_outcome_unknown", null, "ambiguous");
  }

  if (searchOutcome.outcome === "ambiguous") {
    return failPage(
      "sourcing_search_outcome_unknown",
      searchOutcome.metadata.costMicroUsd,
      "ambiguous",
    );
  }
  if (searchOutcome.outcome === "failed") {
    if (searchOutcome.metadata.retryAfterMs !== null) {
      await store.recordExaRateCooldown({
        admissionId: claim.pageId,
        retryAfterMs: searchOutcome.metadata.retryAfterMs,
      });
    }
    return failPage(
      mapSearchErrorCode(searchOutcome.errorCode),
      searchOutcome.metadata.costMicroUsd,
    );
  }

  const searchCostMicroUsd =
    searchOutcome.metadata.costMicroUsd ??
    variantPriceMicroUsd(claim.variant.numResults);

  const asOfDateUtc = claim.poolAsOfDate ?? now.toISOString().slice(0, 10);
  const normalized = await normalizeExaSearchRows(searchOutcome.value, {
    firstProviderRank: (claim.pageOrdinal - 1) * claim.pageSize + 1,
  });
  const inputRows = normalized.accepted.map((row) => ({
    profileJson: row.profileJson,
    providerRank: row.providerRank,
  }));

  // Company lookups spend what this page's search and every further variant
  // the plan could still issue leave under the run's dollar cap.
  const furtherVariantsReserve = sourcingQueryPlanProjectedCostMicroUsd({
    variants: spec.queryPlan.variants.slice(claim.variant.index + 1),
  });
  const companyBudgetMicroUsd = Math.max(
    0,
    claim.remainingCostMicroUsd - searchCostMicroUsd - furtherVariantsReserve,
  );
  const companyLookupPriceMicroUsd = variantPriceMicroUsd(
    sourcingQueryPlanIncludedResults,
  );
  // What every lookup of this page actually cost, as the adapter reported it,
  // so a pass that fails half way still settles what it spent.
  const lookupLedger = { calls: 0, microUsd: 0 };
  const countedLookup: SourcingCompanyLookupPort = Object.freeze({
    provider: "exa" as const,
    lookup: async (
      request: Parameters<SourcingCompanyLookupPort["lookup"]>[0],
      context: Parameters<SourcingCompanyLookupPort["lookup"]>[1],
    ) => {
      const outcome = await exa.companyLookup.lookup(request, context);
      if (outcome.outcome !== "failed" || outcome.dispatched) {
        lookupLedger.calls += 1;
        lookupLedger.microUsd +=
          outcome.metadata.costMicroUsd ??
          (outcome.outcome === "failed" ? 0 : companyLookupPriceMicroUsd);
      }
      return outcome;
    },
  });
  // One provider for the page's two passes, so a refusal, a 429 or an
  // ambiguous answer in the first ends the second as well.
  const exaCompanyFacts = createExaCompanyFactsProvider(
    countedLookup,
    employerNamesById(inputRows),
    {
      correlationId: claim.jobId,
      now: () => clock.now(),
      onRateLimited: (retryAfterMs) =>
        store.recordExaRateCooldown({
          admissionId: claim.pageId,
          retryAfterMs,
        }),
    },
  );
  const lookUpCompanies = (
    ports: SourcingRunScanCompanyFactsPorts,
    companyIds: readonly string[],
    budgetMicroUsd: number,
    reserveKind: "description" | "snapshot" = "snapshot",
  ) =>
    ensureCompanyFacts({
      budgetMilli: budgetMicroUsd,
      claimToken: claim.claimToken,
      clock: ports.clock,
      companyIds,
      deadline: new Date(now.getTime() + companyFactsDeadlineMilliseconds),
      jobId: claim.jobId,
      // Exa has no history to plan.
      planHistory: () => [],
      provider: exaCompanyFacts,
      reserveKind,
      runId: claim.runId,
      // One lookup per admission, so each request passes the shared gate;
      // up to ten are in flight at once, and reserving is not a lookup.
      reserveBatchSize: exaCompanyReserveBatchSize,
      snapshotBatchSize: 1,
      snapshotConcurrency: exaCompanyLookupConcurrency,
      snapshotPricePerCompany: companyLookupPriceMicroUsd,
      store: {
        admit: async (): Promise<CompanyFactsAdmitOutcome> => {
          const lookupAdmission = await store.admitExaRequest({
            admissionId: claim.pageId,
            consume: true,
            endpoint: "company_search",
            queriesPerSecond: exaRequestsPerSecond,
          });
          if (lookupAdmission.outcome === "admitted") {
            return Object.freeze({ outcome: "admitted" as const });
          }
          if (lookupAdmission.outcome === "waiting") {
            return Object.freeze({
              nextEligibleAt: lookupAdmission.nextEligibleAt.toISOString(),
              outcome: "waiting" as const,
            });
          }
          return Object.freeze({ outcome: "not_entitled" as const });
        },
        loadCompanyFacts: ports.store.loadCompanyFacts,
        recordHistory: ports.store.recordHistory,
        recordSnapshots: ports.store.recordSnapshots,
        reserveHistory: ports.store.reserveHistory,
        reserveSnapshots: ports.store.reserveSnapshots,
      },
    });

  let companyFactsView: ReadonlyMap<string, CompanyFactsView> | undefined;
  let companyCostMicroUsd = 0;
  if (
    companyFacts !== undefined &&
    inputRows.length > 0 &&
    sourcingChecklistSpecNeedsCompanyFacts(spec)
  ) {
    const selection = selectRowsNeedingCompanyFacts(
      spec,
      inputRows,
      asOfDateUtc,
    );
    const companyIds = collectSnapshotCompanyIds(spec, selection, asOfDateUtc);
    const ensured = await lookUpCompanies(
      companyFacts,
      companyIds,
      companyBudgetMicroUsd,
    );
    companyFactsView = ensured.facts;
    companyCostMicroUsd = ensured.companyCostMicroUsd;
  }

  const evaluated = evaluateSourcingChecklist(spec, inputRows, {
    asOfDateUtc,
    provider: "exa",
    ...(companyFactsView === undefined
      ? {}
      : { companyFacts: companyFactsView }),
  });
  const scoreByProviderRank = new Map(
    evaluated.map((row) => [row.providerRank, row]),
  );

  // The judge reads a description of each surviving person's current employer.
  // Only a person the code stage left standing can reach the judge, so a
  // hidden row costs no lookup. An employer is looked up when no description
  // lookup has answered for it, or the last answer (a no-match one included)
  // is older than thirty days, so a miss is not paid for again inside the
  // window. A budget, a deadline, a refused lookup that ended the code stage's
  // lookups, or any failure of the pass leaves those employers without a
  // description, and the page still persists and settles what it spent.
  if (
    companyFacts !== undefined &&
    specHasJudgement(spec) &&
    companyBudgetMicroUsd > companyCostMicroUsd &&
    exaCompanyFacts.halted?.() !== true
  ) {
    const spentBefore = lookupLedger.microUsd;
    const callsBefore = lookupLedger.calls;
    try {
      // An employer the code stage looked up on this page has answered for its
      // description already, so only the others are read from the cache.
      const survivorIds = currentEmployerCompanyIds(
        inputRows.filter(
          (row) => scoreByProviderRank.get(row.providerRank)?.band !== "hidden",
        ),
      ).filter((id) => !exaCompanyFacts.attempted(id));
      const known =
        survivorIds.length === 0
          ? new Map<string, CompanyFactsView>()
          : await companyFacts.store.loadCompanyFacts("exa", survivorIds);
      const stale = survivorIds.filter((id) =>
        descriptionNeedsLookup(known.get(id), now),
      );
      const affordable = Math.floor(
        (companyBudgetMicroUsd - companyCostMicroUsd) /
          companyLookupPriceMicroUsd,
      );
      const toLookUp = stale.slice(0, affordable);
      if (toLookUp.length > 0) {
        const ensured = await lookUpCompanies(
          companyFacts,
          toLookUp,
          companyBudgetMicroUsd - companyCostMicroUsd,
          "description",
        );
        companyCostMicroUsd += ensured.companyCostMicroUsd;
      }
    } catch {
      companyCostMicroUsd += lookupLedger.microUsd - spentBefore;
      exa.warn?.(
        Object.freeze({
          code: "exa_description_pass_failed" as const,
          jobId: claim.jobId,
          lookupsMade: lookupLedger.calls - callsBefore,
        }),
      );
    }
  }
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
    spec.requirements.map((requirement) => requirement.id),
    evaluated,
  );
  const costMicroUsd = searchCostMicroUsd + companyCostMicroUsd;

  let newRowCount = 0;
  let suppressedCount = 0;
  for (const rowsChunk of chunk(scoredRows, sourcingRunScanPageSize)) {
    const chunkResult = await store.persistExaSourcingRunChunk({
      claimToken: claim.claimToken,
      jobId: claim.jobId,
      providerConnectionId: connectionId,
      rows: rowsChunk,
    });
    if (chunkResult.outcome === "connection_unavailable") {
      // The request was paid for; its cost stays on the failed page.
      return failPage("configuration_unavailable", costMicroUsd);
    }
    if (chunkResult.outcome !== "persisted") {
      // A stale claim can mean the Member stopped the run while the request
      // was in flight; the provider charged for it all the same, so the
      // settlement is still offered, and the database records the dollars
      // for a stopped run. A lease that ran out is offered it too: the
      // database records the cost the worker already knows against the page
      // the next claim will end as ambiguous.
      if (
        chunkResult.outcome === "stale" ||
        chunkResult.outcome === "lease_expired"
      ) {
        await store.settleExaSourcingRunPage({
          claimToken: claim.claimToken,
          costMicroUsd,
          cursorOut: null,
          cursorState: "unreported",
          failureCode: null,
          jobId: claim.jobId,
          outcome: "persisted",
          pageId: claim.pageId,
          poolTotalCount: null,
          requirementPassCounts,
          returnedCount: searchOutcome.value.length,
          suppressedBeforeStorageCount: suppressedCount,
        });
      }
      return Object.freeze({ outcome: "busy" as const });
    }
    newRowCount += chunkResult.persistedCount ?? 0;
    suppressedCount += chunkResult.suppressedBeforeStorageCount ?? 0;
  }

  // The plan is spent, or the query found nobody this run had not already
  // seen: nothing more to learn from the variants that remain.
  const planSpent = claim.variant.index + 1 >= spec.queryPlan.variants.length;
  const exhausted = planSpent || newRowCount + suppressedCount === 0;

  const settled = await store.settleExaSourcingRunPage({
    claimToken: claim.claimToken,
    costMicroUsd,
    cursorOut: exhausted ? null : String(claim.variant.index + 1),
    cursorState: exhausted ? "provider_exhausted" : "more_available",
    failureCode: null,
    jobId: claim.jobId,
    outcome: "persisted",
    pageId: claim.pageId,
    poolTotalCount: null,
    requirementPassCounts,
    returnedCount: searchOutcome.value.length,
    suppressedBeforeStorageCount: suppressedCount,
  });
  if (settled.outcome === "stale" || settled.outcome === "lease_expired") {
    return Object.freeze({ outcome: "busy" as const });
  }

  await recordExaRunStatus(
    store,
    scope,
    "reading_profiles",
    settled.scannedCount,
  );

  return Object.freeze({
    exaPage: Object.freeze({
      persistedCount: newRowCount,
      quarantinedByReason: normalized.quarantineCounts as Readonly<
        Record<SourcingRunRowQuarantineReason, number>
      >,
      returnedCount: searchOutcome.value.length,
      suppressedCount,
    }),
    outcome: "continue" as const,
  });
}
