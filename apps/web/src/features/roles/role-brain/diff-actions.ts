"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  applyRoleBrainDiff,
  decideRoleBrainDiff,
  requestRoleBrainDiff,
  retryRoleBrainDiff,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  RoleBrainDiffActionErrorCode,
  RoleBrainDiffActionState,
} from "@/features/roles/role-brain/diff-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedA2OutboxWake } from "@/server/a2-outbox-wake";

const requestKeys = new Set([
  "expectedCurrentVersionId",
  "expectedLockVersion",
  "idempotencyKey",
  "roleId",
  "transcriptId",
]);
const requestSchema = z
  .object({
    expectedCurrentVersionId: z.uuid(),
    expectedLockVersion: z.coerce.number().int().nonnegative(),
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    transcriptId: z.uuid(),
  })
  .strict();

const retryKeys = new Set([
  "expectedCurrentVersionId",
  "expectedLockVersion",
  "idempotencyKey",
  "predecessorChangeSetId",
  "roleId",
]);
const retrySchema = z
  .object({
    expectedCurrentVersionId: z.uuid(),
    expectedLockVersion: z.coerce.number().int().nonnegative(),
    idempotencyKey: z.uuid(),
    predecessorChangeSetId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

const decisionKeys = new Set([
  "changeSetId",
  "decision",
  "expectedLockVersion",
  "proposalId",
  "roleId",
]);
const decisionSchema = z
  .object({
    changeSetId: z.uuid(),
    decision: z.enum(["accepted", "rejected"]),
    expectedLockVersion: z.coerce.number().int().nonnegative(),
    proposalId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

const applyKeys = new Set(["changeSetId", "expectedLockVersion", "roleId"]);
const applySchema = z
  .object({
    changeSetId: z.uuid(),
    expectedLockVersion: z.coerce.number().int().nonnegative(),
    roleId: z.uuid(),
  })
  .strict();

function exactInput(formData: FormData, acceptedKeys: ReadonlySet<string>) {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== acceptedKeys.size ||
    keys.some(
      (key) => !acceptedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, formData.get(key)]));
}

function failed(code: RoleBrainDiffActionErrorCode): RoleBrainDiffActionState {
  return Object.freeze({ code, status: "error" });
}

function mapFailure(
  error: Readonly<{ code: string; kind: string }>,
): RoleBrainDiffActionState {
  if (error.kind === "forbidden") redirect("/not-authorized");
  if (error.kind === "not_found") return failed("not_found");
  if (error.code === "role_brain_diff_pending") return failed("pending");
  if (error.code === "role_brain_diff_not_retryable") {
    return failed("not_retryable");
  }
  if (error.code === "role_brain_diff_retry_exhausted") {
    return failed("retry_exhausted");
  }
  if (error.code === "role_brain_diff_stale") return failed("stale");
  if (error.code === "role_brain_diff_transcript_not_newer") {
    return failed("transcript_not_newer");
  }
  if (error.kind === "unavailable") return failed("unavailable");
  return failed("conflict");
}

export async function retryRoleBrainDiffAction(
  _previousState: RoleBrainDiffActionState,
  formData: FormData,
): Promise<RoleBrainDiffActionState> {
  const actor = await requireActiveMember();
  const input = retrySchema.safeParse(exactInput(formData, retryKeys));
  if (!input.success) return failed("conflict");
  const correlationId = randomUUID();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: Awaited<ReturnType<typeof retryRoleBrainDiff>>;
  try {
    result = await retryRoleBrainDiff(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      ...input.data,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return mapFailure(result.error);
  scheduleCommittedA2OutboxWake({
    correlationId,
    outboxEventId: result.diff.outboxEventId,
  });
  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({ action: "retried", status: "success" });
}

export async function requestRoleBrainDiffAction(
  _previousState: RoleBrainDiffActionState,
  formData: FormData,
): Promise<RoleBrainDiffActionState> {
  const actor = await requireActiveMember();
  const input = requestSchema.safeParse(exactInput(formData, requestKeys));
  if (!input.success) return failed("conflict");
  const correlationId = randomUUID();
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: Awaited<ReturnType<typeof requestRoleBrainDiff>>;
  try {
    result = await requestRoleBrainDiff(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      ...input.data,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return mapFailure(result.error);
  scheduleCommittedA2OutboxWake({
    correlationId,
    outboxEventId: result.diff.outboxEventId,
  });
  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({ action: "requested", status: "success" });
}

export async function decideRoleBrainDiffAction(
  _previousState: RoleBrainDiffActionState,
  formData: FormData,
): Promise<RoleBrainDiffActionState> {
  const actor = await requireActiveMember();
  const input = decisionSchema.safeParse(exactInput(formData, decisionKeys));
  if (!input.success) return failed("conflict");
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: Awaited<ReturnType<typeof decideRoleBrainDiff>>;
  try {
    result = await decideRoleBrainDiff(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      ...input.data,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return mapFailure(result.error);
  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({ action: "decided", status: "success" });
}

export async function applyRoleBrainDiffAction(
  _previousState: RoleBrainDiffActionState,
  formData: FormData,
): Promise<RoleBrainDiffActionState> {
  const actor = await requireActiveMember();
  const input = applySchema.safeParse(exactInput(formData, applyKeys));
  if (!input.success) return failed("conflict");
  const database = createDatabase(loadWebServerConfig().databaseUrl, {
    runtime: "web",
  });
  let result: Awaited<ReturnType<typeof applyRoleBrainDiff>>;
  try {
    result = await applyRoleBrainDiff(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      ...input.data,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) return mapFailure(result.error);
  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({ action: "applied", status: "success" });
}
