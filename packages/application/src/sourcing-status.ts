/**
 * The Sourcing tab's poll. One small read-only question, "has anything the
 * page shows changed?", answered from the facts whose change makes the
 * rendered route out of date: the Role's active search, whether a chat turn is
 * running in a thread other than the one in view, the viewed thread's running
 * turn and current strategy version, and, for the run the results show, its
 * status and scoring progress.
 *
 * The scope is the one `load_sourcing_workspace` applies: an active Member,
 * then a Role of an active Company. A thread or run that is not this Role's is
 * refused. The status holds identifiers, statuses and counts only; the turn's
 * progress label and detail are text the Member already sees in the chat.
 */

export interface SourcingStatusActor {
  readonly actorAuthUserId: string;
  readonly actorMemberId: string;
}

export interface SourcingStatusQuery {
  readonly roleId: string;
  /** The thread in view, or null when the page has none. */
  readonly strategyId: string | null;
  /** The run the results show, or null when they show none. */
  readonly runId: string | null;
}

export const sourcingStatusTurnStatuses = Object.freeze([
  "pending",
  "processing",
] as const);

export type SourcingStatusTurnStatus =
  (typeof sourcingStatusTurnStatuses)[number];

export const sourcingStatusRefusals = Object.freeze([
  "actor_forbidden",
  "role_not_found",
  "thread_not_found",
  "run_not_found",
] as const);

export type SourcingStatusRefusal = (typeof sourcingStatusRefusals)[number];

export interface SourcingStatusViewedTurn {
  readonly id: string;
  readonly progressDetail: string | null;
  readonly progressLabel: string;
  readonly status: SourcingStatusTurnStatus;
  readonly updatedAt: Date;
}

/** The progress the footer shows for the viewed chat's newest search. A count
 * is null where the search kind never reports it (a scan's pool, a rescore's
 * rechecked people). */
export interface SourcingStatusThreadRun {
  readonly id: string;
  readonly matchCount: number | null;
  readonly nearMissCount: number | null;
  readonly notRecheckedCount: number | null;
  readonly pendingJudgementCount: number;
  readonly persistedPages: number;
  readonly poolTotalCount: number | null;
  readonly recheckedCount: number | null;
  readonly scannedCount: number | null;
  readonly status: string;
}

/** What the viewed chat's newest search has spent and may spend: dollars for
 * an Exa search, whose cap is the run's own. A Crust search reports zero spent
 * and no cap here, since it is capped in credits. */
export interface SourcingStatusThreadRunCost {
  readonly costCapMicroUsd: number | null;
  readonly costMicroUsd: number;
  readonly source: "crust_search" | "exa_search";
}

/** The band and scoring counts the results summary shows for a run being
 * judged. */
export interface SourcingStatusRunScoring {
  readonly eligibleCount: number;
  readonly hiddenCount: number;
  readonly matchCount: number;
  readonly nearMissCount: number;
  readonly scoredCount: number;
}

export interface SourcingStatusRun {
  readonly completedAt: Date | null;
  readonly evaluationJobId: string | null;
  readonly id: string;
  readonly pendingJudgementCount: number;
  readonly persistedRescoreBatches: number;
  /** Null unless the run is evaluating. */
  readonly scoring: SourcingStatusRunScoring | null;
  readonly status: string;
}

export interface SourcingStatus {
  readonly activeRun: Readonly<{ id: string; status: string }> | null;
  readonly otherThreadTurnActive: boolean;
  /** Null when no thread is in view or its turn is not pending or running. */
  readonly viewedTurn: SourcingStatusViewedTurn | null;
  readonly viewedThreadCurrentVersionId: string | null;
  /** Null when no run was named. */
  readonly run: SourcingStatusRun | null;
  /** Null when no thread is in view or it has no search. */
  readonly threadRun: SourcingStatusThreadRun | null;
  /** A separate property rather than a key of `threadRun`, so the status
   * route's strict `threadRun` contract is untouched until the web reads it.
   * Null when no thread is in view or it has no search. */
  readonly threadRunCost?: SourcingStatusThreadRunCost | null;
}

export type SourcingStatusOutcome =
  | Readonly<{ outcome: "loaded"; status: SourcingStatus }>
  | Readonly<{ outcome: SourcingStatusRefusal }>;

export interface SourcingStatusPort {
  loadSourcingStatus(
    actor: SourcingStatusActor,
    query: SourcingStatusQuery,
  ): Promise<SourcingStatusOutcome>;
}

export const loadSourcingStatus = (
  port: SourcingStatusPort,
  actor: SourcingStatusActor,
  query: SourcingStatusQuery,
): Promise<SourcingStatusOutcome> => port.loadSourcingStatus(actor, query);
