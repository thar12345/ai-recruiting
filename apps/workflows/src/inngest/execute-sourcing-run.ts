import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  executeSourcingSearch,
  parseLoadSourcingEvaluationDeliveryPageResult,
  reconcileSourcingRun,
  surfaceSourcingRunResults,
  type CandidateSignalsStore,
  type ProfessionalSearchPort,
  type SourcingSearchStore,
  type SourcingEvaluationDeliveryStore,
  type SourcingRunReconciliationStore,
  type SourcingSurfaceProgress,
  type SourcingSurfaceWorkerStore,
} from "@provena/application";
import {
  sourcingRunExecuteRequestedEnvelopeSchema,
  sourcingRunExecuteRequestedEventName,
  type SourcingRunExecuteRequestedEnvelope,
} from "@provena/contracts";
import {
  deliverInitialSourcingEvaluationPage,
  type SourcingEvaluationDeliveryOutcome,
} from "./sourcing-evaluation-delivery";
import {
  resolvePersistedEmployerFacts,
  type EmployerFactsRuntime,
} from "./resolve-employer-facts";
import { computePersistedCandidateSignals } from "./compute-candidate-signals";
import {
  resolvePersistedSourcingSignalProbes,
  type SourcingSignalProbeRuntime,
} from "./resolve-sourcing-signal-probes";

export const sourcingRunExecuteRequestedEvent = eventType(
  sourcingRunExecuteRequestedEventName,
  { schema: sourcingRunExecuteRequestedEnvelopeSchema, version: "1" },
);

export type UnavailableSourcingExecutionResult = Readonly<{
  outcome: "executor_unavailable";
  runId: string | null;
}>;

type RegisterSourcingRunWorkflowResult =
  | Readonly<{
      outcome: "registered" | "replayed";
      completionRevision: number;
      generation: number;
    }>
  | Readonly<{
      outcome: "not_found" | "stale" | "already_terminal" | "unavailable";
    }>;

type LoadSourcingSearchReceiptResult =
  | Readonly<{
      outcome: "ready" | "completed";
      nextOrdinal: number;
      returnedCount: number;
      ingestedCount: number;
      quarantinedCount: number;
    }>
  | Readonly<{
      outcome: "pending" | "not_found" | "stale" | "unavailable";
    }>;

type IngestSourcingSearchReceiptChunkResult =
  | Readonly<{
      outcome: "advanced" | "completed";
      nextOrdinal: number;
      returnedCount: number;
      ingestedCount: number;
      quarantinedCount: number;
    }>
  | Readonly<{
      outcome: "not_found" | "stale" | "unavailable";
    }>;

export interface SourcingRunExecutionStore
  extends
    SourcingSearchStore,
    SourcingSurfaceWorkerStore,
    SourcingEvaluationDeliveryStore,
    SourcingRunReconciliationStore,
    CandidateSignalsStore {
  readonly registerSourcingRunWorkflow: (
    input: Readonly<{
      sourcingRunId: string;
      expectedCompanyId: string;
      expectedRoleId: string;
      outboxEventId: string;
      workflowRunId: string;
      correlationId: string;
    }>,
  ) => Promise<RegisterSourcingRunWorkflowResult>;
  readonly loadSourcingSearchReceipt: (
    input: Readonly<{
      sourcingRunId: string;
      expectedGeneration: number;
      correlationId: string;
    }>,
  ) => Promise<LoadSourcingSearchReceiptResult>;
  readonly ingestSourcingSearchReceiptChunk: (
    input: Readonly<{
      sourcingRunId: string;
      expectedGeneration: number;
      maximumRows: 50;
      correlationId: string;
    }>,
  ) => Promise<IngestSourcingSearchReceiptChunkResult>;
}

export interface ExecuteSourcingRunDependencies {
  readonly now: () => Date;
}

const productionDependencies: ExecuteSourcingRunDependencies = Object.freeze({
  now: () => new Date(),
});

/** Keep failure payload parsing closed and identifiers-only. */
export function unavailableSourcingExecutionFailure(
  payload: unknown,
): UnavailableSourcingExecutionResult {
  const original = sourcingRunExecuteRequestedEnvelopeSchema.safeParse(payload);
  return Object.freeze({
    outcome: "executor_unavailable" as const,
    runId: original.success ? original.data.recordId : null,
  });
}

