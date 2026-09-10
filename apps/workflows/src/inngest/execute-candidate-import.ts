import { eventType, NonRetriableError, type Inngest } from "inngest";

import {
  reconcileSourcingRun,
  resolveCandidateImportRow,
  unavailableCandidateImportLookup,
  type CandidateImportLookupPort,
  type SourcingEvaluationDeliveryStore,
  type SourcingRunReconciliationStore,
} from "@provena/application";
import {
  candidateImportExecuteRequestedEnvelopeSchema,
  candidateImportExecuteRequestedEventName,
} from "@provena/contracts";
import type { CandidateImportWorkerRepository } from "@provena/database";

import { fanOutPersistedSourcingEvaluations } from "./execute-sourcing-run";

export const candidateImportExecuteRequestedEvent = eventType(
  candidateImportExecuteRequestedEventName,
  { schema: candidateImportExecuteRequestedEnvelopeSchema, version: "1" },
);

export interface CandidateImportExecutionStore
  extends
    CandidateImportWorkerRepository,
    SourcingEvaluationDeliveryStore,
    SourcingRunReconciliationStore {}

/**
 * Reload, resolve, and settle private row evidence inside one sensitive step.
 * The step result is counts-only, so names, URLs, profiles, and receipts never
 * enter event history or logs.
 */
