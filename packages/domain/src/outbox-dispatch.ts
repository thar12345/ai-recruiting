/**
 * The dispatch rules ADR 0005 fixes, written where they can be tested without a
 * database or a workflow runtime. The dispatcher in `@provena/application`
 * decides nothing about timing on its own: it asks these functions and does what
 * they say, so the schedule stays one reviewed table rather than a constant
 * scattered across a retry policy, a cron, and an alarm.
 *
 * Deliberately absent: any notion of concurrency. `app.outbox_events` carries a
 * lease and a claim token, and Inngest owns function concurrency; a limit
 * expressed here would be a third opinion nothing enforces.
 */

export type OutboxWorkStatus =
  | "cancelled"
  | "dead_lettered"
  | "failed"
  | "pending"
  | "processing"
  | "succeeded";

/**
 * The lane an event's work belongs to. It is derived from the event registry
 * rather than stored on the row, and it is used for Provena-side observability
 * only — Inngest configuration owns the actual concurrency, so a lane here
 * never throttles anything.
 */
export type OutboxWorkloadLane =
  "bulk" | "integration" | "interactive" | "recovery";

export type OutboxAttemptFailure = Readonly<{
  /** Redacted failure class. Never a provider body or an error message. */
  errorCode: string;
  /** True when the failure can never succeed on a later attempt. */
  permanent: boolean;
}>;

export type OutboxRetryPlan = Readonly<{
  attemptCount: number;
  availableAt: Date;
  decision: "retry";
}>;

export type OutboxDeadLetterPlan = Readonly<{
  attemptCount: number;
  decision: "dead_letter";
  reason:
    | "outbox_attempt_budget_exhausted"
    | "outbox_eligibility_window_exhausted"
    | "outbox_permanent_failure";
}>;

export type OutboxFailurePlan = OutboxDeadLetterPlan | OutboxRetryPlan;

export type OutboxAttemptContext = Readonly<{
  /** Attempts already recorded on the row, before this failure. */
  attemptCount: number;
  eventId: string;
  failure: OutboxAttemptFailure;
  firstEligibleAt: Date;
  now: Date;
}>;

const second = 1_000;
const minute = 60 * second;
const hour = 60 * minute;

/**
 * ADR 0005's schedule. Seven delays for the first seven failures; the eighth
 * failure has no delay left and dead-letters.
 */
export const outboxRetryDelaysMs: readonly number[] = Object.freeze([
  5 * second,
  30 * second,
  2 * minute,
  10 * minute,
  30 * minute,
  2 * hour,
  6 * hour,
]);

/** The attempt after which a row dead-letters rather than waiting again. */
export const outboxMaximumAttempts = 8;

/**
 * A row that has been eligible this long dead-letters even if it still has
 * attempts left. A day-old outreach event is an operator problem, not a
 * scheduling problem.
 */
export const outboxEligibilityWindowMs = 24 * hour;

/** Jitter is +/- this fraction of the scheduled delay. */
export const outboxJitterFraction = 0.2;

const hexDigits = "0123456789abcdef";

/**
 * Spread simultaneous retries deterministically. A random jitter would make a
 * failed dispatch impossible to reproduce; deriving it from the row's own UUID
 * keeps every attempt of a given row reproducible while still separating rows
 * that failed together.
 */
export function outboxJitterRatio(eventId: string): number {
  let accumulator = 0;
  for (const character of eventId.toLowerCase()) {
    const digit = hexDigits.indexOf(character);
    if (digit >= 0) {
      accumulator = (accumulator * 16 + digit) % 2_000_003;
    }
  }
  const unitInterval = accumulator / 2_000_003;
  return (unitInterval * 2 - 1) * outboxJitterFraction;
}

/** The delay before attempt `attemptCount + 1`, jitter included. */
export function outboxRetryDelayMs(
  eventId: string,
  attemptCount: number,
): number | null {
  const base = outboxRetryDelaysMs[attemptCount - 1];
  if (base === undefined) {
    return null;
  }
  return Math.round(base * (1 + outboxJitterRatio(eventId)));
}

/**
 * Decide what happens to a row whose publication attempt just failed. Callers
 * pass the attempt count *before* this failure; the returned count includes it.
 */
export function planOutboxFailure(
  context: OutboxAttemptContext,
): OutboxFailurePlan {
  const attemptCount = context.attemptCount + 1;

  if (context.failure.permanent) {
    return Object.freeze({
      attemptCount,
      decision: "dead_letter",
      reason: "outbox_permanent_failure",
    });
  }

  if (attemptCount >= outboxMaximumAttempts) {
    return Object.freeze({
      attemptCount,
      decision: "dead_letter",
      reason: "outbox_attempt_budget_exhausted",
    });
  }

  const delayMs = outboxRetryDelayMs(context.eventId, attemptCount);
  if (delayMs === null) {
    return Object.freeze({
      attemptCount,
      decision: "dead_letter",
      reason: "outbox_attempt_budget_exhausted",
    });
  }

  const availableAt = new Date(context.now.getTime() + delayMs);
  if (
    availableAt.getTime() - context.firstEligibleAt.getTime() >
    outboxEligibilityWindowMs
  ) {
    return Object.freeze({
      attemptCount,
      decision: "dead_letter",
      reason: "outbox_eligibility_window_exhausted",
    });
  }

  return Object.freeze({ attemptCount, availableAt, decision: "retry" });
}

export type OutboxClaim = Readonly<{
  claimToken: string | null;
  leaseExpiresAt: Date | null;
  status: OutboxWorkStatus;
}>;

export type OutboxFinalizationCheck =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      reason:
        | "outbox_claim_token_mismatch"
        | "outbox_lease_expired"
        | "outbox_row_already_terminal";
    }>;

const terminalOutboxStatuses: ReadonlySet<OutboxWorkStatus> = Object.freeze(
  new Set<OutboxWorkStatus>([
    "cancelled",
    "dead_lettered",
    "failed",
    "succeeded",
  ]),
);

export function isTerminalOutboxStatus(status: OutboxWorkStatus): boolean {
  return terminalOutboxStatuses.has(status);
}

/**
 * A dispatcher that lost its lease may still be running: the Inngest send can
 * have succeeded while another worker reclaimed the row. Finalizing on a stale
 * token would overwrite the reclaiming worker's state, so the check is separate
 * from the write and both this function and the database enforce it.
 */
export function checkOutboxFinalization(
  claim: OutboxClaim,
  presentedToken: string,
  now: Date,
): OutboxFinalizationCheck {
  if (isTerminalOutboxStatus(claim.status)) {
    return Object.freeze({ ok: false, reason: "outbox_row_already_terminal" });
  }
  if (claim.claimToken === null || claim.claimToken !== presentedToken) {
    return Object.freeze({ ok: false, reason: "outbox_claim_token_mismatch" });
  }
  if (
    claim.leaseExpiresAt === null ||
    claim.leaseExpiresAt.getTime() <= now.getTime()
  ) {
    return Object.freeze({ ok: false, reason: "outbox_lease_expired" });
  }
  return Object.freeze({ ok: true });
}
