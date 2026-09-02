"use server";

import "server-only";

import {
  addAllowlistMember,
  revokeAllowlistMember,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { MemberMutationState } from "@/features/settings/member-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumPostgresBigint = BigInt("9223372036854775807");
const maximumRawEmailLength = 1_024;

const addInputSchema = z
  .object({
    email: z.string().min(1).max(maximumRawEmailLength),
  })
  .strict();

const revokeInputSchema = z
  .object({
    lockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
      .transform((value) => BigInt(value))
      .refine((value) => value <= maximumPostgresBigint),
    memberId: z.uuid(),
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

async function executeMemberCommand<T>(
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
  value: Exclude<MemberMutationState, { status: "idle" }>,
): MemberMutationState {
  return Object.freeze(value);
}

export async function addMemberAction(
  _previousState: MemberMutationState,
  formData: FormData,
): Promise<MemberMutationState> {
  const actor = await requireActiveMember();
  const input = addInputSchema.safeParse(
    exactFormData(formData, new Set(["email"])),
  );
  if (!input.success) {
    return state({ code: "invalid-email", status: "error" });
  }

  const result = await executeMemberCommand((database) =>
    addAllowlistMember(
      database,
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
      },
      input.data.email,
    ),
  );
  if (result === null) {
    return state({ code: "unavailable", status: "error" });
  }
  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return state({ code: "invalid-email", status: "error" });
  }

  revalidatePath("/settings");
  switch (result.outcome) {
    case "created":
      return state({ code: "added", status: "success" });
    case "reactivated":
      return state({ code: "reactivated", status: "success" });
    case "already_active":
      return state({ code: "already-active", status: "success" });
  }
}

export async function revokeMemberAction(
  _previousState: MemberMutationState,
  formData: FormData,
): Promise<MemberMutationState> {
  const actor = await requireActiveMember();
  const input = revokeInputSchema.safeParse(
    exactFormData(formData, new Set(["lockVersion", "memberId"])),
  );
  if (!input.success) {
    return state({ code: "conflict", status: "error" });
  }

  const result = await executeMemberCommand((database) =>
    revokeAllowlistMember(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      expectedLockVersion: input.data.lockVersion,
      targetMemberId: input.data.memberId,
    }),
  );
  if (result === null) {
    return state({ code: "unavailable", status: "error" });
  }
  if (!result.ok) {
    switch (result.error.code) {
      case "member_administration_forbidden":
        redirect("/not-authorized");
      case "last_active_member":
        return state({ code: "last-active", status: "error" });
      case "member_version_conflict":
        revalidatePath("/settings");
        return state({ code: "conflict", status: "error" });
    }
  }

  revalidatePath("/settings");
  if (result.member.id === actor.id) redirect("/not-authorized");
  return state({ code: "revoked", status: "success" });
}
