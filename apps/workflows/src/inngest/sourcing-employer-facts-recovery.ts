import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  parseRecoverSourcingEmployerFactsResult,
  type CandidateSignalsStore,
  type EmployerFactsRecoveryStore,
  type SourcingEnrichmentStore,
} from "@provena/application";
import { employerFactsRecoveryMaximumRuns } from "@provena/contracts";

import { computePersistedCandidateSignals } from "./compute-candidate-signals";
import {
  resolvePersistedEmployerFacts,
  type EmployerFactsRuntime,
  type EmployerFactsWorkflowSteps,
} from "./resolve-employer-facts";

export type SourcingEmployerFactsRecoveryStore = EmployerFactsRecoveryStore &
  CandidateSignalsStore &
  Pick<SourcingEnrichmentStore, "requestSourcingRunEnrichment">;

/** Counts and closed outcomes only cross the durable workflow boundary. */
export type SourcingEmployerFactsRecoverySummary = Readonly<{
  enrichmentRequested: number;
  expiredCallingCount: number;
  factsDeferred: number;
  outcome: "completed" | "disabled" | "unavailable";
  runsExamined: number;
  signalsCompleted: number;
  stalledCount: number;
}>;

function prefixedSteps(
  steps: EmployerFactsWorkflowSteps,
  prefix: string,
): EmployerFactsWorkflowSteps {
  return {
    run: (id, operation) => steps.run(`${prefix}${id}`, operation),
    sleep: (id, duration) => steps.sleep(`${prefix}${id}`, duration),
  };
}

function outcomeOf(value: unknown): string | null {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as { outcome?: unknown }).outcome === "string"
    ? (value as { outcome: string }).outcome
    : null;
}

/**
 * Bounded recovery of employer facts a Run left unsettled. The database scan
 * expires stale calls as unknown and closes requests stalled for thirty
 * minutes. Each returned Run with pending requests re-enters the ordinary
 * fenced admission, so a call is never re-dispatched and the Run's pinned
 * ceiling still bounds spend; once its facts settle, its receptivity signals
 * compute and the automatic enrichment request is offered, as in the Run
 * workflow.
 */
export async function recoverSourcingEmployerFacts(
  runtime: EmployerFactsRuntime | null,
  store: SourcingEmployerFactsRecoveryStore,
  steps: EmployerFactsWorkflowSteps,
  correlationId: string,
  clock: Readonly<{ now: () => Date }>,
): Promise<SourcingEmployerFactsRecoverySummary> {
  const totals = {
    enrichmentRequested: 0,
    expiredCallingCount: 0,
    factsDeferred: 0,
    runsExamined: 0,
    signalsCompleted: 0,
    stalledCount: 0,
  };
  // Without the selected provider no paid admission may be re-entered, and a
  // Run executed with the gate off never requested facts, so nothing is owed.
  if (runtime === null)
    return Object.freeze({ ...totals, outcome: "disabled" });

  let recovered;
  try {
    recovered = parseRecoverSourcingEmployerFactsResult(
      await steps.run("recover-sourcing-employer-facts", () =>
        store.recoverSourcingEmployerFacts({
          correlationId,
          maximumRuns: employerFactsRecoveryMaximumRuns,
        }),
      ),
    );
  } catch {
    return Object.freeze({ ...totals, outcome: "unavailable" });
  }
  totals.expiredCallingCount = recovered.expiredCallingCount;
  totals.stalledCount = recovered.stalledCount;

  for (let index = 0; index < recovered.runs.length; index += 1) {
    const run = recovered.runs[index];
    if (run === undefined) continue;
    totals.runsExamined += 1;
    const runSteps = prefixedSteps(steps, `recover-employer-facts-r${index}-`);
    const command = Object.freeze({
      correlationId: run.correlationId,
      expectedGeneration: run.generation,
      sourcingRunId: run.sourcingRunId,
    });
    if (run.pendingCount > 0) {
      const facts = await resolvePersistedEmployerFacts(
        runtime,
        runSteps,
        command,
        clock,
      );
      if (facts.outcome === "deferred") totals.factsDeferred += 1;
    }
    const signals = await computePersistedCandidateSignals(
      store,
      runSteps,
      command,
      { includeEmployerFacts: true },
    );
    if (signals.outcome !== "completed") continue;
    totals.signalsCompleted += 1;
    const requested = await runSteps.run(
      "request-sourcing-run-enrichment",
      async () => {
        try {
          return await store.requestSourcingRunEnrichment({
            correlationId: run.correlationId,
            sourcingRunId: run.sourcingRunId,
          });
        } catch {
          throw new Error("sourcing_enrichment_request_unavailable");
        }
      },
    );
    if (outcomeOf(requested) === "requested") totals.enrichmentRequested += 1;
  }
  return Object.freeze({ ...totals, outcome: "completed" });
}

export function createRecoverSourcingEmployerFacts(
  inngest: Inngest,
  store: SourcingEmployerFactsRecoveryStore,
  runtime: EmployerFactsRuntime | null,
  dependencies: Readonly<{
    correlationId: () => string;
    now: () => Date;
  }> = { correlationId: randomUUID, now: () => new Date() },
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "recover-sourcing-employer-facts-v1",
      name: "Recover persisted employer facts work",
      retries: 8,
      triggers: [cron("*/5 * * * *")],
    },
    async ({ step }) =>
      recoverSourcingEmployerFacts(
        runtime,
        store,
        step,
        dependencies.correlationId(),
        { now: dependencies.now },
      ),
  );
}
