"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { removeSourcingStrategyFilter } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { SourcingActionState } from "@/features/roles/sourcing-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * Remove one filter chip by hand.
 *
 * The browser posts identifiers only -- `roleId`, `chipKey`, the version and
 * lock it computed the chip list against, and an idempotency key -- and never
 * a spec: `removeSourcingStrategyFilter` re-reads the workspace, removes the
 * chip and re-validates in pure code, and only then calls the guarded save
 * door.
 */

const maximumPostgresBigint = BigInt("9223372036854775807");
const maximumChipKeyLength = 600;

const removeChipInputSchema = z
  .object({
    chipKey: z.string().min(1).max(maximumChipKeyLength),
    /** Empty before a Role's strategy has been opened by anything. */
    currentVersionId: z.union([z.literal(""), z.uuid()]),
    idempotencyKey: z.uuid(),
    lockVersion: z.union([
      z.literal(""),
      z
        .string()
        .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
        .refine((value) => BigInt(value) <= maximumPostgresBigint),
    ]),
    roleId: z.uuid(),
  })
  .strict();

function exactFormData(
  formData: FormData,
  expectedKeys: ReadonlySet<string>,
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

async function executeSourcingCommand<T>(
  operation: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await operation(database);
    await database.close();
    return result;
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
}

function state(
  value: Exclude<SourcingActionState, { status: "idle" }>,
): SourcingActionState {
  return Object.freeze(value);
}

export async function removeSourcingStrategyFilterAction(
  _previousState: SourcingActionState,
  formData: FormData,
): Promise<SourcingActionState> {
  const actor = await requireActiveMember();
  const input = removeChipInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "chipKey",
        "currentVersionId",
        "idempotencyKey",
        "lockVersion",
        "roleId",
      ]),
    ),
  );
  if (!input.success) {
    return state({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    removeSourcingStrategyFilter(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      chipKey: input.data.chipKey,
      correlationId: randomUUID(),
      expectedCurrentVersionId:
        input.data.currentVersionId === "" ? null : input.data.currentVersionId,
      expectedLockVersion:
        input.data.lockVersion === "" ? null : BigInt(input.data.lockVersion),
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_workspace_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_workspace_conflict":
        // A concurrent edit landed first: refresh so the CPL sees the chips
        // that are actually current rather than the ones this click was
        // computed against.
        revalidatePath(`/roles/${input.data.roleId}/sourcing`);
        refresh();
        return state({ code: "conflict", status: "error" });
      case "sourcing_workspace_role_locked":
        return state({ code: "role-locked", status: "error" });
      case "sourcing_workspace_role_brain_not_approved":
        return state({ code: "role-brain-not-approved", status: "error" });
      case "sourcing_workspace_role_not_found":
        return state({ code: "not-found", status: "error" });
      case "sourcing_workspace_filter_not_found":
        return state({ code: "not-found", status: "error" });
      case "sourcing_workspace_invalid_spec":
        return state({ code: "invalid-request", status: "error" });
    }
  }

  revalidatePath(`/roles/${input.data.roleId}/sourcing`);
  refresh();
  return state({
    lockVersion: result.lockVersion.toString(),
    status: "success",
    versionId: result.versionId,
    versionNumber: result.versionNumber,
  });
}
