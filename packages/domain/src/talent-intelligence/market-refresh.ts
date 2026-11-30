/**
 * The vocabulary and the pure rules of a market refresh run: what a run is, how it ends, what a request
 * for one costs and when it is refused, and how the rows a run wrote are read as changes.
 *
 * Every tuple below is also a literal list in the migration that adds the refresh doors, and
 * `scripts/database/talent-intelligence-market-refresh-catalogue.test.ts` fails when they differ.
 * `market-refresh.vectors.json` holds the estimate and decision cases that pgTAP 364 runs against the
 * SQL helpers and the domain test runs against the functions here.
 *
 * Money is in millionths of a US dollar.
 */

/** Who started the run: the 03:37 UTC schedule, or a Member. */
export const marketRefreshTriggers = ["scheduled", "manual"] as const;
export type MarketRefreshTrigger = (typeof marketRefreshTriggers)[number];

/** `queued` waits for its function, `running` is in progress, every other status is final. */
export const marketRefreshStatuses = [
  "queued",
  "running",
  "completed",
  "stopped_at_cap",
  "failed",
] as const;
export type MarketRefreshStatus = (typeof marketRefreshStatuses)[number];

export const marketRefreshFailureCodes = [
  "configuration_unavailable",
  "deadline_passed",
  "retries_exhausted",
] as const;
export type MarketRefreshFailureCode =
  (typeof marketRefreshFailureCodes)[number];

/** What a request for a manual run would be answered, in the order the rules are checked. */
export const marketRefreshDecisions = [
  "admissible",
  "already_running",
  "scheduled_run_pending",
  "rate_limited",
  "nothing_to_refresh",
  "cap_too_low",
] as const;
export type MarketRefreshDecision = (typeof marketRefreshDecisions)[number];

export const marketRefreshRequestOutcomes = [
  "queued",
  "already_running",
  "scheduled_run_pending",
  "rate_limited",
  "nothing_to_refresh",
  "cap_too_low",
  "invalid_request",
  "actor_forbidden",
] as const;
export type MarketRefreshRequestOutcome =
  (typeof marketRefreshRequestOutcomes)[number];

export const marketRefreshEstimateOutcomes = [
  "loaded",
  "actor_forbidden",
] as const;
export type MarketRefreshEstimateOutcome =
  (typeof marketRefreshEstimateOutcomes)[number];

export const marketRefreshRunsLoadOutcomes = [
  "loaded",
  "invalid_request",
  "actor_forbidden",
] as const;
export type MarketRefreshRunsLoadOutcome =
  (typeof marketRefreshRunsLoadOutcomes)[number];

export const marketRefreshChangesLoadOutcomes = [
  "loaded",
  "not_found",
  "actor_forbidden",
] as const;
export type MarketRefreshChangesLoadOutcome =
  (typeof marketRefreshChangesLoadOutcomes)[number];

export const marketRefreshOpenOutcomes = [
  "opened",
  "already_open",
  "manual_running",
  "invalid_request",
] as const;
export type MarketRefreshOpenOutcome =
  (typeof marketRefreshOpenOutcomes)[number];

export const marketRefreshActiveOutcomes = ["active", "none"] as const;
export type MarketRefreshActiveOutcome =
  (typeof marketRefreshActiveOutcomes)[number];

export const marketRefreshClaimOutcomes = [
  "claimed",
  "stale",
  "not_found",
] as const;
export type MarketRefreshClaimOutcome =
  (typeof marketRefreshClaimOutcomes)[number];

export const marketRefreshSnapshotQueueOutcomes = [
  "queued",
  "already_queued",
  "stale",
  "invalid_request",
] as const;
export type MarketRefreshSnapshotQueueOutcome =
  (typeof marketRefreshSnapshotQueueOutcomes)[number];

/** What the day's news door answered a run, which the run keeps. */
export const marketRefreshNewsOutcomes = [
  "queued",
  "already_enqueued",
  "prompt_unavailable",
  "nothing_to_research",
  "configuration_unavailable",
] as const;
export type MarketRefreshNewsOutcome =
  (typeof marketRefreshNewsOutcomes)[number];

