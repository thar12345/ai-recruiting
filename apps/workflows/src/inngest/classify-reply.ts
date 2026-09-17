import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  runReplyClassification,
  type DeadLetterReplyClassificationPortResult,
  type ReplyClassificationJobStorePort,
  type ReplyClassifierPort,
} from "@provena/application";
import {
  triageClassificationRunRequestedEnvelopeSchema,
  triageClassificationRunRequestedEventName,
} from "@provena/contracts";

export const triageClassificationRunRequestedEvent = eventType(
  triageClassificationRunRequestedEventName,
  { schema: triageClassificationRunRequestedEnvelopeSchema, version: "1" },
);

type ReplyClassificationWorkerStore = Pick<
  ReplyClassificationJobStorePort,
  | "claimReplyClassification"
  | "completeReplyClassification"
  | "deadLetterReplyClassification"
  | "failReplyClassification"
>;

/**
 * The retries-exhausted state, as a named function a test can reach; the SDK
 * does not expose the derived failure function to a test engine.
 *
 * An envelope that no longer parses is `not_found`: guessing at a record id
 * would dead-letter somebody else's job. `onFailure` receives the original
 * IDs-only event, never the claim token, so the database's job lock and live
 * lease check are the fence.
 */
export async function deadLetterReplyClassification(
  database: Pick<
    ReplyClassificationWorkerStore,
    "deadLetterReplyClassification"
  >,
  eventData: unknown,
): Promise<DeadLetterReplyClassificationPortResult> {
  const original =
    triageClassificationRunRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterReplyClassification(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one SDK attempt. While the job still holds a live
 * claim it waits through each lease before terminalising, so a claimant that
 * finishes during the wait wins and an abandoned final claim becomes visible as
 * retries exhausted rather than classifying forever.
 */
export async function settleReplyClassificationFailure(
  deadLetter: (
    attempt: number,
  ) => Promise<DeadLetterReplyClassificationPortResult>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * Requirements T28, architecture §3.2. One classification attempt per delivery.
 *
 * The attempt is one `step.run` because it is one sensitive operation: the
 * claim reloads the thread's bodies and Inngest persists step inputs and
 * outputs, so splitting it would put a candidate's words into run history. The
 * step returns identifiers and flags only.
 *
 * Concurrency is per Company so one busy client cannot hold every slot; the
 * one-live-job index already makes a second delivery for the same reply find
 * nothing to claim.
 */
export function createClassifyReply(
  inngest: Inngest,
  database: ReplyClassificationWorkerStore,
  classifier: ReplyClassifierPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.companyId", limit: 2 }],
      id: "classify-reply-v1",
      name: "Classify a Triage reply",
      onFailure: async ({ event, step }) => {
        return settleReplyClassificationFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-reply-classification${suffix}`, () =>
              deadLetterReplyClassification(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-reply-classification-lease"
                : `wait-for-reply-classification-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 5,
      triggers: [triageClassificationRunRequestedEvent],
    },
    async ({ event, step }) => {
      return step.run("classify-and-persist", async () => {
        const attempt = await runReplyClassification(
          database,
          classifier,
          event.data.recordId,
        );
        // A retryable failure is already recorded; throwing only asks for the
        // next attempt. A terminal one returns, so no retry is spent on a
        // refusal, invalid output or missing configuration.
        if (attempt.outcome === "retryable_failure") {
          if (attempt.retryAt !== null) {
            throw new RetryAfterError(
              "reply_classification_claim_busy",
              afterLease(attempt.retryAt),
            );
          }
          throw new Error("reply_classification_retryable");
        }
        return attempt;
      });
    },
  );
}
