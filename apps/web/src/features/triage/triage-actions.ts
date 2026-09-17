"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { triageInboxScopes, type TriageActor } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { replyLabels, triageEdgeTags, triageInboxTabs } from "@provena/domain";
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import { loadTriageBadgeData } from "./badge-data";
import { loadTriageInboxData } from "./inbox-data";
import { loadTriageThreadData } from "./thread-data";
import type {
  AnnotateReplyLabelEventActionState,
  ClassifyAgainActionState,
  LoadMoreTriageInboxActionState,
  OpenTriageThreadActionState,
  RefreshTriageThreadActionState,
  RelabelTriageThreadActionState,
  TagTriageThreadActionState,
} from "./triage-action-state";
import {
  parseTriageInboxCursor,
  triageSearchMaxLength,
} from "./triage-search-params";
import {
  triageClassifierEnabled,
  triageInboxEnabled,
} from "./triage-runtime-availability.server";
import { toTriageBadgeCount } from "./view-model";

/**
 * The Triage tab's commands and its two client-driven reads. The protected
 * functions own authorization, locking, replay and every refusal; this module
 * guards the Member, validates what the browser posted, and says what the
 * screen should draw. Nothing here contacts a provider: Classify again appends
 * an outbox row inside the command and only wakes the dispatcher after commit.
 *
 * Every action refuses with `not_enabled` while `TRIAGE_INBOX_ENABLED` is off,
 * before any database handle is opened.
 */

type TriageOperation =
  "annotate" | "classify_again" | "open" | "relabel" | "tag";

// Any 8-4-4-4-12 hexadecimal id, as the address and the list cursor accept:
// a thread the page can open is one every action can name.
const conversationIdSchema = z.guid();

const relabelSchema = z
  .object({
    conversationId: z.guid(),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
    label: z.enum(replyLabels),
  })
  .strict();

// The SQL bound; the command trims and re-checks it.
const noteMaximumLength = 500;

const annotateSchema = z
  .object({
    labelEventId: z.guid(),
    note: z.string().trim().min(1).max(noteMaximumLength),
  })
  .strict();

const detailMaximumLength = 500;
const addressMaximumLength = 320;

/** Blank text is no detail; the command refuses what is left if it must. */
const optionalText = (maximum: number) =>
  z
    .string()
    .trim()
    .max(maximum)
    .nullable()
    .transform((value) => (value === null || value === "" ? null : value));

const tagSchema = z
  .object({
    alternateAddress: optionalText(addressMaximumLength),
    conversationId: z.guid(),
    detail: optionalText(detailMaximumLength),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.guid(),
    type: z.enum(triageEdgeTags),
  })
  .strict();

const classifyAgainSchema = z.object({ messageId: z.guid() }).strict();

const loadMoreSchema = z
  .object({
    companyId: z.guid().nullable(),
    cursor: z.unknown(),
    includeClosed: z.boolean(),
    roleId: z.guid().nullable(),
    scope: z.enum(triageInboxScopes),
    search: z
      .string()
      .refine((value) => [...value].length <= triageSearchMaxLength)
      .nullable(),
    tab: z.enum(triageInboxTabs),
  })
  .strict();

const notEnabled = Object.freeze({
  code: "not_enabled",
  status: "error",
} as const);

function refused<Code extends string>(
  code: Code,
): Readonly<{ code: Code; status: "error" }> {
  return Object.freeze({ code, status: "error" as const });
}

const stale = Object.freeze({ status: "stale" } as const);

/** The row, tab counts and the shell's badge all read the thread again. */
function refreshTriage(): void {
  revalidatePath("/triage");
  refresh();
}

/**
 * Runs one command against a web database handle. A thrown error is logged
 * with the correlation id and the operation only, never the input, and the
 * screen is told only that it did not save.
 */
