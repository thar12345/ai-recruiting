import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  runMessageDraft,
  type DeadLetterMessageDraftPortResult,
  type MessageDraftStorePort,
  type MessageDrafterPort,
} from "@provena/application";
import {
  messageDraftGenerateRequestedEnvelopeSchema,
  messageDraftGenerateRequestedEventName,
} from "@provena/contracts";

export const messageDraftGenerateRequestedEvent = eventType(
  messageDraftGenerateRequestedEventName,
  { schema: messageDraftGenerateRequestedEnvelopeSchema, version: "1" },
);

type MessageDraftWorkerStore = Pick<
  MessageDraftStorePort,
  | "claimMessageDraft"
  | "completeMessageDraft"
  | "deadLetterMessageDraft"
  | "failMessageDraft"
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
export async function deadLetterMessageDraft(
  database: Pick<MessageDraftWorkerStore, "deadLetterMessageDraft">,
  eventData: unknown,
): Promise<DeadLetterMessageDraftPortResult> {
  const original =
    messageDraftGenerateRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return database.deadLetterMessageDraft(original.data.recordId);
}

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * A failure handler has one SDK attempt. While the job still holds a live
 * claim it waits through each lease before terminalising, so a claimant that
 * finishes during the wait wins and an abandoned final claim becomes visible as
 * retries exhausted rather than drafting forever.
 */
export async function settleMessageDraftFailure(
  deadLetter: (attempt: number) => Promise<DeadLetterMessageDraftPortResult>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

/**
 * Architecture §3.5. One drafting attempt per delivery, for a submission note
 * or a candidate reply.
 *
 * The attempt is one `step.run` because it is one sensitive operation: the
 * claim reloads the profile snapshot and the thread's bodies, and Inngest
 * persists step inputs and outputs, so splitting it would put a candidate's
 * words or the draft into run history. The step returns identifiers and flags
 * only.
 *
 * Concurrency is one per Role, so a CPL regenerating on one Role cannot hold
 * every slot; the one-live-job index per candidacy and kind already makes a
 * second delivery for the same job find nothing to claim.
 * Five retries bound provider failures and unsupported submission-note
 * sentences; each attempt reclaims the durable job and reruns grounding.
 */
export function createGenerateMessageDraft(
  inngest: Inngest,
  database: MessageDraftWorkerStore,
  drafter: MessageDrafterPort,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.roleId", limit: 1 }],
      id: "generate-message-draft-v1",
      name: "Draft a Triage message",
      onFailure: async ({ event, step }) => {
        return settleMessageDraftFailure(
          (attempt) => {
            const suffix = attempt === 0 ? "" : `-after-lease-${attempt}`;
            return step.run(`dead-letter-message-draft${suffix}`, () =>
              deadLetterMessageDraft(database, event.data.event.data),
            );
          },
          (date, attempt) =>
            step.sleepUntil(
              attempt === 0
                ? "wait-for-message-draft-lease"
                : `wait-for-message-draft-lease-${attempt}`,
              date,
            ),
        );
      },
      retries: 5,
      triggers: [messageDraftGenerateRequestedEvent],
    },
    async ({ event, step }) => {
      return step.run("draft-and-persist", async () => {
        const attempt = await runMessageDraft(
          database,
          drafter,
          event.data.recordId,
        );
        // A retryable failure is already recorded; throwing only asks for the
        // next attempt. A terminal one returns, so no retry is spent on a
        // refusal, invalid output, prohibited content or missing configuration.
        if (attempt.outcome === "retryable_failure") {
          if (attempt.retryAt !== null) {
            throw new RetryAfterError(
              "message_draft_claim_busy",
              afterLease(attempt.retryAt),
            );
          }
          throw new Error("message_draft_retryable");
        }
        return attempt;
      });
    },
  );
}
