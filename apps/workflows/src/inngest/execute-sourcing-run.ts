import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  executeSourcingSearch,
  parseLoadSourcingEvaluationDeliveryPageResult,
  reconcileSourcingRun,
  surfaceSourcingRunResults,
  type CandidateSignalsStore,
  type CompanyCohortStore,
  type ProfessionalSearchPort,
  type SourcingEnrichmentStore,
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
import { crustAdmissionWaitSeconds } from "./crust-admission-wait";
import { measureCompanyCohortRoutes } from "./measure-company-cohort-routes";
import { type CompanyCohortRuntime } from "./resolve-company-cohort";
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

type LoadSourcingRunRoutePlanResult =
  | Readonly<{
      outcome: "ready";
      routeCount: number;
      cohortRouteOrdinals: readonly number[];
    }>
  | Readonly<{ outcome: "not_found" | "stale" }>;

type FinishSourcingRunRouteRetrievalResult =
  | Readonly<{
      outcome: "evaluating";
      completedRouteCount: number | null;
      failedRouteCount: number | null;
    }>
  | Readonly<{
      outcome: "incomplete" | "no_receipt" | "not_found" | "stale";
    }>;

type RunCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  correlationId: string;
}>;

export interface SourcingRunExecutionStore
  extends
    SourcingSearchStore,
    SourcingSurfaceWorkerStore,
    SourcingEvaluationDeliveryStore,
    SourcingRunReconciliationStore,
    CandidateSignalsStore,
    CompanyCohortStore,
    Pick<SourcingEnrichmentStore, "requestSourcingRunEnrichment"> {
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
  readonly loadSourcingRunRoutePlan: (
    input: RunCommand,
  ) => Promise<LoadSourcingRunRoutePlanResult>;
  readonly loadSourcingSearchReceipt: (
    input: RunCommand & Readonly<{ routeOrdinal: number }>,
  ) => Promise<LoadSourcingSearchReceiptResult>;
  readonly ingestSourcingSearchReceiptChunk: (
    input: RunCommand & Readonly<{ routeOrdinal: number; maximumRows: 50 }>,
  ) => Promise<IngestSourcingSearchReceiptChunkResult>;
  readonly finishSourcingRunRouteRetrieval: (
    input: RunCommand,
  ) => Promise<FinishSourcingRunRouteRetrievalResult>;
}

export interface ExecuteSourcingRunDependencies {
  readonly now: () => Date;
}

const productionDependencies: ExecuteSourcingRunDependencies = Object.freeze({
  now: () => new Date(),
});

/**
 * Eight backed-off waits span a little over eight minutes: past a one-minute
 * provider cooldown and a two-minute endpoint permit lease held by other work.
 */
const sourcingSearchPacingWaits = 8;

type ReceiptProgress = Extract<
  LoadSourcingSearchReceiptResult | IngestSourcingSearchReceiptChunkResult,
  { outcome: "ready" | "advanced" | "completed" }
>;

type RouteRetrieval =
  | Readonly<{ kind: "ingested"; progress: ReceiptProgress }>
  | Readonly<{
      kind: "failed";
      admissionCycle: number;
      outcome: "refused" | "unknown" | "replacement_authorization_required";
    }>
  | Readonly<{
      kind: "stopped";
      result: Readonly<{ outcome: string; runId: string }>;
    }>;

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

/**
 * Route 0 keeps the step names of a Run without named routes, so a Run
 * requested before routes existed replays against its recorded steps.
 */
function routeStepSuffix(routeOrdinal: number, admissionCycle: number) {
  return routeOrdinal === 0
    ? `${admissionCycle}`
    : `r${routeOrdinal}-${admissionCycle}`;
}

