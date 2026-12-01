import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  completeContextItemExtraction,
  deadLetterContextItemExtraction,
  runContextExtractionWindow,
  startContextItemExtraction,
  type ContextItemExtractionPort,
  type ContextItemExtractorPort,
  type DeadLetterContextItemExtractionPortResult,
} from "@provena/application";
import {
  contextItemExtractionRequestedEnvelopeSchema,
  contextItemExtractionRequestedEventName,
} from "@provena/contracts";

export const contextItemExtractionRequestedEvent = eventType(
  contextItemExtractionRequestedEventName,
  { schema: contextItemExtractionRequestedEnvelopeSchema, version: "1" },
);

type ExtractionDatabase = Pick<
  ContextItemExtractionPort,
  | "beginContextExtractionWindow"
  | "completeContextItemExtraction"
  | "deadLetterContextItemExtraction"
  | "recordContextExtractionWindow"
  | "startContextItemExtraction"
>;

/** What the function returns: outcome names, ids and counts, never a fact, a quote or item text. */
export type ExtractContextItemResult = Readonly<{
  outcome: string;
  extractionId: string | null;
  windowCount: number;
  factsReturned: number;
  factsKept: number;
  buildRequestCount: number;
}>;

function summary(
  outcome: string,
  values: Partial<Omit<ExtractContextItemResult, "outcome">> = {},
): ExtractContextItemResult {
  return Object.freeze({
    outcome,
    extractionId: values.extractionId ?? null,
    windowCount: values.windowCount ?? 0,
    factsReturned: values.factsReturned ?? 0,
    factsKept: values.factsKept ?? 0,
    buildRequestCount: values.buildRequestCount ?? 0,
  });
}

/**
 * The retries-exhausted state as a named function, so a test can reach it; the SDK does not
 * expose the derived failure function to a test engine. An envelope that no longer parses is
 * `not_found`: guessing at an item id would dead-letter somebody else's attempt. The failed run's
 * id is the fence, so an attempt another run holds is left alone.
 */
export async function deadLetterContextItemExtractionAfterRetries(
  database: Pick<ExtractionDatabase, "deadLetterContextItemExtraction">,
  eventData: unknown,
  workflowRunId: unknown,
): Promise<DeadLetterContextItemExtractionPortResult> {
  const original =
    contextItemExtractionRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success)
    return Object.freeze({ outcome: "not_found" as const });
  return deadLetterContextItemExtraction(database, {
    itemId: original.data.recordId,
    workflowRunId,
  });
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * Reads one complete context item and keeps the facts a model finds in it that hold up against the
 * stored text. One run does the item: a claim step, one step per window of segments, and a
 * completion step, each safe to run twice because the database holds the attempt, its windows and
 * their results.
 *
 * A window is one step, with the doors that open it and record it and the model call between them,
 * because the item text the begin door returns must not become a step output: Inngest keeps step
 * outputs in run history. Every step returns outcome names, ids and counts, and no event, return
 * value or thrown message carries a fact, a quote or any item text.
 *
 * Retries are 3. The window calls are paid, but a repeat is safe: a retried step opens the window
 * again, the call of the failed attempt is settled, a window is called at most six times, and a
 * Company is held to a daily number of calls. A retryable failure is recorded before the step
 * throws, so the throw only asks for the next attempt; every terminal outcome returns, and the
 * attempt records its own failure. Another run holding the attempt throws `RetryAfterError` until
 * its lease lapses. Concurrency is four runs and two per Company, because each run holds a model
 * call for minutes and one Company's backlog must not take every slot; the claim, not the limit,
 * keeps two runs off one item.
 *
 * With MCP Connect off the function returns `disabled` before any step, so no item is read, no
 * model is called and no money is spent.
 */
export function createExtractContextItem(
  inngest: Inngest,
  database: ExtractionDatabase,
  extractor: ContextItemExtractorPort,
  enabled: boolean,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.companyId", limit: 2 }],
      id: "extract-context-item-v1",
      name: "Extract facts from a context item",
      onFailure: async ({ event, step }) =>
        step.run("dead-letter-context-item-extraction", () =>
          deadLetterContextItemExtractionAfterRetries(
            database,
            event.data.event.data,
            event.data.run_id,
          ),
        ),
      retries: 3,
      triggers: [contextItemExtractionRequestedEvent],
    },
    async ({ event, runId, step }) => {
      if (!enabled) return summary("disabled");

      const started = await step.run(
        "start-context-item-extraction",
        async () => {
          const result = await startContextItemExtraction(database, {
            itemId: event.data.recordId,
            outboxEventId: event.data.outboxEventId,
            workflowRunId: runId,
            correlationId: event.data.correlationId,
          });
          if (result.outcome === "busy") {
            throw new RetryAfterError(
              "context_item_extraction_busy",
              afterLease(result.retryAt),
            );
          }
          return result;
        },
      );
      if (started.outcome !== "claimed") {
        return summary(
          started.outcome,
          "extractionId" in started
            ? { extractionId: started.extractionId }
            : {},
        );
      }

      let factsReturned = 0;
      let factsKept = 0;
      for (
        let windowNumber = 1;
        windowNumber <= started.windowCount;
        windowNumber += 1
      ) {
        const window = await step.run(
          `extract-context-window-${windowNumber}`,
          async () => {
            const result = await runContextExtractionWindow(
              database,
              extractor,
              {
                extractionId: started.extractionId,
                workflowRunId: runId,
                windowNumber,
              },
            );
            if (result.outcome === "retryable_failure") {
              throw new Error("context_item_extraction_retryable");
            }
            return result;
          },
        );
        if (
          window.outcome !== "recorded" &&
          window.outcome !== "already_recorded"
        ) {
          return summary(window.outcome, {
            extractionId: started.extractionId,
            windowCount: started.windowCount,
            factsReturned,
          });
        }
        factsReturned += window.factsReturned;
        factsKept += window.factsKept;
      }

      const completed = await step.run(
        "complete-context-item-extraction",
        async () => {
          const result = await completeContextItemExtraction(database, {
            extractionId: started.extractionId,
            workflowRunId: runId,
            correlationId: event.data.correlationId,
          });
          if (result.outcome === "windows_pending") {
            throw new Error("context_item_extraction_windows_pending");
          }
          return result;
        },
      );
      if (
        completed.outcome !== "extracted" &&
        completed.outcome !== "replayed"
      ) {
        return summary(completed.outcome, {
          extractionId: started.extractionId,
          windowCount: started.windowCount,
          factsReturned,
          factsKept,
        });
      }
      return summary(completed.outcome, {
        extractionId: started.extractionId,
        windowCount: started.windowCount,
        factsReturned: completed.factsReturned,
        factsKept: completed.factsKept,
        buildRequestCount: completed.buildRequestCount,
      });
    },
  );
}
