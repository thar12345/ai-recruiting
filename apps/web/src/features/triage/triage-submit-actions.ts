"use server";

import "server-only";

import {
  validateTriageDraftComplaint,
  type TriageDraftComplaintResult,
} from "@provena/domain";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";
import { slackCardImageChecker } from "@/server/slack-card-image-check";

import { toSubmitNoteDraftState } from "./submit-note-draft";
import {
  submitNoteMaxLength,
  type LoadSubmitCardPreviewActionState,
  type SubmitCardImageVerdict,
  type SubmitCardPreview,
  type SubmitTranscriptPreview,
  type LoadSubmitNoteDraftStateActionState,
  type RequestSubmitNoteDraftActionState,
  type SubmitFromTriageActionState,
} from "./triage-action-state";
import {
  notEnabled,
  refreshTriage,
  refused,
  runTriageCommand,
  stale,
} from "./triage-command-runner.server";
import { triageInboxEnabled } from "./triage-runtime-availability.server";

/**
 * Submit (`screens.md` §I). The protected functions own authorization,
 * locking, replay, the one-live-draft rule, the complaint allow-list and the
 * held submission with its transcript snapshot; this module guards the
 * Member, validates what the browser posted and says what the dialog should
 * draw. Nothing here contacts a provider: a draft request appends an outbox
 * row inside the command and only wakes the dispatcher after commit, and a
 * submission waits as `awaiting_delivery` until Slack delivery exists.
 *
 * Every action refuses with `not_enabled` while `TRIAGE_INBOX_ENABLED` is off,
 * before the Member guard or any database handle.
 */

const draftKind = "submission_note";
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

const submitSchema = z
  .object({
    conversationId: z.guid(),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
    noteText: z.string().max(maximumRawTextLength),
    // A page loaded before the preview shipped posts no choice; it keeps the
    // logo, as it always did.
    removeEmployerLogo: z.boolean().default(false),
    sourceDraftId: z.guid().nullable(),
  })
  .strict();

/** The draft read the dialog polls every three seconds while a job is live. */
export async function loadSubmitNoteDraftStateAction(
  conversationId: unknown,
): Promise<LoadSubmitNoteDraftStateActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = z.guid().safeParse(conversationId);
  if (!parsed.success) return refused("not_found");

  return runTriageCommand<LoadSubmitNoteDraftStateActionState>(
    member,
    "load_note_draft",
    async (database, actor) => {
      const result = await database.loadMessageDraftState({
        actor,
        conversationId: parsed.data,
        draftKind,
      });
      switch (result.outcome) {
        case "loaded":
          return Object.freeze({
            ...toSubmitNoteDraftState(result),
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

/**
 * The Slack card Submit would post, read through the same actor and thread
 * checks as Submit. It reads stored state only and never calls Slack.
 */
export async function loadSubmitCardPreviewAction(
  conversationId: unknown,
): Promise<LoadSubmitCardPreviewActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = z.guid().safeParse(conversationId);
  if (!parsed.success) return refused("not_found");

  const state = await runTriageCommand<
    | Exclude<LoadSubmitCardPreviewActionState, { status: "loaded" }>
    | Readonly<{
        card: SubmitCardPreview;
        status: "read";
        transcript: SubmitTranscriptPreview;
      }>
  >(
    member,
    "load_card_preview",
    async (database, actor) => {
      const result = await database.loadTriageSubmissionCardPreview({
        actor,
        conversationId: parsed.data,
      });
      switch (result.outcome) {
        case "loaded":
          return Object.freeze({
            card: result.card,
            status: "read" as const,
            transcript: result.transcript,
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
  if (state.status !== "read") return state;
  // Outside the database command: the images are checked over the network.
  const { employerLogoUrl, photoUrl } = state.card.presentation;
  const [photo, logo] = await Promise.all([
    photoUrl === null ? null : checkCardImage(photoUrl),
    employerLogoUrl === null ? null : checkCardImage(employerLogoUrl),
  ]);
  return Object.freeze({
    card: state.card,
    imageChecks: Object.freeze({ logo, photo }),
    status: "loaded" as const,
    transcript: state.transcript,
  });
}

async function checkCardImage(
  imageUrl: string,
): Promise<SubmitCardImageVerdict> {
  try {
    return await slackCardImageChecker.check(imageUrl);
  } catch {
    return "unverified";
  }
}

type ComplaintRefusal = Extract<
  RequestSubmitNoteDraftActionState,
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
 * A first draft, or a regeneration that records what was wrong as a
 * `draft_regenerate` feedback event against the draft it replaces.
 */
export async function requestSubmitNoteDraftAction(
  input: unknown,
): Promise<RequestSubmitNoteDraftActionState> {
  if (!triageInboxEnabled()) return notEnabled;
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

  const state = await runTriageCommand<RequestSubmitNoteDraftActionState>(
    member,
    "request_note_draft",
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
        case "no_profile_snapshot":
          return Object.freeze({
            reason: "no_profile" as const,
            status: "failed" as const,
          });
        // The note prompt is seeded inactive; it reads as not configured.
        case "prompt_unavailable":
          return Object.freeze({
            reason: "not_configured" as const,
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
 * Records the submission and holds it for delivery (S7–S10). The candidacy
 * stays `replied`; the thread closes as Submitted.
 */
export async function submitFromTriageAction(
  input: unknown,
): Promise<SubmitFromTriageActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const noteText = parsed.data.noteText.trim();
  if (noteText === "" || noteText.length > submitNoteMaxLength) {
    return refused("invalid");
  }

  const state = await runTriageCommand<SubmitFromTriageActionState>(
    member,
    "submit",
    async (database, actor, correlationId) => {
      const result = await database.submitFromTriage({
        actor,
        conversationId: parsed.data.conversationId,
        correlationId,
        expectedLockVersion: parsed.data.expectedLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        noteText,
        removeEmployerLogo: parsed.data.removeEmployerLogo,
        sourceDraftId: parsed.data.sourceDraftId,
      });
      switch (result.outcome) {
        case "submitted":
          return Object.freeze({
            status: "submitted" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "triage_conflict":
          return Object.freeze({
            lastActorDisplayName: result.lastActorDisplayName,
            status: "conflict" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "thread_closed":
        case "thread_unmatched":
          return stale;
        case "draft_not_usable":
        case "draft_already_submitted":
          return refused("draft_not_usable");
        case "client_passed_for_role":
        case "intro_already_sent":
        case "submission_in_flight":
        case "role_brain_unapproved":
        case "channel_unsupported":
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
    state.status === "submitted" ||
    state.status === "stale" ||
    (state.status === "error" &&
      (state.code === "not_found" || state.code === "submission_in_flight"))
  ) {
    refreshTriage();
  }
  return state;
}
