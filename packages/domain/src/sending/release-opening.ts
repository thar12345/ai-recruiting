/**
 * What the release worker does at one opening on one mailbox, decided as pure
 * arithmetic over facts the worker has already read.
 *
 * The ordering here is the whole point and it is not an implementation detail.
 * Recovery of unfinished batches comes before any consideration of fresh demand,
 * and day renewal is considered before the empty-queue and capacity exits rather
 * than after them: a campaign whose queue is empty and whose allowance is spent
 * can still owe follow-ups tomorrow, and a worker that short-circuits on today's
 * demand would never renew the day those follow-ups need. This deliberately does
 * not rerun the first-Launch eligible-member gate; launch already passed it.
 *
 * `openingState` is the database's own verdict on the day, window, mailbox and
 * lifecycle, from the same closed set the release command refuses with, so this
 * never reports a reason the command would not have given and never re-derives
 * a window from a timezone.
 *
 * Necessary local checks only. A plan is not authorization: releasing still
 * requires the protected release command's own exact-current-day check, and the
 * provider call still requires a fresh pre-HTTP recheck. Nothing here can
 * establish suppression, lifecycle, review or proof operands.
 */

export const sendingReleaseOpeningStates = Object.freeze([
  "open",
  "role_not_found",
  "campaign_not_live",
  "mailbox_not_releasable",
  "day_not_authorized",
  "outside_window",
  "day_evidence_incomplete",
  "no_capacity",
] as const);
export type SendingReleaseOpeningState =
  (typeof sendingReleaseOpeningStates)[number];

export type SendingReleaseOpening = Readonly<{
  providerCampaignId: string;
  sendingInboxId: string;
  /** The generation currently in force on the provider campaign owner row. */
  desiredGeneration: number;
  /**
   * Unfinished batches on this mailbox, oldest first, including ones that were
   * never pushed. Recovery settles or re-observes these; it never re-adds them.
   */
  openBatchIds: readonly string[];
  /**
   * Follow-up obligations already enrolled and still owed. Renewal serves these
   * even when nothing new is eligible, which is why it is counted separately
   * from the queue rather than folded into it.
   */
  outstandingFollowUps: number;
  /** Members awaiting a first send. Zero is an empty queue, never a reason to
   * skip renewal. */
  queuedEligible: number;
  /**
   * Conservative headroom on the authorized day, or null on a day the ledger
   * has not measured. Null is never read as zero: "no room left" and "we cannot
   * prove what has been sent" are different facts, and planning an unmeasured
   * day as an empty one would spend an allowance nobody can prove is unspent.
   */
  remainingCapacity: number | null;
  /** The measured ledger day standing now, or null when no day is measured. */
  currentLedgerDay: string | null;
  /** Whether the stored authorization stands for the generation in force. An
   * absent authorization is never read as satisfied. */
  dayAuthorized: boolean;
  openingState: SendingReleaseOpeningState;
}>;

export type SendingReleaseStep =
  | Readonly<{ action: "recover_batch"; batchId: string }>
  | Readonly<{ action: "renew_day"; ledgerDay: string }>
  | Readonly<{ action: "release"; capacity: number }>;

export type SendingReleaseExitReason =
  | "invalid_input"
  | "no_measured_day"
  | "empty_queue"
  | SendingReleaseOpeningState;

export type SendingReleasePlan = Readonly<{
  steps: readonly SendingReleaseStep[];
  /** Why no release step was planned. Null when one was. Recovery and renewal
   * steps stand whatever this says; an exit ends fresh demand, not the opening. */
  exit: SendingReleaseExitReason | null;
}>;

const openingStates: ReadonlySet<string> = new Set(sendingReleaseOpeningStates);

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Renewal is owed when there is work the day would serve and the stored
 * authorization does not stand for the day and generation now in force.
 */
function needsDayRenewal(input: SendingReleaseOpening): boolean {
  if (input.currentLedgerDay === null) return false;
  if (input.outstandingFollowUps === 0 && input.queuedEligible === 0)
    return false;
  return !input.dayAuthorized;
}

export function planSendingReleaseOpening(
  input: SendingReleaseOpening,
): SendingReleasePlan {
  const plan = (
    steps: readonly SendingReleaseStep[],
    exit: SendingReleaseExitReason | null,
  ): SendingReleasePlan => Object.freeze({ steps: Object.freeze(steps), exit });

  if (
    !isIdentifier(input.providerCampaignId) ||
    !isIdentifier(input.sendingInboxId) ||
    !Number.isSafeInteger(input.desiredGeneration) ||
    input.desiredGeneration < 1 ||
    !Array.isArray(input.openBatchIds) ||
    !input.openBatchIds.every(isIdentifier) ||
    !isCount(input.outstandingFollowUps) ||
    !isCount(input.queuedEligible) ||
    (input.remainingCapacity !== null && !isCount(input.remainingCapacity)) ||
    (input.currentLedgerDay !== null &&
      !isIdentifier(input.currentLedgerDay)) ||
    typeof input.dayAuthorized !== "boolean" ||
    !openingStates.has(input.openingState)
  ) {
    return plan([], "invalid_input");
  }

  // Recovery first, unconditionally. An unfinished batch is a liability that
  // outlives the reason this opening exists, so it is never gated on demand,
  // capacity, the window or the day.
  const steps: SendingReleaseStep[] = input.openBatchIds.map((batchId) =>
    Object.freeze({ action: "recover_batch" as const, batchId }),
  );

  // Before, not after, the demand short circuits below.
  if (needsDayRenewal(input) && input.currentLedgerDay !== null) {
    steps.push(
      Object.freeze({
        action: "renew_day" as const,
        ledgerDay: input.currentLedgerDay,
      }),
    );
  }

  if (input.currentLedgerDay === null) return plan(steps, "no_measured_day");
  // The database's verdict, not a second derivation of it.
  if (input.openingState !== "open") return plan(steps, input.openingState);
  if (input.queuedEligible === 0) return plan(steps, "empty_queue");
  // An open day always carries a measured capacity. This refuses rather than
  // reading an impossible combination as headroom.
  if (input.remainingCapacity === null)
    return plan(steps, "day_evidence_incomplete");
  if (input.remainingCapacity === 0) return plan(steps, "no_capacity");

  steps.push(
    Object.freeze({
      action: "release" as const,
      capacity: Math.min(input.queuedEligible, input.remainingCapacity),
    }),
  );
  return plan(steps, null);
}
