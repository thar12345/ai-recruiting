import type {
  CrustCapabilityDiscoveryContext,
  CrustCapabilityDiscoveryOutcome,
  CrustCapabilityDiscoveryPort,
} from "@provena/application";

export type A5CrustProbeRequest = Readonly<{
  phase:
    | "preview"
    | "free_discovery"
    | "search_canary_plan"
    | "profile_canary_plan"
    | "strategy_filters_v3_canary_plan";
}>;

export type A5CrustProbeDependencies = Readonly<{
  createDiscovery: (apiKey: string) => CrustCapabilityDiscoveryPort;
  loadConfig: () =>
    Readonly<{ apiKey?: string }> | Promise<Readonly<{ apiKey?: string }>>;
  now: () => number;
}>;

export const a5SearchCanaryPlanV1 = Object.freeze({
  endpoint: "/person/search",
  apiVersion: "2025-11-01",
  maximumRequests: 1,
  maximumReturnedProfiles: 5,
  estimatedMaximumMilliCredits: 150,
  automaticPagination: false,
  automaticReplacement: false,
  authorizationRequiredBeforeExecution: true,
} as const);

export const a5ProfileCanaryPlanV1 = Object.freeze({
  endpoint: "/person/enrich",
  maximumInputUrls: 1,
  maximumRequests: 0,
  blocker: "provider_total_match_and_cost_bound_unproved",
  authorizationRequiredBeforeExecution: true,
} as const);

function freezeDeep<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

const crustHeadersWithoutCredential = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "x-api-version": "2025-11-01",
};

function autocompleteRequest(id: string, field: string, query: string) {
  return {
    id,
    billing: "documented_free",
    method: "POST",
    url: "https://api.crustdata.com/person/search/autocomplete",
    headers: crustHeadersWithoutCredential,
    body: { field, query, limit: 10 },
    checks: [
      "compare every suggestion exactly with the reviewed Filters V3 vocabulary",
      "record a suggestion outside the vocabulary; never add it automatically",
    ],
  };
}

function explainRequest(
  id: string,
  filters: Readonly<{ field: string; type: string; value: unknown }>,
  checks: readonly string[],
) {
  return {
    id,
    billing: "explain_unverified_stop_on_reported_credits",
    method: "POST",
    url: "https://api.crustdata.com/person/search",
    headers: crustHeadersWithoutCredential,
    body: {
      explain: true,
      fields: ["crustdata_person_id"],
      filters,
      limit: 1,
    },
    checks,
  };
}

/**
 * Filters V3 paths, operators and vocabulary the provider has not yet
 * confirmed. The plan is printed without a credential; every live request
 * needs its own approval, and a reported charge on any request stops the run.
 */
export const a5StrategyFiltersV3CanaryPlanV1 = freezeDeep({
  apiVersion: "2025-11-01",
  authorizationRequiredBeforeExecution: true,
  automaticPagination: false,
  automaticReplacement: false,
  credentialIncludedInPlan: false,
  maximumRequests: 6,
  maximumReturnedProfiles: 2,
  estimatedMaximumMilliCredits: 60,
  stopOnReportedCredits: true,
  requests: [
    autocompleteRequest(
      "seniority_vocabulary_senior",
      "experience.employment_details.current.seniority_level",
      "Senior",
    ),
    autocompleteRequest(
      "seniority_vocabulary_manager",
      "experience.employment_details.current.seniority_level",
      "Manager",
    ),
    autocompleteRequest(
      "function_vocabulary_engineering",
      "experience.employment_details.current.function_category",
      "Engineering",
    ),
    autocompleteRequest(
      "function_vocabulary_support",
      "experience.employment_details.current.function_category",
      "Support",
    ),
    explainRequest(
      "profile_updated_at_value_format",
      { field: "metadata.updated_at", type: "=>", value: "2026-03-11" },
      [
        "the ISO calendar-date value is accepted without a validation error",
        "explain shows an on-or-after date comparison on metadata.updated_at",
        "reported credits are zero; otherwise stop before the next request",
      ],
    ),
    explainRequest(
      "no_current_employment_is_null",
      {
        field: "experience.employment_details.current.title",
        type: "is_null",
        value: null,
      },
      [
        "is_null with a null value is accepted without a validation error",
        "explain shows a missing current title, not an empty-string match",
        "reported credits are zero; otherwise stop before the next request",
      ],
    ),
  ],
} as const);

