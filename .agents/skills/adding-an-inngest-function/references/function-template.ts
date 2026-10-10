// Source: apps/workflows/src/inngest/classify-reply.ts (trimmed, names
// generalised to Example*). A reference, not built code: ports and schemas
// named here stand in for the application and contracts exports you create.
// Keep the shape: factory, versioned id, explicit retries and concurrency,
// onFailure that dead-letters inside step.run, one sensitive step.run, and
// terminal outcomes that return instead of throwing.
//
// Contents: event trigger, deadLetterExample (named helper),
// settleExampleFailure (lease polling), createExample (the factory).
import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  runExample,
  type DeadLetterExamplePortResult,
  type ExampleJobStorePort,
  type ExampleModelPort,
} from "@provena/application";
import {
  exampleRunRequestedEnvelopeSchema,
  exampleRunRequestedEventName,
} from "@provena/contracts";

export const exampleRunRequestedEvent = eventType(
  exampleRunRequestedEventName,
  { schema: exampleRunRequestedEnvelopeSchema, version: "1" },
);

type ExampleWorkerStore = Pick<
  ExampleJobStorePort,
  "claimExample" | "completeExample" | "deadLetterExample" | "failExample"
>;

/**
 * The retries-exhausted state as a named function, so a test can reach it; the
 * SDK does not expose the derived failure function to a test engine.
 *
 * An envelope that no longer parses is `not_found`: guessing at a record id
 * would dead-letter somebody else's job. `onFailure` receives the original
 * IDs-only event, never the claim token, so the database's job lock and live
 * lease check are the fence.
 */
export async function deadLetterExample(
  database: Pick<ExampleWorkerStore, "deadLetterExample">,
  eventData: unknown,
): Promise<DeadLetterExamplePortResult> {
  const original = exampleRunRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterExample(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one SDK attempt. While the job still holds a live
 * claim it waits through each lease before terminalising, so a claimant that
 * finishes during the wait wins and an abandoned final claim becomes visible
 * as retries exhausted.
 */
export async function settleExampleFailure(
  deadLetter: (attempt: number) => Promise<DeadLetterExamplePortResult>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * State why the attempt is one `step.run`: it is one sensitive operation, the
 * claim reloads personal data, and Inngest persists step inputs and outputs.
 * The step returns identifiers and flags only. State why the concurrency key
 * is the one it is.
 */
export function createExample(
  inngest: Inngest,
  database: ExampleWorkerStore,
  model: ExampleModelPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.companyId", limit: 2 }],
      id: "example-v1",
      name: "Run an Example",
      onFailure: async ({ event, step }) => {
        return settleExampleFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-example${suffix}`, () =>
              deadLetterExample(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-example-lease"
                : `wait-for-example-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 5,
      triggers: [exampleRunRequestedEvent],
    },
    async ({ event, step }) => {
      return step.run("run-and-persist", async () => {
        const attempt = await runExample(database, model, event.data.recordId);
        // A retryable failure is already recorded; throwing only asks for the
        // next attempt. A terminal one returns, so no retry is spent on a
        // refusal, invalid output or missing configuration.
        if (attempt.outcome === "retryable_failure") {
          if (attempt.retryAt !== null) {
            throw new RetryAfterError(
              "example_claim_busy",
              afterLease(attempt.retryAt),
            );
          }
          throw new Error("example_retryable");
        }
        return attempt;
      });
    },
  );
}
