"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  requestStrategyGeneration,
  retryStrategyGeneration,
  type RequestStrategyGenerationResult,
  type StrategyGenerationRequestError,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  StrategyGenerationActionErrorCode,
  StrategyGenerationActionState,
} from "@/features/roles/strategy/strategy-generation-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const lowercaseSha256Pattern = /^[0-9a-f]{64}$/u;
const canonicalUuidSchema = z.string().regex(canonicalUuidPattern);
const nullableUuidSchema = z
  .union([canonicalUuidSchema, z.literal("")])
  .transform((value) => (value === "" ? null : value));
const lockVersionSchema = z
  .string()
  .max(16)
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const nullableChecksumSchema = z
  .union([z.string().regex(lowercaseSha256Pattern), z.literal("")])
  .transform((value) => (value === "" ? null : value));

const requestKeys = new Set([
  "expectedCompanyBrainVersionId",
  "expectedRoleBrainVersionId",
  "expectedStrategyLockVersion",
  "expectedStrategyVersionId",
  "idempotencyKey",
  "roleId",
]);
const retryKeys = new Set([
  ...requestKeys,
  "expectedStrategySnapshotChecksum",
  "terminalJobId",
]);

const requestSchema = z
  .object({
    expectedCompanyBrainVersionId: canonicalUuidSchema,
    expectedRoleBrainVersionId: canonicalUuidSchema,
    expectedStrategyLockVersion: lockVersionSchema,
    expectedStrategyVersionId: nullableUuidSchema,
    idempotencyKey: canonicalUuidSchema,
    roleId: canonicalUuidSchema,
  })
  .strict();

const retrySchema = requestSchema
  .extend({
    expectedStrategySnapshotChecksum: nullableChecksumSchema,
    terminalJobId: canonicalUuidSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (
      (value.expectedStrategyVersionId === null) !==
      (value.expectedStrategySnapshotChecksum === null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Strategy retry bases must be paired.",
      });
    }
  });

function exactInput(formData: FormData, keys: ReadonlySet<string>): unknown {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  return Object.fromEntries(submitted.map((key) => [key, formData.get(key)]));
}

function failed(
  code: StrategyGenerationActionErrorCode,
  correlationId: string,
): StrategyGenerationActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

function failureState(
  error: StrategyGenerationRequestError,
  correlationId: string,
): StrategyGenerationActionState {
  if (error.kind === "forbidden") redirect("/not-authorized");

  switch (error.code) {
    case "strategy_generation_active":
      return failed("active", correlationId);
    case "strategy_generation_brain_schema_unavailable":
      return failed("brain_schema_unavailable", correlationId);
    case "strategy_generation_company_brain_unavailable":
      return failed("company_brain_unavailable", correlationId);
    case "strategy_generation_conflict":
      return failed("conflict", correlationId);
    case "strategy_generation_forbidden":
      redirect("/not-authorized");
    case "strategy_generation_not_retryable":
      return failed("not_retryable", correlationId);
    case "strategy_generation_prompt_unavailable":
      return failed("prompt_unavailable", correlationId);
    case "strategy_generation_rate_limited":
      return failed("rate_limited", correlationId);
    case "strategy_generation_retry_exhausted":
      return failed("retry_exhausted", correlationId);
    case "strategy_generation_retry_required":
      return failed("retry_required", correlationId);
    case "strategy_generation_role_brain_not_approved":
      return failed("role_brain_not_approved", correlationId);
    case "strategy_generation_role_not_found":
      return failed("not_found", correlationId);
    case "strategy_generation_root_missing":
      return failed("strategy_root_missing", correlationId);
    case "strategy_generation_stale":
      return failed("stale", correlationId);
    case "strategy_generation_strategy_current":
      return failed("strategy_current", correlationId);
  }
}

async function executeCommand(
  run: (
    database: Database,
    correlationId: string,
  ) => Promise<RequestStrategyGenerationResult>,
): Promise<
  Readonly<{
    correlationId: string;
    result: RequestStrategyGenerationResult | null;
  }>
> {
  let database: Database | undefined;
  const correlationId = randomUUID();
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return Object.freeze({
      correlationId,
      result: await run(database, correlationId),
    });
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "strategy_generation_command_unavailable",
    );
    return Object.freeze({ correlationId, result: null });
  } finally {
    await database?.close().catch(() => undefined);
  }
}

function finishCommand(
  execution: Readonly<{
    correlationId: string;
    result: RequestStrategyGenerationResult | null;
  }>,
  roleId: string,
): StrategyGenerationActionState {
  const { correlationId, result } = execution;
  if (result === null) return failed("unavailable", correlationId);
  if (!result.ok) {
    webLogger.warn(
      { correlation_id: correlationId, error_code: result.error.code },
      "strategy_generation_command_rejected",
    );
    return failureState(result.error, correlationId);
  }

  scheduleCommittedOutboxWake({
    correlationId: result.generation.correlationId,
    outboxEventId: result.generation.outboxEventId,
  });
  revalidatePath(`/roles/${roleId}/sourcing`);
  return Object.freeze({
    jobId: result.generation.jobId,
    status: "success",
  });
}

/** Persist initial or replacement Strategy intent before waking A4. */
export async function requestStrategyGenerationAction(
  _previousState: StrategyGenerationActionState,
  formData: FormData,
): Promise<StrategyGenerationActionState> {
  const actor = await requireActiveMember();
  const input = requestSchema.safeParse(exactInput(formData, requestKeys));
  if (!input.success) {
    const correlationId = randomUUID();
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_generation_form_rejected",
    );
    return failed("conflict", correlationId);
  }

  const result = await executeCommand((database, correlationId) =>
    requestStrategyGeneration(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      expectedCompanyBrainVersionId: input.data.expectedCompanyBrainVersionId,
      expectedRoleBrainVersionId: input.data.expectedRoleBrainVersionId,
      expectedStrategyLockVersion: input.data.expectedStrategyLockVersion,
      expectedStrategyVersionId: input.data.expectedStrategyVersionId,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
    }),
  );
  return finishCommand(result, input.data.roleId);
}

/** Persist an exact terminal successor before waking A4. */
export async function retryStrategyGenerationAction(
  _previousState: StrategyGenerationActionState,
  formData: FormData,
): Promise<StrategyGenerationActionState> {
  const actor = await requireActiveMember();
  const input = retrySchema.safeParse(exactInput(formData, retryKeys));
  if (!input.success) {
    const correlationId = randomUUID();
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_generation_retry_form_rejected",
    );
    return failed("conflict", correlationId);
  }

  const result = await executeCommand((database, correlationId) =>
    retryStrategyGeneration(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      expectedCompanyBrainVersionId: input.data.expectedCompanyBrainVersionId,
      expectedRoleBrainVersionId: input.data.expectedRoleBrainVersionId,
      expectedStrategyLockVersion: input.data.expectedStrategyLockVersion,
      expectedStrategySnapshotChecksum:
        input.data.expectedStrategySnapshotChecksum,
      expectedStrategyVersionId: input.data.expectedStrategyVersionId,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      terminalJobId: input.data.terminalJobId,
    }),
  );
  return finishCommand(result, input.data.roleId);
}
