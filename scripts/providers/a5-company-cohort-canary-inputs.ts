import type { A5CompanyCohortCanaryInputs } from "./a5-company-cohort-canary-core.ts";

/**
 * Paid cohort cases are built from the production compiler once it exists;
 * until then they refuse before any credential is read.
 */
export async function a5CompanyCohortCanaryInputs(): Promise<A5CompanyCohortCanaryInputs> {
  throw new Error("Company cohort compiler unavailable.");
}
