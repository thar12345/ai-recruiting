/**
 * PRO-462. The closed vocabulary of a LinkedIn profile import. The database
 * writes these values to `app.import_rows`; the worker, the web read model and
 * the Sourcing tab's copy all branch on them, so a value outside a list below
 * is refused where it is read rather than shown.
 */

/** What became of one URL. `pending` and `processing` are in flight; the rest
 * are final. `imported` means a profile was fetched, evaluated and persisted
 * (it may still be waiting for the judge); `already_in_role` means the person
 * already held a Candidacy on the Role and was left exactly as they were;
 * `suppressed` means a Company suppression stopped the URL before any fetch. */
export const linkedInImportRowOutcomes = [
  "pending",
  "processing",
  "imported",
  "already_in_role",
  "suppressed",
  "failed",
] as const;

export type LinkedInImportRowOutcome =
  (typeof linkedInImportRowOutcomes)[number];

/** Why a URL failed or was stopped. `suppressed` is the stop code of a
 * suppressed row; the `profile_*` codes name what the provider's answer was;
 * the rest are the provider, configuration and worker codes a search shares. */
export const linkedInImportRowErrorCodes = [
  "suppressed",
  "profile_not_found",
  "profile_redacted",
  "profile_identity_ambiguous",
  "profile_invalid",
  "profile_mismatch",
  "profile_identity_conflict",
  "profile_not_reviewable",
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
  "role_inactive",
] as const;

export type LinkedInImportRowErrorCode =
  (typeof linkedInImportRowErrorCodes)[number];

/** The codes a worker may settle a failed row with: every stored code except
 * `suppressed`, which only the claim door writes. */
export type LinkedInImportRowFailureCode = Exclude<
  LinkedInImportRowErrorCode,
  "suppressed"
>;

/** The outcomes of `private.request_linkedin_import`, the web door. */
export const linkedInImportRequestOutcomes = [
  "created",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "role_locked",
  "role_inactive",
  "thread_not_found",
  "thread_archived",
  "role_brain_not_approved",
  "not_approved",
  "conflict",
  "checklist_required",
  "import_active",
  "idempotency_conflict",
] as const;

export type LinkedInImportRequestOutcome =
  (typeof linkedInImportRequestOutcomes)[number];

/** The most URLs one import carries; the database door refuses more. */
export const linkedInImportMaximumRows = 50 as const;
