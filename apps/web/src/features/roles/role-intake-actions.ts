"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  createDraftRole,
  searchActiveRoleCompanies,
} from "@provena/application";
import { webServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  type RoleIntakeActionState,
  type RoleIntakeField,
} from "@/features/roles/role-intake-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumShortFieldLength = 2_048;
const maximumJobDescriptionLength = 250_000;
const companySearchSchema = z.string().trim().max(200);
const expectedKeys = new Set([
  "companyId",
  "hiringManagerEmail",
  "hiringManagerName",
  "idempotencyKey",
  "pastedJobDescription",
  "roleTitle",
  "schedulingUrl",
  "weeklyApprovalTarget",
]);

const inputSchema = z
  .object({
    companyId: z.uuid(),
    hiringManagerEmail: z.string().max(maximumShortFieldLength),
    hiringManagerName: z.string().max(maximumShortFieldLength),
    idempotencyKey: z.uuid(),
    pastedJobDescription: z.string().max(maximumJobDescriptionLength + 1),
    roleTitle: z.string().max(maximumShortFieldLength),
    schedulingUrl: z.string().max(maximumShortFieldLength),
    weeklyApprovalTarget: z
      .string()
      .regex(/^[1-9][0-9]*$/u)
      .transform((value) => Number.parseInt(value, 10)),
  })
  .strict();

function exactFormData(
  formData: FormData,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expectedKeys.size ||
    keys.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, formData.get(key)!]));
}

function failed(
  code: Extract<RoleIntakeActionState, { status: "error" }>["code"],
  field: RoleIntakeField | null = null,
): RoleIntakeActionState {
  return Object.freeze({ code, field, status: "error" });
}

function actionField(field: string): RoleIntakeField | null {
  return (
    (
      {
        hiring_manager_email: "hiringManagerEmail",
        hiring_manager_name: "hiringManagerName",
        pasted_job_description: "pastedJobDescription",
        scheduling_url: "schedulingUrl",
        title: "roleTitle",
        weekly_approval_target: "weeklyApprovalTarget",
      } as const satisfies Record<string, RoleIntakeField>
    )[field] ?? null
  );
}

async function executeDatabase<T>(
  operation: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(webServerConfig.databaseUrl, { runtime: "web" });
    return await operation(database);
  } catch {
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/** Search all active Companies through the same protected read used by Roles. */
export async function searchRoleCompaniesAction(query: string) {
  const actor = await requireActiveMember();
  const parsed = companySearchSchema.safeParse(query);
  if (!parsed.success) {
    return Object.freeze({ status: "unavailable" as const });
  }

  const result = await executeDatabase((database) =>
    searchActiveRoleCompanies(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 50,
      query: parsed.data,
    }),
  );
  if (result === null) {
    return Object.freeze({ status: "unavailable" as const });
  }
  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "unavailable" as const });
  }
  return Object.freeze({
    companies: result.companies,
    status: "loaded" as const,
  });
}

/** Create one durable Draft, then navigate only after its transaction commits. */
export async function createRoleDraftAction(
  _previousState: RoleIntakeActionState,
  formData: FormData,
): Promise<RoleIntakeActionState> {
  const actor = await requireActiveMember();
  const parsed = inputSchema.safeParse(exactFormData(formData));
  if (!parsed.success) return failed("invalid-input");

  const result = await executeDatabase((database) =>
    createDraftRole(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: parsed.data.companyId,
      correlationId: randomUUID(),
      hiringManagerEmail: parsed.data.hiringManagerEmail,
      hiringManagerName: parsed.data.hiringManagerName,
      idempotencyKey: parsed.data.idempotencyKey,
      pastedJobDescription: parsed.data.pastedJobDescription,
      schedulingUrl: parsed.data.schedulingUrl,
      title: parsed.data.roleTitle,
      weeklyApprovalTarget: parsed.data.weeklyApprovalTarget,
    }),
  );
  if (result === null) return failed("unavailable");

  if (!result.ok) {
    switch (result.error.code) {
      case "role_intake_forbidden":
        redirect("/not-authorized");
      case "role_intake_company_not_found":
        return failed("company-not-found", "companyId");
      case "role_intake_company_inactive":
        return failed("company-inactive", "companyId");
      case "role_intake_idempotency_conflict":
        return failed("idempotency-conflict");
      case "role_intake_invalid_request":
        return failed("invalid-input");
      default:
        return failed("invalid-input", actionField(result.error.field));
    }
  }

  revalidatePath("/roles");
  revalidatePath(`/roles/${result.role.roleId}`);
  redirect(`/roles/${result.role.roleId}`);
}
