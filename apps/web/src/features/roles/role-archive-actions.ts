"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import {
  archiveRole,
  LinkedInControlInventoryIncompleteError,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { RoleArchiveActionState } from "./role-archive-action-state";

const schema = z.object({ roleId: z.uuid() }).strict();

function revalidateArchivedRole(roleId: string): void {
  try {
    // A failure here must not hide an archive that is already stored.
    revalidatePath(`/roles/${roleId}`, "layout");
    revalidatePath("/roles");
  } catch {
    // The next navigation reads the stored state regardless.
  }
}

export async function archiveRoleAction(
  _state: RoleArchiveActionState,
  formData: FormData,
): Promise<RoleArchiveActionState> {
  const actor = await requireActiveMember();
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== 1 ||
    submitted[0] !== "roleId" ||
    formData.getAll("roleId").length !== 1
  ) {
    return { status: "error", code: "invalid" };
  }
  const input = schema.safeParse({ roleId: formData.get("roleId") });
  if (!input.success) return { status: "error", code: "invalid" };

  let database: Database | undefined;
  let outcome: Awaited<ReturnType<typeof archiveRole>>["outcome"];
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    ({ outcome } = await archiveRole(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
    }));
  } catch (error) {
    if (error instanceof LinkedInControlInventoryIncompleteError)
      return { status: "error", code: "linkedin_control_incomplete" };
    // An uncertain command is never reported as archived.
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (outcome === "actor_forbidden") redirect("/not-authorized");
  if (outcome === "archived" || outcome === "already_archived") {
    revalidateArchivedRole(input.data.roleId);
    return { status: "success" };
  }
  switch (outcome) {
    case "outreach_in_flight":
    case "intro_send_in_flight":
    case "not_found":
      return { status: "error", code: outcome };
    case "invalid_request":
      return { status: "error", code: "invalid" };
    default:
      return { status: "error", code: "unavailable" };
  }
}
