"use server";

import "server-only";

import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import type { SendLinkedInTriageReplyActionState } from "./linkedin-reply-action-state";
import { linkedInReplyBodyProblem } from "./linkedin-reply-view-model";
import {
  notEnabled,
  refreshTriage,
  refused,
  runTriageCommand,
  stale,
} from "./triage-command-runner.server";
import {
  linkedInManualReplyEnabled,
  triageInboxEnabled,
} from "./triage-runtime-availability.server";

/**
 * PRO-619: queue one reply in a LinkedIn conversation, from the original
 * verified hiring manager's account. `private.request_linkedin_triage_reply`
 * owns authorization, locking, replay, one live send per conversation and
 * every admission refusal; this module guards the Member, validates what the
 * browser posted and names the outcome. Nothing here contacts HeyReach: the
 * request appends an outbox row inside the command, woken after commit, and
 * the worker decides again before it dispatches.
 */

// Generous against the 4,000-character limit so whitespace padding reaches
// the normalised check rather than failing as malformed.
const maximumRawTextLength = 16_000;

const sendSchema = z
  .object({
    bodyText: z.string().max(maximumRawTextLength),
    conversationId: z.guid(),
    expectedLatestMessageId: z.guid().nullable(),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
  })
  .strict();

function blocked(
  reason: Extract<
    SendLinkedInTriageReplyActionState,
    { status: "blocked" }
  >["reason"],
): SendLinkedInTriageReplyActionState {
  return Object.freeze({ reason, status: "blocked" as const });
}

const changed = Object.freeze({ status: "changed" as const });
const queued = Object.freeze({ status: "queued" as const });

export async function sendLinkedInTriageReplyAction(
  input: unknown,
): Promise<SendLinkedInTriageReplyActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const replyEnabled = linkedInManualReplyEnabled();
  if (!replyEnabled) return blocked("reply_disabled");
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  switch (linkedInReplyBodyProblem(parsed.data.bodyText)) {
    case "empty":
      return refused("body_empty");
    case "too_long":
      return refused("body_too_long");
    case "control":
      return refused("body_control");
    case null:
      break;
  }

  const state = await runTriageCommand<SendLinkedInTriageReplyActionState>(
    member,
    "send_linkedin_reply",
    async (database, actor, correlationId) => {
      const result = await database.requestLinkedInTriageReply({
        actor,
        // The door normalises again and is the authority; the raw text goes
        // so its refusal and this module's can never disagree silently.
        bodyText: parsed.data.bodyText,
        conversationId: parsed.data.conversationId,
        correlationId,
        expectedLatestMessageId: parsed.data.expectedLatestMessageId,
        expectedLockVersion: parsed.data.expectedLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        replyEnabled,
      });
      switch (result.outcome) {
        case "queued":
          // A replay's event was woken by the request that wrote it.
          if (!result.replayed) {
            scheduleCommittedOutboxWake({
              correlationId,
              outboxEventId: result.outboxEventId,
            });
          }
          return queued;
        case "lock_conflict":
        case "thread_changed":
          return changed;
        case "reply_disabled":
        case "send_in_flight":
          return blocked(result.outcome);
        case "refused":
          return blocked(result.refusalCode);
        case "thread_closed":
        case "thread_unmatched":
        case "channel_unsupported":
          return stale;
        case "invalid_body":
        case "invalid_request":
          return refused("invalid");
        case "idempotency_conflict":
        case "not_found":
          return refused(result.outcome);
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (state.status !== "error" || state.code === "not_found") refreshTriage();
  return state;
}