async function runTriageCommand<State>(
  member: Awaited<ReturnType<typeof requireActiveMember>>,
  operation: TriageOperation,
  command: (
    database: Database,
    actor: TriageActor,
    correlationId: string,
  ) => Promise<State>,
  onThrow: State,
): Promise<State> {
  const correlationId = randomUUID();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await command(
      database,
      { actorAuthUserId: member.authUserId, actorMemberId: member.id },
      correlationId,
    );
  } catch {
    webLogger.error(
      { correlation_id: correlationId, operation },
      "triage_command_failed",
    );
    return onThrow;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** Marks an unread thread open. Not a decision: no version, never a conflict. */
export async function openTriageThreadAction(
  conversationId: string,
): Promise<OpenTriageThreadActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = conversationIdSchema.safeParse(conversationId);
  if (!parsed.success) return refused("not_found");
  const state = await runTriageCommand<OpenTriageThreadActionState>(
    member,
    "open",
    async (database, actor, correlationId) => {
      const result = await database.openTriageThread({
        actor,
        conversationId: parsed.data,
        correlationId,
      });
      switch (result.outcome) {
        case "opened":
        case "already_open":
          return Object.freeze({ status: result.outcome });
        case "not_found":
          return refused("not_found");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (state.status === "opened") refreshTriage();
  return state;
}

export async function relabelTriageThreadAction(
  input: unknown,
): Promise<RelabelTriageThreadActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = relabelSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const state = await runTriageCommand<RelabelTriageThreadActionState>(
    member,
    "relabel",
    async (database, actor, correlationId) => {
      const result = await database.relabelTriageThread({
        actor,
        correlationId,
        ...parsed.data,
      });
      switch (result.outcome) {
        case "relabelled":
          return Object.freeze({
            label: parsed.data.label,
            labelEventId: result.labelEventId,
            status: "relabelled" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "label_unchanged":
          return Object.freeze({ status: "unchanged" as const });
        case "triage_conflict":
          return Object.freeze({
            lastActorDisplayName: result.lastActorDisplayName,
            status: "conflict" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "awaiting_content":
        case "thread_unmatched":
          return stale;
        case "idempotency_conflict":
          return refused("idempotency_conflict");
        case "invalid_request":
          return refused("invalid");
        case "not_found":
          return refused("not_found");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (
    state.status === "relabelled" ||
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}

/** Save note: explains the Member's own newest correction. Refreshes nothing. */
export async function annotateReplyLabelEventAction(
  input: unknown,
): Promise<AnnotateReplyLabelEventActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = annotateSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  return runTriageCommand<AnnotateReplyLabelEventActionState>(
    member,
    "annotate",
    async (database, actor, correlationId) => {
      const result = await database.annotateReplyLabelEvent({
        actor,
        correlationId,
        ...parsed.data,
      });
      switch (result.outcome) {
        case "annotated":
          return Object.freeze({ status: "annotated" as const });
        case "already_annotated":
        case "not_your_correction":
          return refused(result.outcome);
        case "invalid_request":
          return refused("invalid");
        case "not_found":
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
}

export async function tagTriageThreadAction(
  input: unknown,
): Promise<TagTriageThreadActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = tagSchema.safeParse(input);
  if (!parsed.success) return refused("invalid");
  const state = await runTriageCommand<TagTriageThreadActionState>(
    member,
    "tag",
    async (database, actor, correlationId) => {
      const result = await database.tagTriageThread({
        actor,
        correlationId,
        ...parsed.data,
      });
      switch (result.outcome) {
        case "tagged":
          return Object.freeze({
            status: "tagged" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "triage_conflict":
          return Object.freeze({
            lastActorDisplayName: result.lastActorDisplayName,
            status: "conflict" as const,
            triageLockVersion: result.triageLockVersion,
          });
        case "thread_unmatched":
          return stale;
        case "invalid_tag":
        case "idempotency_conflict":
          return refused(result.outcome);
        case "invalid_request":
          return refused("invalid");
        case "not_found":
          return refused("not_found");
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (
    state.status === "tagged" ||
    state.status === "stale" ||
    (state.status === "error" && state.code === "not_found")
  ) {
    refreshTriage();
  }
  return state;
}

/**
 * Classify again. The web runtime passes the classifier gate because the
 * database cannot read it; with the gate or the prompt off the command records
 * that on the reply, so the refresh draws TS22 or TS23 rather than an error.
 */
export async function classifyAgainAction(
  input: unknown,
): Promise<ClassifyAgainActionState> {
  if (!triageInboxEnabled()) return notEnabled;
  // Outside any `try`: revocation redirects, and that is control flow.
  const member = await requireActiveMember();
  const parsed = classifyAgainSchema.safeParse(input);
  if (!parsed.success) return refused("not_found");
  const classifierEnabled = triageClassifierEnabled();
  const state = await runTriageCommand<ClassifyAgainActionState>(
    member,
    "classify_again",
    async (database, actor, correlationId) => {
      const result = await database.requestReplyClassification({
        actor,
        classifierEnabled,
        correlationId,
        messageId: parsed.data.messageId,
        triggerKind: "retry",
      });
      switch (result.outcome) {
        case "requested":
          scheduleCommittedOutboxWake({
            correlationId,
            outboxEventId: result.outboxEventId,
          });
          return Object.freeze({ status: "requested" as const });
        case "already_labelled":
        case "classification_in_progress":
        case "content_unavailable":
        case "label_set_by_member":
        case "not_enabled":
        case "prompt_unavailable":
        case "reply_unmatched":
          return stale;
        case "retry_limit_reached":
        case "not_found":
          return refused(result.outcome);
        case "actor_forbidden":
          return refused("unavailable");
      }
    },
    refused("unavailable"),
  );
  if (state.status === "requested" || state.status === "stale") {
    refreshTriage();
  }
  return state;
}

/** The next page of the list; the client appends and regroups it. */
export async function loadMoreTriageInboxAction(
  input: unknown,
): Promise<LoadMoreTriageInboxActionState> {
  if (!triageInboxEnabled()) return Object.freeze({ status: "not_enabled" });
  await requireActiveMember();
  const parsed = loadMoreSchema.safeParse(input);
  const cursor = parsed.success
    ? parseTriageInboxCursor(parsed.data.cursor)
    : null;
  if (!parsed.success || cursor === null) {
    return Object.freeze({ status: "not_found" });
  }
  const search = parsed.data.search?.trim() ?? "";
  return loadTriageInboxData({
    companyId: parsed.data.companyId,
    cursor,
    includeClosed: parsed.data.includeClosed,
    roleId: parsed.data.roleId,
    scope: parsed.data.scope,
    search: search === "" ? null : search,
    tab: parsed.data.tab,
  });
}

/** The open thread's own poll while the list's refresh is paused. */
export async function refreshTriageThreadAction(
  conversationId: string,
): Promise<RefreshTriageThreadActionState> {
  if (!triageInboxEnabled()) return Object.freeze({ status: "not_enabled" });
  await requireActiveMember();
  const parsed = conversationIdSchema.safeParse(conversationId);
  if (!parsed.success) return Object.freeze({ status: "not_found" });
  return loadTriageThreadData(parsed.data);
}

/**
 * The shell's badge, read again when the Member moves to another page, since
 * a layout is not redrawn by navigation. Null draws no badge: the gate is off,
 * the count is zero, or the read failed, which is never shown as zero.
 */
export async function loadTriageBadgeCountAction(): Promise<number | null> {
  if (!triageInboxEnabled()) return null;
  await requireActiveMember();
  return toTriageBadgeCount(await loadTriageBadgeData());
}
