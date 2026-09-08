import { eventType, type Inngest } from "inngest";

import {
  sourcingRunExecuteRequestedEnvelopeSchema,
  sourcingRunExecuteRequestedEventName,
} from "@provena/contracts";

export const sourcingRunExecuteRequestedEvent = eventType(
  sourcingRunExecuteRequestedEventName,
  { schema: sourcingRunExecuteRequestedEnvelopeSchema, version: "1" },
);

export type UnavailableSourcingExecutionResult = Readonly<{
  outcome: "executor_unavailable";
  runId: string | null;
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

/**
 * Registered A5 seam while provider execution is intentionally disabled.
 * A5-06 replaces this closed result with the claim/search pipeline; no provider
 * or database capability is reachable from this composition today.
 */
export function createExecuteSourcingRun(inngest: Inngest) {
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
    async ({ event, step }) =>
      step.run("report-sourcing-executor-unavailable", () =>
        Object.freeze({
          outcome: "executor_unavailable" as const,
          runId: event.data.recordId,
        }),
      ),
  );
}
