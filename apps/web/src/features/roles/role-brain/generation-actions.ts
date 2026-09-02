"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  requestRoleBrainGeneration,
  type RequestRoleBrainGenerationResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  RoleBrainGenerationActionErrorCode,
  RoleBrainGenerationActionState,
} from "@/features/roles/role-brain/generation-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedA2OutboxWake } from "@/server/a2-outbox-wake";

const formKeys = new Set(["idempotencyKey", "roleId", "transcriptId"]);
const formSchema = z
  .object({
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    transcriptId: z.uuid(),
  })
  .strict();

function exactInput(formData: FormData): unknown {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== formKeys.size ||
    keys.some((key) => !formKeys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, formData.get(key)]));
}

function failed(
  code: RoleBrainGenerationActionErrorCode,
): RoleBrainGenerationActionState {
  return Object.freeze({ code, status: "error" });
}

/** Queue extraction for the latest immutable transcript and wake A2 best-effort. */
export async function requestRoleBrainGenerationAction(
  _previousState: RoleBrainGenerationActionState,
  formData: FormData,
): Promise<RoleBrainGenerationActionState> {
  const actor = await requireActiveMember();
  const input = formSchema.safeParse(exactInput(formData));
  if (!input.success) return failed("conflict");

  const correlationId = randomUUID();
  const config = loadWebServerConfig();
  const database = createDatabase(config.databaseUrl, { runtime: "web" });
  let result: RequestRoleBrainGenerationResult;
  try {
    result = await requestRoleBrainGeneration(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      transcriptId: input.data.transcriptId,
    });
  } catch {
    return failed("unavailable");
  } finally {
    await database.close().catch(() => undefined);
  }
  if (!result.ok) {
    if (result.error.kind === "forbidden") redirect("/not-authorized");
    if (result.error.code === "role_brain_transcript_not_found") {
      return failed("transcript_not_found");
    }
    if (result.error.kind === "not_found") return failed("not_found");
    if (result.error.kind === "unavailable") return failed("unavailable");
    return failed("conflict");
  }

  scheduleCommittedA2OutboxWake({
    correlationId,
    outboxEventId: result.generation.outboxEventId,
  });
  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({
    jobId: result.generation.jobId,
    status: "success",
  });
}
