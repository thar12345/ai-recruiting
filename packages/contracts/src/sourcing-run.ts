import { z } from "zod";

/**
 * F6 (PRO-256). The normalized shape `packages/application/src/sourcing-run-normalizer.ts`
 * produces from one opaque Crustdata `/person/search` row, and
 * `private.persist_sourcing_run_chunk` accepts. Every field here is already
 * an allow-listed V1 projection value -- no contact data, no raw provider
 * envelope -- so this schema is also the boundary the DB layer's `rows jsonb`
 * argument is built from.
 */

/** Adding a code needs a migration replacing `sourcing_runs_failure_code_check`
 * and the matching allow-list in `private.fail_sourcing_run`, so this list and
 * the SQL move together or not at all. `workflow_retries_exhausted` is written
 * only by `dead_letter_sourcing_run` and request-time lazy recovery, never by
 * a direct `fail_sourcing_run` call. */
export const sourcingRunFailureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_invalid_request",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_invalid",
  "sourcing_search_outcome_unknown",
  "sourcing_run_spec_invalid",
  "workflow_retries_exhausted",
] as const;

export type SourcingRunFailureCode = (typeof sourcingRunFailureCodes)[number];

/** The codes `private.fail_sourcing_run` itself accepts -- every failure code
 * except the two settled by dedicated recovery/dead-letter doors. */
export const sourcingRunFailFunctionCodes = sourcingRunFailureCodes.filter(
  (code) => code !== "workflow_retries_exhausted",
);

export type SourcingRunFailFunctionCode =
  (typeof sourcingRunFailFunctionCodes)[number];

export const sourcingRunStatuses = [
  "queued",
  "running",
  "evaluating",
  "partially_completed",
  "completed",
  "failed",
  "cancelled",
] as const;

export type SourcingRunStatus = (typeof sourcingRunStatuses)[number];

/** The exact five sizes `request_sourcing_run` accepts. */
export const sourcingRunBatchSizes = [100, 200, 300, 400, 500] as const;

export type SourcingRunBatchSize = (typeof sourcingRunBatchSizes)[number];

export const sourcingRunBatchSizeSchema = z.union(
  sourcingRunBatchSizes.map((size) => z.literal(size)),
);

/** `linkedin.com/in/<slug>` canonicalized with the `https://www.` scheme this
 * feature stores, mirroring `normalizeSuppressionLinkedInUrl`'s own slug
 * character set (`packages/domain/src/company-suppression.ts`). */
export const sourcingRunLinkedInUrlPattern =
  /^https:\/\/www\.linkedin\.com\/in\/[\p{L}\p{N}_-]{1,200}$/u;

const sha256HexPattern = /^[0-9a-f]{64}$/u;

/**
 * A provider row already accepted by the normalizer: bounded, allow-listed,
 * and carrying at least one identity. `profileJson` is the snapshot's stored
 * evidence -- the V1 allow-list projection, never the raw provider envelope --
 * and `contentChecksum` is its sha256 over that canonical JSON.
 */
export const sourcingRunNormalizedRowSchema = z
  .object({
    contentChecksum: z.string().regex(sha256HexPattern),
    currentCompanyName: z.string().trim().min(1).max(300).nullable(),
    currentTitle: z.string().trim().min(1).max(300).nullable(),
    firstName: z.string().trim().min(1).max(150).nullable(),
    fullName: z.string().trim().min(1).max(300),
    headline: z.string().trim().min(1).max(500).nullable(),
    lastName: z.string().trim().min(1).max(150).nullable(),
    linkedinUrl: z.string().regex(sourcingRunLinkedInUrlPattern).nullable(),
    photoUrl: z.url().max(2048).nullable(),
    profileJson: z.record(z.string(), z.unknown()),
    providerPersonId: z.string().trim().min(1).max(200).nullable(),
    providerRank: z.number().int().positive(),
  })
  .strict()
  .refine((row) => row.providerPersonId !== null || row.linkedinUrl !== null, {
    message: "A normalized sourcing run row needs at least one identity.",
  });

export type SourcingRunNormalizedRow = z.infer<
  typeof sourcingRunNormalizedRowSchema
>;

/** Why a raw provider row never became a normalized one. Purely
 * observational -- the run's own counts, not a stored per-row reason. */
export const sourcingRunRowQuarantineReasons = [
  "invalid_row_shape",
  "missing_identity",
  "invalid_identity",
  "invalid_profile",
  "duplicate_identity",
] as const;

export type SourcingRunRowQuarantineReason =
  (typeof sourcingRunRowQuarantineReasons)[number];

/** A run result row's eligibility, as `persist_sourcing_run_chunk` records it. */
export const sourcingRunResultEligibilities = [
  "eligible",
  "suppressed",
  "recent_contact",
  "duplicate",
  "error",
] as const;

export type SourcingRunResultEligibility =
  (typeof sourcingRunResultEligibilities)[number];
