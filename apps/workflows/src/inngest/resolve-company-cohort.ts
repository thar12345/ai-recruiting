import {
  refuseCompanyCohortRoute,
  resolveCompanyCohort,
  type CompanyCohortPersonPoolStore,
  type CompanyCohortSearchPort,
  type CompanyCohortStore,
  type ResolveCompanyCohortResult,
  type StrategyPoolProbePort,
} from "@provena/application";
import type { CompanyCohortOutcome } from "@provena/contracts";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";

/** IDs, counts and closed codes only cross these durable step boundaries. */
export interface CompanyCohortWorkflowSteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
  sleep(id: string, duration: string): Promise<unknown>;
}

export type CompanyCohortRuntime = Readonly<{
  provider: CompanyCohortSearchPort;
  /**
   * Counts a resolved cohort's narrowed person request before its Search;
   * null leaves every resolved cohort unmeasured at its planned limit.
   */
  personPoolProbe: StrategyPoolProbePort | null;
  store: CompanyCohortStore & CompanyCohortPersonPoolStore;
}>;

export type CompanyCohortRouteResolution =
  | Readonly<{ kind: "resolved"; companyCount: number }>
  | Readonly<{
      kind: "failed";
      cohortOutcome: Exclude<CompanyCohortOutcome, "resolved">;
    }>
  | Readonly<{ kind: "stopped"; outcome: string }>;

// Admission can ask the route to wait for the company permit, the shared
// token gate or a live lease; four waits, backing off to at most 125 seconds
// like every other Crust admission, bound the route.
const maximumWaits = 4;

function outcomeOf(value: unknown): string | null {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as { outcome?: unknown }).outcome === "string"
    ? (value as { outcome: string }).outcome
    : null;
}

function asResolution(
  result: Extract<ResolveCompanyCohortResult, { outcome: "settled" }>,
): CompanyCohortRouteResolution {
  return result.cohortOutcome === "resolved"
    ? { kind: "resolved", companyCount: result.companyCount }
    : { kind: "failed", cohortOutcome: result.cohortOutcome };
}

/**
 * Resolve one company cohort route before its person Search. With the gate
 * off, or without a current company admission proof, the route is refused
 * without a provider call. A resolved cohort is the only way this route's
 * person Search can be reserved.
 */
export async function resolveCompanyCohortRoute(
  runtime: CompanyCohortRuntime | null,
  store: CompanyCohortStore,
  steps: CompanyCohortWorkflowSteps,
  command: Readonly<{
    sourcingRunId: string;
    expectedGeneration: number;
    routeOrdinal: number;
    correlationId: string;
  }>,
  clock: Readonly<{ now: () => Date }>,
): Promise<CompanyCohortRouteResolution> {
  const suffix = `r${command.routeOrdinal}`;
  const refuse = async (
    refusalCode: "capability_disabled" | "capability_unavailable",
  ): Promise<CompanyCohortRouteResolution> => {
    const refused = await steps.run(
      `refuse-company-cohort-${suffix}`,
      async () => {
        const result = await refuseCompanyCohortRoute(
          store,
          command,
          refusalCode,
        );
        if (result.outcome === "unavailable")
          throw new Error("company_cohort_refusal_unavailable");
        return result;
      },
    );
    const outcome = outcomeOf(refused);
    return outcome === "refused" || outcome === "already_settled"
      ? { kind: "failed", cohortOutcome: "refused" }
      : { kind: "stopped", outcome: outcome ?? "unavailable" };
  };
  if (runtime === null) return refuse("capability_disabled");

  let consecutiveWaits = 0;
  for (let cycle = 0; cycle <= maximumWaits; cycle += 1) {
    const resolved = (await steps.run(
      cycle === 0
        ? `resolve-company-cohort-${suffix}`
        : `resolve-company-cohort-${suffix}-${cycle}`,
      async () => {
        try {
          const result = await resolveCompanyCohort(runtime, command, clock);
          if (result.outcome === "unavailable")
            throw new Error("company_cohort_unavailable");
          return result;
        } catch {
          // A retry re-enters durable admission; a calling attempt is never
          // dispatched by that admission again.
          throw new Error("company_cohort_execution_failed");
        }
      },
    )) as ResolveCompanyCohortResult;
    switch (resolved.outcome) {
      case "settled":
        return asResolution(resolved);
      case "capability_unavailable":
        return refuse("capability_unavailable");
      case "wait":
        if (cycle === maximumWaits)
          return { kind: "stopped", outcome: "company_cohort_wait_exhausted" };
        await steps.sleep(
          `wait-for-company-cohort-${suffix}-${cycle}`,
          `${crustAdmissionWaitSeconds(consecutiveWaits, resolved.retryAfterMs)}s`,
        );
        consecutiveWaits += 1;
        continue;
      case "already_settled":
        continue;
      default:
        return { kind: "stopped", outcome: resolved.outcome };
    }
  }
  return { kind: "stopped", outcome: "company_cohort_wait_exhausted" };
}