export function createExecuteCandidateImport(
  inngest: Inngest,
  store: CandidateImportExecutionStore,
  provider: CandidateImportLookupPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "execute-candidate-import-v1",
      name: "Resolve and score a persisted candidate import",
      retries: 5,
      triggers: [candidateImportExecuteRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const parsed = candidateImportExecuteRequestedEnvelopeSchema.safeParse(
        event.data,
      );
      if (!parsed.success)
        throw new NonRetriableError("candidate_import_invalid_event");
      const data = parsed.data;
      const registered = await step.run(
        "register-candidate-import",
        async () => {
          try {
            return await store.registerCandidateImportWorkflow({
              correlationId: data.correlationId,
              expectedCompanyId: data.companyId,
              expectedRoleId: data.roleId,
              importId: data.recordId,
              outboxEventId: data.outboxEventId,
              workflowRunId: runId,
            });
          } catch {
            throw new Error("candidate_import_registration_unavailable");
          }
        },
      );
      if (
        registered.outcome !== "registered" &&
        registered.outcome !== "replayed"
      )
        return Object.freeze({
          importId: data.recordId,
          outcome: registered.outcome,
        });

      const resolved = await step.run(
        "resolve-private-candidate-import-rows",
        async () => {
          const page = await store.loadCandidateImportWorkPage({
            correlationId: data.correlationId,
            expectedGeneration: registered.generation,
            importId: data.recordId,
            maximumRows: 50,
          });
          if (page.outcome !== "ready") {
            if (page.outcome === "stale" || page.outcome === "not_found")
              return Object.freeze({
                failedCount: 0,
                outcome: page.outcome,
                pendingCount: 0,
                succeededCount: 0,
              });
            throw new Error("candidate_import_work_unavailable");
          }
          let failedCount = page.failedCount;
          let pendingCount = page.pendingCount;
          let succeededCount = page.succeededCount;
          for (const row of page.rows) {
            const admissionInput = {
              correlationId: data.correlationId,
              expectedGeneration: registered.generation,
              importId: data.recordId,
              importRowId: row.importRowId,
              rowRevisionId: row.rowRevisionId,
            };
            let admission =
              await store.admitCandidateImportLookup(admissionInput);
            // The ordinary two-second endpoint spacing is bounded here. Longer
            // waits re-enter this same durable admission on SDK transport retry.
            for (
              let wait = 0;
              admission.outcome === "wait" && wait < 3;
              wait += 1
            ) {
              const retryAfterMs = admission.retryAfterMs;
              await new Promise((done) => setTimeout(done, retryAfterMs));
              admission =
                await store.admitCandidateImportLookup(admissionInput);
            }
            if (admission.outcome === "wait")
              throw new Error("candidate_import_rate_wait");
            if (
              admission.outcome === "stale" ||
              admission.outcome === "inactive" ||
              admission.outcome === "retry_exhausted"
            )
              throw new NonRetriableError("candidate_import_admission_refused");
            const selectedProvider =
              admission.outcome === "calling"
                ? provider
                : admission.outcome === "uncertain"
                  ? {
                      lookupExactNameAndCompany: async () => {
                        throw new Error("provider_call_ambiguous");
                      },
                    }
                  : unavailableCandidateImportLookup;
            const resolution =
              admission.outcome === "selected"
                ? {
                    errorCode: null,
                    profile: admission.profile,
                    profileChecksum: admission.profileChecksum,
                    resolution: "matched" as const,
                    receipt: {
                      sourceReceiptId: admission.sourceReceiptId,
                      requestHash: admission.requestHash,
                      endpoint: "search" as const,
                      requestCardinality: 2 as const,
                      maximumCreditsMilli: 60,
                      providerDispatched: false,
                      creditsUsedMilli: null,
                      usageOutcome: "not_dispatched" as const,
                      providerRequestId: null,
                      cursorState: null,
                      totalCount: null,
                      evidence: null,
                      evidenceChecksum: null,
                    },
                  }
                : await resolveCandidateImportRow(
                    selectedProvider,
                    row.normalized,
                  );
            const fence =
              admission.outcome === "calling" ||
              admission.outcome === "uncertain"
                ? admission
                : null;
            if (
              fence !== null &&
              fence.requestHash !== resolution.receipt.requestHash
            )
              throw new Error("candidate_import_request_mismatch");
            const receipt =
              fence !== null
                ? {
                    ...resolution.receipt,
                    attemptId: fence.attemptId,
                    claimToken: fence.claimToken,
                  }
                : resolution.receipt;
            const settled = await store.settleCandidateImportRow({
              correlationId: data.correlationId,
              errorCode: resolution.errorCode,
              expectedGeneration: registered.generation,
              importId: data.recordId,
              importRowId: row.importRowId,
              profile: resolution.profile,
              profileChecksum: resolution.profileChecksum,
              receipt,
              resolution: resolution.resolution,
              rowRevisionId: row.rowRevisionId,
            });
            if (settled.outcome === "settled") {
              failedCount = settled.failedCount;
              pendingCount = settled.pendingCount;
              succeededCount = settled.succeededCount;
            } else if (settled.outcome !== "already_settled") {
              throw new Error("candidate_import_settlement_unavailable");
            }
          }
          return Object.freeze({
            failedCount,
            outcome: "settled" as const,
            pendingCount,
            succeededCount,
          });
        },
      );
      if (resolved.outcome !== "settled")
        return Object.freeze({
          importId: data.recordId,
          outcome: resolved.outcome,
        });
      if (resolved.pendingCount !== 0)
        throw new Error("candidate_import_page_bound_exceeded");
      if (resolved.succeededCount === 0)
        return Object.freeze({
          failedCount: resolved.failedCount,
          importId: data.recordId,
          outcome: "requires_repair" as const,
        });

      const surfaced = await step.run(
        "surface-candidate-import-results",
        async () => {
          const value = await store.surfaceCandidateImportResults({
            correlationId: data.correlationId,
            expectedGeneration: registered.generation,
            importId: data.recordId,
            maximumRows: 50,
          });
          if (value.outcome === "unavailable")
            throw new Error("candidate_import_surface_unavailable");
          return value;
        },
      );
      if (surfaced.outcome !== "completed")
        return Object.freeze({
          importId: data.recordId,
          outcome: surfaced.outcome,
        });

      const delivery = await fanOutPersistedSourcingEvaluations(store, step, {
        completionRevision: surfaced.completionRevision,
        correlationId: data.correlationId,
        roleId: data.roleId,
        sourcingRunId: surfaced.sourcingRunId,
      });
      const reconciled = await step.run(
        "reconcile-candidate-import-run",
        async () => {
          const value = await reconcileSourcingRun(store, {
            correlationId: data.correlationId,
            sourcingRunId: surfaced.sourcingRunId,
          });
          if (value.outcome === "unavailable")
            throw new Error("candidate_import_reconcile_unavailable");
          return value;
        },
      );
      return Object.freeze({
        evaluationDeliveryCount: delivery.deliveredCount ?? 0,
        failedCount: resolved.failedCount,
        importId: data.recordId,
        outcome: delivery.outcome,
        runState:
          reconciled.outcome === "reconciled"
            ? reconciled.status
            : reconciled.outcome,
        succeededCount: resolved.succeededCount,
      });
    },
  );
}
