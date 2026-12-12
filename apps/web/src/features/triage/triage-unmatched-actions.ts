"use server";

import "server-only";

import {
  unmatchedLinkCandidateQueryMaxLength,
  unmatchedLinkCandidateSearchLimit,
} from "@provena/application";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  DismissUnmatchedReplyActionState,
  ReviewHistoricalReplyActionState,
  LinkUnmatchedReplyActionState,
  SearchUnmatchedLinkCandidatesActionState,
} from "./triage-action-state";
import {
  notEnabled,
  refreshTriage,
  refused,
  runTriageCommand,
  stale,
} from "./triage-command-runner.server";
import {
  triageClassifierEnabled,
  triageInboxEnabled,
} from "./triage-runtime-availability.server";

/**
 * The Unmatched workspace (`screens.md` §K): search the receiving mailbox's
 * Role, link the reply to a published candidate, or dismiss it as not a
 * candidate. The protected functions own authorization, the Role scope, the
 * membership check, locking, replay and Sending's stop; this module guards the
 * Member, validates what the browser posted and says what the workspace should
 * draw. Nothing here contacts a provider: the link queues the reply's
 * classification and Sending's stop inside its own transaction, and the
 * dispatchers' sweeps publish both.
 *
 * Every action refuses with `not_enabled` while `TRIAGE_INBOX_ENABLED` is off,
 * before the Member guard or any database handle.
 */

// The SQL bound on a dismissal note, once trimmed.
const dismissNoteMaximumLength = 2_000;
// Generous against that bound, so padding reaches the trimmed check rather than
// failing as malformed.
const dismissNoteMaximumRawLength = 8_000;

const lockVersionSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);

const searchSchema = z
  .object({
    conversationId: z.guid(),
    query: z.string().max(unmatchedLinkCandidateQueryMaxLength).nullable(),
  })
  .strict();

const linkSchema = z
  .object({
    candidacyId: z.guid(),
    expectedLockVersion: lockVersionSchema,
    idempotencyKey: z.guid(),
    replyMessageId: z.guid(),
  })
  .strict();

const dismissSchema = z
  .object({
    conversationId: z.guid(),
    expectedLockVersion: lockVersionSchema,
    idempotencyKey: z.guid(),
    note: z.string().max(dismissNoteMaximumRawLength),
  })
  .strict();

