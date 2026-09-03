import { randomUUID } from "node:crypto";

import { eventType, type Inngest } from "inngest";

import {
  runCompanyBrainGeneration,
  type CompanyBrainGenerationPort,
  type CompanyBrainResearchPort,
} from "@provena/application";
import { companyBrainGenerationRequestedEnvelopeSchema } from "@provena/contracts";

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

/** Factory only: P1 deliberately does not add this function to the live route. */
export function createGenerateCompanyBrain(
  inngest: Inngest,
  database: CompanyBrainGenerationPort,
  research: CompanyBrainResearchPort,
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

      return step.run("research-and-persist-company-brain", async () => {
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
      });
    },
  );
}
