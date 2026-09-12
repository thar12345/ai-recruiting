import {
  executeEmployerFactsCall,
  registerEmployerFactRequests,
  type EmployerFactsPort,
  type EmployerFactsStore,
} from "@provena/application";
import {
  employerFactRequestCountsSchema,
  type EmployerFactRequestCounts,
} from "@provena/contracts";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";

/** IDs, counts and closed codes only cross these durable step boundaries. */
export interface EmployerFactsWorkflowSteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
  sleep(id: string, duration: string): Promise<unknown>;
}

export type EmployerFactsRuntime = Readonly<{
  provider: EmployerFactsPort;
  store: EmployerFactsStore;
}>;

export type EmployerFactsWorkflowResult = Readonly<{
  outcome:
    | "complete"
    | "budget_exhausted"
    | "attempt_limit"
    | "capability_unavailable"
    | "not_found"
    | "stale"
    | "inactive"
    | "deferred";
  callCount: number;
  counts: EmployerFactRequestCounts | null;
}>;

// Fourteen fifteen-company Search chunks cover 200 employers and at most fifteen
// Enrich calls follow; the slack absorbs replays after a lost acknowledgement.
const maximumCalls = 36;
const maximumWaits = 12;

function outcomeOf(value: unknown): string | null {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as { outcome?: unknown }).outcome === "string"
    ? (value as { outcome: string }).outcome
    : null;
}

function countsOf(value: unknown): EmployerFactRequestCounts | null {
  const counts = employerFactRequestCountsSchema.safeParse(
    (value as { counts?: unknown }).counts,
  );
  return counts.success ? counts.data : null;
}

/**
 * Registers the Run's employers, then performs one fenced company call per
 * step. Waits happen between steps, never inside the paid-call window.
 */
export async function resolvePersistedEmployerFacts(
  runtime: EmployerFactsRuntime,
  steps: EmployerFactsWorkflowSteps,
  command: Readonly<{
    sourcingRunId: string;
    expectedGeneration: number;
    correlationId: string;
  }>,
  clock: Readonly<{ now: () => Date }>,
): Promise<EmployerFactsWorkflowResult> {
  const registered = await steps.run(
    "register-employer-fact-requests",
    async () => {
      const result = await registerEmployerFactRequests(runtime.store, command);
      if (result.outcome === "unavailable")
        throw new Error("employer_facts_registration_unavailable");
      return result;
    },
  );
  const registeredOutcome = outcomeOf(registered);
  if (registeredOutcome !== "registered" && registeredOutcome !== "replayed")
    return Object.freeze({
      callCount: 0,
      counts: null,
      outcome:
        registeredOutcome === "not_found" || registeredOutcome === "inactive"
          ? registeredOutcome
          : "stale",
    });

  let waits = 0;
  let consecutiveWaits = 0;
  let callCount = 0;
  for (let call = 0; call < maximumCalls; call += 1) {
    const result = await steps.run(
      `resolve-employer-facts-${call}`,
      async () => {
        const outcome = await executeEmployerFactsCall(runtime, command, clock);
        if (outcome.outcome === "unavailable")
          throw new Error("employer_facts_call_unavailable");
        return outcome;
      },
    );
    const outcome = outcomeOf(result);
    if (outcome === "settled" || outcome === "already_settled") {
      callCount += 1;
      consecutiveWaits = 0;
      continue;
    }
    if (outcome === "wait") {
      waits += 1;
      if (waits > maximumWaits) break;
      const seconds = crustAdmissionWaitSeconds(
        consecutiveWaits,
        (result as { retryAfterMs?: unknown }).retryAfterMs,
      );
      consecutiveWaits += 1;
      await steps.sleep(`wait-employer-facts-${call}`, `${seconds}s`);
      continue;
    }
    if (
      outcome === "complete" ||
      outcome === "budget_exhausted" ||
      outcome === "attempt_limit" ||
      outcome === "capability_unavailable" ||
      outcome === "not_found" ||
      outcome === "stale" ||
      outcome === "inactive"
    )
      return Object.freeze({
        callCount,
        counts: countsOf(result),
        outcome,
      });
    throw new Error("employer_facts_call_invalid");
  }
  return Object.freeze({ callCount, counts: null, outcome: "deferred" });
}