function registerCommand(
  data: SourcingRunExecuteRequestedEnvelope,
  workflowRunId: string,
) {
  return Object.freeze({
    correlationId: data.correlationId,
    expectedCompanyId: data.companyId,
    expectedRoleId: data.roleId,
    outboxEventId: data.outboxEventId,
    sourcingRunId: data.recordId,
    workflowRunId,
  });
}

function publicSurfaceProgress(
  runId: string,
  search: Extract<
    LoadSourcingSearchReceiptResult | IngestSourcingSearchReceiptChunkResult,
    { outcome: "ready" | "advanced" | "completed" }
  >,
  surface: SourcingSurfaceProgress,
) {
  return Object.freeze({
    advancedCount: surface.advancedCount,
    eligibleCount: surface.eligibleCount,
    evaluationWorkCount: surface.evaluationWorkCount,
    excludedCount: surface.excludedCount,
    ingestedCount: search.ingestedCount,
    outcome: "completed" as const,
    quarantinedCount: search.quarantinedCount,
    remainingCount: surface.remainingCount,
    returnedCount: search.returnedCount,
    runId,
  });
}

export async function fanOutPersistedSourcingEvaluations(
  store: SourcingEvaluationDeliveryStore,
  step: Parameters<typeof deliverInitialSourcingEvaluationPage>[1],
  input: Readonly<{
    completionRevision: number;
    correlationId: string;
    roleId: string;
    sourcingRunId: string;
  }>,
) {
  const counts: Record<SourcingEvaluationDeliveryOutcome, number> = {
    accepted: 0,
    accepted_ack_unknown: 0,
    acknowledged: 0,
    stale: 0,
    terminal: 0,
    unavailable: 0,
  };
  let afterWorkItemId: string | null = null;
  const cursors = new Set<string>();
  let deliveredCount = 0;
  for (let page = 0; page < 10; page += 1) {
    const loaded = parseLoadSourcingEvaluationDeliveryPageResult(
      await step.run(`load-sourcing-evaluation-page-${page}`, async () => {
        try {
          return await store.loadSourcingEvaluationDeliveryPage({
            afterWorkItemId,
            correlationId: input.correlationId,
            expectedCompletionRevision: input.completionRevision,
            maximumRows: 50,
            sourcingRunId: input.sourcingRunId,
          });
        } catch {
          return { outcome: "unavailable" };
        }
      }),
    );
    if (loaded === null || loaded.outcome === "unavailable")
      throw new Error("sourcing_evaluation_page_unavailable");
    if (loaded.outcome !== "ready") return { counts, outcome: loaded.outcome };
    if (
      loaded.completionRevision !== input.completionRevision ||
      loaded.deliveries.some(
        (target) =>
          target.sourcingRunId !== input.sourcingRunId ||
          target.roleId !== input.roleId,
      )
    )
      throw new Error("sourcing_evaluation_page_invalid");
    const outcomes = await deliverInitialSourcingEvaluationPage(
      store,
      step,
      loaded.deliveries,
      page,
    );
    deliveredCount += loaded.deliveries.length;
    for (const outcome of outcomes) counts[outcome] += 1;
    if (loaded.nextWorkItemId === null)
      return { counts, deliveredCount, outcome: "completed" as const };
    if (loaded.deliveries.length === 0 || cursors.has(loaded.nextWorkItemId))
      throw new Error("sourcing_evaluation_page_cursor_invalid");
    cursors.add(loaded.nextWorkItemId);
    afterWorkItemId = loaded.nextWorkItemId;
  }
  throw new Error("sourcing_evaluation_page_bound_exceeded");
}

/**
 * Register one exact Run, execute at most one fenced Search call, then consume
 * only the durable receipt in bounded chunks. No request, profile, cursor or
 * provider request identifier crosses an Inngest step boundary.
 */
