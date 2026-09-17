import { eventType, type Inngest } from "inngest";

import {
  acceptReplyHandoff,
  type OperatorAlertPort,
  type ReplyIntakeStorePort,
} from "@provena/application";
import { replyClassificationRequestedEnvelopeSchema } from "@provena/contracts";

export const replyClassificationRequestedEvent = eventType(
  "provena/reply.classify.requested.v1",
  { schema: replyClassificationRequestedEnvelopeSchema, version: "1" },
);

/**
 * The failure handler's behaviour, as a named function a test can reach: the
 * SDK derives the handler's own function from `onFailure` and does not expose
 * it to a test engine.
 *
 * The task names the reply only through its dedupe key and the delivery's
 * outbox row, and `accept_reply_handoff` completes it once a later delivery or
 * the sweep accepts the reply. The handoff itself stays pending, so Sending's
 * recovery redelivers it; raising the task changes nothing about that. An
 * envelope that no longer parses identifies no reply and raises nothing.
 */
export async function raiseTriageIntakeFailure(
  alerts: OperatorAlertPort,
  eventData: unknown,
): Promise<Readonly<{ outcome: "not_found" | "raised" }>> {
  const original =
    replyClassificationRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  await alerts.raise({
    dedupeKey: `triage_intake_failed:${original.data.recordId}`,
    reasonCode: "triage_intake_failed",
    subjectId: original.data.outboxEventId,
    subjectType: "outbox_event",
    type: "manual_triage",
  });
  return Object.freeze({ outcome: "raised" as const });
}

/**
 * Triage's consumer of Sending's reply handoff (architecture §3.1).
 *
 * Acceptance is one database transaction, so it is one `step.run`. The step
 * answers with outcomes and the echoed generation only; the reply's body,
 * sender and thread never leave PostgreSQL. Every answer the command gives is
 * terminal and returns: a redelivered or older generation is
 * `already_accepted` with `stale_generation` recorded on the reply, not an
 * error. Only a database failure throws, which is what spends a retry.
 *
 * The key serialises deliveries of one reply, so two generations of the same
 * handoff never race each other into the candidacy lock.
 *
 * `classifierEnabled` is whether classification can actually run (the gate and
 * the key): it decides whether intake requests a classification, never whether
 * the reply is accepted.
 */
export function createAcceptReply(
  inngest: Inngest,
  database: OperatorAlertPort & ReplyIntakeStorePort,
  classifierEnabled: boolean,
  now: () => Date = () => new Date(),
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 10 }, { key: "event.data.recordId", limit: 1 }],
      id: "accept-reply-v1",
      name: "Accept a reply handoff into Triage",
      onFailure: async ({ event, step }) => {
        return step.run("raise-triage-intake-failure", () =>
          raiseTriageIntakeFailure(database, event.data.event.data),
        );
      },
      retries: 5,
      triggers: [replyClassificationRequestedEvent],
    },
    async ({ event, step }) => {
      return step.run("accept-reply-handoff", async () => {
        const accepted = await acceptReplyHandoff(
          { store: database },
          {
            classifierEnabled,
            correlationId: event.data.correlationId,
            dispatchGeneration: event.data.dispatchGeneration,
            messageId: event.data.recordId,
            now: now(),
          },
        );
        return {
          acknowledgement: accepted.acknowledgement,
          classificationState: accepted.classificationState,
          dispatchGeneration: accepted.dispatchGeneration,
          outcome: accepted.outcome,
        };
      });
    },
  );
}
