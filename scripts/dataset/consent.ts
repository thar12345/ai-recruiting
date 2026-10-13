import type { TrainingDatasetSourceRow } from "./selection.js";

/**
 * Consent rule `company_training_use_allowed_at:v1` (PRO-353 design §7 with
 * legal decision Q1). A decision enters a release only when its Company's
 * data-use policy allowed training at the decision instant and still allows it
 * at the snapshot, so a Company denied since is absent from every later
 * release. Outcome rows are checked again at their own instant; calibration
 * samples at their draw and at the snapshot, labels at their own instant.
 * The booleans come from `private.company_training_use_allowed_at`, evaluated
 * by the selection query; this module only combines them.
 */
export const trainingDatasetConsentPolicyRule =
  "company_training_use_allowed_at:v1" as const;

export interface TrainingDatasetConsentDecision {
  readonly admittedDecisionIds: readonly string[];
  /** Companies with a decision allowed when made but not at the snapshot. */
  readonly companiesDeniedAtSnapshot: number;
  readonly decisionsExcludedByConsent: number;
  /** Companies with a selected decision and none admitted. */
  readonly excludedCompanyCount: number;
  readonly includedCompanyIds: readonly string[];
}

function text(row: TrainingDatasetSourceRow, column: string): string {
  const value = row[column];
  if (typeof value !== "string") {
    throw new Error("The training dataset consent input is malformed.");
  }
  return value;
}

function allowed(row: TrainingDatasetSourceRow, column: string): boolean {
  const value = row[column];
  if (typeof value !== "boolean") {
    throw new Error("The training dataset consent input is malformed.");
  }
  return value;
}

/** Admitted only when allowed at the decision and at the snapshot. */
export function decideTrainingDatasetConsent(
  decisions: readonly TrainingDatasetSourceRow[],
): TrainingDatasetConsentDecision {
  const admitted: string[] = [];
  const companies = new Set<string>();
  const included = new Set<string>();
  const deniedAtSnapshot = new Set<string>();
  for (const decision of decisions) {
    const company = text(decision, "selection_company_id");
    const atDecision = allowed(decision, "selection_consent_allowed");
    const atSnapshot = allowed(decision, "selection_consent_at_snapshot");
    companies.add(company);
    if (atDecision && !atSnapshot) deniedAtSnapshot.add(company);
    if (atDecision && atSnapshot) {
      admitted.push(text(decision, "id"));
      included.add(company);
    }
  }
  return Object.freeze({
    admittedDecisionIds: Object.freeze(admitted.sort()),
    companiesDeniedAtSnapshot: deniedAtSnapshot.size,
    decisionsExcludedByConsent: decisions.length - admitted.length,
    excludedCompanyCount: [...companies].filter((id) => !included.has(id))
      .length,
    includedCompanyIds: Object.freeze([...included].sort()),
  });
}

/** An outcome or label row: allowed at its own instant. */
export function trainingDatasetRowConsented(
  row: TrainingDatasetSourceRow,
): boolean {
  return allowed(row, "selection_consent_allowed");
}

/** A calibration sample: allowed at its draw and at the snapshot. */
export function trainingDatasetSampleConsented(
  sample: TrainingDatasetSourceRow,
): boolean {
  return (
    allowed(sample, "selection_consent_allowed") &&
    allowed(sample, "selection_consent_at_snapshot")
  );
}
