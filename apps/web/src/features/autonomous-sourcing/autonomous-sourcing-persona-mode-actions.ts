"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  moveAutonomousSourcingToRolePersonas,
  type MoveAutonomousSourcingToRolePersonasResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingPersonaModeActionErrorCode,
  AutonomousSourcingPersonaModeActionState,
} from "./autonomous-sourcing-persona-mode-action-state";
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
      MoveAutonomousSourcingToRolePersonasResult["outcome"],
      AutonomousSourcingPersonaModeActionErrorCode
    >
  >
> = Object.freeze({
  cycle_active: "cycle_active",
  feature_disabled: "feature_disabled",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  role_not_found: "not_found",
  state_conflict: "state_conflict",
  target_list_build_active: "target_list_build_active",
});

function revalidateScreens(): void {
  try {
    // A failure here must not hide a move that is already stored.
    revalidatePath("/beta/autonomous-sourcing");
  } catch {
    // The pages show the stored mode on their next load regardless.
  }
}

/**
 * Moves one Role from the per-company engine to Role personas, once and for good. It reads the gate
 * and passes it to the command, which refuses while it is off, so the database is never reached.
 */
export async function moveAutonomousSourcingToRolePersonasAction(
  _state: AutonomousSourcingPersonaModeActionState,
  formData: FormData,
): Promise<AutonomousSourcingPersonaModeActionState> {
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
  let result: MoveAutonomousSourcingToRolePersonasResult | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await moveAutonomousSourcingToRolePersonas(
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
    result.outcome === "moved" ||
    result.outcome === "unchanged" ||
    result.outcome === "replayed"
  ) {
    // A move reports the mode it wrote, and a repeat the mode the Role holds.
    if (result.personaMode !== "role_personas") {
      return { code: "unavailable", status: "error" };
    }
    revalidateScreens();
    return { status: "success" };
  }
  const code = refusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A refusal of a stale page shows the Role as it is now. A Role that is gone,
  // a request that could not be read or a gate that is closed has nothing new to show.
  if (
    code === "cycle_active" ||
    code === "target_list_build_active" ||
    code === "state_conflict"
  ) {
    revalidateScreens();
  }
  return { code, status: "error" };
}