export const marketRefreshNewsQueueOutcomes = [
  ...marketRefreshNewsOutcomes,
  "stale",
] as const;
export type MarketRefreshNewsQueueOutcome =
  (typeof marketRefreshNewsQueueOutcomes)[number];

export const marketRefreshProgressOutcomes = ["read", "not_found"] as const;
export type MarketRefreshProgressOutcome =
  (typeof marketRefreshProgressOutcomes)[number];

export const marketRefreshRunSettleOutcomes = [
  "settled",
  "unchanged",
  "not_found",
  "invalid_request",
] as const;
export type MarketRefreshRunSettleOutcome =
  (typeof marketRefreshRunSettleOutcomes)[number];

export const marketRefreshDeadLetterOutcomes = [
  "dead_lettered",
  "replayed",
  "not_found",
] as const;
export type MarketRefreshDeadLetterOutcome =
  (typeof marketRefreshDeadLetterOutcomes)[number];

/** The kind of work a manual run linked to itself. */
export const marketRefreshLinkKinds = ["snapshot", "news"] as const;
export type MarketRefreshLinkKind = (typeof marketRefreshLinkKinds)[number];

/** The kinds of change a run can be read as having made, in the order they are listed. */
export const marketRefreshChangeKinds = [
  "company_added",
  "signal_gained",
  "signal_lost",
  "company_dormant",
  "new_funding",
  "headcount_move",
  "openness_move",
] as const;
export type MarketRefreshChangeKind = (typeof marketRefreshChangeKinds)[number];

/** A manual run that has not finished this many minutes after it was requested is closed as failed. */
export const marketRefreshManualDeadlineMinutes = 120;
/** A scheduled run's deadline is this many minutes after the end of its UTC day. */
export const marketRefreshScheduledGraceMinutes = 30;
/**
 * The UTC minute of the day at which the 03:37 cron opens the day's scheduled run. A manual request is
 * refused from then until the day has a scheduled run, so a manual run never starts under the cron.
 */
export const marketRefreshScheduledOpenUtcMinute = 3 * 60 + 37;
/** The most rows one list of a run's changes carries. */
export const marketRefreshChangeListLimit = 500;
/** The most runs one page of the run list carries. */
export const marketRefreshRunsPageMaximum = 50;

