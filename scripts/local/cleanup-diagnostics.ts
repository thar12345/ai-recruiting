/**
 * Shared cleanup reporting for the local verification lanes.
 *
 * Every lane seeds fixtures, and every lane removes them in a `finally` so a
 * failing scenario still leaves the database as it found it. What differed
 * between lanes was what happened when the cleanup itself failed, and all but
 * one of them lost something: two let the failure propagate out of the
 * `finally`, which discards the in-flight exception outright, and three
 * discarded the cleanup error instead. Both directions end with an operator
 * holding one error and needing the other.
 */

/**
 * Permits a bounded, single-line vocabulary of identifiers and punctuation and
 * withholds anything else, so widening a call site cannot widen the output.
 *
 * `=` is excluded deliberately: it is the delimiter of the worker lane marker's
 * `expected=` / `found=` grammar, so a value carrying one could forge a field
 * the parser would read. A description that needs to pair names with values
 * must use another separator, or it is withheld whole rather than in part.
 * The 80-character bound is a limit on the value, not on the caller, for the
 * same reason — an over-long description is withheld entirely, not truncated.
 */
const safeDiagnosticValue = /^[A-Za-z0-9][A-Za-z0-9 .,:/_-]{0,79}$/u;
const maximumDiagnosticValueLength = 80;
const withheldDiagnosticValue = "withheld";

export function diagnosticValue(value: string): string {
  return safeDiagnosticValue.test(value) ? value : withheldDiagnosticValue;
}

/**
 * Names one value by its class and the identifier fields it carries, appending
 * them in descending diagnostic value until `budget` would be exceeded.
 *
 * A pg DatabaseError carries row values and query text in message, detail,
 * where, internalQuery and query, so none of those are read; code, severity,
 * routine and the refusing relation name schema objects rather than data.
 * `stack` is deliberately absent as well as message: Error.stack begins with
 * the message, so permitting it would quietly undo excluding the message.
 * Fields pair with `:` because `=` is the marker's own delimiter and is
 * withheld, and a postgres error carrying every field runs past the bound —
 * being withheld whole is worse than reporting the SQLSTATE and the refusing
 * rule.
 */
function describeOneDiagnostic(value: object, budget: number): string {
  let described = value.constructor?.name ?? "object";
  for (const field of [
    "code",
    "constraint",
    "routine",
    "table",
    "column",
    "severity",
  ] as const) {
    const carried: unknown = (value as Record<string, unknown>)[field];
    if (typeof carried !== "string" || carried === "") continue;
    const extended = `${described} ${field}:${carried}`;
    if (extended.length > budget) break;
    described = extended;
  }
  return described;
}

export function describeCaughtDiagnostic(caught: unknown): string {
  if (typeof caught !== "object" || caught === null)
    return typeof caught === "string" ? "thrown string" : typeof caught;
  const described = describeOneDiagnostic(caught, maximumDiagnosticValueLength);
  // A helper that catches, discards and rethrows a fixed message leaves the real
  // error on `cause`, so the outer value carries a class and nothing else.
  // Follow exactly one link: deeper chains are not these lanes' shape, and each
  // hop spends budget the SQLSTATE needs.
  const cause: unknown = (caught as { readonly cause?: unknown }).cause;
  if (typeof cause !== "object" || cause === null) return described;
  const joined = `${described} via `;
  const remaining = maximumDiagnosticValueLength - joined.length;
  if (remaining <= 0) return described;
  return `${joined}${describeOneDiagnostic(cause, remaining)}`;
}

export interface CleanupReport {
  /** True when the lane is already failing, so an error is travelling. */
  readonly failureInFlight: boolean;
  /** Receives the redacted description of whatever the cleanup threw. */
  readonly report: (described: string) => void;
}

/**
 * Runs a lane's cleanup so that its failure is always reported and never
 * replaces the reason the lane failed.
 *
 * A `throw` inside `finally` does not chain or append to the exception already
 * travelling — it discards it, and the caller sees only the cleanup's error. So
 * while a failure is in flight this reports and returns; it throws only when
 * the cleanup is itself the lane's first failure and there is nothing to lose.
 *
 * Cleanup runs unconditionally either way: the choice is only about what is
 * reported, never about whether the fixtures are removed.
 */
export async function cleanUpWithoutOutranking(
  cleanup: () => Promise<void>,
  { failureInFlight, report }: CleanupReport,
): Promise<void> {
  try {
    await cleanup();
  } catch (caught) {
    report(describeCaughtDiagnostic(caught));
    if (!failureInFlight) throw caught;
  }
}
