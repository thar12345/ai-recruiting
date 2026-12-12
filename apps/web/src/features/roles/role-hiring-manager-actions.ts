"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { updateRoleHiringManager } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { normalizeRoleHiringManager } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

export type RoleHiringManagerActionResult = Readonly<{
  status:
    | "updated"
    | "invalid"
    | "invalid_name"
    | "invalid_email"
    | "conflict"
    | "not_found"
    | "unavailable";
}>;

const maximumFieldLength = 2_048;
const fields = [
  "roleId",
  "expectedHiringManagerName",
  "expectedHiringManagerEmail",
  "hiringManagerName",
  "hiringManagerEmail",
] as const;
const schema = z
  .object({
    roleId: z.uuid(),
    expectedHiringManagerName: z.string().max(maximumFieldLength),
    expectedHiringManagerEmail: z.string().max(maximumFieldLength),
    hiringManagerName: z.string().max(maximumFieldLength),
    hiringManagerEmail: z.string().max(maximumFieldLength),
  })
  .strict();

export async function updateRoleHiringManagerAction(
  formData: FormData,
): Promise<RoleHiringManagerActionResult> {
  const actor = await requireActiveMember();
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== fields.length ||
    keys.some(
      (key) =>
        !(fields as readonly string[]).includes(key) ||
        formData.getAll(key).length !== 1,
    )
  ) {
    return Object.freeze({ status: "invalid" });
  }
  const input = schema.safeParse(
    Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
  );
  if (!input.success) return Object.freeze({ status: "invalid" });
  const normalized = normalizeRoleHiringManager(input.data);
  if (!normalized.ok) {
    return Object.freeze({
      status:
        normalized.error.field === "hiring_manager_name"
          ? "invalid_name"
          : "invalid_email",
    });
  }

  let database: ReturnType<typeof createDatabase> | undefined;
  let outcome: Awaited<ReturnType<typeof updateRoleHiringManager>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    outcome = await updateRoleHiringManager(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
      expectedHiringManagerName: input.data.expectedHiringManagerName || null,
      expectedHiringManagerEmail: input.data.expectedHiringManagerEmail || null,
      hiringManagerName: normalized.value.hiringManagerName,
      hiringManagerEmail: normalized.value.hiringManagerEmail,
      correlationId: randomUUID(),
    });
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
  if (outcome.outcome === "actor_forbidden") redirect("/not-authorized");
  if (outcome.outcome === "updated") {
    // The Company page lists the hiring managers who can connect a booking tool.
    revalidatePath(`/roles/${input.data.roleId}`);
    revalidatePath("/companies/[companyId]", "page");
  }
  const status =
    outcome.outcome === "invalid_request" ? "invalid" : outcome.outcome;
  return Object.freeze({ status });
}
