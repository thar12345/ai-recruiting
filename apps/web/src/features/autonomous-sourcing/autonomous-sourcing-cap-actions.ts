"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  setAutonomousSourcingMonthlyCap,
  type SetAutonomousSourcingMonthlyCapResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  parseAutonomousSourcingMonthlyCapUsd,
  usdToMicroUsd,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingCapActionErrorCode,
  AutonomousSourcingCapActionState,
} from "./autonomous-sourcing-cap-action-state";

const keys = new Set([
  "roleId",
  "monthlyCapUsd",
  "expectedLockVersion",
  "idempotencyKey",
]);
const schema = z
  .object({
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d{0,14})$/u),
    idempotencyKey: z.uuid(),
    monthlyCapUsd: z.string().regex(/^(default|[0-9]{1,15})$/u),
    roleId: z.uuid(),
  })
  .strict();

/** Every refusal the database can answer, mapped to what the page says. */
const refusals: Readonly<
  Partial<
    Record<
      SetAutonomousSourcingMonthlyCapResult["outcome"],
      AutonomousSourcingCapActionErrorCode
    >
  >
> = Object.freeze({
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  not_switched_on: "not_switched_on",
  role_not_found: "not_found",
  state_conflict: "state_conflict",
});

function revalidateRolePages(roleId: string): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath(`/beta/autonomous-sourcing/${roleId}`, "layout");
  } catch {
    // The page shows the stored cap on its next load regardless.
  }
  try {
    revalidatePath("/beta/autonomous-sourcing");
  } catch {
    // The same holds for the list.
  }
}

/**
 * Sets a Role's monthly cap. The form posts exactly four fields: the Role, the cap in
 * whole dollars or `default`, the lock version the page was drawn from and an
 * idempotency key. The database applies the engine's own pause decision, so a cap
 * below what the Role has spent this month pauses it and answers saved, never an error.
 */
export async function setAutonomousSourcingMonthlyCapAction(
  _state: AutonomousSourcingCapActionState,
  formData: FormData,
): Promise<AutonomousSourcingCapActionState> {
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
  const cap = parseAutonomousSourcingMonthlyCapUsd(parsed.data.monthlyCapUsd);
  if (cap.kind === "invalid") return { code: "invalid", status: "error" };

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: SetAutonomousSourcingMonthlyCapResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await setAutonomousSourcingMonthlyCap(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: Number(parsed.data.expectedLockVersion),
      idempotencyKey: parsed.data.idempotencyKey,
      monthlyCapMicroUsd:
        cap.kind === "default" ? null : usdToMicroUsd(cap.usd),
      roleId: parsed.data.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  switch (result.outcome) {
    case "saved":
    case "replayed":
    case "paused":
    case "unpaused":
    case "unchanged":
      revalidateRolePages(parsed.data.roleId);
      return {
        deferred: result.pauseDeferred,
        // A replay repeats the first answer's cap but not its outcome, so it reads as saved.
        result: result.outcome === "replayed" ? "saved" : result.outcome,
        status: "success",
      };
    default: {
      const code = refusals[result.outcome];
      if (code === undefined) return { code: "unavailable", status: "error" };
      // A refusal shows the Role as it is now. An invalid request or a Role that no
      // longer exists has no page state to refresh.
      if (code !== "invalid" && code !== "not_found") {
        revalidateRolePages(parsed.data.roleId);
      }
      return { code, status: "error" };
    }
  }
}
