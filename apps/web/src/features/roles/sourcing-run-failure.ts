import type { SourcingRunFailureCode } from "@provena/contracts";

/**
 * The message under `Product.Role.sourcing` that explains each failure code of
 * a sourcing run. The Sourcing tab and the chat's job card both draw a failed
 * run from this one map, so a code reads the same wherever it is shown.
 */
const failureMessageKeys = {
  configuration_unavailable:
    "components.runStatus.failures.configurationUnavailable",
  provider_authentication_failed:
    "components.runStatus.failures.providerAuthenticationFailed",
  provider_credits_exhausted:
    "components.runStatus.failures.providerCreditsExhausted",
  provider_invalid_request:
    "components.runStatus.failures.providerInvalidRequest",
  provider_not_entitled: "components.runStatus.failures.providerNotEntitled",
  provider_rate_limited: "components.runStatus.failures.providerRateLimited",
  provider_response_invalid:
    "components.runStatus.failures.providerResponseInvalid",
  provider_timeout: "components.runStatus.failures.providerTimeout",
  provider_unavailable: "components.runStatus.failures.providerUnavailable",
  requester_inactive: "components.runStatus.failures.requesterInactive",
  role_inactive: "components.runStatus.failures.roleInactive",
  sourcing_run_spec_invalid:
    "components.runStatus.failures.sourcingRunSpecInvalid",
  sourcing_scoring_incomplete:
    "components.runStatus.failures.sourcingScoringIncomplete",
  sourcing_search_outcome_unknown:
    "components.runStatus.failures.sourcingSearchOutcomeUnknown",
  workflow_retries_exhausted:
    "components.runStatus.failures.workflowRetriesExhausted",
} as const satisfies Record<SourcingRunFailureCode, string>;

const unknownFailureMessageKey =
  "components.runStatus.failures.unknown" as const;

export type SourcingRunFailureMessageKey =
  | (typeof failureMessageKeys)[SourcingRunFailureCode]
  | typeof unknownFailureMessageKey;

/** A code this build does not know, or none, reads as an unknown failure. */
export function sourcingRunFailureMessageKey(
  code: string | null,
): SourcingRunFailureMessageKey {
  return code !== null && Object.hasOwn(failureMessageKeys, code)
    ? failureMessageKeys[code as SourcingRunFailureCode]
    : unknownFailureMessageKey;
}
