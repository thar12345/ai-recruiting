"use server";

import "server-only";

import {
  linkedInReplyQuarantineNoteMaxLength,
  type ResolveLinkedInReplyQuarantineCommand,
} from "@provena/application";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  ResolveLinkedInReviewActionState,
  ResolveLinkedInReviewInput,
} from "./linkedin-review-action-state";
import {
  notEnabled,
  refreshTriage,
  refused,
  runTriageCommand,
} from "./triage-command-runner.server";
import { triageInboxEnabled } from "./triage-runtime-availability.server";

/**
 * The LinkedIn review panel in Unmatched. `resolve_linkedin_reply_quarantine`
 * owns authorization, the offered choices, the optimistic version, replay and
 * the capture a link runs; this module guards the Member, validates what the
 * browser posted and says what the panel should draw. A dismissal resumes
 * nothing, and a link never sends anything on LinkedIn.
 */

// Generous against the door's bound, so padding reaches the trimmed check
// rather than failing as malformed.
const noteMaximumRawLength = 8_000;

const resolveSchema = z
  .object({
    enrollmentId: z.guid().nullable(),
    expectedVersion: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
    kind: z.enum(["dismiss", "link"]),
    note: z.string().max(noteMaximumRawLength),
    observationId: z.guid(),
  })
  .strict()
  .refine((input) =>
    input.kind === "link"
      ? input.enrollmentId !== null && input.note === ""
      : input.enrollmentId === null,
  );

export async function resolveLinkedInReviewAction(
  input: ResolveLinkedInReviewInput,
): Promise<ResolveLinkedInReviewActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = resolveSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const note = parsed.data.note.trim();
  if ([...note].length > linkedInReplyQuarantineNoteMaxLength) {
    return refused("note_too_long");
  }
  const decision: ResolveLinkedInReplyQuarantineCommand["decision"] =
    parsed.data.kind === "link" && parsed.data.enrollmentId !== null
      ? { enrollmentId: parsed.data.enrollmentId, kind: "link" }
      : { kind: "dismiss", note: note === "" ? null : note };

  const state = await runTriageCommand<ResolveLinkedInReviewActionState>(
    member,
    "resolve_linkedin_review",
    async (database, actor, correlationId) => {
      const result = await database.resolveLinkedInReplyQuarantine({
        actor,
        correlationId,
        decision,
        expectedVersion: parsed.data.expectedVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        observationId: parsed.data.observationId,
      });
      switch (result.outcome) {
        case "resolved": {
          if (result.decision === "dismiss") {
            return Object.freeze({ status: "dismissed" as const });
          }
          // The link is stored. Whether its conversation opens yet decides
          // only whether the panel offers it, so a failed read offers none.
          let conversationReadable = false;
          try {
            const thread = await database.loadTriageThread({
              actor,
              conversationId: result.conversationId,
            });
            conversationReadable = thread.outcome === "loaded";
          } catch {
            conversationReadable = false;
          }
          return Object.freeze({
            conversationId: result.conversationId,
            conversationReadable,
            status: "linked" as const,
          });
        }
        case "quarantine_conflict":
          return refused("conflict");
        case "already_resolved":
          return refused("already_resolved");
        case "enrollment_not_offered":
          return refused("choice_not_offered");
        case "incomplete":
          return refused("incomplete");
        case "idempotency_conflict":
          return refused("idempotency_conflict");
        case "not_found":
          return refused("not_found");
        case "invalid_request":
          return refused("invalid");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
    refused("incomplete"),
  );
  if (
    state.status !== "error" ||
    state.code === "conflict" ||
    state.code === "already_resolved" ||
    state.code === "choice_not_offered" ||
    state.code === "not_found"
  ) {
    try {
      refreshTriage();
    } catch {
      // A confirmed resolution stands; the next refresh redraws it.
    }
  }
  return state;
}
