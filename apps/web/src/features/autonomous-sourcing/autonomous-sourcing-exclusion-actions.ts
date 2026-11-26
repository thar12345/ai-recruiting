"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  addAutonomousSourcingExclusion,
  liftAutonomousSourcingExclusion,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { companyDomainKey, companyNameKey } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingExclusionActionErrorCode,
  AutonomousSourcingExclusionActionState,
  AutonomousSourcingExclusionEdit,
} from "./autonomous-sourcing-exclusion-action-state";

const maximumNameLength = 300;
const maximumWebsiteLength = 2_048;
const maximumNoteLength = 500;
const lockVersionSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/u);
const noteSchema = z.string().max(maximumNoteLength * 4);
const listedSchema = z
  .object({
    idempotencyKey: z.uuid(),
    note: noteSchema,
    roleId: z.uuid(),
    targetCompanyId: z.uuid(),
  })
  .strict();
const namedSchema = z
  .object({
    displayName: z.string().max(maximumNameLength * 4),
    idempotencyKey: z.uuid(),
    note: noteSchema,
    roleId: z.uuid(),
    website: z.string().max(maximumWebsiteLength * 2),
  })
  .strict();
const liftSchema = z
  .object({
    exclusionId: z.uuid(),
    expectedLockVersion: lockVersionSchema,
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();
const listedKeys = new Set([
  "roleId",
  "targetCompanyId",
  "note",
  "idempotencyKey",
]);
const namedKeys = new Set([
  "roleId",
  "displayName",
  "website",
  "note",
  "idempotencyKey",
]);
const liftKeys = new Set([
  "roleId",
  "exclusionId",
  "expectedLockVersion",
  "idempotencyKey",
]);

/** What the doors share in an answer. */
type ExclusionAnswer = Readonly<{
  outcome: string;
  matchedCount: number | null;
  cancelledSearchCount: number | null;
}>;

const refusals: Readonly<
  Record<string, AutonomousSourcingExclusionActionErrorCode>
> = Object.freeze({
  already_excluded: "already_excluded",
  exclusion_locked: "locked",
  idempotency_conflict: "conflict",
  invalid_request: "invalid",
  name_invalid: "name_invalid",
  not_found: "not_found",
  role_not_found: "not_found",
  state_conflict: "conflict",
});
/** An answer that says the list is now as the Member asked. */
const stored = new Set(["excluded", "lifted", "unchanged", "replayed"]);

function companiesPath(roleId: string): string {
  return `/beta/autonomous-sourcing/${roleId}/companies`;
}

function reviewPath(roleId: string): string {
  return `/beta/autonomous-sourcing/${roleId}/review`;
}

function revalidateRolePaths(roleId: string): void {
  // A failure here must not hide a write that is already stored, and one path
  // failing must not stop the other from refreshing.
  for (const path of [companiesPath(roleId), reviewPath(roleId)]) {
    try {
      revalidatePath(path);
    } catch {
      // The page shows the stored list on its next load regardless.
    }
  }
}

/**
 * Framework fields ($ACTION_*) are not part of the contract. Everything else must
 * be exactly the expected keys, each posted once, so a client cannot add an actor
 * id or any other field the command did not ask for.
 */
function readForm<Schema extends z.ZodType>(
  formData: FormData,
  keys: ReadonlySet<string>,
  schema: Schema,
): z.output<Schema> | null {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  return parsed.success ? parsed.data : null;
}

/** A reason with nothing in it is no reason; the rest is stored as the Member wrote it. */
function readNote(value: string): string | null | undefined {
  const note = value.trim();
  if (note === "") return null;
  return note.length > maximumNoteLength ? undefined : note;
}

/**
 * Runs one change, then words the answer. A refusal that says the list moved on
 * refreshes the pages so the Member sees what changed; one the form could not have
 * caused leaves them as they were.
 */
async function runChange(
  roleId: string,
  edit: AutonomousSourcingExclusionEdit,
  run: (database: Database) => Promise<ExclusionAnswer>,
): Promise<AutonomousSourcingExclusionActionState> {
  let database: Database | undefined;
  let answer: ExclusionAnswer;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    answer = await run(database);
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (answer.outcome === "actor_forbidden") redirect("/not-authorized");
  if (stored.has(answer.outcome)) {
    revalidateRolePaths(roleId);
    return {
      cancelledSearchCount: answer.cancelledSearchCount ?? 0,
      edit,
      matchedCount: answer.matchedCount ?? 0,
      status: "success",
    };
  }
  const code = refusals[answer.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  if (code === "conflict" || code === "already_excluded") {
    revalidateRolePaths(roleId);
  }
  return { code, status: "error" };
}

export async function excludeListedCompanyAction(
  _state: AutonomousSourcingExclusionActionState,
  formData: FormData,
): Promise<AutonomousSourcingExclusionActionState> {
  const fields = readForm(formData, listedKeys, listedSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const note = readNote(fields.note);
  if (note === undefined) return { code: "invalid", status: "error" };
  // Outside runChange's try block: an unauthenticated caller is redirected by a
  // thrown control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  return runChange(fields.roleId, "excluded", (database) =>
    addAutonomousSourcingExclusion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      idempotencyKey: fields.idempotencyKey,
      note,
      roleId: fields.roleId,
      subject: { source: "listed", targetCompanyId: fields.targetCompanyId },
    }),
  );
}

export async function excludeNamedCompanyAction(
  _state: AutonomousSourcingExclusionActionState,
  formData: FormData,
): Promise<AutonomousSourcingExclusionActionState> {
  const fields = readForm(formData, namedKeys, namedSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const note = readNote(fields.note);
  if (note === undefined) return { code: "invalid", status: "error" };
  const displayName = fields.displayName.trim();
  if (displayName.length > maximumNameLength) {
    return { code: "invalid", status: "error" };
  }
  // A website is optional; one that is given must be a host. It is reduced to the
  // bare host here, so the door only ever sees what it stores.
  const website = fields.website.trim();
  const domain = website === "" ? null : companyDomainKey(website);
  if (website !== "" && domain === null) {
    return { code: "website_invalid", status: "error" };
  }
  // A name with no letter or digit has nothing to match, unless a website does.
  if (companyNameKey(displayName).length < 2 && domain === null) {
    return { code: "name_invalid", status: "error" };
  }
  if (displayName === "") return { code: "name_invalid", status: "error" };
  const actor = await requireActiveMember();
  return runChange(fields.roleId, "excluded", (database) =>
    addAutonomousSourcingExclusion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      idempotencyKey: fields.idempotencyKey,
      note,
      roleId: fields.roleId,
      subject: { displayName, domain, source: "typed" },
    }),
  );
}

export async function liftExclusionAction(
  _state: AutonomousSourcingExclusionActionState,
  formData: FormData,
): Promise<AutonomousSourcingExclusionActionState> {
  const fields = readForm(formData, liftKeys, liftSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const actor = await requireActiveMember();
  return runChange(fields.roleId, "lifted", async (database) => {
    const answer = await liftAutonomousSourcingExclusion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      exclusionId: fields.exclusionId,
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
    });
    return {
      cancelledSearchCount: 0,
      matchedCount: 0,
      outcome: answer.outcome,
    };
  });
}
