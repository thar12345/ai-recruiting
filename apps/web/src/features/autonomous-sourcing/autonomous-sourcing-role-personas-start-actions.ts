"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  startAutonomousSourcingRolePersonas,
  type StartAutonomousSourcingRolePersonasResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingRolePersonasStartActionErrorCode,
  AutonomousSourcingRolePersonasStartActionState,
} from "./autonomous-sourcing-role-personas-start-action-state";
import { autonomousSourcingRolePersonasEnabled } from "./autonomous-sourcing-role-personas-availability.server";

const keys = new Set(["roleId", "expectedLockVersion", "idempotencyKey"]);
const schema = z
  .object({
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d{0,17})$/u),
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

const refusals: Readonly<
  Partial<
    Record<
      StartAutonomousSourcingRolePersonasResult["outcome"],
      AutonomousSourcingRolePersonasStartActionErrorCode
    >
  >
> = Object.freeze({
  company_brain_missing: "company_brain_missing",
  feature_disabled: "feature_disabled",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  monthly_cap_reached: "monthly_cap_reached",
  not_role_personas: "not_role_personas",
  role_brain_not_approved: "role_brain_not_approved",
  role_inactive: "role_inactive",
  role_not_found: "not_found",
  seniority_band_missing: "seniority_band_missing",
  state_conflict: "state_conflict",
});

function revalidateScreens(): void {
  try {
    // A failure here must not hide a start that is already stored.
    revalidatePath("/beta/autonomous-sourcing");
  } catch {
    // The pages show the stored state on their next load regardless.
  }
}

/**
 * Starts sourcing for one Role of the Role personas mode, by the path the sweep starts a new Role by
 * and with every refusal the Beta switch has. It reads the gate and passes it to the command, which
 * refuses while it is off, so the database is never reached. Nothing renders it yet.
 */
export async function startAutonomousSourcingRolePersonasAction(
  _state: AutonomousSourcingRolePersonasStartActionState,
  formData: FormData,
): Promise<AutonomousSourcingRolePersonasStartActionState> {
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
  let result: StartAutonomousSourcingRolePersonasResult | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await startAutonomousSourcingRolePersonas(
      database,
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: randomUUID(),
        expectedLockVersion: BigInt(parsed.data.expectedLockVersion),
        idempotencyKey: parsed.data.idempotencyKey,
        roleId: parsed.data.roleId,
      },
      { rolePersonasEnabled: autonomousSourcingRolePersonasEnabled() },
    );
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (
    result.outcome === "started" ||
    result.outcome === "unchanged" ||
    result.outcome === "replayed"
  ) {
    // A start, and a repeat of one, name the start they wrote; a Role already switched on has none.
    if ((result.outcome === "unchanged") !== (result.startId === null)) {
      return { code: "unavailable", status: "error" };
    }
    revalidateScreens();
    return { status: "success" };
  }
  const code = refusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A refusal of a stale page shows the Role as it is now. A Role that is gone, a request that could
  // not be read, a gate that is closed or a Role the build gate refuses has nothing new to show.
  if (code === "state_conflict") revalidateScreens();
  return { code, status: "error" };
}
