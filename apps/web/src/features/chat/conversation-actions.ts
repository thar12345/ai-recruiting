"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import {
  archiveAgentConversation,
  markAgentConversationViewed,
  renameAgentConversation,
  restoreAgentConversation,
  setAgentConversationFocus,
  setAgentConversationVisibility,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { assertChatPilot } from "@/features/chat/chat-pilot.server";
import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  ConversationActionCode,
  ConversationActionState,
} from "./conversation-action-state";

const conversationId = z.uuid();
const expectedLockVersion = z.string().regex(/^(0|[1-9]\d{0,18})$/u);
const optionalId = z
  .string()
  .transform((value) => (value === "" ? null : value))
  .pipe(z.uuid().nullable());

const changeFields = {
  conversationId,
  expectedLockVersion,
} as const;

const renameSchema = z
  .object({ ...changeFields, title: z.string().max(4_000) })
  .strict();
const changeSchema = z.object(changeFields).strict();
const focusSchema = z
  .object({ ...changeFields, companyId: optionalId, roleId: optionalId })
  .strict();
const visibilitySchema = z
  .object({ ...changeFields, visibility: z.enum(["private", "link"]) })
  .strict();
const viewedSchema = z.object({ conversationId }).strict();

/** The fields the form carries, once each, and nothing else. */
function readFields(
  formData: FormData,
  names: readonly string[],
): Record<string, string> | null {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== names.length ||
    names.some((name) => formData.getAll(name).length !== 1)
  )
    return null;
  const fields: Record<string, string> = {};
  for (const name of names) {
    const value = formData.get(name);
    if (typeof value !== "string") return null;
    fields[name] = value;
  }
  return fields;
}

function refreshChat(): void {
  try {
    // A failure here must not hide a change that is already stored.
    revalidatePath("/chat", "layout");
  } catch {
    // The next navigation reads the stored state regardless.
  }
}

const error = (code: ConversationActionCode): ConversationActionState => ({
  code,
  status: "error",
});

/** Maps a door's closed outcome: the written ones succeed, the rest are refusals. */
function settle(
  outcome: string,
  written: readonly string[],
): ConversationActionState {
  if (written.includes(outcome)) {
    refreshChat();
    return { status: "success" };
  }
  switch (outcome) {
    case "actor_forbidden":
      return redirect("/not-authorized");
    case "conflict":
      // The Member saw an older version: reload so the next try is current.
      refreshChat();
      return error("conflict");
    case "turn_in_progress":
      return error("busy");
    case "not_found":
    case "focus_not_found":
      return error("not_found");
    case "invalid_request":
      return error("invalid");
    default:
      return error("unavailable");
  }
}

async function withDatabase<T>(
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    // An uncertain command is never reported as done.
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

export async function renameConversationAction(
  _state: ConversationActionState,
  formData: FormData,
): Promise<ConversationActionState> {
  const actor = await requireActiveMember();
  const fields = readFields(formData, [
    "conversationId",
    "expectedLockVersion",
    "title",
  ]);
  const input = renameSchema.safeParse(fields);
  if (!input.success) return error("invalid");
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    renameAgentConversation(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId: input.data.conversationId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.expectedLockVersion,
      source: "member",
      title: input.data.title,
    }),
  );
  if (result === null) return error("unavailable");
  return settle(result.outcome, ["renamed", "unchanged"]);
}

export async function archiveConversationAction(
  _state: ConversationActionState,
  formData: FormData,
): Promise<ConversationActionState> {
  const actor = await requireActiveMember();
  const input = changeSchema.safeParse(
    readFields(formData, ["conversationId", "expectedLockVersion"]),
  );
  if (!input.success) return error("invalid");
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    archiveAgentConversation(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId: input.data.conversationId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.expectedLockVersion,
    }),
  );
  if (result === null) return error("unavailable");
  return settle(result.outcome, ["archived", "already_archived"]);
}

export async function restoreConversationAction(
  _state: ConversationActionState,
  formData: FormData,
): Promise<ConversationActionState> {
  const actor = await requireActiveMember();
  const input = changeSchema.safeParse(
    readFields(formData, ["conversationId", "expectedLockVersion"]),
  );
  if (!input.success) return error("invalid");
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    restoreAgentConversation(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId: input.data.conversationId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.expectedLockVersion,
    }),
  );
  if (result === null) return error("unavailable");
  return settle(result.outcome, ["restored", "not_archived"]);
}

export async function setConversationFocusAction(
  _state: ConversationActionState,
  formData: FormData,
): Promise<ConversationActionState> {
  const actor = await requireActiveMember();
  const input = focusSchema.safeParse(
    readFields(formData, [
      "conversationId",
      "expectedLockVersion",
      "companyId",
      "roleId",
    ]),
  );
  if (!input.success) return error("invalid");
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    setAgentConversationFocus(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: input.data.companyId,
      conversationId: input.data.conversationId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.expectedLockVersion,
      roleId: input.data.roleId,
      source: input.data.companyId === null ? null : "member",
    }),
  );
  if (result === null) return error("unavailable");
  return settle(result.outcome, ["focused", "unchanged"]);
}

export async function setConversationVisibilityAction(
  _state: ConversationActionState,
  formData: FormData,
): Promise<ConversationActionState> {
  const actor = await requireActiveMember();
  const input = visibilitySchema.safeParse(
    readFields(formData, [
      "conversationId",
      "expectedLockVersion",
      "visibility",
    ]),
  );
  if (!input.success) return error("invalid");
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    setAgentConversationVisibility(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId: input.data.conversationId,
      correlationId: randomUUID(),
      expectedLockVersion: input.data.expectedLockVersion,
      visibility: input.data.visibility,
    }),
  );
  if (result === null) return error("unavailable");
  return settle(result.outcome, ["updated", "unchanged"]);
}

/**
 * Marks a chat read once the Member watched it finish. It moves no lock
 * version and never refreshes by itself: the caller refreshes the page.
 */
export async function markConversationViewedAction(
  formData: FormData,
): Promise<ConversationActionState> {
  const actor = await requireActiveMember();
  const input = viewedSchema.safeParse(
    readFields(formData, ["conversationId"]),
  );
  if (!input.success) return error("invalid");
  await assertChatPilot(actor);

  const result = await withDatabase((database) =>
    markAgentConversationViewed(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId: input.data.conversationId,
    }),
  );
  if (result === null) return error("unavailable");
  if (result.outcome === "viewed") return { status: "success" };
  if (result.outcome === "actor_forbidden") return redirect("/not-authorized");
  return error(result.outcome === "not_found" ? "not_found" : "invalid");
}
