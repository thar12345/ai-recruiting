"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  requestAutonomousSourcingCycle,
  type RequestAutonomousSourcingCycleResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import type {
  AutonomousSourcingCycleActionErrorCode,
  AutonomousSourcingCycleActionState,
} from "./autonomous-sourcing-cycle-action-state";

const keys = new Set(["roleId", "idempotencyKey"]);
const schema = z
  .object({ idempotencyKey: z.uuid(), roleId: z.uuid() })
  .strict();

/** Every refusal the database can answer, mapped to what the page says. */
const refusals: Readonly<
  Partial<
    Record<
      RequestAutonomousSourcingCycleResult["outcome"],
      AutonomousSourcingCycleActionErrorCode
    >
  >
> = Object.freeze({
  company_brain_missing: "company_brain_missing",
  cycle_active: "cycle_active",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  monthly_cap_reached: "monthly_cap_reached",
  no_target_companies: "no_target_companies",
  not_enabled: "not_enabled",
  paused: "paused",
  role_brain_not_approved: "role_brain_not_approved",
  role_inactive: "role_inactive",
  role_not_found: "not_found",
  sourcing_search_active: "sourcing_search_active",
});

function revalidateRolePages(roleId: string): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath(`/beta/autonomous-sourcing/${roleId}`, "layout");
  } catch {
    // The page shows the stored cycle on its next load regardless.
  }
  try {
    revalidatePath("/beta/autonomous-sourcing");
  } catch {
    // The same holds for the list.
  }
}

export async function startAutonomousSourcingCycleAction(
  _state: AutonomousSourcingCycleActionState,
  formData: FormData,
): Promise<AutonomousSourcingCycleActionState> {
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
  const correlationId = randomUUID();
  let database: Database | undefined;
  let result: RequestAutonomousSourcingCycleResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await requestAutonomousSourcingCycle(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      idempotencyKey: parsed.data.idempotencyKey,
      roleId: parsed.data.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "requested" || result.outcome === "replayed") {
    if (result.cycleId === null)
      return { code: "unavailable", status: "error" };
    // The cycle is committed, so the dispatcher is woken after the response; its
    // own sweep recovers a wake that does not arrive.
    if (result.outcome === "requested" && result.outboxEventId !== null) {
      scheduleCommittedOutboxWake({
        correlationId,
        outboxEventId: result.outboxEventId,
      });
    }
    revalidateRolePages(parsed.data.roleId);
    return { status: "success" };
  }
  const code = refusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A refusal shows the Role as it is now. An invalid request or a Role that no
  // longer exists has no page state to refresh.
  if (code !== "invalid" && code !== "not_found") {
    revalidateRolePages(parsed.data.roleId);
  }
  return { code, status: "error" };
}
