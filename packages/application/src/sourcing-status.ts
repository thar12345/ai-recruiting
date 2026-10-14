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

export interface SourcingStatusRun {
  readonly completedAt: Date | null;
  readonly evaluationJobId: string | null;
  readonly id: string;
  readonly pendingJudgementCount: number;
  readonly persistedRescoreBatches: number;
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
