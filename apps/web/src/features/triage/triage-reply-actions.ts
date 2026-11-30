"use server";

import "server-only";

import {
  sanitizeTriageReplyBody,
  validateTriageDraftComplaint,
  type TriageDraftComplaintResult,
  type TriageReplyBodyRefusalCode,
} from "@provena/domain";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import { toReplyDraftView } from "./reply-draft";
import type {
  DiscardReplyDraftActionState,
  LoadReplyDraftStateActionState,
  RequestReplyDraftActionState,
  SendTriageReplyActionState,
} from "./triage-action-state";
import {
  notEnabled,
  refreshTriage,
  refused,
  runTriageCommand,
  stale,
} from "./triage-command-runner.server";
import {
  triageInboxEnabled,
  triageReplySendEnabled,
} from "./triage-runtime-availability.server";

/**
 * Reply (`screens.md` §J, architecture §3.5 and §3.7). The protected functions
 * own authorization, locking, replay, one live draft and one live send per
 * candidacy, suppression, the mailbox and the provider connection; this module
 * guards the Member, validates what the browser posted and says what the
 * composer should draw. Nothing here contacts a provider: a draft request and
 * a send each append an outbox row inside the command, woken after commit.
 *
 * Every action refuses with `not_enabled` while `TRIAGE_INBOX_ENABLED` is off,
 * before the Member guard or any database handle. The drafts are refused the
 * same way while `TRIAGE_REPLY_SEND_ENABLED` is off, because no reply they
 * produce could be sent; a send then answers with its reason line instead.
 */

const draftKind = "candidate_reply";
// Generous against the domain's 2,000- and 4,000-character trimmed limits, so
// whitespace padding reaches those checks rather than failing as malformed.
const maximumRawTextLength = 16_000;

const requestSchema = z
  .object({
    complaint: z
      .object({
        chips: z.array(z.string().min(1).max(64)).max(16),
        text: z.string().max(maximumRawTextLength),
        wanted: z.string().max(maximumRawTextLength),
      })
      .strict()
      .nullable(),
    conversationId: z.guid(),
    idempotencyKey: z.guid(),
    previousDraftId: z.guid().nullable(),
  })
  .strict()
  .refine(
    (input) => (input.complaint === null) === (input.previousDraftId === null),
  );

const discardSchema = z
  .object({ draftId: z.guid(), idempotencyKey: z.guid() })
  .strict();

const sendSchema = z
  .object({
    bodyText: z.string().max(maximumRawTextLength),
    conversationId: z.guid(),
    draftId: z.guid().nullable(),
    intro: z.boolean().optional().default(false),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
  })
  .strict();

function draftsEnabled(): boolean {
  return triageInboxEnabled() && triageReplySendEnabled();
}