function publicSurfaceProgress(
  runId: string,
  search: ReceiptProgress,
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
 * Register one exact Run, execute at most one fenced Search call per
 * retrieval route and admission, then consume only each route's durable
 * receipt in bounded chunks. Results surface once, after the last route. No
 * request, profile, cursor or provider request identifier crosses an Inngest
 * step boundary.
 */
export function createExecuteSourcingRun(
  inngest: Inngest,
  store: SourcingRunExecutionStore,
  provider: ProfessionalSearchPort,
  dependencies: ExecuteSourcingRunDependencies = productionDependencies,
  employerFacts: EmployerFactsRuntime | null = null,
  signalProbes: SourcingSignalProbeRuntime | null = null,
  companyCohorts: CompanyCohortRuntime | null = null,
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
      const reconcile = (stepId: string) =>
        step.run(stepId, async () => {
          const state = await reconcileSourcingRun(store, {
            correlationId: data.correlationId,
            sourcingRunId: data.recordId,
          });
          if (state.outcome === "unavailable")
            throw new Error("sourcing_run_reconciliation_unavailable");
          return state;
        });

      const surfaceCompletedSearch = async (
        search: ReceiptProgress,
        routes: Readonly<{
          failedRouteCount: number;
          releasedRouteCount: number;
          routeCount: number;
        }>,
      ) => {
        // Each route receipt and its references are bounded at 500 and one
        // person is referenced once per Run, so ten 50-row chunks suffice.
        // The extra pass accepts an idempotent completion replay after a
        // lost step acknowledgement.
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
            const reconciled = await reconcile(
              "reconcile-sourcing-run-after-fanout",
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
            // Stage-2 selection ranks by receptivity, so the automatic
            // enrichment request is offered only after the signal steps.
            // Reconciliation offers it again when scoring completes; the
            // later of the two appends it. Facts still pending leave signals
            // and the request to recover-sourcing-employer-facts-v1.
            if (candidateSignals.outcome !== "employer_facts_pending")
              await step.run("request-sourcing-run-enrichment", async () => {
                try {
                  return await store.requestSourcingRunEnrichment({
                    correlationId: data.correlationId,
                    sourcingRunId: data.recordId,
                  });
                } catch {
                  throw new Error("sourcing_enrichment_request_unavailable");
                }
              });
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
              ...(routes.routeCount === 1
                ? {}
                : {
                    failedRouteCount: routes.failedRouteCount,
                    ...(routes.releasedRouteCount === 0
                      ? {}
                      : { releasedRouteCount: routes.releasedRouteCount }),
                    routeCount: routes.routeCount,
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

      const executeFencedSearch = (
        stepId: string,
        routeCommand: RunCommand & Readonly<{ routeOrdinal: number }>,
      ) =>
        step.run(stepId, async () => {
          try {
            const result = await executeSourcingSearch(
              { provider, store },
              routeCommand,
              dependencies,
            );
            if (result.outcome === "unavailable")
              throw new Error("sourcing_search_unavailable");
            return result;
          } catch {
            // A retry re-enters durable admission. A calling/unknown
            // attempt can never be dispatched by that admission again.
            throw new Error("sourcing_search_execution_failed");
          }
        });

      // Crust pacing is shared with preflights, probes and discovery, so a
      // rate wait or a busy endpoint permit is transient: nothing was
      // reserved, and the Run sleeps outside the sensitive step before
      // re-entering the same admission within a bounded number of waits.
      const executePacedFencedSearch = async (
        suffix: string,
        routeCommand: RunCommand & Readonly<{ routeOrdinal: number }>,
      ) => {
        let search = await executeFencedSearch(
          `execute-fenced-sourcing-search-${suffix}`,
          routeCommand,
        );
        for (
          let wait = 0;
          wait < sourcingSearchPacingWaits &&
          (search.outcome === "rate_wait" ||
            search.outcome === "endpoint_busy");
          wait += 1
        ) {
          await step.sleep(
            `wait-for-sourcing-search-pacing-${suffix}-${wait}`,
            `${crustAdmissionWaitSeconds(wait, null)}s`,
          );
          search = await executeFencedSearch(
            `execute-fenced-sourcing-search-${suffix}-paced-${wait}`,
            routeCommand,
          );
        }
        return search;
      };

      const retrieveRoute = async (
        routeOrdinal: number,
      ): Promise<RouteRetrieval> => {
        const routeCommand = Object.freeze({ ...command, routeOrdinal });
        for (let admissionCycle = 0; admissionCycle < 3; admissionCycle += 1) {
          const suffix = routeStepSuffix(routeOrdinal, admissionCycle);
          const search = await executePacedFencedSearch(suffix, routeCommand);

          const receipt = await step.run(
            `load-sourcing-search-receipt-${suffix}`,
            async () => {
              try {
                const result =
                  await store.loadSourcingSearchReceipt(routeCommand);
                if (result.outcome === "unavailable")
                  throw new Error("sourcing_receipt_unavailable");
                return result;
              } catch {
                throw new Error("sourcing_receipt_load_failed");
              }
            },
          );
          if (receipt.outcome === "completed")
            return Object.freeze({ kind: "ingested", progress: receipt });
          if (receipt.outcome === "ready") {
            // A 500-row receipt needs at most ten iterations. The extra
            // iteration accepts an idempotent completion replay after a lost
            // acknowledgement.
            for (let chunk = 0; chunk < 11; chunk += 1) {
              const progress = await step.run(
                `ingest-sourcing-search-receipt-${suffix}-${chunk}`,
                async () => {
                  try {
                    const result = await store.ingestSourcingSearchReceiptChunk(
                      { ...routeCommand, maximumRows: 50 },
                    );
                    if (result.outcome === "unavailable")
                      throw new Error("sourcing_receipt_ingestion_unavailable");
                    return result;
                  } catch {
                    throw new Error("sourcing_receipt_ingestion_failed");
                  }
                },
              );
              if (progress.outcome === "completed")
                return Object.freeze({ kind: "ingested", progress });
              if (progress.outcome !== "advanced")
                return Object.freeze({
                  kind: "stopped",
                  result: { outcome: progress.outcome, runId: data.recordId },
                });
            }
            throw new Error("sourcing_receipt_chunk_bound_exceeded");
          }
          if (receipt.outcome === "stale")
            return Object.freeze({
              kind: "stopped",
              result: { outcome: "stale", runId: data.recordId },
            });
          if (
            search.outcome === "refused" ||
            search.outcome === "unknown" ||
            search.outcome === "replacement_authorization_required"
          )
            return Object.freeze({
              admissionCycle,
              kind: "failed",
              outcome: search.outcome,
            });
          if (
            search.outcome !== "already_reserved" &&
            search.outcome !== "reconciliation_required"
          )
            return Object.freeze({
              kind: "stopped",
              result: { outcome: search.outcome, runId: data.recordId },
            });
          if (admissionCycle === 2)
            return Object.freeze({
              kind: "stopped",
              result: {
                outcome: "reconciliation_required",
                runId: data.recordId,
              },
            });

          // A reserve lease is two minutes. Waiting slightly beyond it lets a
          // pre-dispatch crash safely reserve its final attempt, while a
          // possible dispatch becomes unknown and requires explicit
          // replacement approval.
          await step.sleep(
            `wait-for-sourcing-search-reconciliation-${suffix}`,
            "125s",
          );
        }
        throw new Error("sourcing_search_admission_cycle_invariant");
      };

      const plan = await step.run("load-sourcing-run-route-plan", async () => {
        try {
          return await store.loadSourcingRunRoutePlan(command);
        } catch {
          throw new Error("sourcing_route_plan_unavailable");
        }
      });
      if (plan.outcome !== "ready")
        return Object.freeze({ outcome: plan.outcome, runId: data.recordId });

      const totals = {
        ingestedCount: 0,
        quarantinedCount: 0,
        returnedCount: 0,
      };
      // Every company cohort route is resolved and measured before the first
      // person Search, so an empty cohort's share can move to the other
      // routes; a cohort that did not resolve settles its route as failed.
      const cohortRoutes = await measureCompanyCohortRoutes(
        companyCohorts,
        store,
        step,
        command,
        plan,
        dependencies,
      );
      if (cohortRoutes.kind === "stopped")
        return Object.freeze({
          outcome: cohortRoutes.outcome,
          runId: data.recordId,
        });
      const failures: Extract<RouteRetrieval, { kind: "failed" }>[] = [];
      let releasedRouteCount = 0;
      for (
        let routeOrdinal = 0;
        routeOrdinal < plan.routeCount;
        routeOrdinal += 1
      ) {
        const disposition = cohortRoutes.routes[routeOrdinal];
        if (disposition?.kind === "failed") {
          failures.push(
            Object.freeze({
              admissionCycle: 0,
              kind: "failed",
              outcome: disposition.outcome,
            }),
          );
          continue;
        }
        if (disposition?.kind === "released") {
          releasedRouteCount += 1;
          continue;
        }
        const retrieval = await retrieveRoute(routeOrdinal);
        if (retrieval.kind === "stopped")
          return Object.freeze(retrieval.result);
        if (retrieval.kind === "failed") {
          failures.push(retrieval);
          continue;
        }
        totals.ingestedCount += retrieval.progress.ingestedCount;
        totals.quarantinedCount += retrieval.progress.quarantinedCount;
        totals.returnedCount += retrieval.progress.returnedCount;
      }

      const firstFailure = failures[0];
      // No route searched: every route failed, or gave its share away because
      // its cohort matched nobody. Reconciliation settles the Run.
      if (failures.length + releasedRouteCount === plan.routeCount) {
        const reconciled = await reconcile(
          plan.routeCount === 1 && firstFailure !== undefined
            ? `reconcile-sourcing-run-after-search-${firstFailure.admissionCycle}`
            : "reconcile-sourcing-run-after-routes",
        );
        return Object.freeze({
          outcome: firstFailure?.outcome ?? "released",
          runId: data.recordId,
          runState:
            reconciled.outcome === "reconciled"
              ? reconciled.status
              : reconciled.outcome,
        });
      }
      if (plan.routeCount > 1) {
        const finished = await step.run(
          "finish-sourcing-run-route-retrieval",
          async () => {
            try {
              return await store.finishSourcingRunRouteRetrieval(command);
            } catch {
              throw new Error("sourcing_route_retrieval_finish_failed");
            }
          },
        );
        // Every route was settled above; an incomplete answer is a
        // concurrent writer, so retry the durable admission from the top.
        if (finished.outcome === "incomplete")
          throw new Error("sourcing_route_retrieval_incomplete");
        if (finished.outcome !== "evaluating")
          return Object.freeze({
            outcome: finished.outcome,
            runId: data.recordId,
          });
      }
      return surfaceCompletedSearch(
        Object.freeze({
          ...totals,
          nextOrdinal: totals.returnedCount,
          outcome: "completed" as const,
        }),
        {
          failedRouteCount: failures.length,
          releasedRouteCount,
          routeCount: plan.routeCount,
        },
      );
    },
  );
}
