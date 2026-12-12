/**
 * The talent intelligence spend ledger's arithmetic. Money is in millionths of a US dollar and a
 * day is a UTC calendar day. `private.reserve_talent_intelligence_spend` applies the same rules in
 * the database, under a lock on the day.
 */

/** What a paid call may be reserved for. Later tickets widen the list, in the database as well. */
export const talentIntelligenceSpendPurposes = [
  "company_enrichment",
  "role_study",
  "profile_refresh",
  "company_lookup",
] as const;
export type TalentIntelligenceSpendPurpose =
  (typeof talentIntelligenceSpendPurposes)[number];

export function isTalentIntelligenceSpendPurpose(
  value: unknown,
): value is TalentIntelligenceSpendPurpose {
  return (
    typeof value === "string" &&
    (talentIntelligenceSpendPurposes as readonly string[]).includes(value)
  );
}

/** The UTC day an instant belongs to, as `YYYY-MM-DD`. */
export function talentIntelligenceSpendDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export type TalentIntelligenceSpendFigures = Readonly<{
  capMicroUsd: number;
  spentMicroUsd: number;
  heldMicroUsd: number;
}>;

/**
 * What is left of a day's cap. A late settlement can take spend over the cap, because it records
 * money already spent, so the result never goes below zero.
 */
export function talentIntelligenceSpendRemaining(
  figures: TalentIntelligenceSpendFigures,
): number {
  return Math.max(
    0,
    figures.capMicroUsd - figures.spentMicroUsd - figures.heldMicroUsd,
  );
}

export type TalentIntelligenceReservationDecision = Readonly<{
  outcome: "admitted" | "cap_reached";
  /** What is left of the cap after the decision: after the hold when admitted, unchanged when refused. */
  remainingMicroUsd: number;
}>;

/** Reaching the cap exactly is admitted. One micro-dollar over is refused. */
export function decideTalentIntelligenceReservation(
  figures: TalentIntelligenceSpendFigures &
    Readonly<{ amountMicroUsd: number }>,
): TalentIntelligenceReservationDecision {
  const remaining = talentIntelligenceSpendRemaining(figures);
  if (
    figures.spentMicroUsd + figures.heldMicroUsd + figures.amountMicroUsd <=
    figures.capMicroUsd
  ) {
    return Object.freeze({
      outcome: "admitted",
      remainingMicroUsd: remaining - figures.amountMicroUsd,
    });
  }
  return Object.freeze({
    outcome: "cap_reached",
    remainingMicroUsd: remaining,
  });
}

/** When an unsettled reservation may be released: its admission time plus the policy's timeout. */
export function talentIntelligenceReleaseAfter(
  reservedAt: Date,
  timeoutMinutes: number,
): Date {
  return new Date(reservedAt.getTime() + timeoutMinutes * 60_000);
}

/** A reservation is stale at its `releaseAfter` instant, not after it. */
export function isTalentIntelligenceReservationStale(
  releaseAfter: Date,
  now: Date,
): boolean {
  return releaseAfter.getTime() <= now.getTime();
}
