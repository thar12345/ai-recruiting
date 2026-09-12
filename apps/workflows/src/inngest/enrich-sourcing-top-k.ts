import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  executeSourcingEnrichmentCall,
  reconcileSourcingRun,
  registerSourcingEnrichmentWork,
  type SourcingEnrichmentStore,
  type SourcingEvaluationDeliveryStore,
  type SourcingPersonEnrichPort,
  type SourcingRunReconciliationStore,
} from "@provena/application";
import {
  sourcingEnrichmentPolicyV1,
  sourcingRunEnrichRequestedEnvelopeSchema,
  sourcingRunEnrichRequestedEventName,
  type SourcingEnrichmentCounts,
} from "@provena/contracts";

import { crustAdmissionWaitSeconds } from "./crust-admission-wait";
import { fanOutPersistedSourcingEvaluations } from "./execute-sourcing-run";

export const sourcingRunEnrichRequestedEvent = eventType(
  sourcingRunEnrichRequestedEventName,
  { schema: sourcingRunEnrichRequestedEnvelopeSchema, version: "1" },
);

export type SourcingEnrichmentWorkerStore = SourcingEnrichmentStore &
  SourcingEvaluationDeliveryStore &
  SourcingRunReconciliationStore;

/**
 * Null when the exact Person Enrich gate or the Crust key is missing; pending
 * work then ends as skipped without a provider call. The GitHub follow-up is
 * requested only when its own gate is also on.
 */
export type SourcingEnrichmentRuntime = Readonly<{
  includeDevPlatform: boolean;
  provider: SourcingPersonEnrichPort;
}>;

export type EnrichSourcingTopKDependencies = Readonly<{
  now: () => Date;
}>;

const productionDependencies: EnrichSourcingTopKDependencies = Object.freeze({
  now: () => new Date(),
});

// Sixty profile calls and thirty GitHub calls fit in six chunks of fifteen;
// the extra chunks absorb skips and replays after a lost step acknowledgement.
const maximumChunks = 8;
const callsPerChunk = sourcingEnrichmentPolicyV1.callsPerChunk;
// A rate wait or busy endpoint permit reserves nothing, so the same admission is
// re-entered after the shared Crust backoff, as Search pacing does.
const pacingWaitsPerCall = 8;

type CallTally = {
  settled: number;
  skipped: number;
  waits: number;
};

function outcomeOf(value: unknown): string | null {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as { outcome?: unknown }).outcome === "string"
    ? (value as { outcome: string }).outcome
    : null;
}

function countsOf(value: unknown): SourcingEnrichmentCounts | null {
  const counts = (value as { counts?: unknown } | null)?.counts;
  return typeof counts === "object" && counts !== null
    ? (counts as SourcingEnrichmentCounts)
    : null;
}

/** Keep failure payload parsing closed and identifiers-only. */
export function unavailableSourcingEnrichmentFailure(payload: unknown) {
  const original = sourcingRunEnrichRequestedEnvelopeSchema.safeParse(payload);
  return Object.freeze({
    outcome: "enrichment_unavailable" as const,
    runId: original.success ? original.data.recordId : null,
  });
}

/**
 * Stage 2 for one Run. Registration freezes the policy-pinned top K; each step
 * admits and settles at most one Person Enrich call, and waits happen between
 * steps, never inside the paid-call window. Enriched results are then handed to
 * the existing scoring worker and the Run is reconciled. Only identifiers,
 * counts and closed codes cross a step boundary.
 */
