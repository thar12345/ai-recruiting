"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  approveStrategy,
  editStrategy,
  type ApproveStrategyResult,
  type EditStrategyResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  strategyDirectEditV1Schema,
  strategyDirectEditV2Schema,
  strategyDirectEditV3Schema,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  StrategyApprovalActionState,
  StrategyEditActionState,
  StrategyReviewActionErrorCode,
} from "@/features/roles/strategy/strategy-review-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const lowercaseSha256Pattern = /^[0-9a-f]{64}$/u;
// Covers the schema maximum after JSON escaping and UTF-16 expansion while
// still bounding an untrusted multipart field before parsing.
const maximumStrategyEditSnapshotCodeUnits = 1_000_000;
const canonicalUuidSchema = z.string().regex(canonicalUuidPattern);
const lockVersionSchema = z
  .string()
  .max(16)
  .regex(/^(?:0|[1-9][0-9]*)$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const baseSchema = z
  .object({
    expectedContentChecksum: z.string().regex(lowercaseSha256Pattern),
    expectedCurrentVersionId: canonicalUuidSchema,
    expectedRootLockVersion: lockVersionSchema,
    idempotencyKey: canonicalUuidSchema,
    roleId: canonicalUuidSchema,
  })
  .strict();
const editSchema = baseSchema
  .extend({
    editSnapshot: z.string().min(1).max(maximumStrategyEditSnapshotCodeUnits),
    reason: z.string().min(1).max(2_000),
  })
  .strict();
const approvalSchema = baseSchema
  .extend({ reviewConfirmed: z.literal("true") })
  .strict();
const editKeys = new Set([
  "editSnapshot",
  "expectedContentChecksum",
  "expectedCurrentVersionId",
  "expectedRootLockVersion",
  "idempotencyKey",
  "reason",
  "roleId",
]);
const approvalKeys = new Set([
  "expectedContentChecksum",
  "expectedCurrentVersionId",
  "expectedRootLockVersion",
  "idempotencyKey",
  "reviewConfirmed",
  "roleId",
]);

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

function editFailed(
  code: StrategyReviewActionErrorCode,
  correlationId: string,
): StrategyEditActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

function approvalFailed(
  code: StrategyReviewActionErrorCode,
  correlationId: string,
): StrategyApprovalActionState {
  return Object.freeze({ code, correlationId, status: "error" });
}

function reviewErrorCode(
  error: Extract<
    EditStrategyResult | ApproveStrategyResult,
    { ok: false }
  >["error"],
): StrategyReviewActionErrorCode {
  if (error.code.endsWith("_inactive")) return "inactive";
  if (error.code.endsWith("_not_found")) return "not_found";
  if (error.code.endsWith("_unsupported_schema")) return "unsupported";
  if (error.code.endsWith("_upstream_stale")) return "upstream_stale";
  if (error.kind === "validation") return "invalid";
  if (error.kind === "conflict") return "conflict";
  return "unavailable";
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

/** Apply one strict, reasoned Strategy edit against the rendered base. */
export async function editStrategyAction(
  _previousState: StrategyEditActionState,
  formData: FormData,
): Promise<StrategyEditActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const parsed = editSchema.safeParse(exactInput(formData, editKeys));
  if (!parsed.success) {
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_edit_form_rejected",
    );
    return editFailed("invalid", correlationId);
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(parsed.data.editSnapshot);
  } catch {
    return editFailed("invalid", correlationId);
  }
  const legacyEdit = strategyDirectEditV1Schema.safeParse(decoded);
  const currentEdit = strategyDirectEditV2Schema.safeParse(decoded);
  const edit = legacyEdit.success
    ? legacyEdit
    : currentEdit.success
      ? currentEdit
      : strategyDirectEditV3Schema.safeParse(decoded);
  if (!edit.success) return editFailed("invalid", correlationId);

  let result: EditStrategyResult;
  try {
    result = await withDatabase((database) =>
      editStrategy(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId,
        edit: edit.data,
        expectedContentChecksum: parsed.data.expectedContentChecksum,
        expectedCurrentVersionId: parsed.data.expectedCurrentVersionId,
        expectedRootLockVersion: parsed.data.expectedRootLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        reason: parsed.data.reason,
        roleId: parsed.data.roleId,
      }),
    );
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "strategy_edit_command_unavailable",
    );
    return editFailed("unavailable", correlationId);
  }
  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    webLogger.warn(
      { correlation_id: correlationId, error_code: result.error.code },
      "strategy_edit_command_rejected",
    );
    return editFailed(reviewErrorCode(result.error), correlationId);
  }

  if (result.outcome === "no_change") {
    return Object.freeze({ outcome: "no_change", status: "success" });
  }
  return Object.freeze({
    outcome: result.outcome,
    status: "success",
    versionId: result.version.id,
    versionNumber: result.version.versionNumber,
  });
}

/** Append approval only after explicit review of the exact rendered version. */
export async function approveStrategyAction(
  _previousState: StrategyApprovalActionState,
  formData: FormData,
): Promise<StrategyApprovalActionState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  const parsed = approvalSchema.safeParse(exactInput(formData, approvalKeys));
  if (!parsed.success) {
    webLogger.warn(
      { correlation_id: correlationId },
      "strategy_approval_form_rejected",
    );
    return approvalFailed("invalid", correlationId);
  }

  let result: ApproveStrategyResult;
  try {
    result = await withDatabase((database) =>
      approveStrategy(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId,
        expectedContentChecksum: parsed.data.expectedContentChecksum,
        expectedCurrentVersionId: parsed.data.expectedCurrentVersionId,
        expectedRootLockVersion: parsed.data.expectedRootLockVersion,
        idempotencyKey: parsed.data.idempotencyKey,
        reviewConfirmed: true,
        roleId: parsed.data.roleId,
      }),
    );
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "strategy_approval_command_unavailable",
    );
    return approvalFailed("unavailable", correlationId);
  }
  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    webLogger.warn(
      { correlation_id: correlationId, error_code: result.error.code },
      "strategy_approval_command_rejected",
    );
    return approvalFailed(reviewErrorCode(result.error), correlationId);
  }

  return Object.freeze({
    outcome: result.outcome,
    status: "success",
    versionId: result.approval.versionId,
    versionNumber: result.approval.versionNumber,
  });
}
