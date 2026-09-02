/**
 * PRD V1-OUT-27: an inbox is ready to send from when enough time has passed
 * *and* its health score has cleared the bar. Both operands are stored on the
 * inbox and both policy values are stored rows, so this function performs no
 * I/O and reads no configuration of its own — the caller supplies the policy it
 * loaded.
 *
 * `safeToSendAt` is the gate's output. It is the earliest instant the time
 * floor allows, and it is never an input: an inbox that has run the clock out
 * but is unhealthy stays shut, which is the whole reason the date alone cannot
 * be the gate. `private.inbox_warmup_is_ready` enforces the same predicate in
 * SQL; this version additionally says which operand failed, which is what the
 * screen and the refusal message need.
 */

export type InboxWarmupStatus =
  "failed" | "not_started" | "paused" | "ready" | "retired" | "warming";

export const inboxWarmupStatuses = Object.freeze([
  "not_started",
  "warming",
  "ready",
  "paused",
  "failed",
  "retired",
] as const satisfies readonly InboxWarmupStatus[]);

export type InboxWarmupPolicy = Readonly<{
  minimumHealthScore: number;
  minimumWarmupHours: number;
}>;

/**
 * Every number Provena owns about sending, in one shape, because they arrive
 * together from one stored row. The cap is Provena's rather than the provider's:
 * a mailbox may send this many a day whatever the provider would allow.
 */
export type SendingPolicy = InboxWarmupPolicy &
  Readonly<{ inboxDailySendCap: number }>;

export type InboxWarmupObservation = Readonly<{
  healthScore: number | null;
  warmupStartedAt: Date | null;
}>;

export type InboxWarmupGateFailure =
  | Readonly<{ code: "inbox_warmup_health_unknown"; requiredScore: number }>
  | Readonly<{
      code: "inbox_warmup_health_below_threshold";
      requiredScore: number;
      score: number;
    }>
  | Readonly<{ code: "inbox_warmup_not_started" }>
  | Readonly<{
      code: "inbox_warmup_time_floor_unmet";
      elapsedHours: number;
      requiredHours: number;
      safeToSendAt: Date;
    }>;

export type InboxWarmupGateResult = Readonly<{
  /** Null until the warm-up clock exists, because it is projected from it. */
  safeToSendAt: Date | null;
  /** Whole hours elapsed since warm-up started, or null before it started. */
  elapsedHours: number | null;
  healthScore: number | null;
  ready: boolean;
  unmet: readonly InboxWarmupGateFailure[];
}>;

const millisecondsPerHour = 3_600_000;

function isUsableDate(value: Date | null): value is Date {
  return value !== null && !Number.isNaN(value.getTime());
}

function isUsableScore(value: number | null): value is number {
  return (
    value !== null &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 100
  );
}

/**
 * The projection the Outreach tab shows as "safe to send from". A caller that
 * has no warm-up clock has no date to show, and must say so rather than
 * inventing one.
 */
export function projectSafeToSendAt(
  warmupStartedAt: Date | null,
  policy: InboxWarmupPolicy,
): Date | null {
  if (!isUsableDate(warmupStartedAt)) return null;
  return new Date(
    warmupStartedAt.getTime() + policy.minimumWarmupHours * millisecondsPerHour,
  );
}

export function evaluateInboxWarmupGate(
  observation: InboxWarmupObservation,
  policy: InboxWarmupPolicy,
  now: Date,
): InboxWarmupGateResult {
  const unmet: InboxWarmupGateFailure[] = [];
  const safeToSendAt = projectSafeToSendAt(observation.warmupStartedAt, policy);
  const healthScore = isUsableScore(observation.healthScore)
    ? observation.healthScore
    : null;
  let elapsedHours: number | null = null;

  if (safeToSendAt === null || !isUsableDate(observation.warmupStartedAt)) {
    unmet.push(Object.freeze({ code: "inbox_warmup_not_started" } as const));
  } else {
    elapsedHours = Math.floor(
      (now.getTime() - observation.warmupStartedAt.getTime()) /
        millisecondsPerHour,
    );
    if (now.getTime() < safeToSendAt.getTime()) {
      unmet.push(
        Object.freeze({
          code: "inbox_warmup_time_floor_unmet",
          elapsedHours: Math.max(elapsedHours, 0),
          requiredHours: policy.minimumWarmupHours,
          safeToSendAt,
        } as const),
      );
    }
  }

  // An unknown score is not a passing score. Treating a missing reading as
  // healthy would let a provider outage open the gate.
  if (healthScore === null) {
    unmet.push(
      Object.freeze({
        code: "inbox_warmup_health_unknown",
        requiredScore: policy.minimumHealthScore,
      } as const),
    );
  } else if (healthScore < policy.minimumHealthScore) {
    unmet.push(
      Object.freeze({
        code: "inbox_warmup_health_below_threshold",
        requiredScore: policy.minimumHealthScore,
        score: healthScore,
      } as const),
    );
  }

  return Object.freeze({
    elapsedHours,
    healthScore,
    ready: unmet.length === 0,
    safeToSendAt,
    unmet: Object.freeze(unmet),
  });
}

/**
 * How far through the time floor the inbox is, as a fraction between 0 and 1.
 * The Outreach tab draws this as the warm-up progress bar; it is a display
 * convenience and is never consulted by the gate.
 */
export function warmupTimeProgress(
  observation: InboxWarmupObservation,
  policy: InboxWarmupPolicy,
  now: Date,
): number | null {
  if (
    !isUsableDate(observation.warmupStartedAt) ||
    policy.minimumWarmupHours <= 0
  ) {
    return null;
  }
  const elapsed = now.getTime() - observation.warmupStartedAt.getTime();
  const required = policy.minimumWarmupHours * millisecondsPerHour;
  return Math.min(1, Math.max(0, elapsed / required));
}
