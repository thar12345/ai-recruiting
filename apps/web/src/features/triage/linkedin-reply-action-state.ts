import type { LinkedInReplyBlockReason } from "./linkedin-reply-view-model";

/**
 * What `sendLinkedInTriageReplyAction` answers. Apart from the action module
 * so the composer imports it without that module's `server-only` imports.
 *
 * Nothing here means "sent": `queued` is durable intent only. The thread's
 * next read shows Sending…, Sent, Delivered on LinkedIn, Not sent or May have
 * been sent, from what the stored row records.
 */
export type SendLinkedInTriageReplyInput = Readonly<{
  bodyText: string;
  conversationId: string;
  /** The newest message the composer's read saw; null when it saw none. */
  expectedLatestMessageId: string | null;
  expectedLockVersion: number;
  /** One per composer mount and text: a retry after `unavailable` replays. */
  idempotencyKey: string;
}>;

export type SendLinkedInTriageReplyActionState =
  | Readonly<{ status: "queued" }>
  /**
   * A message arrived or another Member moved the thread since it loaded.
   * Nothing was queued; the text is kept and the read is refreshed.
   */
  | Readonly<{ status: "changed" }>
  /** `thread_closed`, `thread_unmatched` or no longer a LinkedIn thread. */
  | Readonly<{ status: "stale" }>
  | Readonly<{ reason: LinkedInReplyBlockReason; status: "blocked" }>
  | Readonly<{
      code:
        | "not_enabled"
        | "not_found"
        | "unavailable"
        | "invalid"
        | "idempotency_conflict"
        | "body_empty"
        | "body_too_long"
        | "body_control";
      status: "error";
    }>;
