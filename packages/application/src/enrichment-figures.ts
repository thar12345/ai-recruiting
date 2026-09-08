import {
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";

export type EnrichmentProductFigureScope =
  | Readonly<{ kind: "campaign"; campaignId: string }>
  | Readonly<{ kind: "batch"; campaignId: string; batchId: string }>;

/** Complete scoped SQL aggregates, never counts from the currently displayed page. */
export type EnrichmentProductFigureOperands = Readonly<{
  schemaVersion: 1;
  scope: EnrichmentProductFigureScope;
  publishedCount: number;
  excludedCount: number;
  /** Eligible/enrolled/completed with still-valid selected or recorded historical contact; includes reuse. */
  verifiedCount: number;
  /** Missing historical contact association makes the full rate unavailable, not a zero-valued hit. */
  missingHistoryCount: number;
}>;

export type EnrichmentProductFigure =
  | Readonly<{ outcome: "unavailable" }>
  | Readonly<{
      outcome: "available";
      operands: EnrichmentProductFigureOperands;
      denominator: number;
      rate:
        | Readonly<{ outcome: "available"; percentage: number }>
        | Readonly<{
            outcome: "unavailable";
            reason: "empty_denominator" | "missing_history";
          }>;
    }>;

function parseProductScope(
  input: unknown,
): EnrichmentProductFigureScope | null {
  if (
    enrichmentRecord(input, ["kind", "campaignId"]) &&
    input.kind === "campaign" &&
    enrichmentUuid(input.campaignId)
  )
    return Object.freeze({ kind: "campaign", campaignId: input.campaignId });
  if (
    enrichmentRecord(input, ["kind", "campaignId", "batchId"]) &&
    input.kind === "batch" &&
    enrichmentUuid(input.campaignId) &&
    enrichmentUuid(input.batchId)
  )
    return Object.freeze({
      kind: "batch",
      campaignId: input.campaignId,
      batchId: input.batchId,
    });
  return null;
}

export function parseEnrichmentProductFigureOperands(
  input: unknown,
): EnrichmentProductFigureOperands | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "scope",
      "publishedCount",
      "excludedCount",
      "verifiedCount",
      "missingHistoryCount",
    ]) ||
    input.schemaVersion !== 1 ||
    !enrichmentNatural(input.publishedCount) ||
    !enrichmentNatural(input.excludedCount) ||
    !enrichmentNatural(input.verifiedCount) ||
    !enrichmentNatural(input.missingHistoryCount) ||
    input.excludedCount > input.publishedCount
  )
    return null;
  const scope = parseProductScope(input.scope);
  const denominator = input.publishedCount - input.excludedCount;
  if (
    scope === null ||
    input.verifiedCount > denominator ||
    input.missingHistoryCount > denominator - input.verifiedCount
  )
    return null;
  return Object.freeze({
    schemaVersion: 1,
    scope,
    publishedCount: input.publishedCount,
    excludedCount: input.excludedCount,
    verifiedCount: input.verifiedCount,
    missingHistoryCount: input.missingHistoryCount,
  });
}

export function projectEnrichmentProductFigure(
  input: unknown,
): EnrichmentProductFigure {
  const operands = parseEnrichmentProductFigureOperands(input);
  if (operands === null) return { outcome: "unavailable" };
  const denominator = operands.publishedCount - operands.excludedCount;
  return {
    outcome: "available",
    operands,
    denominator,
    rate:
      operands.missingHistoryCount > 0
        ? { outcome: "unavailable", reason: "missing_history" }
        : denominator === 0
          ? { outcome: "unavailable", reason: "empty_denominator" }
          : {
              outcome: "available",
              percentage: (operands.verifiedCount / denominator) * 100,
            },
  };
}

export type EnrichmentVendorCounts = Readonly<{
  attemptCount: number;
  /** Succeeded, non-error Crust attempts with identity matched|none, including true misses. */
  qualifyingAttemptCount: number;
  /** Immutable verified_personal outcomes; a later bounce never changes this count. */
  verifiedPersonalAttemptCount: number;
  /** These four categories and qualifyingAttemptCount partition all Crust attempts. */
  errorCount: number;
  ambiguousCount: number;
  uncertainCount: number;
  inProgressCount: number;
  /** No-call observations have no attempt and are outside that partition. */
  reuseCount: number;
  noCallFailureCount: number;
}>;

