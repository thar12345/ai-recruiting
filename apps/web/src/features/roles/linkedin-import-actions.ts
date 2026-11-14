"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadSourcingWorkspace,
  requestLinkedInImport,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { parseLinkedInImportUrls } from "@provena/domain";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  LinkedInImportActionErrorCode,
  LinkedInImportActionState,
} from "@/features/roles/linkedin-import-action-state";
import {
  oldSourcingWriteRefusal,
  refusesOldSourcingWrite,
} from "@/features/roles/old-sourcing-write-guard";
import { isSourcingThreadLocked } from "@/features/roles/sourcing-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const expectedKeys = new Set(["idempotencyKey", "roleId", "threadId", "urls"]);

/** A paste of fifty URLs is a few thousand characters; this only bounds what
 * is parsed. */
const maximumPastedCharacters = 20_000;

const inputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    /** The chat whose current approved checklist judges the profiles. */
    threadId: z.uuid(),
    urls: z.string().max(maximumPastedCharacters),
  })
  .strict();

function exactFormData(
  formData: FormData,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expectedKeys.size ||
    keys.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, formData.get(key)!]));
}

function failed(
  code: LinkedInImportActionErrorCode,
): LinkedInImportActionState {
  return Object.freeze({ code, status: "error" as const });
}

const errorCodes = {
  import_active: "import-active",
  linkedin_import_checklist_required: "checklist-required",
  linkedin_import_conflict: "conflict",
  linkedin_import_invalid: "invalid",
  linkedin_import_not_approved: "not-approved",
  linkedin_import_role_brain_not_approved: "role-brain-not-approved",
  linkedin_import_role_inactive: "role-inactive",
  linkedin_import_role_locked: "role-locked",
  linkedin_import_role_not_found: "not-found",
  linkedin_import_thread_archived: "conflict",
  linkedin_import_thread_not_found: "not-found",
} as const satisfies Record<string, LinkedInImportActionErrorCode>;

/**
 * Request a LinkedIn profile import for one chat's Role.
 *
 * The browser posts the pasted text, the Role, the chat and an idempotency key,
 * never a version, a lock or an actor: this action re-reads the chat's
 * workspace for the current approved version and lock, so a stale page can
 * never import against a checklist the Member did not approve. The text is
 * parsed here and any refused line is returned with nothing stored. The
 * database door re-validates every URL, the Role, the chat, both approvals,
 * the one-import-at-a-time rule and the idempotency key; the worker, not this
 * action, fetches profiles.
 */
export async function importLinkedInProfilesAction(
  _previousState: LinkedInImportActionState,
  formData: FormData,
): Promise<LinkedInImportActionState> {
  // Outside any try: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  if (await refusesOldSourcingWrite(actor)) return oldSourcingWriteRefusal;
  const posted = exactFormData(formData);
  const input = posted === null ? null : inputSchema.safeParse(posted);
  if (input === null || !input.success) return failed("invalid");

  const parsed = parseLinkedInImportUrls(input.data.urls);
  if (parsed.rejected.length > 0 || parsed.accepted.length === 0) {
    return Object.freeze({
      empty: parsed.accepted.length === 0 && parsed.rejected.length === 0,
      rejections: parsed.rejected,
      status: "rejected" as const,
    });
  }

  const correlationId = randomUUID();
  let database: Database | undefined;
  let outcome: LinkedInImportActionState | "forbidden";
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    outcome = await requestImport(database, {
      actor,
      correlationId,
      duplicateCount: parsed.duplicateCount,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      threadId: input.data.threadId,
      urls: parsed.accepted.map((entry) => entry.canonical),
    });
  } catch {
    outcome = failed("unavailable");
  } finally {
    await database?.close().catch(() => undefined);
  }
  // Outside the try, so the redirect's control-flow error is not swallowed.
  if (outcome === "forbidden") return redirect("/not-authorized");
  return outcome;
}

async function requestImport(
  database: Database,
  input: Readonly<{
    actor: Readonly<{ authUserId: string; id: string }>;
    correlationId: string;
    duplicateCount: number;
    idempotencyKey: string;
    roleId: string;
    threadId: string;
    urls: readonly string[];
  }>,
): Promise<LinkedInImportActionState | "forbidden"> {
  const workspace = await loadSourcingWorkspace(
    database,
    { actorAuthUserId: input.actor.authUserId, actorMemberId: input.actor.id },
    input.roleId,
    input.threadId,
  );
  if (!workspace.ok) {
    return workspace.error.code === "sourcing_workspace_forbidden"
      ? "forbidden"
      : failed("not-found");
  }
  const snapshot = workspace.snapshot;
  // A chat made with the previous search cannot pin an import: the database
  // door knows nothing of the lock, so a Crust-era checklist would pass it.
  if (isSourcingThreadLocked(snapshot)) return failed("locked");
  if (
    snapshot.strategyId === null ||
    snapshot.currentVersionId === null ||
    snapshot.currentVersion === null ||
    snapshot.lockVersion === null
  ) {
    return failed("not-approved");
  }

  const result = await requestLinkedInImport(database, {
    actorAuthUserId: input.actor.authUserId,
    actorMemberId: input.actor.id,
    correlationId: input.correlationId,
    idempotencyKey: input.idempotencyKey,
    roleId: input.roleId,
    strategyId: snapshot.strategyId,
    urls: input.urls,
    versionId: snapshot.currentVersionId,
    versionLockVersion: snapshot.lockVersion,
  });
  if (!result.ok) {
    if (result.error.code === "linkedin_import_forbidden") return "forbidden";
    if (result.error.code === "linkedin_import_conflict") refreshRoute();
    return failed(errorCodes[result.error.code]);
  }

  // A replay's request already had its outbox row dispatched or is already due
  // its own periodic sweep; there is nothing fresh to wake.
  if (result.import.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId: input.correlationId,
      outboxEventId: result.import.outboxEventId,
    });
  }
  refreshRoute();
  return Object.freeze({
    duplicateCount: input.duplicateCount,
    importId: result.import.importId,
    status: "queued" as const,
    urlCount: input.urls.length,
  });
}

/** A failure here must not hide a request that is already stored. */
function refreshRoute(): void {
  try {
    refresh();
  } catch {
    // The page shows the stored import on its next read regardless.
  }
}
