"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  approveRoleBrain,
  editRoleBrain,
  type ApproveRoleBrainResult,
  type EditRoleBrainResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  roleBrainSectionNames,
  roleBrainSeniorityBandSchema,
} from "@provena/contracts";
import { createDatabase } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { RoleBrainReviewActionState } from "./review-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const editKeys = new Set([
  "expectedCurrentVersionId",
  "expectedLockVersion",
  "idempotencyKey",
  "roleId",
  "seniorityBand",
  "snapshot",
]);
const approvalKeys = new Set([
  "expectedCurrentVersionId",
  "expectedLockVersion",
  "roleId",
]);
const baseSchema = z.object({
  expectedCurrentVersionId: z.uuid(),
  expectedLockVersion: z.coerce.number().int().nonnegative().safe(),
  roleId: z.uuid(),
});
const editFormSchema = baseSchema
  .extend({
    idempotencyKey: z.uuid(),
    seniorityBand: z.string().max(1_000),
    snapshot: z.string().max(1_000_000),
  })
  .strict();
const approvalFormSchema = baseSchema.strict();
const editItemSchema = z
  .object({
    displayText: z.string().trim().min(1).max(5_000),
    evidenceExemptionReason: z.string().trim().min(1).max(500).nullable(),
    evidenceLineIds: z.array(z.uuid()).max(100),
    sourceItemId: z.uuid().nullable(),
  })
  .strict()
  .refine(
    (item) =>
      item.evidenceLineIds.length > 0 || item.evidenceExemptionReason !== null,
    { message: "Evidence or an exemption is required." },
  );
const editSnapshotSchema = z
  .array(
    z
      .object({
        coverage: z.enum(["covered", "not_covered"]),
        items: z.array(editItemSchema).max(50),
        section: z.enum(roleBrainSectionNames),
      })
      .strict(),
  )
  .length(roleBrainSectionNames.length)
  .superRefine((snapshot, context) => {
    snapshot.forEach((section, index) => {
      if (section.section !== roleBrainSectionNames[index]) {
        context.addIssue({
          code: "custom",
          message: "Sections must use canonical order.",
          path: [index, "section"],
        });
      }
      if ((section.coverage === "covered") !== section.items.length > 0) {
        context.addIssue({
          code: "custom",
          message: "Coverage must match section items.",
          path: [index, "coverage"],
        });
      }
    });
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
  code: Extract<RoleBrainReviewActionState, { status: "error" }>["code"],
): RoleBrainReviewActionState {
  return Object.freeze({ code, status: "error" });
}

function mapEditFailure(result: Extract<EditRoleBrainResult, { ok: false }>) {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  if (result.error.kind === "not_found") return failed("not_found");
  if (result.error.kind === "validation") return failed("invalid");
  return failed("conflict");
}

function mapApprovalFailure(
  result: Extract<ApproveRoleBrainResult, { ok: false }>,
) {
  if (result.error.kind === "forbidden") redirect("/not-authorized");
  if (result.error.kind === "not_found") return failed("not_found");
  if (result.error.kind === "validation") return failed("invalid");
  return failed("conflict");
}

export async function editRoleBrainAction(
  _previousState: RoleBrainReviewActionState,
  formData: FormData,
): Promise<RoleBrainReviewActionState> {
  const actor = await requireActiveMember();
  const input = editFormSchema.safeParse(exactInput(formData, editKeys));
  if (!input.success) return failed("invalid");
  let decoded: unknown;
  try {
    decoded = JSON.parse(input.data.snapshot);
  } catch {
    return failed("invalid");
  }
  const snapshot = editSnapshotSchema.safeParse(decoded);
  if (!snapshot.success) return failed("invalid");
  let decodedBand: unknown;
  try {
    decodedBand = JSON.parse(input.data.seniorityBand);
  } catch {
    return failed("invalid");
  }
  const seniorityBand = roleBrainSeniorityBandSchema
    .nullable()
    .safeParse(decodedBand);
  if (!seniorityBand.success) return failed("invalid");

  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: EditRoleBrainResult;
  try {
    result = await editRoleBrain(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedCurrentVersionId: input.data.expectedCurrentVersionId,
      expectedLockVersion: input.data.expectedLockVersion,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      seniorityBand: seniorityBand.data,
      snapshot: snapshot.data,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return mapEditFailure(result);
  revalidatePath(`/roles/${input.data.roleId}`, "layout");
  return Object.freeze({
    status: "success",
    versionId: result.version.id,
    versionNumber: result.version.versionNumber,
  });
}

export async function approveRoleBrainAction(
  _previousState: RoleBrainReviewActionState,
  formData: FormData,
): Promise<RoleBrainReviewActionState> {
  const actor = await requireActiveMember();
  const input = approvalFormSchema.safeParse(
    exactInput(formData, approvalKeys),
  );
  if (!input.success) return failed("invalid");

  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: ApproveRoleBrainResult;
  try {
    result = await approveRoleBrain(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedCurrentVersionId: input.data.expectedCurrentVersionId,
      expectedLockVersion: input.data.expectedLockVersion,
      roleId: input.data.roleId,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return mapApprovalFailure(result);
  revalidatePath(`/roles/${input.data.roleId}`, "layout");
  return Object.freeze({
    status: "success",
    versionId: result.approval.versionId,
    versionNumber: result.approval.versionNumber,
  });
}
