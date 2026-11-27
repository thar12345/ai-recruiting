import { randomUUID } from "node:crypto";

import { eventType, type Inngest } from "inngest";

import {
  captureClientCompanyStage,
  runCompanyBrainGeneration,
  type AutonomousSourcingClientCaptureDependencies,
  type CompanyBrainGenerationPort,
  type CompanyBrainResearchPort,
} from "@provena/application";
import { companyBrainGenerationRequestedEnvelopeSchema } from "@provena/contracts";

import { workflowsLogger } from "../observability";

export const companyBrainGenerationRequestedEvent = eventType(
  "provena/company-brain.generate.requested.v1",
  { schema: companyBrainGenerationRequestedEnvelopeSchema, version: "1" },
);

export interface GenerateCompanyBrainDependencies {
  readonly claimToken: () => string;
}

const productionDependencies: GenerateCompanyBrainDependencies = Object.freeze({
  claimToken: randomUUID,
});

function inactiveResult(
  jobId: string,
  outcome: "already_terminal" | "not_found",
) {
  return Object.freeze({
    contentState: null,
    itemCount: 0,
    jobId,
    outcome,
    sourceCount: 0,
    versionId: null,
  });
}

/**
 * The lookups that read the client Company's size, funding and growth once its Brain is
 * written: the Exa company lookup and its gate, the stage doors and the growth port.
 */
export type ClientStageCapture = AutonomousSourcingClientCaptureDependencies;

/** Company-only generator registered by the workflows composition root. */
export function createGenerateCompanyBrain(
  inngest: Inngest,
  database: CompanyBrainGenerationPort,
  research: CompanyBrainResearchPort,
  clientStage: ClientStageCapture,
  dependencies: GenerateCompanyBrainDependencies = productionDependencies,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.companyId", limit: 1 }],
      id: "generate-company-brain-v1",
      name: "Generate source-grounded Company Brain",
      onFailure: async ({ event, step }) => {
        const original =
          companyBrainGenerationRequestedEnvelopeSchema.safeParse(
            event.data.event.data,
          );
        if (!original.success) {
          return Object.freeze({ outcome: "not_eligible" as const });
        }
        return step.run("dead-letter-company-brain-generation", () =>
          database.deadLetterCompanyBrainGeneration({
            jobId: original.data.recordId,
            outboxEventId: original.data.outboxEventId,
            workflowRunId: event.data.run_id,
          }),
        );
      },
      retries: 5,
      triggers: [companyBrainGenerationRequestedEvent],
    },
    async ({ event, runId, step }) => {
      const registered = await step.run(
        "register-company-brain-workflow-run",
        () =>
          database.registerCompanyBrainWorkflowRun({
            jobId: event.data.recordId,
            outboxEventId: event.data.outboxEventId,
            workflowRunId: runId,
          }),
      );
      if (
        registered.outcome !== "registered" &&
        registered.outcome !== "replayed"
      ) {
        return inactiveResult(
          event.data.recordId,
          registered.outcome === "not_found" ? "not_found" : "already_terminal",
        );
      }

      const generated = await step.run(
        "research-and-persist-company-brain",
        async () => {
          const result = await runCompanyBrainGeneration(database, research, {
            claimToken: dependencies.claimToken(),
            jobId: event.data.recordId,
            outboxEventId: event.data.outboxEventId,
            workflowRunId: runId,
          });
          if (
            result.outcome === "retryable_failure" ||
            result.outcome === "busy"
          ) {
            throw new Error("company_brain_generation_retryable");
          }
          return result;
        },
      );

      // The client's stage is read once its Brain is written. The Brain is complete
      // either way: a capture that fails is logged and the next Brain job tries again,
      // and a Role cannot run a cycle until a stage is known.
      if (generated.outcome === "completed") {
        await step.run("capture-client-stage", async () => {
          try {
            const captured = await captureClientCompanyStage(clientStage, {
              correlationId: event.data.correlationId,
              jobRunId: event.data.recordId,
            });
            workflowsLogger.info(
              {
                growth_read: captured.growthRead,
                job_run_id: event.data.recordId,
                outcome: captured.outcome,
              },
              "company_brain_client_stage_capture",
            );
            return { outcome: captured.outcome };
          } catch {
            workflowsLogger.warn(
              { job_run_id: event.data.recordId },
              "company_brain_client_stage_capture_failed",
            );
            return { outcome: "unavailable" as const };
          }
        });
      }
      return generated;
    },
  );
}