export function createExecuteSourcingRun(
  inngest: Inngest,
  store: SourcingRunExecutionStore,
  provider: ProfessionalSearchPort,
  dependencies: ExecuteSourcingRunDependencies = productionDependencies,
  employerFacts: EmployerFactsRuntime | null = null,
  signalProbes: SourcingSignalProbeRuntime | null = null,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-sourcing-run-v1",
      name: "Execute a persisted sourcing Run",
      onFailure: async ({ event, step }) =>
        step.run("report-sourcing-executor-unavailable", () =>
          unavailableSourcingExecutionFailure(event.data.event.data),
        ),
      retries: 5,
      triggers: [sourcingRunExecuteRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const parsed = sourcingRunExecuteRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("sourcing_run_invalid_event");
      const data = parsed.data;
      const registered = await step.run(
        "register-sourcing-run-workflow",
        async () => {
          try {
            return await store.registerSourcingRunWorkflow(
              registerCommand(data, runId),
            );
          } catch {
            throw new Error("sourcing_run_registration_failed");
          }
        },
      );
      if (
        registered.outcome !== "registered" &&
        registered.outcome !== "replayed"
      ) {
        if (registered.outcome === "unavailable")
          throw new Error("sourcing_run_registration_unavailable");
        return Object.freeze({
          outcome: registered.outcome,
          runId: data.recordId,
        });
      }

      const command = Object.freeze({
        correlationId: data.correlationId,
        expectedGeneration: registered.generation,
        sourcingRunId: data.recordId,
      });
      const surfaceCompletedSearch = async (
        search: Extract<
          | LoadSourcingSearchReceiptResult
          | IngestSourcingSearchReceiptChunkResult,
          { outcome: "ready" | "advanced" | "completed" }
        >,
      ) => {
        // The receipt and its references are bounded at 500, so ten 50-row
        // chunks suffice. The extra pass accepts an idempotent completion
        // replay after a lost step acknowledgement.
        for (let chunk = 0; chunk < 11; chunk += 1) {
          const surfaced = await step.run(
            `surface-sourcing-run-results-${chunk}`,
            async () => {
              const result = await surfaceSourcingRunResults(store, {
                ...command,
                maximumRows: 50,
              });
              if (result.outcome === "unavailable")
                throw new Error("sourcing_surface_unavailable");
              if (result.outcome === "invalid_request")
                throw new NonRetriableError("sourcing_surface_invalid_request");
              return result;
            },
          );
          if (surfaced.outcome === "completed") {
            const delivery = await fanOutPersistedSourcingEvaluations(
              store,
              step,
              {
                completionRevision: registered.completionRevision,
                correlationId: data.correlationId,
                roleId: data.roleId,
                sourcingRunId: data.recordId,
              },
            );
            if (delivery.outcome !== "completed")
              return Object.freeze({
                outcome: delivery.outcome,
                runId: data.recordId,
              });
            const reconciled = await step.run(
              "reconcile-sourcing-run-after-fanout",
              async () => {
                const state = await reconcileSourcingRun(store, {
                  correlationId: data.correlationId,
                  sourcingRunId: data.recordId,
                });
                if (state.outcome === "unavailable")
                  throw new Error("sourcing_run_reconciliation_unavailable");
                return state;
              },
            );
            // Company facts never delay scoring: they run after fan-out and
            // reconciliation, and only when the gated provider was selected.
            const employerFactsResult =
              employerFacts === null
                ? null
                : await resolvePersistedEmployerFacts(
                    employerFacts,
                    step,
                    command,
                    dependencies,
                  );
            // The filter-only retrieval probe runs only when its own gate
            // selected the provider.
            const signalProbesResult =
              signalProbes === null
                ? null
                : await resolvePersistedSourcingSignalProbes(
                    signalProbes,
                    step,
                    command,
                    dependencies,
                  );
            // Signals are immutable per result and policy, so they compute
            // only after the facts and flags they read have settled.
            const candidateSignals = await computePersistedCandidateSignals(
              store,
              step,
              command,
              { includeEmployerFacts: employerFacts !== null },
            );
            return Object.freeze({
              ...publicSurfaceProgress(data.recordId, search, surfaced),
              ...(employerFactsResult === null
                ? {}
                : { employerFacts: employerFactsResult }),
              ...(signalProbesResult === null
                ? {}
                : { signalProbes: signalProbesResult }),
              candidateSignals,
              evaluationDeliveryCount: delivery.deliveredCount,
              evaluationDeliveries: Object.freeze({
                accepted: delivery.counts.accepted,
                acceptedAckUnknown: delivery.counts.accepted_ack_unknown,
                acknowledged: delivery.counts.acknowledged,
                stale: delivery.counts.stale,
                terminal: delivery.counts.terminal,
                unavailable: delivery.counts.unavailable,
              }),
              runState:
                reconciled.outcome === "reconciled"
                  ? reconciled.status
                  : reconciled.outcome,
            });
          }
          if (surfaced.outcome !== "advanced")
            return Object.freeze({
              outcome: surfaced.outcome,
              runId: data.recordId,
            });
        }
        throw new Error("sourcing_surface_chunk_bound_exceeded");
      };
      for (let admissionCycle = 0; admissionCycle < 3; admissionCycle += 1) {
        const search = await step.run(
          `execute-fenced-sourcing-search-${admissionCycle}`,
          async () => {
            try {
              const result = await executeSourcingSearch(
                { provider, store },
                command,
                dependencies,
              );
              if (result.outcome === "unavailable")
                throw new Error("sourcing_search_unavailable");
              return result;
            } catch {
              // A retry re-enters durable admission. A calling/unknown attempt
              // can never be dispatched by that admission again.
              throw new Error("sourcing_search_execution_failed");
            }
          },
        );

        const receipt = await step.run(
          `load-sourcing-search-receipt-${admissionCycle}`,
          async () => {
            try {
              const result = await store.loadSourcingSearchReceipt(command);
              if (result.outcome === "unavailable")
                throw new Error("sourcing_receipt_unavailable");
              return result;
            } catch {
              throw new Error("sourcing_receipt_load_failed");
            }
          },
        );
        if (receipt.outcome === "completed")
          return surfaceCompletedSearch(receipt);
        if (receipt.outcome === "ready") {
          // A 500-row receipt needs at most ten iterations. The extra iteration
          // accepts an idempotent completion replay after a lost acknowledgement.
          for (let chunk = 0; chunk < 11; chunk += 1) {
            const progress = await step.run(
              `ingest-sourcing-search-receipt-${admissionCycle}-${chunk}`,
              async () => {
                try {
                  const result = await store.ingestSourcingSearchReceiptChunk({
                    ...command,
                    maximumRows: 50,
                  });
                  if (result.outcome === "unavailable")
                    throw new Error("sourcing_receipt_ingestion_unavailable");
                  return result;
                } catch {
                  throw new Error("sourcing_receipt_ingestion_failed");
                }
              },
            );
            if (progress.outcome === "completed")
              return surfaceCompletedSearch(progress);
            if (progress.outcome !== "advanced")
              return Object.freeze({
                outcome: progress.outcome,
                runId: data.recordId,
              });
          }
          throw new Error("sourcing_receipt_chunk_bound_exceeded");
        }
        if (receipt.outcome === "stale")
          return Object.freeze({
            outcome: "stale" as const,
            runId: data.recordId,
          });
        if (
          search.outcome === "refused" ||
          search.outcome === "unknown" ||
          search.outcome === "replacement_authorization_required"
        ) {
          const reconciled = await step.run(
            `reconcile-sourcing-run-after-search-${admissionCycle}`,
            async () => {
              const state = await reconcileSourcingRun(store, {
                correlationId: data.correlationId,
                sourcingRunId: data.recordId,
              });
              if (state.outcome === "unavailable")
                throw new Error("sourcing_run_reconciliation_unavailable");
              return state;
            },
          );
          return Object.freeze({
            outcome: search.outcome,
            runId: data.recordId,
            runState:
              reconciled.outcome === "reconciled"
                ? reconciled.status
                : reconciled.outcome,
          });
        }
        if (
          search.outcome !== "already_reserved" &&
          search.outcome !== "reconciliation_required"
        )
          return Object.freeze({
            outcome: search.outcome,
            runId: data.recordId,
          });
        if (admissionCycle === 2)
          return Object.freeze({
            outcome: "reconciliation_required" as const,
            runId: data.recordId,
          });

        // A reserve lease is two minutes. Waiting slightly beyond it lets a
        // pre-dispatch crash safely reserve its final attempt, while a possible
        // dispatch becomes unknown and requires explicit replacement approval.
        await step.sleep(
          `wait-for-sourcing-search-reconciliation-${admissionCycle}`,
          "125s",
        );
      }
      throw new Error("sourcing_search_admission_cycle_invariant");
    },
  );
}
