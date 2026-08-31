/**
 * Webhook processing rules that must hold whatever the provider is. Instantly
 * retains webhook activity for three days and offers no HMAC; HeyReach's
 * subscription contract is unobserved. Neither is a complete ledger, so the
 * inbox is built to survive duplicates, gaps, and reordering rather than to
 * trust the delivery stream.
 */

export type WebhookProcessingDecision =
  | Readonly<{
      /**
       * The event type is not one this Provena version handles. It is recorded
       * and completed with no state change: a provider adding an event must
       * never look like a failure, and guessing at its meaning would be worse.
       */
      decision: "accept_without_state_change";
      reasonCode: "webhook_unknown_event_type";
    }>
  | Readonly<{ decision: "apply" }>
  | Readonly<{
      /**
       * A later observation of the same resource is already applied. Common
       * with reconciliation polling, which overlaps its window on purpose.
       */
      decision: "skip_superseded";
    }>;

export type WebhookOrderingContext = Readonly<{
  /** Provider-reported time of the observation carried by this delivery. */
  observedAt: Date;
  /** Newest observation already applied for the same resource, if any. */
  appliedWatermarkAt: Date | null;
}>;

/**
 * Decide what a claimed inbox row should do. Ordering is settled on the
 * provider's own timestamp rather than arrival order, because arrival order is
 * exactly what an at-least-once delivery stream does not guarantee.
 */
export function decideWebhookProcessing(
  knownEventType: boolean,
  ordering: WebhookOrderingContext,
): WebhookProcessingDecision {
  if (!knownEventType) {
    return Object.freeze({
      decision: "accept_without_state_change",
      reasonCode: "webhook_unknown_event_type",
    });
  }

  if (
    ordering.appliedWatermarkAt !== null &&
    ordering.observedAt.getTime() <= ordering.appliedWatermarkAt.getTime()
  ) {
    return Object.freeze({ decision: "skip_superseded" });
  }

  return Object.freeze({ decision: "apply" });
}

export type WebhookAttemptFailure = Readonly<{
  errorCode: string;
  permanent: boolean;
}>;

export type WebhookFailurePlan =
  | Readonly<{
      attemptCount: number;
      decision: "dead_letter";
      reason: "webhook_attempt_budget_exhausted" | "webhook_permanent_failure";
    }>
  | Readonly<{
      attemptCount: number;
      decision: "retry";
      nextAttemptAt: Date;
    }>;

const second = 1_000;
const minute = 60 * second;

/**
 * Shorter than the outbox schedule: an unprocessed reply is a triage latency
 * problem, and the row's raw payload is already durable, so waiting six hours
 * to try again buys nothing.
 */
export const webhookRetryDelaysMs: readonly number[] = Object.freeze([
  5 * second,
  30 * second,
  2 * minute,
  10 * minute,
  30 * minute,
  60 * minute,
  60 * minute,
]);

export const webhookMaximumAttempts = 8;

export function planWebhookFailure(
  attemptCount: number,
  failure: WebhookAttemptFailure,
  now: Date,
): WebhookFailurePlan {
  const nextAttempt = attemptCount + 1;

  if (failure.permanent) {
    return Object.freeze({
      attemptCount: nextAttempt,
      decision: "dead_letter",
      reason: "webhook_permanent_failure",
    });
  }

  const delayMs = webhookRetryDelaysMs[nextAttempt - 1];
  if (delayMs === undefined || nextAttempt >= webhookMaximumAttempts) {
    return Object.freeze({
      attemptCount: nextAttempt,
      decision: "dead_letter",
      reason: "webhook_attempt_budget_exhausted",
    });
  }

  return Object.freeze({
    attemptCount: nextAttempt,
    decision: "retry",
    nextAttemptAt: new Date(now.getTime() + delayMs),
  });
}