/** The reply draft read the composer polls every three seconds while live. */
export async function loadReplyDraftStateAction(
  conversationId: unknown,
): Promise<LoadReplyDraftStateActionState> {
  if (!draftsEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = z.guid().safeParse(conversationId);
  if (!parsed.success) return refused("not_found");

  return runTriageCommand<LoadReplyDraftStateActionState>(
    member,
    "load_reply_draft",
    async (database, actor) => {
      const result = await database.loadMessageDraftState({
        actor,
        conversationId: parsed.data,
        draftKind,
      });
      switch (result.outcome) {
        case "loaded":
          return Object.freeze({
            draft: toReplyDraftView(result),
            status: "loaded" as const,
          });
        case "thread_unmatched":
          return stale;
        case "not_found":
          return refused("not_found");
        case "actor_forbidden":
        case "invalid_request":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
}

type ComplaintRefusal = Extract<
  RequestReplyDraftActionState,
  { status: "error" }
>;

function complaintRefusal(
  result: Extract<TriageDraftComplaintResult, { ok: false }>,
): ComplaintRefusal {
  switch (result.code) {
    case "reason_required":
      return refused("reason_required");
    case "text_too_long":
      return refused("text_too_long");
    // The panel offers only the codes it knows, so either is a malformed post.
    case "unknown_complaint":
    case "duplicate_complaint":
      return refused("invalid");
  }
}

/**
 * A first reply draft, or a regeneration that records what was wrong as a
 * `draft_regenerate` feedback event against the draft it replaces.
 */
export async function requestReplyDraftAction(
  input: unknown,
): Promise<RequestReplyDraftActionState> {
  if (!draftsEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  let complaint = null;
  if (parsed.data.complaint !== null) {
    const validated = validateTriageDraftComplaint({
      complaints: parsed.data.complaint.chips,
      draftKind,
      text: parsed.data.complaint.text,
      wantedInstead: parsed.data.complaint.wanted,
    });
    if (!validated.ok) return complaintRefusal(validated);
    complaint = Object.freeze({
      structuredFeedback: validated.structuredFeedback,
      text: validated.text,
    });
  }

  const state = await runTriageCommand<RequestReplyDraftActionState>(
    member,
    "request_reply_draft",
    async (database, actor, correlationId) => {
      const result = await database.requestMessageDraft({
        actor,
        complaint,
        conversationId: parsed.data.conversationId,
        correlationId,
        draftKind,
        idempotencyKey: parsed.data.idempotencyKey,
        previousDraftId: parsed.data.previousDraftId,
      });
      switch (result.outcome) {
        case "created":
          scheduleCommittedOutboxWake({
            correlationId,
            outboxEventId: result.outboxEventId,
          });
          return Object.freeze({ status: "drafting" as const });
        // A replay's event was woken by the request that wrote it, and a live
        // job may be a sibling thread's: drafting is per candidacy.
        case "replayed":
        case "draft_in_progress":
          return Object.freeze({ status: "drafting" as const });
        // The reply prompt is seeded inactive; it reads as not configured.
        case "prompt_unavailable":
          return Object.freeze({
            reason: "not_configured" as const,
            status: "failed" as const,
          });
        // Only a note needs a profile; the reply command never answers this.
        case "no_profile_snapshot":
          return Object.freeze({
            reason: "could_not_finish" as const,
            status: "failed" as const,
          });
        case "content_unavailable":
          return Object.freeze({
            reason: "could_not_finish" as const,
            status: "failed" as const,
          });
        case "thread_closed":
        case "thread_unmatched":
          return stale;
        case "idempotency_conflict":
        case "not_found":
          return refused(result.outcome);
        case "invalid_request":
          return refused("invalid");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}

/**
 * Discard (§J): the draft the composer held is marked discarded so it is not
 * offered again. A draft that was sent, submitted or frozen on a live send
 * stays as it is.
 */
export async function discardReplyDraftAction(
  input: unknown,
): Promise<DiscardReplyDraftActionState> {
  if (!draftsEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = discardSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");

  return runTriageCommand<DiscardReplyDraftActionState>(
    member,
    "discard_reply_draft",
    async (database, actor, correlationId) => {
      const result = await database.discardMessageDraft({
        actor,
        correlationId,
        draftId: parsed.data.draftId,
        idempotencyKey: parsed.data.idempotencyKey,
      });
      switch (result.outcome) {
        case "discarded":
        case "already_discarded":
          return Object.freeze({ status: "discarded" as const });
        case "triage_conflict":
          return refused("conflict");
        case "not_found":
          return refused("not_found");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
}

const bodyRefusals: Readonly<
  Record<
    TriageReplyBodyRefusalCode,
    Extract<SendTriageReplyActionState, { status: "error" }>["code"]
  >
> = Object.freeze({
  empty: "body_empty",
  markup: "body_markup",
  too_long: "body_too_long",
  variable: "body_variable",
});

function blocked(
  reason: Extract<SendTriageReplyActionState, { status: "blocked" }>["reason"],
): SendTriageReplyActionState {
  return Object.freeze({ reason, status: "blocked" as const });
}

/**
 * Queues one reply (flow R7). Nothing is sent here: the worker claims the send,
 * checks suppression again and calls Instantly once; the thread read shows
 * whether it went.
 */
export async function sendTriageReplyAction(
  input: unknown,
): Promise<SendTriageReplyActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const replySendEnabled = triageReplySendEnabled();
  if (!replySendEnabled) return blocked("reply_send_disabled");
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const body = sanitizeTriageReplyBody(parsed.data.bodyText);
  if (!body.ok) return refused(bodyRefusals[body.code]);

  const state = await runTriageCommand<SendTriageReplyActionState>(
    member,
    "send_reply",
    async (database, actor, correlationId) => {
      const result = await database.requestTriageReplySend({
        actor,
        bodyText: body.text,
        conversationId: parsed.data.conversationId,
        correlationId,
        draftId: parsed.data.draftId,
        expectedLockVersion: parsed.data.expectedLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        intro: parsed.data.intro,
        replySendEnabled,
      });
      switch (result.outcome) {
        case "queued":
          scheduleCommittedOutboxWake({
            correlationId,
            outboxEventId: result.outboxEventId,
          });
          return Object.freeze({ status: "queued" as const });
        case "replayed":
          return Object.freeze({ status: "queued" as const });
        case "lock_conflict":
          return Object.freeze({ status: "changed" as const });
        case "mailbox_unusable":
        case "no_inbound_to_answer":
        case "person_suppressed":
        case "provider_disconnected":
        case "recipient_unverified":
        case "reply_send_disabled":
        case "send_in_flight":
        case "channel_unsupported":
          return blocked(result.outcome);
        case "thread_closed":
        case "thread_unmatched":
        case "intro_not_approved":
        case "intro_already_sent":
          return stale;
        case "invalid_body":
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
  if (
    state.status === "queued" ||
    state.status === "changed" ||
    state.status === "stale" ||
    state.status === "blocked" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}
