"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  parseRoleSuppressionCsv,
  maximumSuppressionCsvBytes,
  type RoleSuppressionEntry,
  createDraftRole,
  searchActiveRoleCompanies,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  type RoleIntakeActionState,
  type RoleIntakeField,
} from "@/features/roles/role-intake-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { publicJobDescriptionResolver } from "@/server/job-description-resolver";

const maximumShortFieldLength = 2_048;
const maximumJobDescriptionLength = 250_000;
const maximumCompanyNameTransportLength = 201;
const maximumCompanyDomainTransportLength = 254;
const suppressionCsvField = "doNotContactCsv";
const companySearchSchema = z.string().trim().max(200);
const requiredKeys = new Set([
  "companyId",
  "companyKind",
  "hiringManagerEmail",
  "hiringManagerName",
  "idempotencyKey",
  "jobDescriptionMode",
  "jobDescriptionValue",
  "newCompanyDomain",
  "newCompanyName",
  "newCompanyTrainingUse",
  "roleTitle",
  "schedulingUrl",
  "weeklyApprovalTarget",
]);
const optionalKeys = new Set(["jobDescriptionFallback", suppressionCsvField]);

const commonInputSchema = z
  .object({
    hiringManagerEmail: z.string().max(maximumShortFieldLength),
    hiringManagerName: z.string().max(maximumShortFieldLength),
    idempotencyKey: z.uuid(),
    jobDescriptionFallback: z.literal("omit").optional(),
    jobDescriptionMode: z.enum(["pasted_text", "url"]),
    jobDescriptionValue: z.string().max(maximumJobDescriptionLength + 1),
    roleTitle: z.string().max(maximumShortFieldLength),
    schedulingUrl: z.string().max(maximumShortFieldLength),
    weeklyApprovalTarget: z
      .string()
      .regex(/^[1-9][0-9]*$/u)
      .transform((value) => Number.parseInt(value, 10)),
  })
  .strict();

const inputSchema = z.discriminatedUnion("companyKind", [
  commonInputSchema.extend({
    companyId: z.uuid(),
    companyKind: z.literal("existing"),
    newCompanyDomain: z.literal(""),
    newCompanyName: z.literal(""),
    newCompanyTrainingUse: z.literal(""),
  }),
  commonInputSchema.extend({
    companyId: z.literal(""),
    companyKind: z.literal("new"),
    newCompanyDomain: z.string().max(maximumCompanyDomainTransportLength),
    newCompanyName: z.string().max(maximumCompanyNameTransportLength),
    newCompanyTrainingUse: z.enum(["allowed", "denied"]),
  }),
]);

function exactFormData(
  formData: FormData,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length < requiredKeys.size ||
    keys.length > requiredKeys.size + optionalKeys.size ||
    Array.from(requiredKeys).some((key) => !keys.includes(key)) ||
    keys.some(
      (key) =>
        (!requiredKeys.has(key) && !optionalKeys.has(key)) ||
        formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  return Object.fromEntries(
    keys
      .filter((key) => key !== suppressionCsvField)
      .map((key) => [key, formData.get(key)!]),
  );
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
        company_name: "newCompanyName",
        company_primary_domain: "newCompanyDomain",
        company_training_use: "newCompanyTrainingUse",
        job_description: "jobDescription",
        job_description_mode: "jobDescription",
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
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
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

  let suppressions: readonly RoleSuppressionEntry[] = [];
  const upload = formData.get(suppressionCsvField);
  if (upload !== null) {
    if (!(upload instanceof File))
      return failed("csv-format", "doNotContactCsv");
    if (upload.size > maximumSuppressionCsvBytes)
      return failed("csv-too-large", "doNotContactCsv");
    // Browsers submit an empty File when the optional picker has no selection.
    if (upload.size !== 0 || upload.name !== "") {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(
          await upload.arrayBuffer(),
        );
      } catch {
        return failed("csv-format", "doNotContactCsv");
      }
      const csv = parseRoleSuppressionCsv(text);
      if (!csv.ok)
        return {
          code: `csv-${csv.code}`,
          field: "doNotContactCsv",
          row: csv.row,
          status: "error",
        };
      suppressions = csv.entries;
    }
  }

  const result = await executeDatabase((database) =>
    createDraftRole(database, publicJobDescriptionResolver, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      company:
        parsed.data.companyKind === "existing"
          ? Object.freeze({
              companyId: parsed.data.companyId,
              kind: "existing" as const,
            })
          : Object.freeze({
              kind: "new" as const,
              name: parsed.data.newCompanyName,
              primaryDomain: parsed.data.newCompanyDomain,
              trainingUse: parsed.data.newCompanyTrainingUse,
            }),
      correlationId: randomUUID(),
      hiringManagerEmail: parsed.data.hiringManagerEmail,
      hiringManagerName: parsed.data.hiringManagerName,
      idempotencyKey: parsed.data.idempotencyKey,
      jobDescriptionMode:
        parsed.data.jobDescriptionFallback === "omit"
          ? "pasted_text"
          : parsed.data.jobDescriptionMode,
      jobDescriptionValue:
        parsed.data.jobDescriptionFallback === "omit"
          ? ""
          : parsed.data.jobDescriptionValue,
      suppressions,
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
        return failed(
          "company-inactive",
          parsed.data.companyKind === "new" ? "newCompanyName" : "companyId",
        );
      case "role_intake_company_already_exists":
        return failed("company-already-exists", "newCompanyName");
      case "role_intake_idempotency_conflict":
        return failed("idempotency-conflict");
      case "role_intake_invalid_request":
        return failed("invalid-input");
      case "invalid_url":
        return failed("jd-invalid-url", "jobDescription");
      case "blocked_destination":
        return failed("jd-blocked-destination", "jobDescription");
      case "redirect_limit":
        return failed("jd-redirect-limit", "jobDescription");
      case "timeout":
        return failed("jd-timeout", "jobDescription");
      case "http_status":
        return failed("jd-http-status", "jobDescription");
      case "too_large":
        return failed("jd-too-large", "jobDescription");
      case "unsupported_mime":
        return failed("jd-unsupported-mime", "jobDescription");
      case "login_required":
        return failed("jd-login-required", "jobDescription");
      case "empty":
        return failed("jd-empty", "jobDescription");
      case "extraction_failed":
        return failed("jd-extraction-failed", "jobDescription");
      default:
        return failed("invalid-input", actionField(result.error.field));
    }
  }

  try {
    revalidatePath("/companies");
    revalidatePath("/companies/[companyId]", "page");
    revalidatePath("/roles");
    revalidatePath(`/roles/${result.role.roleId}`);
  } catch {
    // Cache refresh failure cannot undo the committed role and suppression import.
  }
  redirect(`/roles/${result.role.roleId}`);
}