/**
 * SQL selects the first/latest min(100, qualifyingAttemptCount) by (completed_at,id)
 * and evaluates the current contact facts in the same read snapshot. Bounces
 * change these numerators only, never cohort membership, lock time or denominator.
 * This DTO has no historical row array and authorizes no vendor action.
 */
export type EnrichmentVendorFigureOperands = Readonly<{
  schemaVersion: 1;
  counts: EnrichmentVendorCounts;
  first100: Readonly<{ verifiedCount: number; lockedAt: string | null }>;
  latest100: Readonly<{ verifiedCount: number }>;
  credits: Readonly<{
    /** Sum over all Crust attempts, including recorded failures/ambiguity; never inferred pricing. */
    knownCredits: number;
    missingCreditCount: number;
  }>;
}>;

export type EnrichmentVendorRate =
  | Readonly<{ outcome: "not_yet"; progress: number; target: 100 }>
  | Readonly<{
      outcome: "available";
      numerator: number;
      denominator: 100;
      percentage: number;
    }>;

export type EnrichmentCreditsPerVerifiedEmail = Readonly<{
  knownCredits: number;
  missingCreditCount: number;
  verifiedPersonalAttemptCount: number;
  complete: boolean;
  /** The known fraction only when incomplete; null is never displayed as zero. */
  ratio: number | null;
}>;

export type EnrichmentVendorFigures =
  | Readonly<{ outcome: "unavailable" }>
  | Readonly<{ outcome: "empty"; counts: EnrichmentVendorCounts }>
  | Readonly<{
      outcome: "available";
      counts: EnrichmentVendorCounts;
      first100: EnrichmentVendorRate;
      latest100: EnrichmentVendorRate;
      first100LockedAt: string | null;
      creditsPerVerifiedEmail: EnrichmentCreditsPerVerifiedEmail;
    }>;

function parseVendorCounts(input: unknown): EnrichmentVendorCounts | null {
  if (
    !enrichmentRecord(input, [
      "attemptCount",
      "qualifyingAttemptCount",
      "verifiedPersonalAttemptCount",
      "errorCount",
      "ambiguousCount",
      "uncertainCount",
      "inProgressCount",
      "reuseCount",
      "noCallFailureCount",
    ]) ||
    !enrichmentNatural(input.attemptCount) ||
    !enrichmentNatural(input.qualifyingAttemptCount) ||
    !enrichmentNatural(input.verifiedPersonalAttemptCount) ||
    !enrichmentNatural(input.errorCount) ||
    !enrichmentNatural(input.ambiguousCount) ||
    !enrichmentNatural(input.uncertainCount) ||
    !enrichmentNatural(input.inProgressCount) ||
    !enrichmentNatural(input.reuseCount) ||
    !enrichmentNatural(input.noCallFailureCount)
  )
    return null;
  const partition =
    input.qualifyingAttemptCount +
    input.errorCount +
    input.ambiguousCount +
    input.uncertainCount +
    input.inProgressCount;
  if (
    !Number.isSafeInteger(partition) ||
    partition !== input.attemptCount ||
    input.verifiedPersonalAttemptCount > input.qualifyingAttemptCount
  )
    return null;
  return Object.freeze({
    attemptCount: input.attemptCount,
    qualifyingAttemptCount: input.qualifyingAttemptCount,
    verifiedPersonalAttemptCount: input.verifiedPersonalAttemptCount,
    errorCount: input.errorCount,
    ambiguousCount: input.ambiguousCount,
    uncertainCount: input.uncertainCount,
    inProgressCount: input.inProgressCount,
    reuseCount: input.reuseCount,
    noCallFailureCount: input.noCallFailureCount,
  });
}

