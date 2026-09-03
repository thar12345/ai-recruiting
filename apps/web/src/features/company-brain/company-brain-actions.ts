"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  retryCompanyBrainGeneration,
  startCompanyBrainGeneration,
  type RequestCompanyBrainRecoveryResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  CompanyBrainRecoveryActionErrorCode,
  CompanyBrainRecoveryActionState,
} from "@/features/company-brain/company-brain-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const baseKeys = new Set(["companyId", "companySlug", "idempotencyKey"]);
const retryKeys = new Set([
  ...baseKeys,
  "expectedLockVersion",
  "expectedTerminalJobId",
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
