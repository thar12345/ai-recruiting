export const compensationBases = ["base", "total"] as const;
export type CompensationBasis = (typeof compensationBases)[number];
export const compensationConfidenceLevels = [1, 2, 3, 4, 5] as const;
export type CompensationConfidence =
  (typeof compensationConfidenceLevels)[number];

/** Annual amounts in one ISO currency. Unknown components have no interval. */
export type CompensationRange = Readonly<{ min: number; max: number }>;
export type CompensationEstimate = Readonly<{
  basis: CompensationBasis;
  currency: string;
  range: CompensationRange;
  confidence: CompensationConfidence;
}>;
export type CompensationBudget = Readonly<{
  basis: CompensationBasis;
  currency: string;
  min: number | null;
  max: number | null;
}>;

export const compensationComparisonStatuses = [
  "unknown",
  "below_band",
  "within_band",
  "overlaps_band",
  "above_budget",
] as const;
export type CompensationComparisonStatus =
  (typeof compensationComparisonStatuses)[number];
export type CompensationComparison = Readonly<{
  status: CompensationComparisonStatus;
  hideByDefault: boolean;
}>;

export const compensationFilteringMinimumConfidence = 4;

/** Compare validated annual amounts in the same currency and pay basis. */
export function compareCompensation(
  estimate: CompensationEstimate | null,
  budget: CompensationBudget | null,
): CompensationComparison {
  if (
    estimate === null ||
    budget === null ||
    estimate.currency !== budget.currency ||
    estimate.basis !== budget.basis ||
    (budget.min === null && budget.max === null)
  ) {
    return { status: "unknown", hideByDefault: false };
  }
  if (budget.max !== null && estimate.range.min > budget.max) {
    return {
      status: "above_budget",
      hideByDefault:
        estimate.confidence >= compensationFilteringMinimumConfidence,
    };
  }
  if (budget.min !== null && estimate.range.max < budget.min) {
    return { status: "below_band", hideByDefault: false };
  }
  if (
    (budget.min === null || estimate.range.min >= budget.min) &&
    (budget.max === null || estimate.range.max <= budget.max)
  ) {
    return { status: "within_band", hideByDefault: false };
  }
  return { status: "overlaps_band", hideByDefault: false };
}

/** Missing a cap or an estimate for one basis cannot imply a breach of it. */
export function compensationExceedsAnyBudget(
  comparisons: readonly CompensationComparison[],
): boolean {
  return comparisons.some((comparison) => comparison.hideByDefault);
}

export type CompensationEvidence = Readonly<{
  currentRoleKnown: boolean;
  locationKnown: boolean;
  scopeDescribed: boolean;
  historyKnown: boolean;
  componentsSupported: boolean;
}>;

/** Profile-only inference has an evidence ceiling of four, even if asked for five. */
export function boundCompensationConfidence(
  suggested: CompensationConfidence,
  evidence: CompensationEvidence,
): CompensationConfidence | null {
  if (!evidence.currentRoleKnown) return null;
  if (!evidence.locationKnown) return 1;
  if (!evidence.scopeDescribed || !evidence.historyKnown) {
    return suggested > 2 ? 2 : suggested;
  }
  if (!evidence.componentsSupported) return suggested > 3 ? 3 : suggested;
  return suggested > 4 ? 4 : suggested;
}
