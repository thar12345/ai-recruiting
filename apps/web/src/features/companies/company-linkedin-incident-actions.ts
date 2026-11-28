"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type { LinkedInIncidentOwnerActionState } from "./company-linkedin-incident-action-state";

const keys = new Set([
  "incidentId",
  "targetMemberId",
  "expectedOwnerLockVersion",
  "idempotencyKey",
]);
const schema = z
  .object({
    incidentId: z.uuid(),
    targetMemberId: z.uuid(),
    expectedOwnerLockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,14})$/u)
      .transform(Number),
    idempotencyKey: z.uuid(),
  })
  .strict();

function revalidateIncidentViews(): void {
  // The owner shows on the Company page, on Tasks and on each affected
  // Role's Outreach tab. A failure here must not hide a stored change.
  for (const [path, type] of [
    ["/companies/[companyId]", "page"],
    ["/tasks", "page"],
    ["/roles/[roleId]/outreach", "page"],
  ] as const) {
    try {
      revalidatePath(path, type);
    } catch {
      /* The next read shows the stored owner. */
    }
  }
}

/**
 * Claim (target = the acting Member) or reassign a LinkedIn sender incident.
 * The database compares `expectedOwnerLockVersion`, so a decision made
 * against an owner who has since changed is refused rather than applied.
 * Ownership grants no sending authority and clears no holds.
 */
export async function changeLinkedInSenderIncidentOwnerAction(
  _state: LinkedInIncidentOwnerActionState,
  formData: FormData,
): Promise<LinkedInIncidentOwnerActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid" };
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };

  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.changeLinkedInSenderIncidentOwner(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      { ...parsed.data, correlationId: randomUUID() },
    );
    switch (result.outcome) {
      case "claimed":
      case "reassigned":
      case "replayed":
        revalidateIncidentViews();
        return {
          status: "success",
          outcome: result.outcome,
          ownerMemberId: result.ownerMemberId,
          ownerLockVersion: result.ownerLockVersion,
        };
      case "unchanged":
        return {
          status: "unchanged",
          ownerMemberId: result.ownerMemberId,
          ownerLockVersion: result.ownerLockVersion,
        };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "not_found":
        return { status: "error", code: "not_found" };
      case "resolved":
        return { status: "error", code: "resolved" };
      case "target_ineligible":
        return { status: "error", code: "target_ineligible" };
      case "state_conflict":
        return {
          status: "error",
          code: "conflict",
          ownerMemberId: result.ownerMemberId ?? null,
          ownerLockVersion: result.ownerLockVersion ?? null,
        };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