export function parseEnrichmentVendorFigureOperands(
  input: unknown,
): EnrichmentVendorFigureOperands | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "counts",
      "first100",
      "latest100",
      "credits",
    ]) ||
    input.schemaVersion !== 1 ||
    !enrichmentRecord(input.first100, ["verifiedCount", "lockedAt"]) ||
    !enrichmentRecord(input.latest100, ["verifiedCount"]) ||
    !enrichmentRecord(input.credits, ["knownCredits", "missingCreditCount"]) ||
    !enrichmentNatural(input.first100.verifiedCount) ||
    !enrichmentNatural(input.latest100.verifiedCount) ||
    !enrichmentNatural(input.credits.missingCreditCount) ||
    typeof input.credits.knownCredits !== "number" ||
    !Number.isFinite(input.credits.knownCredits) ||
    input.credits.knownCredits < 0 ||
    input.credits.knownCredits > Number.MAX_SAFE_INTEGER
  )
    return null;
  const counts = parseVendorCounts(input.counts);
  if (counts === null) return null;
  const cohortSize = Math.min(counts.qualifyingAttemptCount, 100);
  const overlap = Math.max(0, 2 * cohortSize - counts.qualifyingAttemptCount);
  const lockedAt = input.first100.lockedAt;
  if (!(lockedAt === null || enrichmentTimestamp(lockedAt))) return null;
  if (
    (counts.qualifyingAttemptCount < 100
      ? lockedAt !== null
      : lockedAt === null) ||
    input.first100.verifiedCount > cohortSize ||
    input.latest100.verifiedCount > cohortSize ||
    input.first100.verifiedCount > counts.verifiedPersonalAttemptCount ||
    input.latest100.verifiedCount > counts.verifiedPersonalAttemptCount ||
    input.first100.verifiedCount + input.latest100.verifiedCount - overlap >
      counts.verifiedPersonalAttemptCount ||
    Math.abs(input.first100.verifiedCount - input.latest100.verifiedCount) >
      Math.min(100, Math.max(0, counts.qualifyingAttemptCount - 100)) ||
    input.credits.missingCreditCount > counts.attemptCount ||
    (input.credits.missingCreditCount === counts.attemptCount &&
      input.credits.knownCredits !== 0)
  )
    return null;
  return Object.freeze({
    schemaVersion: 1,
    counts,
    first100: Object.freeze({
      verifiedCount: input.first100.verifiedCount,
      lockedAt,
    }),
    latest100: Object.freeze({ verifiedCount: input.latest100.verifiedCount }),
    credits: Object.freeze({
      knownCredits: input.credits.knownCredits,
      missingCreditCount: input.credits.missingCreditCount,
    }),
  });
}

function vendorRate(
  qualifying: number,
  numerator: number,
): EnrichmentVendorRate {
  return qualifying < 100
    ? { outcome: "not_yet", progress: qualifying, target: 100 }
    : {
        outcome: "available",
        numerator,
        denominator: 100,
        percentage: numerator,
      };
}

export function projectEnrichmentVendorFigures(
  input: unknown,
): EnrichmentVendorFigures {
  const operands = parseEnrichmentVendorFigureOperands(input);
  if (operands === null) return { outcome: "unavailable" };
  const { counts, credits } = operands;
  if (counts.attemptCount === 0) return { outcome: "empty", counts };
  return {
    outcome: "available",
    counts,
    first100: vendorRate(
      counts.qualifyingAttemptCount,
      operands.first100.verifiedCount,
    ),
    latest100: vendorRate(
      counts.qualifyingAttemptCount,
      operands.latest100.verifiedCount,
    ),
    first100LockedAt: operands.first100.lockedAt,
    creditsPerVerifiedEmail: {
      knownCredits: credits.knownCredits,
      missingCreditCount: credits.missingCreditCount,
      verifiedPersonalAttemptCount: counts.verifiedPersonalAttemptCount,
      complete: credits.missingCreditCount === 0,
      ratio:
        counts.verifiedPersonalAttemptCount === 0
          ? null
          : credits.knownCredits / counts.verifiedPersonalAttemptCount,
    },
  };
}