/** A read: it never refreshes the route and never writes. */
export async function searchUnmatchedLinkCandidatesAction(
  input: unknown,
): Promise<SearchUnmatchedLinkCandidatesActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const query = parsed.data.query?.trim() ?? "";

  return runTriageCommand<SearchUnmatchedLinkCandidatesActionState>(
    member,
    "search_unmatched",
    async (database, actor) => {
      const result = await database.searchUnmatchedLinkCandidates({
        actor,
        conversationId: parsed.data.conversationId,
        limit: unmatchedLinkCandidateSearchLimit,
        query: query === "" ? null : query,
      });
      switch (result.outcome) {
        case "loaded":
          return Object.freeze({
            candidates: Object.freeze(
              result.rows.map((row) =>
                Object.freeze({
                  address: row.address,
                  candidacyId: row.candidacyId,
                  currentTitle: row.currentTitle,
                  name: row.name,
                  sameAddress: row.sameAddress,
                }),
              ),
            ),
            status: "loaded" as const,
          });
        case "role_unresolved":
          return Object.freeze({ status: "role_unresolved" as const });
        case "not_found":
          return refused("not_found");
        case "invalid_request":
          return refused("invalid");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
}

/**
 * Link. The web runtime passes the classifier gate because the database cannot
 * read it; with the gate off the linked reply is recorded as not enabled, so
 * the followed thread says so rather than classifying.
 */
export async function linkUnmatchedReplyAction(
  input: unknown,
): Promise<LinkUnmatchedReplyActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const classifierEnabled = triageClassifierEnabled();

  const state = await runTriageCommand<LinkUnmatchedReplyActionState>(
    member,
    "link_unmatched",
    async (database, actor, correlationId) => {
      const result = await database.linkUnmatchedReply({
        actor,
        candidacyId: parsed.data.candidacyId,
        classifierEnabled,
        correlationId,
        expectedLockVersion: parsed.data.expectedLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        replyMessageId: parsed.data.replyMessageId,
      });
      switch (result.outcome) {
        // A replay, a retry and a second Member's link to the same candidate
        // all follow the reply to the thread it now belongs to.
        case "linked":
        case "already_linked":
          return Object.freeze({
            conversationId: result.conversationId,
            status: "linked" as const,
          });
        case "triage_conflict":
          return Object.freeze({
            lastActorDisplayName: result.lastActorDisplayName,
            status: "conflict" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "not_unmatched":
        case "thread_closed":
          return stale;
        case "membership_not_eligible":
          return refused("candidate_not_published");
        case "candidate_not_on_role":
        case "provider_connection_mismatch":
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
    refused("linkedin_control_incomplete"),
  );
  if (
    state.status === "linked" ||
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}

export async function dismissUnmatchedReplyAction(
  input: unknown,
): Promise<DismissUnmatchedReplyActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = dismissSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const note = parsed.data.note.trim();
  if ([...note].length > dismissNoteMaximumLength) {
    return refused("note_too_long");
  }

  const state = await runTriageCommand<DismissUnmatchedReplyActionState>(
    member,
    "dismiss_unmatched",
    async (database, actor, correlationId) => {
      const result = await database.dismissUnmatchedReply({
        actor,
        conversationId: parsed.data.conversationId,
        correlationId,
        expectedLockVersion: parsed.data.expectedLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        note: note === "" ? null : note,
      });
      switch (result.outcome) {
        case "dismissed":
          return Object.freeze({
            status: "dismissed" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "triage_conflict":
          return Object.freeze({
            lastActorDisplayName: result.lastActorDisplayName,
            status: "conflict" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "already_dismissed":
        case "not_unmatched":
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
    state.status === "dismissed" ||
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}

const historicalReviewSchema = z
  .object({
    conversationId: z.guid(),
    replyMessageId: z.guid(),
    expectedLockVersion: lockVersionSchema,
    idempotencyKey: z.guid(),
    decision: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("link"), enrollmentId: z.guid() }).strict(),
      z
        .object({
          kind: z.literal("dismiss"),
          note: z
            .string()
            .max(8000)
            .transform((value) => value.trim())
            .refine((value) => [...value].length <= 2000)
            .nullable(),
        })
        .strict(),
    ]),
  })
  .strict();

export async function reviewHistoricalReplyAction(
  input: unknown,
): Promise<ReviewHistoricalReplyActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  const member = await requireActiveMember();
  const parsed = historicalReviewSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const state = await runTriageCommand<ReviewHistoricalReplyActionState>(
    member,
    "review_historical_reply",
    async (database, actor, correlationId) => {
      const result = await database.reviewHistoricalReply({
        ...parsed.data,
        actor,
        correlationId,
        classifierEnabled: triageClassifierEnabled(),
      });
      switch (result.outcome) {
        case "reviewed":
          return Object.freeze({
            status: "reviewed",
            conversationId: result.conversationId,
            triageLockVersion: result.triageLockVersion,
            decision: result.decision,
          });
        case "triage_conflict":
          return Object.freeze({
            status: "conflict",
            lastActorDisplayName: result.lastActorDisplayName,
            triageLockVersion: result.triageLockVersion,
          });
        case "not_pending":
          return stale;
        case "invalid_request":
          return refused("invalid");
        case "not_found":
        case "candidate_not_eligible":
        case "owner_inactive":
        case "idempotency_conflict":
          return refused(result.outcome);
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
    refused("linkedin_control_incomplete"),
  );
  if (state.status === "reviewed" || state.status === "stale") {
    // A refresh failure must not turn a committed review into an apparent failure.
    try {
      refreshTriage();
    } catch {
      /* The next read still sees the stored decision. */
    }
  }
  return state;
}
