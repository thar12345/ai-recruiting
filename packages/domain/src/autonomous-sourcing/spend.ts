/**
 * What a Role's autonomous sourcing cost, and how a Member sets its monthly cap.
 *
 * Every cost line carries three numbers. `chargedMicroUsd` is what the monthly cap
 * counts: the cost the provider reported or the application calculated, or an
 * estimate (a search's reserve, a lookup's standard price, an agent call's reserve)
 * whenever the real cost is not known. `knownMicroUsd` is the part of it whose real
 * cost is known. `unknownCount` is the number of paid calls whose cost is not known.
 * A cost with an unknown part is never shown as `$0.00`: the screen says how many
 * costs are unknown and still shows the amount the cap counted, so the screen and
 * the cap never disagree.
 *
 * The cap bounds, the spend sources and the outcomes of the cap door are also
 * literals in `supabase/migrations/*_autonomous_sourcing_activity.sql`.
 * `scripts/database/autonomous-sourcing-activity-catalogue.test.ts` fails when a
 * literal differs from the values here.
 */

export type AutonomousSourcingCostPart = Readonly<{
  chargedMicroUsd: number;
  knownMicroUsd: number;
  unknownCount: number;
}>;

export const emptyAutonomousSourcingCostPart: AutonomousSourcingCostPart =
  Object.freeze({ chargedMicroUsd: 0, knownMicroUsd: 0, unknownCount: 0 });

/** The sources of a month's spend, in the order the screen lists them. */
export const autonomousSourcingSpendSources = [
  "cycles",
  "target_list_builds",
  "company_checks",
  "learning_runs",
] as const;
export type AutonomousSourcingSpendSource =
  (typeof autonomousSourcingSpendSources)[number];

/** What a row of spend outside cycles is. */
export const autonomousSourcingOutsideCycleSpendKinds = [
  "target_list_build",
  "company_check",
  "learning_run",
] as const;
export type AutonomousSourcingOutsideCycleSpendKind =
  (typeof autonomousSourcingOutsideCycleSpendKinds)[number];

/** What the cap door answers. */
export const autonomousSourcingMonthlyCapOutcomes = [
  "saved",
  "paused",
  "unpaused",
  "unchanged",
  "replayed",
  "not_switched_on",
  "state_conflict",
  "idempotency_conflict",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
] as const;
export type AutonomousSourcingMonthlyCapOutcome =
  (typeof autonomousSourcingMonthlyCapOutcomes)[number];

const microUsdPerUsd = 1_000_000;

/** A Role's own cap, in whole US dollars. A Role with no cap of its own uses the policy's. */
export const autonomousSourcingMonthlyCapBoundsUsd = Object.freeze({
  max: 10_000,
  min: 1,
});

export function usdToMicroUsd(usd: number): number {
  if (!Number.isSafeInteger(usd) || usd < 0) {
    throw new RangeError("A whole number of dollars is required.");
  }
  return usd * microUsdPerUsd;
}

export function addAutonomousSourcingCostParts(
  first: AutonomousSourcingCostPart,
  second: AutonomousSourcingCostPart,
): AutonomousSourcingCostPart {
  return Object.freeze({
    chargedMicroUsd: first.chargedMicroUsd + second.chargedMicroUsd,
    knownMicroUsd: first.knownMicroUsd + second.knownMicroUsd,
    unknownCount: first.unknownCount + second.unknownCount,
  });
}

/**
 * How a cost reads. `none` is nothing spent. `exact` has no unknown cost, so the
 * amount is the whole of it. `partly_unknown` shows the known amount and how many
 * costs are unknown. `unknown` has no known amount at all. Whenever a cost is
 * unknown, `countedMicroUsd` is the amount the cap counted for it.
 */
export type AutonomousSourcingCostDescription =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "exact"; amountMicroUsd: number }>
  | Readonly<{
      kind: "partly_unknown";
      knownMicroUsd: number;
      unknownCount: number;
      countedMicroUsd: number;
    }>
  | Readonly<{
      kind: "unknown";
      unknownCount: number;
      countedMicroUsd: number;
    }>;

export function describeAutonomousSourcingCost(
  part: AutonomousSourcingCostPart,
): AutonomousSourcingCostDescription {
  if (part.unknownCount === 0) {
    return part.chargedMicroUsd === 0
      ? Object.freeze({ kind: "none" })
      : Object.freeze({ amountMicroUsd: part.chargedMicroUsd, kind: "exact" });
  }
  if (part.knownMicroUsd > 0) {
    return Object.freeze({
      countedMicroUsd: part.chargedMicroUsd,
      kind: "partly_unknown",
      knownMicroUsd: part.knownMicroUsd,
      unknownCount: part.unknownCount,
    });
  }
  return Object.freeze({
    countedMicroUsd: part.chargedMicroUsd,
    kind: "unknown",
    unknownCount: part.unknownCount,
  });
}

/**
 * What one approved candidate cost a cycle: the cost the cap counted divided by the
 * approvals, to the nearest micro-dollar. There is no figure at no approvals.
 * `includesUnknown` says part of the cost is not known, so the figure is an estimate.
 */
export type AutonomousSourcingCostPerApproved =
  | Readonly<{ kind: "none" }>
  | Readonly<{
      kind: "per_approved";
      amountMicroUsd: number;
      includesUnknown: boolean;
    }>;

export function autonomousSourcingCostPerApproved(
  part: AutonomousSourcingCostPart,
  approved: number,
): AutonomousSourcingCostPerApproved {
  if (!Number.isSafeInteger(approved) || approved < 0) {
    throw new RangeError("Approvals are a count.");
  }
  if (approved === 0) return Object.freeze({ kind: "none" });
  return Object.freeze({
    amountMicroUsd: Math.round(part.chargedMicroUsd / approved),
    includesUnknown: part.unknownCount > 0,
    kind: "per_approved",
  });
}

export type AutonomousSourcingMonthlyCapInput =
  | Readonly<{ kind: "default" }>
  | Readonly<{ kind: "usd"; usd: number; microUsd: number }>
  | Readonly<{
      kind: "invalid";
      reason: "empty" | "not_whole" | "out_of_range";
    }>;

/**
 * Reads what a Member typed in the cap field: whole dollars, or `default` for the
 * policy's cap. Digits only, so no sign, no decimal point, no thousands separator
 * and no unit. A number outside the bounds is out of range, whatever its length.
 */
export function parseAutonomousSourcingMonthlyCapUsd(
  input: string,
): AutonomousSourcingMonthlyCapInput {
  const text = input.trim();
  if (text === "") return Object.freeze({ kind: "invalid", reason: "empty" });
  if (text === "default") return Object.freeze({ kind: "default" });
  if (!/^[0-9]{1,15}$/u.test(text)) {
    return Object.freeze({ kind: "invalid", reason: "not_whole" });
  }
  const usd = Number(text);
  if (
    usd < autonomousSourcingMonthlyCapBoundsUsd.min ||
    usd > autonomousSourcingMonthlyCapBoundsUsd.max
  ) {
    return Object.freeze({ kind: "invalid", reason: "out_of_range" });
  }
  return Object.freeze({ kind: "usd", microUsd: usdToMicroUsd(usd), usd });
}