export function parseA5CrustProbeArguments(
  args: readonly string[],
): A5CrustProbeRequest | null {
  if (args.length === 0 || (args.length === 1 && args[0] === "--dry-run"))
    return { phase: "preview" };
  if (args.length !== 1) return null;
  switch (args[0]) {
    case "--free-discovery":
      return { phase: "free_discovery" };
    case "--search-canary-plan":
      return { phase: "search_canary_plan" };
    case "--profile-canary-plan":
      return { phase: "profile_canary_plan" };
    case "--strategy-filters-v3-canary-plan":
      return { phase: "strategy_filters_v3_canary_plan" };
    default:
      return null;
  }
}

function safeDiscovery(outcome: CrustCapabilityDiscoveryOutcome) {
  const inventory =
    outcome.outcome === "available"
      ? outcome.value.inventory
      : outcome.observedInventory;
  const credits =
    outcome.outcome === "available"
      ? outcome.value.creditsRemaining
      : outcome.creditsRemaining;
  return {
    outcome: outcome.outcome,
    errorCode: outcome.outcome === "failed" ? outcome.errorCode : null,
    apiVersion: "2025-11-01",
    tokenLimitRpm: inventory?.tokenLimitRpm ?? null,
    endpoints:
      inventory === null
        ? null
        : Object.fromEntries(
            Object.entries(inventory.endpoints).map(([name, value]) => [
              name,
              {
                capability: value.capability,
                access: value.access,
                effectiveRateLimitRpm: value.effectiveRateLimitRpm,
                fields: value.fields.map((field) => ({
                  field: field.field,
                  availability: field.availability,
                })),
              },
            ]),
          ),
    balance: credits === null ? "unknown" : "known",
    // A grant is account evidence, not proof that this is the MCP account.
    planningMcpAccountAssociation: "unproved",
    receipts: outcome.receipts.map((receipt) => ({
      endpoint: receipt.endpoint,
      httpStatus: receipt.httpStatus,
      creditsUsed: receipt.metadata.creditsUsed,
      requestIdPresent: receipt.metadata.requestId === null ? null : true,
      retryAfterMs: receipt.metadata.retryAfterMs,
      rateRemaining: receipt.metadata.rateRemaining,
    })),
  };
}

/** Import-inert A5 probe orchestration. No paid endpoint is reachable. */
export async function runA5CrustProbe(
  request: A5CrustProbeRequest,
  dependencies: A5CrustProbeDependencies,
) {
  const observedAt = new Date(dependencies.now()).toISOString();
  const report = (code: string, details: unknown = null) => ({
    schemaVersion: 1,
    observedAt,
    code,
    details,
    credentialRead: request.phase === "free_discovery",
    paidRequestCount: 0,
  });
  if (request.phase === "preview")
    return { exitCode: 0, report: report("preview_no_requests") };
  if (request.phase === "search_canary_plan")
    return {
      exitCode: 0,
      report: report(
        "search_canary_requires_authorization",
        a5SearchCanaryPlanV1,
      ),
    };
  if (request.phase === "profile_canary_plan")
    return {
      exitCode: 2,
      report: report("profile_canary_blocked", a5ProfileCanaryPlanV1),
    };
  if (request.phase === "strategy_filters_v3_canary_plan")
    return {
      exitCode: 0,
      report: report(
        "strategy_filters_v3_canary_requires_authorization",
        a5StrategyFiltersV3CanaryPlanV1,
      ),
    };

  let apiKey: string | undefined;
  try {
    apiKey = (await dependencies.loadConfig()).apiKey;
  } catch {
    return { exitCode: 2, report: report("configuration_invalid") };
  }
  if (!apiKey?.trim())
    return { exitCode: 2, report: report("provider_not_configured") };
  const context: CrustCapabilityDiscoveryContext = {
    correlationId: "manual-a5-crust-capability-probe",
    deadline: new Date(dependencies.now() + 30_000),
    tokenLimitRpm: null,
  };
  const observed = await dependencies.createDiscovery(apiKey).discover(context);
  const safe = safeDiscovery(observed);
  return {
    exitCode: observed.outcome === "available" ? 0 : 2,
    report: report(
      observed.outcome === "available"
        ? "free_capability_discovery_complete"
        : observed.errorCode,
      {
        discovery: safe,
      },
    ),
  };
}
