"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { updateRoleSchedulingUrl } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { normalizeRoleSchedulingUrl } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

export type RoleSchedulingActionResult = Readonly<{
  status: "updated" | "invalid" | "conflict" | "not_found" | "unavailable";
}>;

const schema = z
  .object({
    roleId: z.uuid(),
    expectedSchedulingUrl: z.string().max(2048),
    schedulingUrl: z.string().max(2048),
  })
  .strict();

export async function updateRoleSchedulingUrlAction(
  formData: FormData,
): Promise<RoleSchedulingActionResult> {
  const actor = await requireActiveMember();
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 3 ||
    keys.some(
      (key) =>
        !["roleId", "expectedSchedulingUrl", "schedulingUrl"].includes(key) ||
        formData.getAll(key).length !== 1,
    )
  ) {
    return Object.freeze({ status: "invalid" });
  }
  const input = schema.safeParse(
    Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
  );
  if (!input.success) return Object.freeze({ status: "invalid" });
  const normalized = normalizeRoleSchedulingUrl(input.data.schedulingUrl);
  if (!normalized.ok || normalized.value === null)
    return Object.freeze({ status: "invalid" });

  let database: ReturnType<typeof createDatabase> | undefined;
  let outcome: Awaited<ReturnType<typeof updateRoleSchedulingUrl>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    outcome = await updateRoleSchedulingUrl(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
      expectedSchedulingUrl: input.data.expectedSchedulingUrl || null,
      schedulingUrl: normalized.value,
      correlationId: randomUUID(),
    });
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }
  if (outcome.outcome === "actor_forbidden") redirect("/not-authorized");
  if (outcome.outcome === "updated") {
    revalidatePath(`/roles/${input.data.roleId}`);
    revalidatePath("/triage");
  }
  const status =
    outcome.outcome === "invalid_request" ? "invalid" : outcome.outcome;
  return Object.freeze({ status });
}
