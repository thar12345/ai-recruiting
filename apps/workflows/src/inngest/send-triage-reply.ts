import { eventType, RetryAfterError, type Inngest } from "inngest";

import {
  sendTriageReply,
  type SendTriageReplyPorts,
  type SendTriageReplyResult,
} from "@provena/application";
import {
  triageReplySendRequestedEnvelopeSchema,
  triageReplySendRequestedEventName,
} from "@provena/contracts";

import { workflowsLogger } from "../observability";

export const triageReplySendRequestedEvent = eventType(
  triageReplySendRequestedEventName,
  { schema: triageReplySendRequestedEnvelopeSchema, version: "1" },
);

export type SendTriageReplyRuntime = Readonly<{
  /** `isTriageReplySendAvailable`: all three gates, read once per request. */
  available: boolean;
  ports: Omit<SendTriageReplyPorts, "now">;
}>;

export type SendTriageReplyStepResult =
  SendTriageReplyResult | Readonly<{ outcome: "not_enabled" }>;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);

/**
 * One delivery's attempt, as a named function a test can reach. With reply
 * sending unavailable nothing is claimed: the send stays queued for the
 * reconcile sweep to pick up once every gate is on, and no suppression or
 * mailbox check is spent on a call that cannot be made.
 */
export async function runSendTriageReply(
  runtime: SendTriageReplyRuntime,
  sendId: string,
  now: () => Date = () => new Date(),
): Promise<SendTriageReplyStepResult> {
  if (!runtime.available) return Object.freeze({ outcome: "not_enabled" });
  return sendTriageReply({ ...runtime.ports, now }, { sendId });
}

/**
 * Architecture §3.7. One reply send per delivery, at most once.
 *
 * The attempt is one `step.run` because it is one sensitive operation: the
 * claim hands over the Member's text and the mailbox person, and Inngest
 * persists step outputs, so the step returns an outcome and codes only. The
 * provider call happens inside the claimed effect and outside any database
 * transaction. A retry never resends: the effect row makes a second call
 * impossible, and a claim whose lease lapsed after the call settles the send
 * ambiguous for reconciliation.
 *
 * Concurrency is one per send, so a duplicated delivery waits for the first
 * rather than racing it to the claim.
 */
export function createSendTriageReply(
  inngest: Inngest,
  runtime: SendTriageReplyRuntime,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 4 }, { key: "event.data.recordId", limit: 1 }],
      id: "send-triage-reply-v1",
      name: "Send a Triage reply",
      // Retries exhausted leaves the send as it stands. Without the claim
      // token nothing here can settle it, and nothing may send it: a lapsed
      // claim is settled by the next claim, which reads the effect row, and a
      // queued send by the reconcile sweep.
      onFailure: async ({ event, step }) =>
        step.run("record-triage-reply-send-exhausted", () => {
          const original = triageReplySendRequestedEnvelopeSchema.safeParse(
            event.data.event.data,
          );
          workflowsLogger.warn(
            {
              send_id: original.success ? original.data.recordId : null,
            },
            "triage_reply_send_retries_exhausted",
          );
          return Object.freeze({ outcome: "left_for_reconciliation" as const });
        }),
      retries: 3,
      triggers: [triageReplySendRequestedEvent],
    },
    async ({ event, step }) =>
      step.run("send-reply", async () => {
        const result = await runSendTriageReply(runtime, event.data.recordId);
        if (result.outcome === "busy") {
          throw new RetryAfterError(
            "triage_reply_send_claim_busy",
            afterLease(result.retryAt),
          );
        }
        return result;
      }),
  );
}
