/**
 * S3 (PRO-302). The company-fact cache view an `employer_definition`
 * requirement and the `employer_growth` preference read, and the pure
 * planning that decides which employers still need a (paid) weekly headcount
 * history fetch before a run's `employer_definition` requirements can be
 * evaluated confidently.
 *
 * Pure and deterministic: no clock, no fetch, no database. `asOfDateUtc` is
 * injected exactly like the F1 compiler's, F7 scorer's and S1 evaluator's own
 * option of that name. `ensureCompanyFacts` (below) is the one place that
 * actually calls a store or a provider; everything else here only reads an
 * already-loaded `CompanyFactsView` map.
 */

import type { PartialCalendarDate } from "@provena/domain";
import { partialDateDayBounds } from "@provena/domain";
import {
  forEachSourcingChecklistPredicate,
  type SourcingChecklistCompanyClassPredicate,
  type SourcingChecklistDefinition,
  type SourcingChecklistSpec,
} from "@provena/contracts";
import {
  buildEmployerStints,
  earlierDate,
  monthsBetween,
  readProfile,
  type SourcingEmployerStint,
} from "./sourcing-profile-facts.ts";

/** A cached weekly headcount observation. */
export type CompanyHeadcountPoint = Readonly<{
  headcount: number;
  observedOn: string;
}>;

/** What the checklist evaluator and signal scorer need about one company,
 * assembled by `packages/database/src/company-facts-repository.ts` from
 * `app.company_facts`/`app.company_headcount_history`. `snapshotObservedAt`
 * null means the snapshot itself was never fetched (phase 1 has not run for
 * this company yet); every other field is only meaningful once it is set. */