export function createEnrichSourcingTopK(
  inngest: Inngest,
  store: SourcingEnrichmentWorkerStore,
  runtime: SourcingEnrichmentRuntime | null,
  dependencies: EnrichSourcingTopKDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.roleId", limit: 1 }],
      id: "enrich-sourcing-top-k-v1",
      name: "Enrich the top results of a persisted sourcing Run",
      onFailure: async ({ event, step }) =>
        step.run("report-sourcing-enrichment-unavailable", () =>
          unavailableSourcingEnrichmentFailure(event.data.event.data),
        ),
      retries: 5,
      triggers: [sourcingRunEnrichRequestedEvent],
    },
    async ({ event, step }) => {
      const parsed = sourcingRunEnrichRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("sourcing_enrichment_invalid_event");
      const data = parsed.data;
      const reconcile = (id: string) =>
        step.run(id, async () => {
          const state = await reconcileSourcingRun(store, {
            correlationId: data.correlationId,
            sourcingRunId: data.recordId,
          });
          if (state.outcome === "unavailable")
            throw new Error("sourcing_run_reconciliation_unavailable");
          return state;
        });

      if (runtime === null) {
        const skipped = await step.run(
          "skip-sourcing-enrichment-disabled",
          async () => {
            try {
              return await store.skipSourcingEnrichmentWork({
                correlationId: data.correlationId,
                sourcingRunId: data.recordId,
              });
            } catch {
              throw new Error("sourcing_enrichment_skip_unavailable");
            }
          },
        );
        const reconciled = await reconcile(
          "reconcile-sourcing-run-after-enrichment-skip",
        );
        return Object.freeze({
          counts: countsOf(skipped),
          outcome: "disabled" as const,
          runId: data.recordId,
          runState:
            reconciled.outcome === "reconciled"
              ? reconciled.status
              : reconciled.outcome,
        });
      }

      const registered = await step.run(
        "register-sourcing-enrichment-work",
        async () => {
          const result = await registerSourcingEnrichmentWork(store, {
            correlationId: data.correlationId,
            outboxEventId: data.outboxEventId,
            sourcingRunId: data.recordId,
          });
          if (result.outcome === "unavailable")
            throw new Error("sourcing_enrichment_registration_unavailable");
          return result;
        },
      );
      if (
        registered.outcome !== "registered" &&
        registered.outcome !== "replayed" &&
        registered.outcome !== "manual"
      )
        return Object.freeze({
          outcome: registered.outcome,
          runId: data.recordId,
        });

      const tally: CallTally = { settled: 0, skipped: 0, waits: 0 };
      let finished: string | null = null;
      for (
        let chunk = 0;
        chunk < maximumChunks && finished === null;
        chunk += 1
      ) {
        for (let call = 0; call < callsPerChunk; call += 1) {
          const admitAndCall = (stepId: string) =>
            step.run(stepId, async () => {
              const outcome = await executeSourcingEnrichmentCall(
                { provider: runtime.provider, store },
                {
                  correlationId: data.correlationId,
                  includeDevPlatform: runtime.includeDevPlatform,
                  sourcingRunId: data.recordId,
                },
                dependencies,
              );
              if (outcome.outcome === "unavailable")
                throw new Error("sourcing_enrichment_call_unavailable");
              return outcome;
            });
          let result: unknown = await admitAndCall(
            `enrich-sourcing-profile-${chunk}-${call}`,
          );
          for (
            let wait = 0;
            wait < pacingWaitsPerCall && outcomeOf(result) === "wait";
            wait += 1
          ) {
            tally.waits += 1;
            await step.sleep(
              `wait-sourcing-enrichment-${chunk}-${call}-${wait}`,
              `${crustAdmissionWaitSeconds(
                wait,
                (result as { retryAfterMs?: unknown }).retryAfterMs,
              )}s`,
            );
            result = await admitAndCall(
              `enrich-sourcing-profile-${chunk}-${call}-paced-${wait}`,
            );
          }
          const outcome = outcomeOf(result);
          if (outcome === "settled" || outcome === "already_settled") {
            tally.settled += 1;
            continue;
          }
          if (outcome === "skipped") {
            tally.skipped += 1;
            continue;
          }
          if (outcome === "wait") {
            // The pacing budget ran out; recovery re-delivers the Run later.
            finished = "deferred";
            break;
          }
          if (
            outcome === "complete" ||
            outcome === "budget_exhausted" ||
            outcome === "capability_unavailable" ||
            outcome === "not_found" ||
            outcome === "stale" ||
            outcome === "inactive"
          ) {
            finished = outcome;
            break;
          }
          throw new Error("sourcing_enrichment_call_invalid");
        }
        if (finished === null)
          await step.sleep(`pace-sourcing-enrichment-chunk-${chunk}`, "5s");
      }
      if (
        finished !== "complete" &&
        finished !== "budget_exhausted" &&
        finished !== "capability_unavailable"
      )
        return Object.freeze({
          calls: Object.freeze({ ...tally }),
          outcome: finished ?? ("deferred" as const),
          runId: data.recordId,
        });

      const revision = await step.run(
        "load-sourcing-enrichment-revision",
        async () => {
          const result = await registerSourcingEnrichmentWork(store, {
            correlationId: data.correlationId,
            outboxEventId: data.outboxEventId,
            sourcingRunId: data.recordId,
          });
          if (result.outcome === "unavailable")
            throw new Error("sourcing_enrichment_registration_unavailable");
          return result;
        },
      );
      const delivery =
        "completionRevision" in revision
          ? await fanOutPersistedSourcingEvaluations(store, step, {
              completionRevision: revision.completionRevision,
              correlationId: data.correlationId,
              roleId: data.roleId,
              sourcingRunId: data.recordId,
            })
          : null;
      const reconciled = await reconcile(
        "reconcile-sourcing-run-after-enrichment",
      );
      return Object.freeze({
        calls: Object.freeze({ ...tally }),
        counts: countsOf(revision),
        evaluationDelivery:
          delivery === null ? "unavailable" : delivery.outcome,
        outcome: finished,
        runId: data.recordId,
        runState:
          reconciled.outcome === "reconciled"
            ? reconciled.status
            : reconciled.outcome,
      });
    },
  );
}
