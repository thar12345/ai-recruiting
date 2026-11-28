import { randomUUID } from "node:crypto";
import { cron, eventType, RetryAfterError, type Inngest } from "inngest";

import {
  LinkedInTriageReplyRetryableError,
  sendLinkedInTriageReply,
  type HeyReachReplyPort,
  type LinkedInTriageReplyStorePort,
  type ProviderIdempotencyPort,
  type SendLinkedInTriageReplyResult,
} from "@provena/application";
import {
  linkedInReplySendRequestedEnvelopeSchema,
  linkedInReplySendRequestedEventName,
} from "@provena/contracts";

export const linkedInReplySendRequestedEvent = eventType(
  linkedInReplySendRequestedEventName,
  { schema: linkedInReplySendRequestedEnvelopeSchema, version: "1" },
);

export type LinkedInReplyRuntime = Readonly<{
  store: LinkedInTriageReplyStorePort;
  idempotency: ProviderIdempotencyPort;
  /** Null unless `HEYREACH_MANUAL_REPLY_ENABLED`, key and workspace are set. */
  provider: HeyReachReplyPort | null;
  workspaceId: string | null;
  /** Sha256 of the composed key, checked by the dispatch mark against the
   * credential the delivery authority is bound to. Null with the gate off. */
  credentialSha256: string | null;
}>;

const afterLease = (retryAt: string) => new Date(Date.parse(retryAt) + 1_000);
export const linkedInReplySweepLimit = 50;
export const linkedInReplyRedeliveryLimit = 10;

/**
 * One delivery's attempt. With the gate off nothing is claimed: the send stays
 * queued and its admission is not spent. Throws carry codes only, so no
 * database or provider text reaches run history.
 */
export async function runSendLinkedInReply(
  runtime: LinkedInReplyRuntime,
  sendId: string,
  now: () => Date = () => new Date(),
): Promise<SendLinkedInTriageReplyResult> {
  const { provider, workspaceId, credentialSha256 } = runtime;
  if (provider === null || workspaceId === null || credentialSha256 === null)
    return Object.freeze({ outcome: "not_enabled" });
  try {
    return await sendLinkedInTriageReply(
      {
        canDispatch: () => true,
        credentialSha256,
        idempotency: runtime.idempotency,
        now,
        provider,
        store: runtime.store,
        workspaceId,
      },
      { sendId, claimToken: randomUUID() },
    );
  } catch (error) {
    throw new Error(
      error instanceof LinkedInTriageReplyRetryableError
        ? error.message
        : "linkedin_reply_send_failed",
    );
  }
}

/**
 * Sends one manual LinkedIn reply from Triage, at most once. One `step.run`
 * because the claim hands over the Member's text and the provider conversation;
 * the step returns codes only. A retry never resends: a claim whose lease lapsed
 * after the possible-dispatch mark settles the send `unknown`, and the effect
 * row makes a second call impossible. Three retries cover transient database
 * failures before the mark. Concurrency is one per send so a duplicated
 * delivery waits rather than racing the claim, and two overall because each
 * reply is an interactive single-message call. A reply refused for the
 * sender's spent message budget (`deferred_budget`) returns without throwing:
 * the database put it back to queued, no HeyReach call happened, and the
 * five-minute sweep redelivers it once its budget day opens. No tight retry.
 */
export function createSendLinkedInReply(
  inngest: Inngest,
  runtime: LinkedInReplyRuntime,
) {
  return inngest.createFunction(
    {
      concurrency: [{ limit: 2 }, { key: "event.data.recordId", limit: 1 }],
      id: "send-linkedin-reply-v1",
      name: "Send a LinkedIn reply from Triage",
      retries: 3,
      triggers: [linkedInReplySendRequestedEvent],
    },
    async ({ event, step }) =>
      step.run("send-linkedin-reply", async () => {
        const result = await runSendLinkedInReply(runtime, event.data.recordId);
        if (result.outcome === "busy")
          throw new RetryAfterError(
            "linkedin_reply_claim_busy",
            afterLease(result.retryAt),
          );
        // `deferred_budget` and every other terminal code return as-is.
        return result;
      }),
  );
}

export type LinkedInReplyRedeliveryCounts = Readonly<
  Record<SendLinkedInTriageReplyResult["outcome"] | "errored", number>
>;

/**
 * Provider-free housekeeping every five minutes, then, only while the gate is
 * on, a bounded retry of queued sends whose delivery found the gate off or
 * failed before claiming. Every redelivered attempt goes through the same
 * claim fence, so it can never race a live delivery into a second call. Zero
 * retries: the next sweep resumes from PostgreSQL. Concurrency 1 keeps a
 * single sweeper.
 */
export function createSweepLinkedInReplies(
  inngest: Inngest,
  runtime: LinkedInReplyRuntime,
) {
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "sweep-linkedin-replies-v1",
      name: "Sweep LinkedIn replies from Triage",
      retries: 0,
      triggers: [cron("*/5 * * * *")],
    },
    async ({ step }) => {
      const swept = await step.run("sweep-linkedin-replies", async () => {
        try {
          return await runtime.store.sweepLinkedInTriageReplies({
            limit: linkedInReplySweepLimit,
          });
        } catch {
          throw new Error("linkedin_reply_sweep_failed");
        }
      });
      if (
        runtime.provider === null ||
        runtime.workspaceId === null ||
        runtime.credentialSha256 === null
      )
        return { swept, redelivered: null };
      const redelivered = await step.run(
        "redeliver-linkedin-replies",
        async () => {
          let due;
          try {
            due = await runtime.store.listLinkedInTriageRepliesDue({
              limit: linkedInReplyRedeliveryLimit,
            });
          } catch {
            throw new Error("linkedin_reply_due_list_failed");
          }
          if (due.outcome !== "listed") return { outcome: due.outcome };
          const counts: Record<string, number> = {};
          for (const send of due.sends.slice(0, linkedInReplyRedeliveryLimit)) {
            let outcome: keyof LinkedInReplyRedeliveryCounts;
            try {
              outcome = (await runSendLinkedInReply(runtime, send.sendId))
                .outcome;
            } catch {
              outcome = "errored";
            }
            counts[outcome] = (counts[outcome] ?? 0) + 1;
          }
          return { outcome: "listed" as const, counts };
        },
      );
      return { swept, redelivered };
    },
  );
}
