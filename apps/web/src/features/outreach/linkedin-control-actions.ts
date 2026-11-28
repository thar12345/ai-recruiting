"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { revalidatePath } from "next/cache";
import { requireActiveMember } from "@/lib/auth/require-member";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import type { LinkedInControlActionState } from "./linkedin-control-action-state";

const generation = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,15})$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const pauseSchema = z
  .object({
    roleId: z.uuid(),
    expectedGeneration: generation,
    idempotencyKey: z.uuid(),
  })
  .strict();
const stopSchema = z
  .object({
    roleId: z.uuid(),
    enrollmentId: z.uuid(),
    expectedStatus: z.enum(["pending", "active", "paused"]),
    idempotencyKey: z.uuid(),
  })
  .strict();
function input(form: FormData) {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  return keys.some((key) => form.getAll(key).length !== 1)
    ? null
    : Object.fromEntries(keys.map((key) => [key, form.get(key)]));
}
function outcome(
  value: string,
  kind: "pause" | "stop",
): LinkedInControlActionState {
  if (
    (kind === "pause" && value === "paused") ||
    (kind === "stop" && (value === "stopping" || value === "stopped"))
  )
    return { status: "success", outcome: value };
  if (value === "actor_forbidden")
    return { status: "error", code: "forbidden" };
  if (value === "invalid_request") return { status: "error", code: "invalid" };
  if (
    value === "not_found" ||
    value === "not_activated" ||
    value === "conflict" ||
    value === "incomplete"
  )
    return { status: "error", code: value };
  return { status: "error", code: "unavailable" };
}
export async function pauseLinkedInRoleAction(
  _previous: LinkedInControlActionState,
  form: FormData,
): Promise<LinkedInControlActionState> {
  const actor = await requireActiveMember();
  const parsed = pauseSchema.safeParse(input(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const workspace = await loadRoleWorkspaceData(parsed.data.roleId);
  if (workspace.status !== "ready")
    return {
      status: "error",
      code: workspace.status === "not_found" ? "not_found" : "unavailable",
    };
  let database: Database | undefined;
  let result: LinkedInControlActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const command = await database.pauseLinkedInRole(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        ...parsed.data,
        companyId: workspace.view.companyId,
        correlationId: randomUUID(),
      },
    );
    result = outcome(command.outcome, "pause");
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.status === "success") {
    try {
      revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
    } catch {
      /* Stored local control remains accepted even when refresh fails. */
    }
  }
  return result;
}
export async function stopLinkedInEnrollmentAction(
  _previous: LinkedInControlActionState,
  form: FormData,
): Promise<LinkedInControlActionState> {
  const actor = await requireActiveMember();
  const parsed = stopSchema.safeParse(input(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const workspace = await loadRoleWorkspaceData(parsed.data.roleId);
  if (workspace.status !== "ready")
    return {
      status: "error",
      code: workspace.status === "not_found" ? "not_found" : "unavailable",
    };
  let database: Database | undefined;
  let result: LinkedInControlActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const command = await database.stopLinkedInEnrollment(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        ...parsed.data,
        companyId: workspace.view.companyId,
        correlationId: randomUUID(),
      },
    );
    result = outcome(command.outcome, "stop");
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.status === "success") {
    try {
      revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
    } catch {
      /* Stored local control remains accepted even when refresh fails. */
    }
  }
  return result;
}
