import {
  executeSourcingSignalProbeCall,
  registerSourcingSignalProbes,
  type SourcingSignalProbePort,
  type SourcingSignalProbeStore,
} from "@provena/application";
import {
  sourcingSignalProbeCountsSchema,
  type SourcingSignalProbeCounts,
} from "@provena/contracts";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";

/** IDs, counts and closed codes only cross these durable step boundaries. */
export interface SourcingSignalProbeWorkflowSteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
  sleep(id: string, duration: string): Promise<unknown>;
}

export type SourcingSignalProbeRuntime = Readonly<{
  provider: SourcingSignalProbePort;
  store: SourcingSignalProbeStore;
}>;

export type SourcingSignalProbeWorkflowResult = Readonly<{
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
  counts: SourcingSignalProbeCounts | null;
}>;

// Five chunks for each of two flags is ten calls; the slack absorbs replays
// after a lost step acknowledgement.
const maximumCalls = 16;
const maximumWaits = 12;

function outcomeOf(value: unknown): string | null {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as { outcome?: unknown }).outcome === "string"
    ? (value as { outcome: string }).outcome
    : null;
}

function countsOf(value: unknown): SourcingSignalProbeCounts | null {
  const counts = sourcingSignalProbeCountsSchema.safeParse(
    (value as { counts?: unknown }).counts,
  );
  return counts.success ? counts.data : null;
}

/**
 * Registers the Run's probe chunks, then performs one fenced Search per step.
 * Waits happen between steps, never inside the paid-call window.
 */
export async function resolvePersistedSourcingSignalProbes(
  runtime: SourcingSignalProbeRuntime,
  steps: SourcingSignalProbeWorkflowSteps,
  command: Readonly<{
    sourcingRunId: string;
    expectedGeneration: number;
    correlationId: string;
  }>,
  clock: Readonly<{ now: () => Date }>,
): Promise<SourcingSignalProbeWorkflowResult> {
  const registered = await steps.run(
    "register-sourcing-signal-probes",
    async () => {
      const result = await registerSourcingSignalProbes(runtime.store, command);
      if (result.outcome === "unavailable")
        throw new Error("sourcing_signal_probe_registration_unavailable");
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
      `resolve-sourcing-signal-probes-${call}`,
      async () => {
        const outcome = await executeSourcingSignalProbeCall(
          runtime,
          command,
          clock,
        );
        if (outcome.outcome === "unavailable")
          throw new Error("sourcing_signal_probe_call_unavailable");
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
      await steps.sleep(`wait-sourcing-signal-probes-${call}`, `${seconds}s`);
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
    throw new Error("sourcing_signal_probe_call_invalid");
  }
  return Object.freeze({ callCount, counts: null, outcome: "deferred" });
}
