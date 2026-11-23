import {
  linkedInTriageReplyRefusalCodes,
  type LinkedInTriageReplyClaimRefusalCode,
  type LinkedInTriageReplyFailureCode,
  type LinkedInTriageReplyRefusalCode,
  type LinkedInTriageReplyState,
  type LinkedInTriageReplyUnknownCode,
} from "../linkedin-reply/ports.ts";
import type { TriageActor } from "./ports.ts";

/**
 * PRO-619's web doors: a Member replies in Triage as the original verified
 * LinkedIn hiring manager, in the existing provider conversation. The shapes
 * mirror `private.request_linkedin_triage_reply` and
 * `private.load_linkedin_triage_reply_state` (schema 449) exactly; business
 * refusals are outcomes, never thrown. The codes and states are the worker
 * port's, so the two sides cannot drift.
 */

/** Why the read says the composer is closed: the thread's own facts first. */
export const linkedInTriageReplyComposerRefusalCodes = Object.freeze([
  "thread_unmatched",
  "thread_closed",
  "send_in_flight",
  ...linkedInTriageReplyRefusalCodes,
] as const);

export type LinkedInTriageReplyComposerRefusalCode =
  (typeof linkedInTriageReplyComposerRefusalCodes)[number];

export type LinkedInTriageReplySend = Readonly<{
  acceptedAt: string | null;
  authorMemberId: string;
  authorName: string | null;
  bodyText: string;
  completedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  /** Set on `failed` only. */
  failureCode: LinkedInTriageReplyFailureCode | null;
  possibleDispatchAt: string | null;
  /** Set on `refused` only. */
  refusalCode: LinkedInTriageReplyClaimRefusalCode | null;
  sendId: string;
  sentMessageId: string | null;
  state: LinkedInTriageReplyState;
  /** Set from `unknown` onward. */
  unknownCode: LinkedInTriageReplyUnknownCode | null;
}>;

export type LoadLinkedInTriageReplyStateQuery = Readonly<{
  actor: TriageActor;
  conversationId: string;
}>;

export type LoadLinkedInTriageReplyStateResult =
  | Readonly<{
      composer: Readonly<
        | { available: true; refusalCode: null }
        | {
            available: false;
            refusalCode: LinkedInTriageReplyComposerRefusalCode;
          }
      >;
      conversationId: string;
      latestMessageId: string | null;
      lockVersion: number;
      originalSenderName: string | null;
      outcome: "loaded";
      /** Newest first, at most twenty. */
      sends: readonly LinkedInTriageReplySend[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "channel_unsupported";
    }>;

export type RequestLinkedInTriageReplyCommand = Readonly<{
  actor: TriageActor;
  /** The Member's text; the door normalises and bounds it again. */
  bodyText: string;
  conversationId: string;
  correlationId: string;
  expectedLatestMessageId: string | null;
  expectedLockVersion: number;
  idempotencyKey: string;
  /** `HEYREACH_MANUAL_REPLY_ENABLED`, passed because the database cannot read it. */
  replyEnabled: boolean;
}>;

export type RequestLinkedInTriageReplyResult =
  | Readonly<{
      lockVersion: number;
      outboxEventId: string;
      outcome: "queued";
      /** True when this is the stored response to an earlier identical request. */
      replayed: boolean;
      sendId: string;
    }>
  | Readonly<{ lockVersion: number; outcome: "lock_conflict" }>
  | Readonly<{ latestMessageId: string | null; outcome: "thread_changed" }>
  | Readonly<{ outcome: "send_in_flight"; sendId: string }>
  | Readonly<{
      outcome: "refused";
      refusalCode: LinkedInTriageReplyRefusalCode;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "invalid_body"
        | "not_found"
        | "channel_unsupported"
        | "idempotency_conflict"
        | "thread_unmatched"
        | "thread_closed"
        | "reply_disabled";
    }>;

export interface LinkedInTriageReplyWebPort {
  loadLinkedInTriageReplyState(
    query: LoadLinkedInTriageReplyStateQuery,
  ): Promise<LoadLinkedInTriageReplyStateResult>;
  requestLinkedInTriageReply(
    command: RequestLinkedInTriageReplyCommand,
  ): Promise<RequestLinkedInTriageReplyResult>;
}
