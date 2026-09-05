import { eventType, type Inngest } from "inngest";
import { randomUUID } from "node:crypto";

import {
  runRoleBrainGeneration,
  type RoleBrainExtractorPort,
  type RoleBrainGenerationPort,
} from "@provena/application";
import { roleBrainGenerationRequestedEnvelopeSchema } from "@provena/contracts";

export const roleBrainGenerationRequestedEvent = eventType(
  "provena/role-brain.generate.requested.v1",
  { schema: roleBrainGenerationRequestedEnvelopeSchema, version: "1" },
);

export function createGenerateRoleBrain(
  inngest: Inngest,
  database: RoleBrainGenerationPort,
  extractor: RoleBrainExtractorPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-role-brain-v1",
      name: "Generate grounded Role Brain",
      onFailure: async ({ event, step }) => {
        const original = roleBrainGenerationRequestedEnvelopeSchema.safeParse(
          event.data.event.data,
        );
        if (!original.success) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        return step.run("dead-letter-role-brain-generation", () =>
          database.deadLetterRoleBrainGeneration(original.data.recordId),
        );
      },
      retries: 5,
      triggers: [roleBrainGenerationRequestedEvent],
    },
    async ({ event, step }) => {
      const result = await step.run(
        "extract-and-persist-role-brain",
        async () => {
          const attempt = await runRoleBrainGeneration(
            database,
            extractor,
            event.data.recordId,
            randomUUID(),
          );
          if (attempt.outcome === "retryable_failure") {
            throw new Error("role_brain_generation_retryable");
          }
          return attempt;
        },
      );
      return result;
    },
  );
}
