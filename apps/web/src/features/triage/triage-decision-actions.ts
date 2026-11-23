"use server";

import "server-only";

import {
  validateTriageDeclineReason,
  validateTriageNotInterestedReason,
  type TriageDecisionReasonResult,
} from "@provena/domain";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  CloseTriageThreadNotInterestedActionState,
  DeclineTriageThreadActionState,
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
 * Decline and Not interested (`screens.md` §G, §H). The protected functions
 * own authorization, locking, replay, the reason allow-list and, for Not
 * interested, the Company suppression written in the same transaction; this
 * module guards the Member, validates what the browser posted and says what
 * the dialog should draw. Nothing here contacts a provider: the suppression
 * queues the provider stop, and Sending's read-back settles it.
 *
 * Both refuse with `not_enabled` while `TRIAGE_INBOX_ENABLED` is off, before
 * the Member guard or any database handle.
 */

// The SQL bound on how many chips one decision may carry.
const maximumChips = 32;
// Generous against the domain's 2,000-character trimmed limit, so whitespace
// padding reaches the domain check rather than failing as malformed.
const maximumRawTextLength = 8_000;

const decisionSchema = z
  .object({
    chips: z.array(z.string().min(1).max(64)).max(maximumChips),
    conversationId: z.guid(),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
    text: z.string().max(maximumRawTextLength),
  })
  .strict();

type ReasonRefusal = Extract<
  DeclineTriageThreadActionState,
  { status: "error" }
>;

/** The domain's own refusal, drawn before any database handle is opened. */
function reasonRefusal(
  result: Extract<TriageDecisionReasonResult, { ok: false }>,
): ReasonRefusal {
  switch (result.code) {
    case "reason_required":
      return refused("reason_required");
    case "text_too_long":
      return refused("text_too_long");
    // The screen offers only codes it knows, so either is a malformed post.
    case "unknown_chip":
    case "duplicate_chip":
      return refused("invalid");
  }
}

export async function declineTriageThreadAction(
  input: unknown,
): Promise<DeclineTriageThreadActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  // Anti-pattern ids are allowed through here; the command checks them
  // against the Role Brain's current version.
  const reason = validateTriageDeclineReason({
    antiPatternItemIds: parsed.data.chips.filter(
      (chip) => z.guid().safeParse(chip).success,
    ),
    chips: parsed.data.chips,
    text: parsed.data.text,
  });
  if (!reason.ok) return reasonRefusal(reason);

  const state = await runTriageCommand<DeclineTriageThreadActionState>(
    member,
    "decline",
    async (database, actor, correlationId) => {
      const result = await database.declineTriageThread({
        actor,
        chips: reason.chips,
        conversationId: parsed.data.conversationId,
        correlationId,
        expectedLockVersion: parsed.data.expectedLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        text: reason.text,
      });
      switch (result.outcome) {
        case "declined":
          return Object.freeze({
            status: "declined" as const,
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
        case "unknown_chip":
          return refused("stale_reason");
        case "reason_required":
        case "text_too_long":
        case "idempotency_conflict":
        case "not_found":
          return refused(result.outcome);
        case "duplicate_chip":
        case "invalid_request":
          return refused("invalid");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (
    state.status === "declined" ||
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}

export async function closeTriageThreadNotInterestedAction(
  input: unknown,
): Promise<CloseTriageThreadNotInterestedActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const reason = validateTriageNotInterestedReason({
    chips: parsed.data.chips,
    text: parsed.data.text,
  });
  if (!reason.ok) return reasonRefusal(reason);

  const state =
    await runTriageCommand<CloseTriageThreadNotInterestedActionState>(
      member,
      "close_not_interested",
      async (database, actor, correlationId) => {
        const result = await database.closeTriageThreadNotInterested({
          actor,
          chips: reason.chips,
          conversationId: parsed.data.conversationId,
          correlationId,
          expectedLockVersion: parsed.data.expectedLockVersion,
          idempotencyKey: parsed.data.idempotencyKey,
          text: reason.text,
        });
        switch (result.outcome) {
          // An already-suppressed Person still closes; the audit says which.
          case "closed_not_interested":
            return Object.freeze({
              status: "closed_not_interested" as const,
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
          case "no_suppression_identifier":
          case "reason_required":
          case "text_too_long":
          case "idempotency_conflict":
          case "not_found":
            return refused(result.outcome);
          case "unknown_chip":
          case "duplicate_chip":
          case "invalid_request":
            return refused("invalid");
          case "actor_forbidden":
            return refused("unavailable");
        }
      },
      refused("unavailable"),
      refused("linkedin_control_incomplete"),
    );
  if (
    state.status === "closed_not_interested" ||
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}
