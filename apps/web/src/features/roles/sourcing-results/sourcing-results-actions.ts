"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  confirmRecentContactOverride,
  type ConfirmRecentContactOverrideErrorCode,
  type ConfirmRecentContactOverrideResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { confirmRecentContactOverrideRequestSchema } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type {
  SourcingOverrideActionErrorCode,
  SourcingOverrideActionState,
} from "@/features/roles/sourcing-results/sourcing-results-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

const overrideFieldNames = new Set([
  "companyId",
  "contactSafetyCheckId",
  "expectedStateToken",
  "idempotencyKey",
  "personId",
  "reason",
  "recentMessageId",
  "resultId",
  "roleId",
  "runId",
]);

const overrideErrorCodes = {
  sourcing_surface_override_active_run_exists: "active_run",
  sourcing_surface_override_budget_unavailable: "budget_unavailable",
  sourcing_surface_override_check_unavailable: "unavailable",
  sourcing_surface_override_conflict: "conflict",
  sourcing_surface_override_forbidden: "forbidden",
  sourcing_surface_override_inactive: "inactive",
  sourcing_surface_override_invalid_request: "invalid",
  sourcing_surface_override_not_found: "not_found",
  sourcing_surface_override_not_latest: "not_latest",
  sourcing_surface_override_suppressed: "suppressed",
  sourcing_surface_override_unavailable: "unavailable",
} as const satisfies Record<
  ConfirmRecentContactOverrideErrorCode,
  SourcingOverrideActionErrorCode
>;

function exactInput(formData: FormData) {
  const names = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    names.length !== overrideFieldNames.size ||
    names.some(
      (key) =>
        !overrideFieldNames.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  const entries = names.map((name) => [name, formData.get(name)] as const);
  if (entries.some(([, value]) => value === null)) return null;
  return Object.fromEntries(entries) as Record<string, FormDataEntryValue>;
}

function failed(
  code: SourcingOverrideActionErrorCode,
  correlationId: string,
): SourcingOverrideActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

async function withDatabase<T>(
  correlationId: string,
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "sourcing_surface_override_unavailable",
    );
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

function applicationError(
  result: ConfirmRecentContactOverrideResult & { ok: false },
  correlationId: string,
): SourcingOverrideActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  return failed(overrideErrorCodes[result.error.code], correlationId);
}

/** Confirm one exact recent-contact proof; actor and price authority stay server-side. */
export async function confirmRecentContactOverrideAction(
  _previous: SourcingOverrideActionState,
  formData: FormData,
): Promise<SourcingOverrideActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const raw = exactInput(formData);
  if (raw === null) return failed("invalid", correlationId);
  const reason =
    typeof raw.reason === "string"
      ? raw.reason.normalize("NFC").trim()
      : raw.reason;
  const parsed = confirmRecentContactOverrideRequestSchema.safeParse({
    companyId: raw.companyId,
    contactSafetyCheckId: raw.contactSafetyCheckId,
    expectedStateToken: raw.expectedStateToken,
    idempotencyKey: raw.idempotencyKey,
    personId: raw.personId,
    reason,
    recentMessageId: raw.recentMessageId,
    resultId: raw.resultId,
    roleId: raw.roleId,
    runId: raw.runId,
  });
  if (!parsed.success) return failed("invalid", correlationId);

  const result = await withDatabase(correlationId, (database) =>
    confirmRecentContactOverride(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      ...parsed.data,
    }),
  );
  if (result === null) return failed("unavailable", correlationId);
  if (!result.ok) return applicationError(result, correlationId);

  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  return Object.freeze({
    outcome: result.outcome,
    resultId: result.override.resultId,
    status: "success",
  });
}
