"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  confirmStrategyCompatibilityReview,
  type ConfirmStrategyCompatibilityReviewResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  StrategyCompatibilityActionErrorCode,
  StrategyCompatibilityActionState,
} from "@/features/roles/strategy/strategy-execution-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

type CompatibilityError = Extract<
  ConfirmStrategyCompatibilityReviewResult,
  { ok: false }
>["error"];

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const lowercaseSha256Pattern = /^[0-9a-f]{64}$/u;
const canonicalUuidSchema = z.string().regex(canonicalUuidPattern);
const lockVersionSchema = z
  .string()
  .max(16)
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const compatibilitySchema = z
  .object({
    expectedContentChecksum: z.string().regex(lowercaseSha256Pattern),
    expectedCurrentVersionId: canonicalUuidSchema,
    expectedFiltersSchemaVersion: z
      .enum(["1", "2"])
      .transform((value) => (value === "1" ? (1 as const) : (2 as const))),
    expectedMappingContractId: z.enum([
      strategyCrustdataMappingContractId,
      strategyCrustdataMappingContractIdV2,
    ]),
    expectedRootLockVersion: lockVersionSchema,
    idempotencyKey: canonicalUuidSchema,
    proposalChecksum: z.string().regex(lowercaseSha256Pattern),
    reason: z.string().min(1).max(500),
    roleId: canonicalUuidSchema,
    warningAcknowledged: z.literal("true").transform(() => true as const),
  })
  .strict()
  .refine(
    (input) =>
      input.expectedMappingContractId ===
      (input.expectedFiltersSchemaVersion === 1
        ? strategyCrustdataMappingContractId
        : strategyCrustdataMappingContractIdV2),
  );
const compatibilityKeys = new Set([
  "expectedContentChecksum",
  "expectedCurrentVersionId",
  "expectedFiltersSchemaVersion",
  "expectedMappingContractId",
  "expectedRootLockVersion",
  "idempotencyKey",
  "proposalChecksum",
  "reason",
  "roleId",
  "warningAcknowledged",
]);

function exactInput(formData: FormData): unknown {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== compatibilityKeys.size ||
    submitted.some(
      (key) => !compatibilityKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  return Object.fromEntries(submitted.map((key) => [key, formData.get(key)]));
}

function failed(
  code: StrategyCompatibilityActionErrorCode,
  correlationId: string,
): StrategyCompatibilityActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

function errorCode(
  error: CompatibilityError,
): StrategyCompatibilityActionErrorCode {
  const codes = {
    strategy_compatibility_conflict: "conflict",
    strategy_compatibility_forbidden: "unavailable",
    strategy_compatibility_inactive: "inactive",
    strategy_compatibility_invalid_request: "invalid",
    strategy_compatibility_not_found: "not_found",
    strategy_compatibility_repair_required: "repair_required",
    strategy_compatibility_unsupported: "unsupported",
    strategy_compatibility_upstream_stale: "upstream_stale",
    strategy_compatibility_warning_acknowledgement_required: "warning_required",
  } as const satisfies Record<
    CompatibilityError["code"],
    StrategyCompatibilityActionErrorCode
  >;
  return codes[error.code];
}

async function withDatabase<T>(
  run: (database: Database) => Promise<T>,
): Promise<T> {
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  try {
    return await run(database);
  } finally {
    await database.close().catch(() => undefined);
  }
}

/** Confirm only the exact server-planned repair; the browser sends no content. */
export async function confirmStrategyCompatibilityAction(
  _previousState: StrategyCompatibilityActionState,
  formData: FormData,
): Promise<StrategyCompatibilityActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const parsed = compatibilitySchema.safeParse(exactInput(formData));
  if (!parsed.success) {
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_compatibility_form_rejected",
    );
    return failed("invalid", correlationId);
  }

  let result: ConfirmStrategyCompatibilityReviewResult;
  try {
    result = await withDatabase((database) =>
      confirmStrategyCompatibilityReview(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        asOfDateUtc: new Date().toISOString().slice(0, 10),
        correlationId,
        ...parsed.data,
      }),
    );
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "strategy_compatibility_command_unavailable",
    );
    return failed("unavailable", correlationId);
  }

  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    webLogger.warn(
      { correlation_id: correlationId, error_code: result.error.code },
      "strategy_compatibility_command_rejected",
    );
    return failed(errorCode(result.error), correlationId);
  }
  if (result.outcome === "no_change") {
    return Object.freeze({ outcome: "no_change", status: "success" });
  }
  if (result.version.id === null || result.version.number === null) {
    return failed("unavailable", correlationId);
  }
  return Object.freeze({
    outcome: result.outcome,
    status: "success",
    versionId: result.version.id,
    versionNumber: result.version.number,
  });
}
