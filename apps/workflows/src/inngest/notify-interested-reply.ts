import {
  interestedReplyAlertResumeLimit,
  postInterestedReplyAlert,
  type DeadLetterInterestedReplyAlertResult,
  type InterestedReplyAlertPorts,
  type InterestedReplyAlertResult,
} from "@provena/application";
import {
  interestedReplyNotifyRequestedEnvelopeSchema,
  interestedReplyNotifyRequestedEventName,
} from "@provena/contracts";
import {
  cron,
  eventType,
  NonRetriableError,
  RetryAfterError,
  type Inngest,
} from "inngest";

export const interestedReplyNotifyRequestedEvent = eventType(
  interestedReplyNotifyRequestedEventName,
  { schema: interestedReplyNotifyRequestedEnvelopeSchema, version: "1" },
);

/** The sweep that finds a lost or dead-lettered outbox event. */
export const notifyInterestedReplySchedule = "*/5 * * * *";
/**
 * Six Slack attempts per event, the first and five retries, about half an
 * hour apart in all; then the row is dead-lettered and the failed run reaches
 * Sentry.
 */
export const notifyInterestedReplyRetries = 5;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * The retries-exhausted state, as a named function a test can reach. An
 * envelope that no longer parses (including a cron run's) is `not_found`:
 * guessing at a record id would dead-letter another conversation's alert.
 */
export async function deadLetterInterestedReplyAlert(
  ports: Pick<InterestedReplyAlertPorts, "store">,
  eventData: unknown,
): Promise<DeadLetterInterestedReplyAlertResult> {
  const original =
    interestedReplyNotifyRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success)
    return Object.freeze({ outcome: "not_found" as const });
  return ports.store.deadLetterInterestedReplyAlert(original.data.recordId);
}

/** Waits through a live lease so a claimant that finishes meanwhile wins. */
export async function settleInterestedReplyAlertFailure(
  deadLetter: (
    attempt: number,
  ) => Promise<DeadLetterInterestedReplyAlertResult>,
  sleepUntil: (date: Date, attempt: number) => Promise<unknown>,
) {
  for (let attempt = 0; ; attempt += 1) {
    const result = await deadLetter(attempt);
    if (result.outcome !== "busy") return result;
    await sleepUntil(afterLease(result.retryAt), attempt);
  }
}

async function attempt(
  ports: InterestedReplyAlertPorts,
  notificationId: string,
): Promise<InterestedReplyAlertResult> {
  try {
    return await postInterestedReplyAlert(ports, notificationId);
  } catch {
    // Inngest serialises an error and its cause into run history, and a
    // failure can carry query values, so only the code is kept.
    throw new Error("interested_reply_alert_failed");
  }
}

/**
 * Posts the internal interested-reply alert to the one configured Provena
 * channel. Classification wrote the row and its event in the transaction
 * that applied the label, so a Slack failure here never touches the reply,
 * its label or the Triage thread.
 *
 * The claim reads the candidate's name, the reply text and the rest inside
 * one `step.run`, and the step returns outcome codes only, so no personal data
 * enters run history. Retries are database-backed and cheap; a retry after an
 * unknown Slack outcome may post twice, which is preferred to a missed reply.
 * Concurrency is one run per alert and four overall: the volume is a handful
 * of replies a day and Slack's per-channel posting limit is about one a second.
 *
 * The five-minute cron resumes a pending alert whose event was lost or
 * dead-lettered by the outbox, or whose event run released it for retry; the
 * claim dead-letters an alert after ten attempts across both paths.
 */
export function createNotifyInterestedReply(
  inngest: Inngest,
  ports: InterestedReplyAlertPorts,
) {
  return inngest.createFunction(
    {
      id: "notify-interested-reply-v1",
      name: "Notify Slack of an interested reply",
      retries: notifyInterestedReplyRetries,
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      triggers: [
        interestedReplyNotifyRequestedEvent,
        cron(notifyInterestedReplySchedule),
      ],
      onFailure: async ({ event, step }) =>
        settleInterestedReplyAlertFailure(
          (count) =>
            step.run(
              count === 0
                ? "dead-letter-interested-reply-alert"
                : `dead-letter-interested-reply-alert-after-lease-${count}`,
              () =>
                deadLetterInterestedReplyAlert(ports, event.data.event.data),
            ),
          (date, count) =>
            step.sleepUntil(
              count === 0
                ? "wait-for-interested-reply-alert-lease"
                : `wait-for-interested-reply-alert-lease-${count}`,
              date,
            ),
        ),
    },
    async ({ event, step }) => {
      if (event.name === interestedReplyNotifyRequestedEventName) {
        const parsed = interestedReplyNotifyRequestedEnvelopeSchema.safeParse(
          event.data,
        );
        if (!parsed.success)
          throw new NonRetriableError("interested_reply_event_invalid");
        return step.run("post-interested-reply-alert", async () => {
          const result = await attempt(ports, parsed.data.recordId);
          if (result.outcome === "busy" && result.retryAt !== undefined)
            throw new RetryAfterError(
              "interested_reply_alert_claim_busy",
              afterLease(result.retryAt),
            );
          if (result.outcome === "retry")
            throw new RetryAfterError(
              `interested_reply_alert_retry:${result.reasonCode ?? "unknown"}`,
              `${Math.max(1, result.retryAfterSeconds ?? 60)}s`,
            );
          return result;
        });
      }

      const ids = await step.run("list-interested-reply-alerts-to-resume", () =>
        ports.store.listInterestedReplyAlertsToResume(
          interestedReplyAlertResumeLimit,
        ),
      );
      const outcomes: Record<string, number> = {};
      for (const id of ids) {
        // A failed resume stays pending with its next attempt time; the next
        // sweep tries again, so one bad row does not stop the batch.
        const result = await step.run(
          `resume-interested-reply-alert-${id}`,
          async () => (await attempt(ports, id)).outcome,
        );
        outcomes[result] = (outcomes[result] ?? 0) + 1;
      }
      return { resumed: ids.length, outcomes };
    },
  );
}
