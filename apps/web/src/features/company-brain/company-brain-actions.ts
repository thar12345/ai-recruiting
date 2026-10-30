"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  editCompanyBrain,
  retryCompanyBrainGeneration,
  requestCompanyBrainRefresh,
  startCompanyBrainGeneration,
  type RequestCompanyBrainRecoveryResult,
  type RequestCompanyBrainRefreshResult,
  type EditCompanyBrainResult,
} from "@provena/application";
import {
  companyBrainSections,
  companyBrainLegacySections,
} from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  CompanyBrainRecoveryActionErrorCode,
  CompanyBrainRecoveryActionState,
} from "@/features/company-brain/company-brain-action-state";
import type { CompanyBrainEditActionState } from "@/features/company-brain/company-brain-edit-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const baseKeys = new Set(["companyId", "companySlug", "idempotencyKey"]);
const retryKeys = new Set([
  ...baseKeys,
  "expectedLockVersion",
  "expectedTerminalJobId",
]);
const editKeys = new Set([
  "companyId",
  "companySlug",
  "expectedCurrentVersionId",
  "expectedLockVersion",
  "idempotencyKey",
  "snapshot",
]);
const refreshKeys = new Set([
  ...baseKeys,
  "expectedCurrentVersionId",
  "expectedLockVersion",
  "expectedTerminalRefreshJobId",
]);
const companySlugSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const lockVersionSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const startSchema = z
  .object({
    companyId: z.uuid(),
    companySlug: companySlugSchema,
    idempotencyKey: z.uuid(),
  })
  .strict();
const retrySchema = startSchema
  .extend({
    expectedLockVersion: lockVersionSchema,
    expectedTerminalJobId: z.uuid(),
  })
  .strict();
const editFormSchema = z
  .object({
    companyId: z.uuid(),
    companySlug: companySlugSchema,
    expectedCurrentVersionId: z.uuid(),
    expectedLockVersion: lockVersionSchema,
    idempotencyKey: z.uuid(),
    snapshot: z.string().max(200_000),
  })
  .strict();
const refreshSchema = startSchema
  .extend({
    expectedCurrentVersionId: z.uuid(),
    expectedLockVersion: lockVersionSchema,
    expectedTerminalRefreshJobId: z
      .union([z.uuid(), z.literal("")])
      .transform((value) => (value === "" ? null : value)),
  })
  .strict();
const editItemSchema = z
  .object({ itemId: z.uuid().nullable(), text: z.string().max(1_500) })
  .strict();
const editSnapshotSchema = z
  .array(
    z
      .object({
        coverage: z.enum(["supported", "unknown"]),
        editReason: z.string().max(500).nullable(),
        items: z.array(editItemSchema).max(10),
        section: z.enum(companyBrainSections),
      })
      .strict(),
  )
  .min(companyBrainLegacySections.length)
  .max(companyBrainSections.length)
  .superRefine((snapshot, context) => {
    const expectedSections =
      snapshot.length === companyBrainLegacySections.length
        ? companyBrainLegacySections
        : companyBrainSections;
    if (snapshot.length !== expectedSections.length) {
      context.addIssue({ code: "custom", message: "Invalid section count." });
    }
    snapshot.forEach((section, index) => {
      if (section.section !== expectedSections[index]) {
        context.addIssue({ code: "custom", message: "Invalid section order." });
      }
      const cap =
        snapshot.length === companyBrainLegacySections.length &&
        (section.section === "what_they_do" ||
          section.section === "stage_and_funding")
          ? 1
          : 10;
      if (
        section.items.length > cap ||
        (section.coverage === "supported") !== section.items.length > 0
      ) {
        context.addIssue({
          code: "custom",
          message: "Invalid section content.",
        });
      }
    });
  });

function exactInput(formData: FormData, allowed: ReadonlySet<string>): unknown {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== allowed.size ||
    keys.some((key) => !allowed.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, formData.get(key)]));
}

function failed(
  code: CompanyBrainRecoveryActionErrorCode,
): CompanyBrainRecoveryActionState {
  return Object.freeze({ code, status: "error" });
}

function editFailed(
  code: Extract<CompanyBrainEditActionState, { status: "error" }>["code"],
): CompanyBrainEditActionState {
  return Object.freeze({ code, status: "error" });
}

function editFailureState(
  result: Extract<EditCompanyBrainResult, { ok: false }>,
): CompanyBrainEditActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  if (result.error.kind === "not_found") return editFailed("not_found");
  if (result.error.code === "company_brain_edit_no_op")
    return editFailed("no_op");
  if (result.error.kind === "validation") return editFailed("invalid");
  return editFailed("conflict");
}

