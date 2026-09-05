import { eventType, type Inngest } from "inngest";
import { randomUUID } from "node:crypto";

import {
  runRoleBrainDiff,
  type RoleBrainDiffExtractorPort,
  type RoleBrainDiffPort,
} from "@provena/application";
import { roleBrainDiffRequestedEnvelopeSchema } from "@provena/contracts";

export const roleBrainDiffRequestedEvent = eventType(
  "provena/role-brain.diff.requested.v1",
  { schema: roleBrainDiffRequestedEnvelopeSchema, version: "1" },
);

export function createGenerateRoleBrainDiff(
  inngest: Inngest,
  database: RoleBrainDiffPort,
  extractor: RoleBrainDiffExtractorPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-role-brain-diff-v1",
      name: "Generate grounded weekly Role Brain diff",
      onFailure: async ({ event, step }) => {
        const original = roleBrainDiffRequestedEnvelopeSchema.safeParse(
          event.data.event.data,
        );
        if (!original.success) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        return step.run("dead-letter-role-brain-diff", () =>
          database.deadLetterRoleBrainDiff(original.data.recordId),
        );
      },
      retries: 5,
      triggers: [roleBrainDiffRequestedEvent],
    },
    async ({ event, step }) =>
      step.run("extract-and-persist-role-brain-diff", async () => {
        const attempt = await runRoleBrainDiff(
          database,
          extractor,
          event.data.recordId,
          randomUUID(),
        );
        if (attempt.outcome === "retryable_failure") {
          throw new Error("role_brain_diff_retryable");
        }
        return attempt;
      }),
  );
}
