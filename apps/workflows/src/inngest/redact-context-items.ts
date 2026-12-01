import { randomUUID } from "node:crypto";

import { cron, type Inngest } from "inngest";

import {
  deleteExpiredClientContextRecords,
  processClientContextDeletionRequests,
  redactExpiredClientContext,
  type ClientContextRetentionPort,
} from "@provena/application";

export const contextRetentionSchedule = "*/5 * * * *";
export const contextRetentionItemBatchSize = 10;
export const contextRetentionRecordBatchSize = 500;
export const contextRetentionMaximumCalls = 30;
export const contextRetentionDeadlineMilliseconds = 120_000;

type BatchResult = Readonly<{
  /** Whether the call changed anything, so a call that only found work held by others stops the pass. */
  progressed: boolean;
  hasMore: boolean;
}>;

/**
 * Calls a door again while it says more work waits and the last call changed something, up to
 * `contextRetentionMaximumCalls` calls or the deadline. A refused answer throws a fixed message, so
 * the step fails and retries instead of reporting work it did not do. The deadline is read inside
 * the step, so a retry measures its own time.
 */
async function drain(
  monotonicNow: () => number,
  call: () => Promise<BatchResult | null>,
): Promise<{ calls: number; hasMore: boolean }> {
  const startedAt = monotonicNow();
  let calls = 0;
  let hasMore = false;
  while (
    calls < contextRetentionMaximumCalls &&
    monotonicNow() - startedAt < contextRetentionDeadlineMilliseconds
  ) {
    const result = await call();
    if (result === null)
      throw new Error("The context retention pass was refused.");
    calls += 1;
    hasMore = result.hasMore;
    if (!result.hasMore || !result.progressed) break;
  }
  return { calls, hasMore };
}

/**
 * Carries out what a client asked for and keeps raw client text to its lifetime. Every five minutes,
 * in every environment and whether or not MCP Connect is on, because text already stored must still
 * be redacted when the connector is switched off. Three steps, each in its own boundary so a failure
 * in one repeats neither of the others: pending deletion requests, so a request recorded by a Member
 * is carried out within one tick; items past their retention date, and the dates themselves; and rows
 * that outlived their purpose (items that never finished arriving, old refusal and call-log rows,
 * expired idempotency records, unconsumed authorization requests). Each step calls its door in small
 * batches until the door says nothing is left, no call changed anything, 30 calls were made or 120
 * seconds passed, and the next tick carries on. Every door re-reads its own due rows, so a retry or
 * a second run changes nothing twice. The step outputs hold counts and a flag, never an identifier.
 */
export function createRedactContextItems(
  inngest: Inngest,
  database: Pick<
    ClientContextRetentionPort,
    | "processContextDeletionRequests"
    | "redactExpiredContextItems"
    | "deleteExpiredContextRecords"
  >,
  newCorrelationId: () => string = randomUUID,
  monotonicNow: () => number = () => performance.now(),
) {
  return inngest.createFunction(
    {
      id: "redact-context-items-v1",
      name: "Redact client context past retention and on request",
      concurrency: 1,
      retries: 3,
      triggers: [cron(contextRetentionSchedule)],
    },
    async ({ step }) => {
      const deletionRequests = await step.run(
        "process-context-deletion-requests",
        async () => {
          let completedCount = 0;
          let itemCount = 0;
          let purgedCount = 0;
          const drained = await drain(monotonicNow, async () => {
            const result = await processClientContextDeletionRequests(
              database,
              {
                limit: contextRetentionItemBatchSize,
                correlationId: newCorrelationId(),
              },
            );
            if (result.outcome !== "processed") return null;
            completedCount += result.completedCount;
            itemCount += result.itemCount;
            purgedCount += result.purgedCount;
            return {
              progressed:
                result.completedCount + result.itemCount + result.purgedCount >
                0,
              hasMore: result.hasMore,
            };
          });
          return {
            completedCount,
            itemCount,
            purgedCount,
            hasMore: drained.hasMore,
          };
        },
      );
      const retention = await step.run(
        "redact-expired-context-items",
        async () => {
          let datedCount = 0;
          let clearedCount = 0;
          let redactedCount = 0;
          const drained = await drain(monotonicNow, async () => {
            const result = await redactExpiredClientContext(database, {
              limit: contextRetentionItemBatchSize,
              correlationId: newCorrelationId(),
            });
            if (result.outcome !== "redacted") return null;
            datedCount += result.datedCount;
            clearedCount += result.clearedCount;
            redactedCount += result.redactedCount;
            return {
              progressed:
                result.datedCount + result.clearedCount + result.redactedCount >
                0,
              hasMore: result.hasMore,
            };
          });
          return {
            datedCount,
            clearedCount,
            redactedCount,
            hasMore: drained.hasMore,
          };
        },
      );
      const expiredRecords = await step.run(
        "delete-expired-context-records",
        async () => {
          let receivingItemCount = 0;
          let refusalCount = 0;
          let callCount = 0;
          let idempotencyRecordCount = 0;
          let authorizationRequestCount = 0;
          let questionTextCount = 0;
          const drained = await drain(monotonicNow, async () => {
            const result = await deleteExpiredClientContextRecords(database, {
              limit: contextRetentionRecordBatchSize,
              correlationId: newCorrelationId(),
            });
            if (result.outcome !== "deleted") return null;
            receivingItemCount += result.receivingItemCount;
            refusalCount += result.refusalCount;
            callCount += result.callCount;
            idempotencyRecordCount += result.idempotencyRecordCount;
            authorizationRequestCount += result.authorizationRequestCount;
            questionTextCount += result.questionTextCount;
            return {
              progressed:
                result.receivingItemCount +
                  result.refusalCount +
                  result.callCount +
                  result.idempotencyRecordCount +
                  result.authorizationRequestCount +
                  result.questionTextCount >
                0,
              hasMore: result.hasMore,
            };
          });
          return {
            receivingItemCount,
            refusalCount,
            callCount,
            idempotencyRecordCount,
            authorizationRequestCount,
            questionTextCount,
            hasMore: drained.hasMore,
          };
        },
      );
      return { deletionRequests, retention, expiredRecords };
    },
  );
}
