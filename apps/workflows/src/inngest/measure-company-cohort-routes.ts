import { randomUUID } from "node:crypto";

import {
  allocateSourcingRunRoutes,
  probeCompanyCohortPersonPool,
  type CompanyCohortStore,
  type ProbeCompanyCohortPersonPoolResult,
} from "@provena/application";
import type { AllocateSourcingRunRoutesResult } from "@provena/contracts";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";
import {
  resolveCompanyCohortRoute,
  type CompanyCohortRuntime,
  type CompanyCohortWorkflowSteps,
} from "./resolve-company-cohort";

/** How the route loop treats one route once every cohort route is measured. */
export type SourcingRouteDisposition =
  | Readonly<{ kind: "search" }>
  | Readonly<{ kind: "released" }>
  | Readonly<{ kind: "failed"; outcome: "refused" | "unknown" }>;

export type CompanyCohortRoutesMeasurement =
  | Readonly<{
      kind: "ready";
      routes: readonly SourcingRouteDisposition[];
    }>
  | Readonly<{ kind: "stopped"; outcome: string }>;

type RunCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  correlationId: string;
}>;

// The probe shares the Search permit and token gate with every other Crust
// Search; eight backed-off waits outlast a one-minute cooldown and a
// two-minute lease held by other work, like a person Search.
const personPoolProbeWaits = 8;
const allocationWaits = 4;

async function probePersonPool(
  runtime: CompanyCohortRuntime,
  steps: CompanyCohortWorkflowSteps,
  command: RunCommand & Readonly<{ routeOrdinal: number }>,
  newClaimToken: () => string,
): Promise<ProbeCompanyCohortPersonPoolResult> {
  const probe = runtime.personPoolProbe;
  if (probe === null) return { outcome: "unmeasured" };
  const suffix = `r${command.routeOrdinal}`;
  let consecutiveWaits = 0;
  for (let wait = 0; wait <= personPoolProbeWaits; wait += 1) {
    const result = (await steps.run(
      wait === 0
        ? `probe-company-cohort-person-pool-${suffix}`
        : `probe-company-cohort-person-pool-${suffix}-${wait}`,
      async () => {
        try {
          const probed = await probeCompanyCohortPersonPool(
            { newClaimToken, provider: probe, store: runtime.store },
            command,
          );
          if (probed.outcome === "unavailable")
            throw new Error("company_cohort_person_pool_unavailable");
          return probed;
        } catch {
          // A retry re-enters admission; a calling probe is never re-sent.
          throw new Error("company_cohort_person_pool_probe_failed");
        }
      },
    )) as ProbeCompanyCohortPersonPoolResult;
    if (result.outcome !== "wait") return result;
    if (wait === personPoolProbeWaits) return { outcome: "unmeasured" };
    await steps.sleep(
      `wait-for-company-cohort-person-pool-${suffix}-${wait}`,
      `${crustAdmissionWaitSeconds(consecutiveWaits, result.retryAfterMs)}s`,
    );
    consecutiveWaits += 1;
  }
  return { outcome: "unmeasured" };
}

/**
 * Resolve every company cohort route, count each resolved cohort's narrowed
 * person request, then freeze one route allocation before any person Search.
 * Measuring every cohort first is what lets an empty cohort's share move to a
 * route that has not searched yet; the route loop then dispatches each route
 * at its allocated limit. Only closed codes and counts cross a step.
 */
export async function measureCompanyCohortRoutes(
  runtime: CompanyCohortRuntime | null,
  store: CompanyCohortStore,
  steps: CompanyCohortWorkflowSteps,
  command: RunCommand,
  plan: Readonly<{
    routeCount: number;
    cohortRouteOrdinals: readonly number[];
  }>,
  dependencies: Readonly<{ now: () => Date; newClaimToken?: () => string }>,
): Promise<CompanyCohortRoutesMeasurement> {
  const routes: SourcingRouteDisposition[] = Array.from(
    { length: plan.routeCount },
    () => ({ kind: "search" }),
  );
  let reallocatable = false;
  for (const routeOrdinal of plan.cohortRouteOrdinals) {
    const routeCommand = Object.freeze({ ...command, routeOrdinal });
    const cohort = await resolveCompanyCohortRoute(
      runtime,
      store,
      steps,
      routeCommand,
      dependencies,
    );
    if (cohort.kind === "stopped")
      return { kind: "stopped", outcome: cohort.outcome };
    if (cohort.kind === "failed") {
      if (cohort.cohortOutcome === "empty") {
        reallocatable = true;
        continue;
      }
      routes[routeOrdinal] = {
        kind: "failed",
        outcome: cohort.cohortOutcome === "unknown" ? "unknown" : "refused",
      };
      continue;
    }
    reallocatable = true;
    if (runtime === null) continue;
    const pool = await probePersonPool(
      runtime,
      steps,
      routeCommand,
      dependencies.newClaimToken ?? randomUUID,
    );
    if (
      pool.outcome !== "measured" &&
      pool.outcome !== "unmeasured" &&
      pool.outcome !== "not_resolved"
    )
      return { kind: "stopped", outcome: pool.outcome };
  }
  // Only a resolved or empty cohort can change a limit; refused and unknown
  // cohorts stay route failures and leave every planned share in place.
  if (!reallocatable || runtime === null) return { kind: "ready", routes };

  let consecutiveWaits = 0;
  for (let wait = 0; wait <= allocationWaits; wait += 1) {
    const allocation = (await steps.run(
      wait === 0
        ? "allocate-sourcing-run-routes"
        : `allocate-sourcing-run-routes-${wait}`,
      async () => {
        try {
          const allocated = await allocateSourcingRunRoutes(
            runtime.store,
            command,
          );
          if (
            allocated.outcome === "unavailable" ||
            allocated.outcome === "incomplete"
          )
            throw new Error("sourcing_route_allocation_unavailable");
          return allocated;
        } catch {
          throw new Error("sourcing_route_allocation_failed");
        }
      },
    )) as Exclude<AllocateSourcingRunRoutesResult, { outcome: "incomplete" }>;
    if (allocation.outcome === "allocated") {
      for (const route of allocation.routes) {
        if (
          route.effectiveLimit === 0 &&
          routes[route.routeOrdinal]?.kind === "search"
        )
          routes[route.routeOrdinal] = { kind: "released" };
      }
      return { kind: "ready", routes };
    }
    if (allocation.outcome !== "wait")
      return { kind: "stopped", outcome: allocation.outcome };
    if (wait === allocationWaits)
      return { kind: "stopped", outcome: "sourcing_route_allocation_waiting" };
    await steps.sleep(
      `wait-for-sourcing-run-route-allocation-${wait}`,
      `${crustAdmissionWaitSeconds(consecutiveWaits, allocation.retryAfterMs)}s`,
    );
    consecutiveWaits += 1;
  }
  return { kind: "stopped", outcome: "sourcing_route_allocation_waiting" };
}
