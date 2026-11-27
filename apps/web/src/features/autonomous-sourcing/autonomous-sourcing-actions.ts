"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  setAutonomousSourcing,
  type SetAutonomousSourcingResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingActionErrorCode,
  AutonomousSourcingActionState,
} from "./autonomous-sourcing-action-state";

const keys = new Set([
  "roleId",
  "enabled",
  "expectedLockVersion",
  "idempotencyKey",
]);
const schema = z
  .object({
    enabled: z.enum(["true", "false"]),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d{0,17})$/u),
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

const refusals: Readonly<
  Partial<
    Record<
      SetAutonomousSourcingResult["outcome"],
      AutonomousSourcingActionErrorCode
    >
  >
> = Object.freeze({
  company_brain_missing: "company_brain_missing",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  role_brain_not_approved: "role_brain_not_approved",
  role_inactive: "role_inactive",
  role_not_found: "not_found",
  seniority_band_missing: "seniority_band_missing",
  state_conflict: "state_conflict",
});

function revalidateHome(): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath("/beta/autonomous-sourcing");
  } catch {
    // The page shows the stored switch on its next load regardless.
  }
}

export async function setAutonomousSourcingAction(
  _state: AutonomousSourcingActionState,
  formData: FormData,
): Promise<AutonomousSourcingActionState> {
  // Framework fields ($ACTION_*) are not part of the contract. Everything else
  // must be exactly the expected keys, each posted once, so a client cannot add
  // an actor id or any other field the command did not ask for.
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return { code: "invalid", status: "error" };
  }
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return { code: "invalid", status: "error" };

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: SetAutonomousSourcingResult | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await setAutonomousSourcing(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      enabled: parsed.data.enabled === "true",
      expectedLockVersion: BigInt(parsed.data.expectedLockVersion),
      idempotencyKey: parsed.data.idempotencyKey,
      roleId: parsed.data.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (
    result.outcome === "enabled" ||
    result.outcome === "disabled" ||
    result.outcome === "unchanged" ||
    result.outcome === "replayed"
  ) {
    if (result.enabled === null)
      return { code: "unavailable", status: "error" };
    revalidateHome();
    return { enabled: result.enabled, status: "success" };
  }
  const code = refusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A refusal of a stale page shows the Role as it is now. A Role that is no
  // longer active or no longer exists drops off the list on a refresh, and its
  // message would go with it, so that page is left as the Member saw it.
  if (code !== "invalid" && code !== "role_inactive" && code !== "not_found") {
    revalidateHome();
  }
  return { code, status: "error" };
}