function assertCount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer.`);
  }
}

export type MarketRefreshEstimateInput = Readonly<{
  companyCount: number;
  newsTaskCount: number;
  lookupReserveMicroUsd: number;
  newsReserveMicroUsd: number;
  confirmationsPerTask: number;
}>;

/**
 * The most a run can spend: one lookup reservation per company, and per news task its own reservation
 * plus the confirmation lookups it may make. An upper bound, because a lookup settles at its real cost
 * and a task may find nothing to confirm.
 */
export function estimateMarketRefreshCostMicroUsd(
  input: MarketRefreshEstimateInput,
): number {
  assertCount(input.companyCount, "companyCount");
  assertCount(input.newsTaskCount, "newsTaskCount");
  assertCount(input.lookupReserveMicroUsd, "lookupReserveMicroUsd");
  assertCount(input.newsReserveMicroUsd, "newsReserveMicroUsd");
  assertCount(input.confirmationsPerTask, "confirmationsPerTask");
  const total =
    input.companyCount * input.lookupReserveMicroUsd +
    input.newsTaskCount *
      (input.newsReserveMicroUsd +
        input.confirmationsPerTask * input.lookupReserveMicroUsd);
  if (!Number.isSafeInteger(total)) {
    throw new RangeError("The estimate is not a safe integer.");
  }
  return total;
}

export type MarketRefreshRequestFacts = Readonly<{
  /** A queued or running run of either trigger exists and is not past its deadline. */
  activeRun: boolean;
  /** It is 03:37 UTC or later and the day has no scheduled run yet. */
  scheduledRunPending: boolean;
  manualRunsToday: number;
  manualDailyLimit: number;
  companyCount: number;
  newsTaskCount: number;
  estimatedMicroUsd: number;
  remainingMicroUsd: number;
}>;

/**
 * What a request for a manual run is answered. The first rule that matches is the answer, so a request
 * that is refused for several reasons names the earliest. An answer other than `admissible` writes
 * nothing and spends nothing.
 */
export function decideMarketRefreshRequest(
  facts: MarketRefreshRequestFacts,
): MarketRefreshDecision {
  if (facts.activeRun) return "already_running";
  if (facts.scheduledRunPending) return "scheduled_run_pending";
  if (facts.manualRunsToday >= facts.manualDailyLimit) return "rate_limited";
  if (facts.companyCount === 0 && facts.newsTaskCount === 0) {
    return "nothing_to_refresh";
  }
  if (facts.remainingMicroUsd < facts.estimatedMicroUsd) return "cap_too_low";
  return "admissible";
}

/** How a settled run is recorded: a failure code wins, then a stop at the cap, otherwise completed. */
export function marketRefreshOutcomeOf(
  facts: Readonly<{
    failureCode: MarketRefreshFailureCode | null;
    capStopped: boolean;
  }>,
): Extract<MarketRefreshStatus, "completed" | "stopped_at_cap" | "failed"> {
  if (facts.failureCode !== null) return "failed";
  return facts.capStopped ? "stopped_at_cap" : "completed";
}

export type MarketRefreshProgress = Readonly<{
  pendingSnapshotJobs: number;
  pendingNewsTasks: number;
  snapshotQueueDone: boolean;
  newsQueueDone: boolean;
}>;

/**
 * Whether the part of a run a function is waiting on has finished. The `scheduled` phase covers the
 * whole day's work, and counts news only when news can run at all.
 */
export function isMarketRefreshPhaseDone(
  progress: MarketRefreshProgress,
  phase: "snapshots" | "news" | "scheduled",
  newsAvailable: boolean,
): boolean {
  const snapshotsDone =
    progress.snapshotQueueDone && progress.pendingSnapshotJobs === 0;
  const newsDone = progress.newsQueueDone && progress.pendingNewsTasks === 0;
  if (phase === "snapshots") return snapshotsDone;
  if (phase === "news") return newsDone;
  return snapshotsDone && (!newsAvailable || newsDone);
}

export type MarketRefreshSnapshotFigures = Readonly<{
  snapshotOn: string;
  headcount: number | null;
  fundingTotalUsd: number | null;
  lastRoundToken: string | null;
  lastRoundOn: string | null;
}>;

type CompanyFact = Readonly<{
  marketCompanyId: string;
  companyName: string;
}>;

export type MarketRefreshSnapshotPair = CompanyFact &
  Readonly<{
    /** When the later snapshot was taken. */
    occurredAt: string;
    /** Null when the company had no earlier observed snapshot, which yields no change. */
    before: MarketRefreshSnapshotFigures | null;
    after: MarketRefreshSnapshotFigures;
  }>;

export type MarketRefreshChangeFacts = Readonly<{
  companiesAdded: readonly (CompanyFact &
    Readonly<{ entryReason: string; occurredAt: string }>)[];
  signals: readonly (CompanyFact &
    Readonly<{
      signalKind: string;
      change: "gained" | "lost";
      reason: string;
      occurredAt: string;
    }>)[];
  companiesDormant: readonly (CompanyFact & Readonly<{ occurredAt: string }>)[];
  fundingPairs: readonly MarketRefreshSnapshotPair[];
  headcountPairs: readonly MarketRefreshSnapshotPair[];
  openness: readonly (CompanyFact &
    Readonly<{
      before: number | null;
      after: number;
      occurredAt: string;
    }>)[];
}>;

export type MarketRefreshChangeThresholds = Readonly<{
  headcountMinPercent: number;
  headcountMinPeople: number;
  opennessMinPoints: number;
}>;

export type MarketRefreshChange = Readonly<{
  kind: MarketRefreshChangeKind;
  marketCompanyId: string;
  companyName: string;
  occurredAt: string;
  before: unknown;
  after: unknown;
  detail: Readonly<Record<string, string>>;
}>;

const noDetail: Readonly<Record<string, string>> = Object.freeze({});

function fundingFigures(figures: MarketRefreshSnapshotFigures) {
  return Object.freeze({
    fundingTotalUsd: figures.fundingTotalUsd,
    lastRoundToken: figures.lastRoundToken,
    lastRoundOn: figures.lastRoundOn,
  });
}

function isNewFunding(
  before: MarketRefreshSnapshotFigures,
  after: MarketRefreshSnapshotFigures,
): boolean {
  if (
    after.lastRoundOn !== null &&
    (before.lastRoundOn === null || after.lastRoundOn > before.lastRoundOn)
  ) {
    return true;
  }
  if (
    after.lastRoundToken !== null &&
    before.lastRoundToken !== after.lastRoundToken
  ) {
    return true;
  }
  return (
    after.fundingTotalUsd !== null &&
    before.fundingTotalUsd !== null &&
    after.fundingTotalUsd > before.fundingTotalUsd
  );
}

function isHeadcountMove(
  before: MarketRefreshSnapshotFigures,
  after: MarketRefreshSnapshotFigures,
  thresholds: MarketRefreshChangeThresholds,
): boolean {
  if (before.headcount === null || after.headcount === null) return false;
  const delta = Math.abs(after.headcount - before.headcount);
  return (
    delta >= thresholds.headcountMinPeople &&
    delta * 100 >= thresholds.headcountMinPercent * before.headcount
  );
}

/**
 * Reads the rows a run wrote as changes. Funding and headcount come from a company's snapshot paired
 * with its latest earlier observed one, and a pair with no earlier snapshot yields neither. The output
 * is ordered by kind (the order of `marketRefreshChangeKinds`), then when it happened, then the
 * company id, so the same facts always read the same way.
 */
export function classifyMarketRefreshChanges(
  facts: MarketRefreshChangeFacts,
  thresholds: MarketRefreshChangeThresholds,
): readonly MarketRefreshChange[] {
  const changes: MarketRefreshChange[] = [];
  const add = (
    kind: MarketRefreshChangeKind,
    company: CompanyFact,
    occurredAt: string,
    before: unknown,
    after: unknown,
    detail: Readonly<Record<string, string>> = noDetail,
  ) =>
    changes.push(
      Object.freeze({
        kind,
        marketCompanyId: company.marketCompanyId,
        companyName: company.companyName,
        occurredAt,
        before,
        after,
        detail,
      }),
    );
  for (const added of facts.companiesAdded) {
    add("company_added", added, added.occurredAt, null, null, {
      entryReason: added.entryReason,
    });
  }
  for (const signal of facts.signals) {
    add(
      signal.change === "gained" ? "signal_gained" : "signal_lost",
      signal,
      signal.occurredAt,
      null,
      null,
      { signalKind: signal.signalKind, reason: signal.reason },
    );
  }
  for (const dormant of facts.companiesDormant) {
    add("company_dormant", dormant, dormant.occurredAt, "tracked", "dormant");
  }
  for (const pair of facts.fundingPairs) {
    if (pair.before !== null && isNewFunding(pair.before, pair.after)) {
      add(
        "new_funding",
        pair,
        pair.occurredAt,
        fundingFigures(pair.before),
        fundingFigures(pair.after),
      );
    }
  }
  for (const pair of facts.headcountPairs) {
    if (
      pair.before !== null &&
      isHeadcountMove(pair.before, pair.after, thresholds)
    ) {
      add(
        "headcount_move",
        pair,
        pair.occurredAt,
        pair.before.headcount,
        pair.after.headcount,
      );
    }
  }
  for (const move of facts.openness) {
    const moved =
      move.before === null
        ? move.after >= thresholds.opennessMinPoints
        : Math.abs(move.after - move.before) >= thresholds.opennessMinPoints;
    if (moved) {
      add("openness_move", move, move.occurredAt, move.before, move.after);
    }
  }
  const kindOrder = new Map<MarketRefreshChangeKind, number>(
    marketRefreshChangeKinds.map((kind, index) => [kind, index]),
  );
  const compare = (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0;
  const compareTimes = (left: string, right: string) => {
    const difference = Date.parse(left) - Date.parse(right);
    return Number.isNaN(difference) ? compare(left, right) : difference;
  };
  return Object.freeze(
    changes.sort(
      (left, right) =>
        (kindOrder.get(left.kind) ?? 0) - (kindOrder.get(right.kind) ?? 0) ||
        compareTimes(left.occurredAt, right.occurredAt) ||
        compare(left.marketCompanyId, right.marketCompanyId),
    ),
  );
}