function failureState(
  result: Extract<RequestCompanyBrainRecoveryResult, { ok: false }>,
): CompanyBrainRecoveryActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  if (result.error.kind === "not_found") return failed("not_found");
  return failed("conflict");
}

async function finishRecovery(
  result: RequestCompanyBrainRecoveryResult,
  companySlug: string,
  correlationId: string,
): Promise<CompanyBrainRecoveryActionState> {
  if (!result.ok) return failureState(result);
  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.recovery.outboxEventId,
  });
  revalidatePath(`/companies/${companySlug}`);
  return Object.freeze({ jobId: result.recovery.jobId, status: "success" });
}

function refreshFailureState(
  result: Extract<RequestCompanyBrainRefreshResult, { ok: false }>,
): CompanyBrainRecoveryActionState {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  if (result.error.kind === "not_found") return failed("not_found");
  return failed("conflict");
}

/** Queue a due or exact terminal-successor refresh for the current Brain. */
export async function requestCompanyBrainRefreshAction(
  _previousState: CompanyBrainRecoveryActionState,
  formData: FormData,
): Promise<CompanyBrainRecoveryActionState> {
  const actor = await requireActiveMember();
  const input = refreshSchema.safeParse(exactInput(formData, refreshKeys));
  if (!input.success) return failed("conflict");
  const correlationId = randomUUID();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: RequestCompanyBrainRefreshResult;
  try {
    result = await requestCompanyBrainRefresh(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: input.data.companyId,
      correlationId,
      expectedCurrentVersionId: input.data.expectedCurrentVersionId,
      expectedLockVersion: input.data.expectedLockVersion,
      expectedTerminalRefreshJobId: input.data.expectedTerminalRefreshJobId,
      idempotencyKey: input.data.idempotencyKey,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return refreshFailureState(result);
  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.refresh.outboxEventId,
  });
  revalidatePath(`/companies/${input.data.companySlug}`);
  return Object.freeze({ jobId: result.refresh.jobId, status: "success" });
}

/** Queue the first bounded Company research run for an exact active Member. */
export async function startCompanyBrainGenerationAction(
  _previousState: CompanyBrainRecoveryActionState,
  formData: FormData,
): Promise<CompanyBrainRecoveryActionState> {
  const actor = await requireActiveMember();
  const input = startSchema.safeParse(exactInput(formData, baseKeys));
  if (!input.success) return failed("conflict");

  const correlationId = randomUUID();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: RequestCompanyBrainRecoveryResult;
  try {
    result = await startCompanyBrainGeneration(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: input.data.companyId,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  return finishRecovery(result, input.data.companySlug, correlationId);
}

/** Append a retry for the exact current terminal initial-research job. */
export async function retryCompanyBrainGenerationAction(
  _previousState: CompanyBrainRecoveryActionState,
  formData: FormData,
): Promise<CompanyBrainRecoveryActionState> {
  const actor = await requireActiveMember();
  const input = retrySchema.safeParse(exactInput(formData, retryKeys));
  if (!input.success) return failed("conflict");

  const correlationId = randomUUID();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: RequestCompanyBrainRecoveryResult;
  try {
    result = await retryCompanyBrainGeneration(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: input.data.companyId,
      correlationId,
      expectedLockVersion: input.data.expectedLockVersion,
      expectedTerminalJobId: input.data.expectedTerminalJobId,
      idempotencyKey: input.data.idempotencyKey,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  return finishRecovery(result, input.data.companySlug, correlationId);
}

/** Persist one complete, source-free edit against the exact current Brain. */
export async function editCompanyBrainAction(
  _previousState: CompanyBrainEditActionState,
  formData: FormData,
): Promise<CompanyBrainEditActionState> {
  const actor = await requireActiveMember();
  const input = editFormSchema.safeParse(exactInput(formData, editKeys));
  if (!input.success) return editFailed("invalid");
  let decoded: unknown;
  try {
    decoded = JSON.parse(input.data.snapshot);
  } catch {
    return editFailed("invalid");
  }
  const snapshot = editSnapshotSchema.safeParse(decoded);
  if (!snapshot.success) return editFailed("invalid");

  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: EditCompanyBrainResult;
  try {
    result = await editCompanyBrain(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: input.data.companyId,
      correlationId: randomUUID(),
      expectedCurrentVersionId: input.data.expectedCurrentVersionId,
      expectedLockVersion: input.data.expectedLockVersion,
      idempotencyKey: input.data.idempotencyKey,
      snapshot: snapshot.data,
    });
  } catch {
    return editFailed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return editFailureState(result);
  revalidatePath(`/companies/${input.data.companySlug}`);
  return Object.freeze({
    status: "success",
    versionId: result.version.id,
    versionNumber: result.version.versionNumber,
  });
}
