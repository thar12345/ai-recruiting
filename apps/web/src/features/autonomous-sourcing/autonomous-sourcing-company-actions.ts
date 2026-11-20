"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  removeAutonomousSourcingTarget,
  restoreAutonomousSourcingTarget,
  setAutonomousSourcingTargetPin,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingCompanyActionErrorCode,
  AutonomousSourcingCompanyActionState,
  AutonomousSourcingCompanyEdit,
} from "./autonomous-sourcing-company-action-state";

const lockVersionSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/u);
const editFields = {
  expectedLockVersion: lockVersionSchema,
  idempotencyKey: z.uuid(),
  roleId: z.uuid(),
  targetCompanyId: z.uuid(),
};
const editSchema = z.object(editFields).strict();
const pinSchema = z
  .object({ ...editFields, pinned: z.enum(["true", "false"]) })
  .strict();
const editKeys = new Set([
  "roleId",
  "targetCompanyId",
  "expectedLockVersion",
  "idempotencyKey",
]);
const pinKeys = new Set([...editKeys, "pinned"]);

/** What the three doors share in an answer. */
type EditAnswer = Readonly<{
  outcome: string;
  cancelledSearchCount: number | null;
}>;

const refusals: Readonly<
  Record<string, AutonomousSourcingCompanyActionErrorCode>
> = Object.freeze({
  idempotency_conflict: "conflict",
  invalid_request: "invalid",
  not_found: "not_found",
  state_conflict: "conflict",
  target_removed: "conflict",
});
/** An answer that says the company is now as the Member asked. */
const stored = new Set([
  "pinned",
  "unpinned",
  "removed",
  "restored",
  "unchanged",
  "replayed",
]);

function companiesPath(roleId: string): string {
  return `/beta/autonomous-sourcing/${roleId}/companies`;
}

function revalidateCompanies(roleId: string): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath(companiesPath(roleId));
  } catch {
    // The page shows the stored list on its next load regardless.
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

/**
 * Runs one edit, then words the answer. A refusal of a stale page refreshes the
 * list so the Member sees what changed; a refusal the page could not have caused
 * leaves it as it was.
 */
async function runEdit(
  roleId: string,
  edit: AutonomousSourcingCompanyEdit,
  run: (database: Database) => Promise<EditAnswer>,
): Promise<AutonomousSourcingCompanyActionState> {
  let database: Database | undefined;
  let answer: EditAnswer;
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
    revalidateCompanies(roleId);
    return {
      cancelledSearchCount: answer.cancelledSearchCount ?? 0,
      edit,
      status: "success",
    };
  }
  const code = refusals[answer.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  if (code === "conflict") revalidateCompanies(roleId);
  return { code, status: "error" };
}

export async function pinAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingCompanyActionState> {
  const fields = readForm(formData, pinKeys, pinSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  // Outside runEdit's try block: an unauthenticated caller is redirected by a
  // thrown control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  const pinned = fields.pinned === "true";
  return runEdit(fields.roleId, pinned ? "pinned" : "unpinned", (database) =>
    setAutonomousSourcingTargetPin(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      pinned,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
    }),
  );
}

export async function removeAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingCompanyActionState> {
  const fields = readForm(formData, editKeys, editSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const actor = await requireActiveMember();
  return runEdit(fields.roleId, "removed", (database) =>
    removeAutonomousSourcingTarget(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
    }),
  );
}

export async function restoreAutonomousSourcingCompanyAction(
  _state: AutonomousSourcingCompanyActionState,
  formData: FormData,
): Promise<AutonomousSourcingCompanyActionState> {
  const fields = readForm(formData, editKeys, editSchema);
  if (fields === null) return { code: "invalid", status: "error" };
  const actor = await requireActiveMember();
  return runEdit(fields.roleId, "restored", (database) =>
    restoreAutonomousSourcingTarget(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
      targetCompanyId: fields.targetCompanyId,
    }),
  );
}
