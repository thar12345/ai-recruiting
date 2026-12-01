/**
 * Refreshing the market tracker on demand. A Member asks for a refresh after reading what it would cost
 * and what is left of the day's cap, and the tracker's own jobs run it under that cap: the company
 * snapshots the day has not taken, the day's news if it has not run, and the daily scoring pass. Every
 * run, scheduled or manual, is one row, and what a run changed is read from the rows it wrote.
 *
 * The web runtime reads the estimate, asks for a run, and lists runs and what each changed. The worker
 * runtime opens the scheduled run, reads the active run, and drives one run as steps:
 *
 * 1. claim the run's job;
 * 2. a manual run queues its snapshots in batches, waits for them, asks for the day's news once and
 *    waits for it; the scheduled run only waits for the day's work, which the daily crons queue;
 * 3. the daily scoring pass runs, and the run settles.
 *
 * A refusal writes nothing and spends nothing. A step result carries identifiers, codes and counts only:
 * no company name, domain, Exa id or figure.
 */

import { marketRefreshRequestedEnvelopeSchema } from "@provena/contracts";
import {
  classifyMarketRefreshChanges,
  decideMarketRefreshRequest,
  marketRefreshRunsPageMaximum,
  type MarketRefreshChange,
  type MarketRefreshChangeFacts,
  type MarketRefreshChangeThresholds,
  type MarketRefreshDeadLetterOutcome,
  type MarketRefreshDecision,
  type MarketRefreshFailureCode,
  type MarketRefreshNewsOutcome,
  type MarketRefreshNewsQueueOutcome,
  type MarketRefreshProgress,
  type MarketRefreshRunSettleOutcome,
  type MarketRefreshSnapshotQueueOutcome,
  type MarketRefreshStatus,
  type MarketRefreshTrigger,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type { TalentIntelligenceActor } from "./spend.ts";

// ---------------------------------------------------------------------------
// What the doors show
// ---------------------------------------------------------------------------

/** The run that is queued or running, as the estimate and a refusal name it. */
export type MarketRefreshActiveRun = Readonly<{
  requestId: string;
  trigger: MarketRefreshTrigger;
  deadlineAt: Date;
}>;

/** What a request for a manual run would cost and be answered now. Money is in millionths of a US dollar. */
export type MarketRefreshEstimate = Readonly<{
  /** The UTC day, as `YYYY-MM-DD`. */
  today: string;
  companyCount: number;
  newsTaskCount: number;
  estimatedMicroUsd: number;
  capMicroUsd: number;
  spentMicroUsd: number;
  heldMicroUsd: number;
  remainingMicroUsd: number;
  manualRunsToday: number;
  manualDailyLimit: number;
  /** A queued or running run that is not past its deadline. */
  activeRun: MarketRefreshActiveRun | null;
  /** It is 03:37 UTC or later and the day has no scheduled run yet, so a manual run waits for it. */
  scheduledRunPending: boolean;
  decision: MarketRefreshDecision;
}>;

export type MarketRefreshCounts = Readonly<{
  companiesChecked: number;
  newsTasksRun: number;
  signalsGained: number;
  signalsLost: number;
  companiesAdded: number;
  spendMicroUsd: number;
}>;

/** What a Member may read of a run: ids, codes, days, the estimate of a manual run and the counts. */
export type MarketRefreshRunView = Readonly<{
  requestId: string;
  trigger: MarketRefreshTrigger;
  status: MarketRefreshStatus;
  resultCode: MarketRefreshFailureCode | null;
  requestedByMemberId: string | null;
  requestedAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
  deadlineAt: Date;
  estimate: Readonly<{
    companyCount: number;
    newsTaskCount: number;
    estimatedMicroUsd: number;
    remainingMicroUsd: number;
  }> | null;
  newsOutcome: MarketRefreshNewsOutcome | null;
  counts: MarketRefreshCounts;
}>;

export type MarketRefreshChangeLists =
  | "signals"
  | "companiesAdded"
  | "companiesDormant"
  | "fundingPairs"
  | "headcountPairs"
  | "openness";

/** How many rows each list of a run's changes holds, and whether it was cut at its limit. */
export type MarketRefreshChangeTotals = Readonly<
  Record<MarketRefreshChangeLists, number>
>;
export type MarketRefreshChangeTruncation = Readonly<
  Record<MarketRefreshChangeLists, boolean>
>;

/** What the changes door returns: the rows, which the command reads as changes. */
export type MarketRefreshChangeRecords = Readonly<{
  run: MarketRefreshRunView;
  /** Null for a run that has not started, and the end is null while it runs. */
  window: Readonly<{ from: Date | null; to: Date | null }>;
  thresholds: MarketRefreshChangeThresholds;
  facts: MarketRefreshChangeFacts;
  totals: MarketRefreshChangeTotals;
  truncated: MarketRefreshChangeTruncation;
}>;

export type MarketRefreshChangesView = Readonly<{
  run: MarketRefreshRunView;
  window: Readonly<{ from: Date | null; to: Date | null }>;
  thresholds: MarketRefreshChangeThresholds;
  /** Every change past the thresholds, in the order of the kinds, then the time, then the company. */
  changes: readonly MarketRefreshChange[];
  totals: MarketRefreshChangeTotals;
  truncated: MarketRefreshChangeTruncation;
}>;

// ---------------------------------------------------------------------------
// The web runtime
// ---------------------------------------------------------------------------

export type EstimateMarketRefreshResult =
  | Readonly<{ outcome: "loaded"; estimate: MarketRefreshEstimate }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export type RequestMarketRefreshPortCommand = Readonly<{
  idempotencyKey: string;
  correlationId: string;
}>;

export type RequestMarketRefreshResult =
  | Readonly<{
      outcome: "queued";
      requestId: string;
      /** Null when the request is a replay of one already admitted. */
      estimate: MarketRefreshEstimate | null;
      wasReplayed: boolean;
    }>
  | Readonly<{
      outcome:
        | "already_running"
        | "scheduled_run_pending"
        | "rate_limited"
        | "nothing_to_refresh"
        | "cap_too_low";
      /** What the request was held to, so the Member can see why. */
      estimate: MarketRefreshEstimate;
    }>
  | Readonly<{ outcome: "invalid_request" | "actor_forbidden" }>;

export type LoadMarketRefreshRunsPortCommand = Readonly<{
  /** The last run of the page before, or null for the newest. */
  before: string | null;
  limit: number;
}>;

export type LoadMarketRefreshRunsResult =
  | Readonly<{
      outcome: "loaded";
      runs: readonly MarketRefreshRunView[];
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" | "actor_forbidden" }>;

export type LoadMarketRefreshChangesPortResult =
  | (Readonly<{ outcome: "loaded" }> & MarketRefreshChangeRecords)
  | Readonly<{ outcome: "not_found" | "actor_forbidden" }>;

export type LoadMarketRefreshChangesResult =
  | (Readonly<{ outcome: "loaded" }> & MarketRefreshChangesView)
  | Readonly<{ outcome: "not_found" | "actor_forbidden" | "invalid_request" }>;

/** What the web runtime calls for an active Member. */
export interface MarketRefreshWebPort {
  estimateMarketRefresh: (
    actor: TalentIntelligenceActor,
  ) => Promise<EstimateMarketRefreshResult>;
  requestMarketRefresh: (
    actor: TalentIntelligenceActor,
    command: RequestMarketRefreshPortCommand,
  ) => Promise<RequestMarketRefreshResult>;
  loadMarketRefreshRuns: (
    actor: TalentIntelligenceActor,
    command: LoadMarketRefreshRunsPortCommand,
  ) => Promise<LoadMarketRefreshRunsResult>;
  loadMarketRefreshChanges: (
    actor: TalentIntelligenceActor,
    requestId: string,
  ) => Promise<LoadMarketRefreshChangesPortResult>;
}

// ---------------------------------------------------------------------------
// The worker runtime
// ---------------------------------------------------------------------------

export type OpenScheduledMarketRefreshResult =
  | Readonly<{ outcome: "opened" | "already_open"; requestId: string }>
  | Readonly<{
      outcome: "manual_running";
      requestId: string;
      /** The manual run's deadline: the latest the cron has to wait. */
      waitUntil: string;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

export type LoadActiveMarketRefreshResult =
  | Readonly<{
      outcome: "active";
      requestId: string;
      trigger: MarketRefreshTrigger;
      deadlineAt: string;
    }>
  | Readonly<{ outcome: "none" }>;

export type ClaimMarketRefreshRequestResult =
  | Readonly<{
      outcome: "claimed";
      requestId: string;
      trigger: MarketRefreshTrigger;
      deadlineAt: string;
      wasReplayed: boolean;
    }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

export type QueueMarketRefreshSnapshotsResult =
  | Readonly<{
      outcome: Extract<MarketRefreshSnapshotQueueOutcome, "queued">;
      queuedCount: number;
      capDeferredCount: number;
      hasMore: boolean;
    }>
  | Readonly<{
      outcome: Exclude<MarketRefreshSnapshotQueueOutcome, "queued">;
    }>;

export type QueueMarketRefreshNewsResult =
  | Readonly<{
      outcome: Exclude<MarketRefreshNewsQueueOutcome, "stale">;
      industryTasks: number;
      companyTasks: number;
    }>
  | Readonly<{ outcome: "stale" }>;

export type ReadMarketRefreshRequestProgressResult =
  | (Readonly<{
      outcome: "read";
      trigger: MarketRefreshTrigger;
      status: MarketRefreshStatus;
      deadlinePassed: boolean;
    }> &
      MarketRefreshProgress)
  | Readonly<{ outcome: "not_found" }>;

export type SettleMarketRefreshRequestResult =
  | Readonly<{
      outcome: Extract<MarketRefreshRunSettleOutcome, "settled" | "unchanged">;
      status: MarketRefreshStatus;
    }>
  | Readonly<{
      outcome: Extract<
        MarketRefreshRunSettleOutcome,
        "not_found" | "invalid_request"
      >;
    }>;

export type DeadLetterMarketRefreshRequestResult = Readonly<{
  outcome: MarketRefreshDeadLetterOutcome;
}>;

/** What the worker runtime calls. */
export interface MarketRefreshWorkerPort {
  /** The 03:37 cron opens the day's run before it queues anything. */
  openScheduledMarketRefresh: (
    correlationId: string,
  ) => Promise<OpenScheduledMarketRefreshResult>;
  loadActiveMarketRefresh: () => Promise<LoadActiveMarketRefreshResult>;
  claimMarketRefreshRequest: (
    jobRunId: string,
  ) => Promise<ClaimMarketRefreshRequestResult>;
  queueMarketRefreshSnapshots: (
    jobRunId: string,
    batchSize: number,
  ) => Promise<QueueMarketRefreshSnapshotsResult>;
  queueMarketRefreshNews: (
    jobRunId: string,
    correlationId: string,
    available: boolean,
  ) => Promise<QueueMarketRefreshNewsResult>;
  readMarketRefreshRequestProgress: (
    jobRunId: string,
  ) => Promise<ReadMarketRefreshRequestProgressResult>;
  settleMarketRefreshRequest: (
    jobRunId: string,
    failureCode: Extract<
      MarketRefreshFailureCode,
      "configuration_unavailable" | "deadline_passed"
    > | null,
  ) => Promise<SettleMarketRefreshRequestResult>;
  deadLetterMarketRefreshRequest: (
    jobRunId: string,
  ) => Promise<DeadLetterMarketRefreshRequestResult>;
}

// ---------------------------------------------------------------------------
// The Member's commands
// ---------------------------------------------------------------------------

const invalid = Object.freeze({ outcome: "invalid_request" as const });

function isActor(actor: TalentIntelligenceActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

/**
 * What a refresh would cost and be answered now. The database decided; the decision is derived again
 * from the same figures with the domain's rule, and a database that answered something else is a defect
 * that must not reach a Member as a button that lies.
 */
export async function estimateMarketRefresh(
  port: Pick<MarketRefreshWebPort, "estimateMarketRefresh">,
  actor: TalentIntelligenceActor,
): Promise<EstimateMarketRefreshResult> {
  if (!isActor(actor)) return Object.freeze({ outcome: "actor_forbidden" });
  const result = await port.estimateMarketRefresh(actor);
  if (result.outcome !== "loaded") return result;
  const derived = decideMarketRefreshRequest({
    activeRun: result.estimate.activeRun !== null,
    companyCount: result.estimate.companyCount,
    estimatedMicroUsd: result.estimate.estimatedMicroUsd,
    manualDailyLimit: result.estimate.manualDailyLimit,
    manualRunsToday: result.estimate.manualRunsToday,
    newsTaskCount: result.estimate.newsTaskCount,
    remainingMicroUsd: result.estimate.remainingMicroUsd,
    scheduledRunPending: result.estimate.scheduledRunPending,
  });
  if (derived !== result.estimate.decision) {
    throw new Error("market_refresh_estimate_mismatch");
  }
  return result;
}

/**
 * A Member asks for a manual refresh. The key and the correlation id are checked before the door sees
 * them. The door recomputes the estimate under its lock and never compares it with the one the Member
 * read, so a refusal names the figures it held the request to.
 */
export async function requestMarketRefresh(
  port: Pick<MarketRefreshWebPort, "requestMarketRefresh">,
  actor: TalentIntelligenceActor,
  command: Readonly<{ idempotencyKey: string; correlationId: string }>,
): Promise<RequestMarketRefreshResult> {
  if (
    !isActor(actor) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId)
  ) {
    return invalid;
  }
  return port.requestMarketRefresh(actor, {
    correlationId: command.correlationId,
    idempotencyKey: command.idempotencyKey,
  });
}

/** A page of runs, newest first. The cursor is the last run of the page before. */
export async function loadMarketRefreshRuns(
  port: Pick<MarketRefreshWebPort, "loadMarketRefreshRuns">,
  actor: TalentIntelligenceActor,
  command: Readonly<{ before: string | null; limit: number }>,
): Promise<LoadMarketRefreshRunsResult> {
  if (
    !isActor(actor) ||
    !Number.isSafeInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > marketRefreshRunsPageMaximum ||
    (command.before !== null && !isUuid(command.before))
  ) {
    return invalid;
  }
  return port.loadMarketRefreshRuns(actor, {
    before: command.before,
    limit: command.limit,
  });
}

/**
 * What a run changed, read as changes: the funding and headcount pairs and the openness moves are
 * judged against the thresholds the door returned, which are the policy's at the time of the read.
 */
export async function loadMarketRefreshChanges(
  port: Pick<MarketRefreshWebPort, "loadMarketRefreshChanges">,
  actor: TalentIntelligenceActor,
  command: Readonly<{ requestId: string }>,
): Promise<LoadMarketRefreshChangesResult> {
  if (!isActor(actor) || !isUuid(command.requestId)) return invalid;
  const result = await port.loadMarketRefreshChanges(actor, command.requestId);
  if (result.outcome !== "loaded") return result;
  return Object.freeze({
    changes: classifyMarketRefreshChanges(result.facts, result.thresholds),
    outcome: "loaded" as const,
    run: result.run,
    thresholds: result.thresholds,
    totals: result.totals,
    truncated: result.truncated,
    window: result.window,
  });
}

// ---------------------------------------------------------------------------
// The worker's retry handler
// ---------------------------------------------------------------------------

/**
 * Ends a run whose retries ran out. The event is parsed again, because a failure handler receives the
 * original event as untrusted data; a payload that is not the run's own envelope names no job.
 */
export async function deadLetterMarketRefreshRequest(
  doors: Pick<MarketRefreshWorkerPort, "deadLetterMarketRefreshRequest">,
  eventData: unknown,
): Promise<DeadLetterMarketRefreshRequestResult> {
  const original = marketRefreshRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterMarketRefreshRequest(original.data.recordId);
}
