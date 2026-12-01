/**
 * The closed vocabulary of what happened to a connector tool call. The database
 * checks the same six values on the call log, so a change here needs a
 * migration.
 */
export const clientConnectionCallOutcomes = Object.freeze([
  "ok",
  "invalid_input",
  "rate_limited",
  "not_found",
  "output_invalid",
  "tool_failed",
] as const);

export type ClientConnectionCallOutcome =
  (typeof clientConnectionCallOutcomes)[number];

export function isClientConnectionCallOutcome(
  value: unknown,
): value is ClientConnectionCallOutcome {
  return (
    typeof value === "string" &&
    (clientConnectionCallOutcomes as readonly string[]).includes(value)
  );
}

/**
 * A registered tool's name, which is the only caller-adjacent string the call
 * log keeps. The database checks the same pattern.
 */
export function isMcpToolName(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/u.test(value);
}

/**
 * What one connection may call per fixed UTC window. The admission door checks
 * the same numbers, so a change here needs a migration.
 */
export const clientConnectionCallLimits = Object.freeze({
  perMinute: 30,
  perDay: 1000,
} as const);

/** The longest duration the call log accepts, in milliseconds. */
export const maximumClientConnectionCallDurationMilliseconds = 300_000;
