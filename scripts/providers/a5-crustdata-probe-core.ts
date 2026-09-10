import type {
  CrustCapabilityDiscoveryContext,
  CrustCapabilityDiscoveryOutcome,
  CrustCapabilityDiscoveryPort,
} from "@provena/application";

export type A5CrustProbeRequest = Readonly<{
  phase:
    "preview" | "free_discovery" | "search_canary_plan" | "profile_canary_plan";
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