export type CompanyFactsView = Readonly<{
  acquisitionStatus: string | null;
  growthPctTwelveMonthToday: number | null;
  history: readonly CompanyHeadcountPoint[];
  historyStatus: "none" | "pending" | "complete" | "unavailable";
  ipoOn: string | null;
  providerCompanyId: number;
  snapshotObservedAt: string | null;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

export type SourcingCompanyFactsInputRow = Readonly<{ profileJson: unknown }>;

// ---------------------------------------------------------------------------
// Which employers appear at all
// ---------------------------------------------------------------------------

/** Every distinct provider company id appearing in any row's employment
 * history -- what a run's phase 1 (cheap snapshot) fetch is keyed on. */
export function collectEmployerCompanyIds(
  rows: readonly SourcingCompanyFactsInputRow[],
): readonly number[] {
  const ids = new Set<number>();
  for (const row of rows) {
    const profile = readProfile(row.profileJson);
    for (const entry of [
      ...profile.currentEmployment,
      ...profile.pastEmployment,
    ]) {
      if (entry.companyId !== null) ids.add(entry.companyId);
    }
  }
  return Object.freeze([...ids].sort((a, b) => a - b));
}

// ---------------------------------------------------------------------------
// Date/history arithmetic
// ---------------------------------------------------------------------------

const growthMinimumStintMonths = 6;
const growthHistoryAnchorToleranceDays = 90;

function daysSinceEpoch(
  day: Readonly<{ day: number; month: number; year: number }>,
): number {
  return Math.floor(Date.UTC(day.year, day.month - 1, day.day) / 86_400_000);
}

const isoDayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

function isoDateToDays(value: string): number | null {
  const match = isoDayPattern.exec(value);
  if (match === null) return null;
  return daysSinceEpoch({
    day: Number(match[3]),
    month: Number(match[2]),
    year: Number(match[1]),
  });
}

function partialDateToDays(date: PartialCalendarDate): number | null {
  const bounds = partialDateDayBounds(date);
  return bounds === null ? null : daysSinceEpoch(bounds.earliest);
}

/** The history point nearest `anchor`, within `toleranceDays`, or `null` when
 * no point is that close (plan §6: "each within 90 days of its anchor"). */
function nearestHistoryPoint(
  history: readonly CompanyHeadcountPoint[],
  anchor: PartialCalendarDate,
  toleranceDays: number,
): CompanyHeadcountPoint | null {
  const anchorDays = partialDateToDays(anchor);
  if (anchorDays === null) return null;
  let best: CompanyHeadcountPoint | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const point of history) {
    const pointDays = isoDateToDays(point.observedOn);
    if (pointDays === null) continue;
    const distance = Math.abs(pointDays - anchorDays);
    if (distance <= toleranceDays && distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * CAGR between the history points nearest a stint's start and end (end = the
 * as-of date for a current stint), rounded to one decimal percent. `null`
 * when the stint is shorter than six months, has no dated end, or either
 * anchor has no history point within ninety days -- the caller falls back to
 * `growthToday` (S3-3).
 */
export function growthWhileThere(
  history: readonly CompanyHeadcountPoint[],
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "latestEnd"
  >,
  asOf: PartialCalendarDate,
): number | null {
  if (history.length === 0 || stint.earliestStart === null) return null;
  const endAnchor = stint.isCurrent ? asOf : stint.latestEnd;
  if (endAnchor === null) return null;
  const spanMonths = monthsBetween(stint.earliestStart, endAnchor);
  if (spanMonths === null || spanMonths < growthMinimumStintMonths) return null;

  const startPoint = nearestHistoryPoint(
    history,
    stint.earliestStart,
    growthHistoryAnchorToleranceDays,
  );
  const endPoint = nearestHistoryPoint(
    history,
    endAnchor,
    growthHistoryAnchorToleranceDays,
  );
  if (startPoint === null || endPoint === null) return null;
  if (startPoint.headcount <= 0 || endPoint.headcount <= 0) return null;

  const cagr =
    Math.pow(endPoint.headcount / startPoint.headcount, 12 / spanMonths) - 1;
  return Math.round(cagr * 1_000) / 10;
}

/** Today's cheap 12-month growth figure from the snapshot alone -- the S3-3
 * fallback, and the only figure the `employer_growth` preference reads for a
 * stint history does not cover. */
export function growthToday(facts: CompanyFactsView): number | null {
  return facts.growthPctTwelveMonthToday;
}

// ---------------------------------------------------------------------------
// `employer_definition` requirement evaluation
// ---------------------------------------------------------------------------

export type EmployerDefinitionOutcome = Readonly<{
  closeness: number | null;
  definitionId: string;
  growthMeasured: "today" | "while_there" | null;
  growthPctPerYear: number | null;
}>;

type Trilean = 0 | 1 | null;

function andTrilean(values: readonly Trilean[]): Trilean {
  if (values.some((value) => value === 0)) return 0;
  if (values.some((value) => value === null)) return null;
  return 1;
}

function categoricalOutcome(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
): Trilean {
  const notAcquired: Trilean = !predicate.notAcquired
    ? 1
    : facts.acquisitionStatus === null
      ? 1
      : 0;
  const notPublic: Trilean = !predicate.notPublic
    ? 1
    : facts.ipoOn === null
      ? 1
      : 0;
  const foundedAfter: Trilean =
    predicate.foundedAfter === null
      ? 1
      : facts.yearFounded === null
        ? null
        : facts.yearFounded > predicate.foundedAfter
          ? 1
          : 0;
  const minRaised: Trilean =
    predicate.minTotalRaisedUsd <= 0
      ? 1
      : facts.totalInvestmentUsd === null
        ? null
        : facts.totalInvestmentUsd >= predicate.minTotalRaisedUsd
          ? 1
          : 0;
  // PRO-308 (T1): stage and headcount gates are stored but not yet read, so a
  // definition that sets one has an undecided operand until the company-facts
  // ticket (T4) evaluates it. A definite fail on the other operands still
  // decides the stint.
  const stageAndSize: Trilean =
    predicate.fundingStages !== null ||
    predicate.minHeadcount !== null ||
    predicate.maxHeadcount !== null
      ? null
      : 1;
  return andTrilean([
    notAcquired,
    notPublic,
    foundedAfter,
    minRaised,
    stageAndSize,
  ]);
}

function numericClosenessAtLeast(
  value: number,
  min: number,
  tolerance: number,
): number {
  if (value >= min) return 1;
  const distance = min - value;
  return tolerance <= 0 ? 0 : Math.max(0, 1 - distance / tolerance);
}

const unresolvedOutcome = (definitionId: string): EmployerDefinitionOutcome =>
  Object.freeze({
    closeness: null,
    definitionId,
    growthMeasured: null,
    growthPctPerYear: null,
  });

/**
 * One stint against one company-class definition: categorical parts are
 * 0/1/unverified and a definite 0 (or unresolved) short-circuits before
 * growth is ever read; growth uses the definition's own `measured` choice,
 * falling back to today's snapshot figure exactly like S3-3's run-wide
 * fallback whenever "while there" cannot be measured for this stint.
 */
export function employerDefinitionCloseness(
  definition: SourcingChecklistDefinition,
  facts: CompanyFactsView | undefined,
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "knownSpanMonths" | "latestEnd"
  >,
  allowanceMin: number | null,
  asOf: PartialCalendarDate,
): EmployerDefinitionOutcome {
  if (facts === undefined || facts.snapshotObservedAt === null) {
    return unresolvedOutcome(definition.id);
  }

  const categorical = categoricalOutcome(definition.predicate, facts);
  if (categorical === 0) {
    return Object.freeze({
      closeness: 0,
      definitionId: definition.id,
      growthMeasured: null,
      growthPctPerYear: null,
    });
  }
  if (categorical === null) return unresolvedOutcome(definition.id);

  let growth: number | null = null;
  let measured: "today" | "while_there" | null = null;
  if (definition.predicate.measured === "while_there") {
    growth = growthWhileThere(facts.history, stint, asOf);
    measured = growth === null ? null : "while_there";
  }
  if (growth === null) {
    growth = growthToday(facts);
    measured = growth === null ? null : "today";
  }
  if (growth === null) return unresolvedOutcome(definition.id);

  const closeness = numericClosenessAtLeast(
    growth,
    definition.predicate.minHeadcountGrowthPctPerYear,
    allowanceMin ?? 0,
  );
  return Object.freeze({
    closeness,
    definitionId: definition.id,
    growthMeasured: measured,
    growthPctPerYear: growth,
  });
}

// ---------------------------------------------------------------------------
// Phase-2 planning: which companies still need the paid history call
// ---------------------------------------------------------------------------

/**
 * Prioritised distinct company ids whose weekly history is worth fetching
 * before this run's `employer_definition` requirements are evaluated: a
 * stint needs it only when it has a `companyId`, spans at least six months,
 * its snapshot's categorical parts already pass, and the requirement that
 * reads it names a `while_there`-measured definition (a `today`-measured
 * definition never needs history). Deciding stints (a definite yes/no on
 * their own requirement) sort first, then the most recent stint by
 * `earliestStart`. This is a bounded planning pass, not a full replay of
 * `evaluateSourcingChecklist`'s own and/or/not combinators: it does not try
 * to prove a sibling branch already decided the requirement, so it can plan a
 * history fetch a full evaluation turns out not to need -- never the
 * reverse. Extra cached history is a sunk (and permanently reusable) cost,
 * never a correctness issue.
 */
export function planCompanyHistoryNeeds(
  spec: SourcingChecklistSpec,
  rows: readonly SourcingCompanyFactsInputRow[],
  facts: ReadonlyMap<number, CompanyFactsView>,
  asOf: PartialCalendarDate,
): readonly number[] {
  const whileThereDefinitionIds = new Set(
    spec.definitions
      .filter((definition) => definition.predicate.measured === "while_there")
      .map((definition) => definition.id),
  );
  if (whileThereDefinitionIds.size === 0) return [];

  const definitionsById = new Map(
    spec.definitions.map((definition) => [definition.id, definition] as const),
  );

  const relevantPredicates: Array<
    Readonly<{
      definition: SourcingChecklistDefinition;
      quantifier: "any" | "current" | "past";
    }>
  > = [];
  for (const requirement of spec.requirements) {
    forEachSourcingChecklistPredicate(requirement.rule, (predicate) => {
      if (predicate.kind !== "employer_definition") return;
      if (!whileThereDefinitionIds.has(predicate.definitionId)) return;
      const definition = definitionsById.get(predicate.definitionId);
      if (definition === undefined) return;
      relevantPredicates.push({ definition, quantifier: predicate.quantifier });
    });
  }
  if (relevantPredicates.length === 0) return [];

  const bestEarliestStartByCompany = new Map<number, PartialCalendarDate>();

  for (const row of rows) {
    const profile = readProfile(row.profileJson);
    const stints = buildEmployerStints(profile, asOf);
    for (const { definition, quantifier } of relevantPredicates) {
      const scope =
        quantifier === "current"
          ? stints.filter((stint) => stint.isCurrent)
          : quantifier === "past"
            ? stints.filter((stint) => !stint.isCurrent)
            : stints;
      for (const stint of scope) {
        if (stint.companyId === null) continue;
        if (
          stint.knownSpanMonths === null ||
          stint.knownSpanMonths < growthMinimumStintMonths
        ) {
          continue;
        }
        const snapshot = facts.get(stint.companyId);
        if (snapshot === undefined || snapshot.snapshotObservedAt === null)
          continue;
        if (categoricalOutcome(definition.predicate, snapshot) !== 1) continue;
        if (stint.earliestStart === null) continue;

        const existing = bestEarliestStartByCompany.get(stint.companyId);
        if (
          existing === undefined ||
          earlierDate(existing, stint.earliestStart) === existing
        ) {
          bestEarliestStartByCompany.set(stint.companyId, stint.earliestStart);
        }
      }
    }
  }

  return Object.freeze(
    [...bestEarliestStartByCompany.entries()]
      .sort(([, left], [, right]) =>
        earlierDate(left, right) === left ? 1 : -1,
      )
      .map(([companyId]) => companyId),
  );
}

// ---------------------------------------------------------------------------
// `ensureCompanyFacts`: the one use case that actually reserves, fetches and
// records company facts. Everything above this line is pure; this function
// is not -- it calls `store` and `provider` -- but every side effect is
// behind an injected port so it stays unit-testable with fakes.
// ---------------------------------------------------------------------------

export type CompanyFundingRound = Readonly<{
  amountUsd: number | null;
  announcedOn: string;
  roundType: string;
}>;

export type CompanySnapshotWrite = Readonly<{
  acquisitionStatus: string | null;
  growthPctTwelveMonthToday: number | null;
  ipoOn: string | null;
  providerCompanyId: number;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

export type CompanyHistoryWrite = Readonly<{
  history: readonly CompanyHeadcountPoint[];
  providerCompanyId: number;
  rounds: readonly CompanyFundingRound[];
}>;

export type CompanyFactsReserveOutcome =
  "fresh" | "pending_elsewhere" | "reserve";

export type CompanyFactsAdmitEndpoint = "company_enrich" | "company_search";

export type CompanyFactsAdmitOutcome =
  | Readonly<{ outcome: "admitted" }>
  | Readonly<{ outcome: "credits_exhausted" }>
  | Readonly<{ outcome: "not_entitled" }>
  | Readonly<{ nextEligibleAt: string; outcome: "waiting" }>;

/** The worker-only door surface `packages/database/src/company-facts-repository.ts`
 * implements over `app.company_facts`/`app.company_headcount_history`. */
export type CompanyFactsStorePort = Readonly<{
  admit: (
    endpoint: CompanyFactsAdmitEndpoint,
  ) => Promise<CompanyFactsAdmitOutcome>;
  loadCompanyFacts: (
    companyIds: readonly number[],
  ) => Promise<ReadonlyMap<number, CompanyFactsView>>;
  recordHistory: (
    params: Readonly<{
      claimToken: string;
      companyId: number;
      jobId: string;
      status: "complete" | "unavailable";
      write: CompanyHistoryWrite | null;
    }>,
  ) => Promise<void>;
  recordSnapshots: (
    params: Readonly<{
      claimToken: string;
      jobId: string;
      snapshots: readonly CompanySnapshotWrite[];
    }>,
  ) => Promise<void>;
  reserveHistory: (
    params: Readonly<{
      claimToken: string;
      companyIds: readonly number[];
      jobId: string;
      runId: string;
    }>,
  ) => Promise<ReadonlyMap<number, CompanyFactsReserveOutcome>>;
  reserveSnapshots: (
    params: Readonly<{
      claimToken: string;
      companyIds: readonly number[];
      jobId: string;
    }>,
  ) => Promise<ReadonlyMap<number, CompanyFactsReserveOutcome>>;
}>;

/** The Crust adapter surface (`apps/workflows/src/lib/sourcing-company-facts.ts`):
 * one `/company/search` by-id call and one `/company/enrich` call, each
 * already batched to the provider's own accepted size by the caller below. */
export type CompanyFactsProviderPort = Readonly<{
  enrich: (companyIds: readonly number[]) => Promise<
    Readonly<{
      creditsUsedMilli: number | null;
      results: readonly CompanyHistoryWrite[];
    }>
  >;
  searchByIds: (companyIds: readonly number[]) => Promise<
    Readonly<{
      creditsUsedMilli: number | null;
      results: readonly CompanySnapshotWrite[];
    }>
  >;
}>;

export type CompanyFactsClockPort = Readonly<{
  now: () => Date;
  sleep: (milliseconds: number) => Promise<void>;
}>;

export type EnsureCompanyFactsOptions = Readonly<{
  /**
   * S7 (PRO-306): the most this call may spend, in milli-credits. Each
   * provider batch is admitted only at its worst-case price
   * (`snapshotWorstCaseMilliPerCompany` / `historyWorstCaseMilliPerCompany`),
   * trimmed to what is still affordable, and the phase stops when not even
   * one company fits -- the unfetched companies stay unverified, which the
   * evaluator bands honestly as Near-miss or Hidden. Omitted means
   * unbounded, the pre-S7 behaviour.
   */
  budgetMilli?: number;
  claimToken: string;
  clock: CompanyFactsClockPort;
  companyIds: readonly number[];
  deadline: Date;
  historyBatchSize?: number;
  historyPageCap?: number;
  /**
   * Milli-credits of `budgetMilli` that history may never spend, because the
   * run still needs them to buy its remaining people-search pages. Snapshots
   * (30 milli each) may use the whole budget; history (2,000 milli each) sees
   * only `budgetMilli - snapshot spend - historyReserveMilli`, so one page's
   * history can no longer consume the entire run cap. Ignored when
   * `budgetMilli` is omitted.
   */
  historyReserveMilli?: number;
  jobId: string;
  /** Pure planning over the phase-1 facts, e.g. `planCompanyHistoryNeeds`
   * bound to the run's spec and rows -- injected so this use case never
   * imports `@provena/contracts` types for the spec shape itself. */
  planHistory: (
    facts: ReadonlyMap<number, CompanyFactsView>,
  ) => readonly number[];
  provider: CompanyFactsProviderPort;
  runId: string;
  snapshotBatchSize?: number;
  store: CompanyFactsStorePort;
}>;

export type EnsureCompanyFactsResult = Readonly<{
  /** True when the budget trimmed or skipped at least one company that
   * would otherwise have been fetched. */
  budgetExhausted: boolean;
  companyCreditsUsedMilli: number;
  facts: ReadonlyMap<number, CompanyFactsView>;
  historyCalls: number;
  snapshotCalls: number;
  timedOut: boolean;
}>;

/** Worst-case milli-credits one company can cost: a by-id snapshot is 0.03
 * credits (plan §12), a headcount and funding history 2 credits. */
export const snapshotWorstCaseMilliPerCompany = 30;
export const historyWorstCaseMilliPerCompany = 2_000;

/** What one people-search result is assumed to cost when the provider never
 * reported it: 0.03 credits, the price `claim_sourcing_run_page` puts on an
 * unreported page. */
export const peopleSearchMilliPerResult = 30 as const;

/** Mirrors `claim_sourcing_run_page`'s own SQL page cap: a paged run claims at
 * most ten pages. */
export const sourcingScanPageCap = 10 as const;

/**
 * What a page's company facts must leave in the run's credit cap so every
 * further page the run could still claim can buy its own people search: the
 * per-page search price (`pageSize` results at 30 milli-credits each, the
 * same conservative price the claim's `credit_cap` stop puts on a page) times
 * the pages still claimable after this one. Only history is held to it;
 * snapshots may use whatever the page's budget has left.
 */
export function companyHistoryReserveMilli(
  page: Readonly<{ pageOrdinal: number; pageSize: number }>,
  pageCap: number = sourcingScanPageCap,
): number {
  const furtherPages = Math.max(0, pageCap - page.pageOrdinal);
  return furtherPages * page.pageSize * peopleSearchMilliPerResult;
}

const defaultSnapshotBatchSize = 15;
const defaultHistoryBatchSize = 10;
const defaultHistoryPageCap = 25;
const maximumAdmitWaitMilliseconds = 8_000;

function chunk<T>(
  items: readonly T[],
  size: number,
): readonly (readonly T[])[] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * Reserve-then-fetch one phase (snapshot or history) in provider-sized
 * batches, admitting each batch through the shared rate gate and stopping
 * the whole phase (never throwing) the moment the deadline, a credit
 * exhaustion or an entitlement refusal is hit -- the caller reads whatever
 * `store.loadCompanyFacts` returns afterward, so a partially completed phase never loses
 * work already recorded.
 */
async function runAdmittedBatches(
  batches: readonly (readonly number[])[],
  endpoint: CompanyFactsAdmitEndpoint,
  store: CompanyFactsStorePort,
  clock: CompanyFactsClockPort,
  deadline: Date,
  dispatch: (batch: readonly number[]) => Promise<number | null>,
  budget?: Readonly<{ perCompanyMilli: number; remainingMilli: number }>,
): Promise<
  Readonly<{
    budgetExhausted: boolean;
    /** What the budget was charged: the provider's reported spend, or the
     * worst case for a batch whose spend it never reported. */
    chargedMilli: number;
    calls: number;
    creditsUsedMilli: number;
    timedOut: boolean;
  }>
> {
  let calls = 0;
  let creditsUsedMilli = 0;
  let chargedMilli = 0;
  let budgetExhausted = false;
  const result = (timedOut: boolean) => ({
    budgetExhausted,
    calls,
    chargedMilli,
    creditsUsedMilli,
    timedOut,
  });
  for (const fullBatch of batches) {
    if (clock.now().getTime() >= deadline.getTime()) {
      return result(true);
    }
    let batch = fullBatch;
    if (budget !== undefined) {
      const affordable = Math.floor(
        Math.max(0, budget.remainingMilli - chargedMilli) /
          budget.perCompanyMilli,
      );
      if (affordable <= 0) {
        return { ...result(false), budgetExhausted: true };
      }
      if (batch.length > affordable) {
        batch = batch.slice(0, affordable);
        budgetExhausted = true;
      }
    }
    let admitted = false;
    while (!admitted) {
      if (clock.now().getTime() >= deadline.getTime()) {
        return result(true);
      }
      const admission = await store.admit(endpoint);
      if (admission.outcome === "admitted") {
        admitted = true;
        break;
      }
      if (
        admission.outcome === "credits_exhausted" ||
        admission.outcome === "not_entitled"
      ) {
        return result(false);
      }
      const waitMs = Math.min(
        maximumAdmitWaitMilliseconds,
        Math.max(
          0,
          new Date(admission.nextEligibleAt).getTime() - clock.now().getTime(),
        ),
      );
      await clock.sleep(waitMs);
    }
    const spentMilli = await dispatch(batch);
    calls += 1;
    if (spentMilli !== null) creditsUsedMilli += spentMilli;
    if (budget !== undefined) {
      chargedMilli += spentMilli ?? batch.length * budget.perCompanyMilli;
    }
  }
  return result(false);
}

/**
 * Fetch and cache whatever this run's rows still need before its
 * `employer_definition` requirements can be evaluated confidently: a cheap
 * snapshot for every distinct employer id not already fresh, then (only for
 * the ids `planHistory` names once snapshots are loaded) the expensive
 * weekly headcount history. A second call over the same company ids makes
 * zero provider calls, since `reserveSnapshots`/`reserveHistory` answer
 * `fresh`/`pending_elsewhere` for anything already cached or claimed by
 * another attempt.
 */
export async function ensureCompanyFacts(
  options: EnsureCompanyFactsOptions,
): Promise<EnsureCompanyFactsResult> {
  const {
    budgetMilli,
    claimToken,
    clock,
    companyIds,
    deadline,
    historyBatchSize = defaultHistoryBatchSize,
    historyPageCap = defaultHistoryPageCap,
    historyReserveMilli = 0,
    jobId,
    planHistory,
    provider,
    runId,
    snapshotBatchSize = defaultSnapshotBatchSize,
    store,
  } = options;

  let snapshotCalls = 0;
  let historyCalls = 0;
  let companyCreditsUsedMilli = 0;
  let budgetExhausted = false;
  let budgetChargedMilli = 0;
  let timedOut = false;

  if (companyIds.length > 0) {
    // `private.reserve_company_fact_fetches` refuses more than 25 ids in one
    // call, so a caller whose page or sample spans more distinct employers
    // than that (any real page, and S4's 100-profile estimate sample) must
    // reserve in the same provider-sized batches the fetch phase below
    // already uses, merging each batch's outcomes into one map.
    const reservations = new Map<number, CompanyFactsReserveOutcome>();
    for (const batch of chunk(companyIds, snapshotBatchSize)) {
      const batchReservations = await store.reserveSnapshots({
        claimToken,
        companyIds: batch,
        jobId,
      });
      for (const [id, outcome] of batchReservations) {
        reservations.set(id, outcome);
      }
    }
    const toFetch = companyIds.filter(
      (id) => reservations.get(id) === "reserve",
    );
    if (toFetch.length > 0) {
      const phase1 = await runAdmittedBatches(
        chunk(toFetch, snapshotBatchSize),
        "company_search",
        store,
        clock,
        deadline,
        async (batch) => {
          const response = await provider.searchByIds(batch);
          if (response.results.length > 0) {
            await store.recordSnapshots({
              claimToken,
              jobId,
              snapshots: response.results,
            });
          }
          return response.creditsUsedMilli;
        },
        budgetMilli === undefined
          ? undefined
          : {
              perCompanyMilli: snapshotWorstCaseMilliPerCompany,
              remainingMilli: budgetMilli,
            },
      );
      snapshotCalls = phase1.calls;
      companyCreditsUsedMilli += phase1.creditsUsedMilli;
      budgetChargedMilli += phase1.chargedMilli;
      budgetExhausted = phase1.budgetExhausted;
      timedOut = phase1.timedOut;
    }
  }

  let facts = await store.loadCompanyFacts(companyIds);

  if (!timedOut && clock.now().getTime() < deadline.getTime()) {
    const planned = planHistory(facts).slice(0, historyPageCap);
    // History is the expensive phase, and reserving stamps the run's own
    // 100-company history budget, so trim what is affordable *before*
    // reserving rather than reserve companies that will never be fetched.
    const historyBudgetMilli =
      budgetMilli === undefined
        ? undefined
        : Math.max(0, budgetMilli - budgetChargedMilli - historyReserveMilli);
    const historyAffordable =
      historyBudgetMilli === undefined
        ? planned.length
        : Math.floor(historyBudgetMilli / historyWorstCaseMilliPerCompany);
    const needed = planned.slice(0, historyAffordable);
    if (needed.length < planned.length) budgetExhausted = true;
    if (needed.length > 0) {
      const reservations = await store.reserveHistory({
        claimToken,
        companyIds: needed,
        jobId,
        runId,
      });
      const toFetch = needed.filter((id) => reservations.get(id) === "reserve");
      if (toFetch.length > 0) {
        const phase2 = await runAdmittedBatches(
          chunk(toFetch, historyBatchSize),
          "company_enrich",
          store,
          clock,
          deadline,
          async (batch) => {
            const response = await provider.enrich(batch);
            const byId = new Map(
              response.results.map(
                (result) => [result.providerCompanyId, result] as const,
              ),
            );
            for (const id of batch) {
              const write = byId.get(id) ?? null;
              await store.recordHistory({
                claimToken,
                companyId: id,
                jobId,
                status: write === null ? "unavailable" : "complete",
                write,
              });
            }
            return response.creditsUsedMilli;
          },
          historyBudgetMilli === undefined
            ? undefined
            : {
                perCompanyMilli: historyWorstCaseMilliPerCompany,
                remainingMilli: historyBudgetMilli,
              },
        );
        historyCalls = phase2.calls;
        companyCreditsUsedMilli += phase2.creditsUsedMilli;
        budgetExhausted = budgetExhausted || phase2.budgetExhausted;
        timedOut = timedOut || phase2.timedOut;
      }
      facts = await store.loadCompanyFacts(companyIds);
    }
  }

  return Object.freeze({
    budgetExhausted,
    companyCreditsUsedMilli,
    facts,
    historyCalls,
    snapshotCalls,
    timedOut,
  });
}
