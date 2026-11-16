"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { recordRoleTranscript } from "@provena/application";
import { transcriptMaximumBytes } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { TranscriptActionState } from "@/features/roles/role-brain/transcript-action-state";
import {
  executeDatabase,
  exactFormData,
  failedTranscriptAction as failed,
  mapTranscriptCommandFailure,
  prepareTranscriptPaste,
  prepareTranscriptUpload,
  type ParsedTranscriptSubmission,
  type TranscriptSubmissionActor,
} from "@/features/roles/role-brain/transcript-submission";
import { requireActiveMember } from "@/lib/auth/require-member";
import { removeTranscriptObject } from "@/server/role-brain-transcript-storage";

const pasteKeys = new Set(["idempotencyKey", "roleId", "transcriptText"]);
const uploadKeys = new Set(["idempotencyKey", "roleId", "transcriptFile"]);
const commonSchema = z
  .object({ idempotencyKey: z.uuid(), roleId: z.uuid() })
  .strict();
const pasteSchema = commonSchema
  .extend({ transcriptText: z.string().max(transcriptMaximumBytes + 1) })
  .strict();

async function storeParsedTranscript(
  input: Readonly<{
    actor: TranscriptSubmissionActor;
    idempotencyKey: string;
    roleId: string;
    transcript: ParsedTranscriptSubmission;
  }>,
) {
  return executeDatabase((database) =>
    recordRoleTranscript(database, {
      actorAuthUserId: input.actor.authUserId,
      actorMemberId: input.actor.id,
      artifact: input.transcript.artifact,
      callOccurredAt: null,
      capturedAt: new Date(),
      contentChecksum: input.transcript.contentChecksum,
      correlationId: randomUUID(),
      idempotencyKey: input.idempotencyKey,
      lines: input.transcript.lines,
      rawText: input.transcript.rawText,
      roleId: input.roleId,
      sourceKind: input.transcript.sourceKind,
    }),
  );
}

/** Persist one pasted transcript after transport, member, and domain checks. */
export async function pasteRoleTranscriptAction(
  _previousState: TranscriptActionState,
  formData: FormData,
): Promise<TranscriptActionState> {
  const actor = await requireActiveMember();
  const parsedInput = pasteSchema.safeParse(exactFormData(formData, pasteKeys));
  if (!parsedInput.success) return failed("invalid_input");
  const prepared = await prepareTranscriptPaste(
    parsedInput.data.transcriptText,
  );
  if (!prepared.ok) return failed(prepared.code);

  const result = await storeParsedTranscript({
    actor,
    idempotencyKey: parsedInput.data.idempotencyKey,
    roleId: parsedInput.data.roleId,
    transcript: prepared.transcript,
  });
  if (result === null) return failed("unavailable");
  if (!result.ok) return mapTranscriptCommandFailure(result.error);

  revalidatePath(`/roles/${parsedInput.data.roleId}`);
  return Object.freeze({
    status: "success",
    versionNumber: result.transcript.versionNumber,
  });
}

/** Upload validated text bytes, then atomically commit their transcript metadata. */
export async function uploadRoleTranscriptAction(
  _previousState: TranscriptActionState,
  formData: FormData,
): Promise<TranscriptActionState> {
  const actor = await requireActiveMember();
  const exact = exactFormData(formData, uploadKeys);
  if (exact === null) return failed("invalid_input");
  const input = commonSchema.safeParse({
    idempotencyKey: exact.idempotencyKey,
    roleId: exact.roleId,
  });
  const file = exact.transcriptFile;
  if (!input.success || !(file instanceof File)) return failed("invalid_input");

  const prepared = await prepareTranscriptUpload({
    actor,
    file,
    roleId: input.data.roleId,
  });
  if (!prepared.ok) return failed(prepared.code);

  const result = await storeParsedTranscript({
    actor,
    idempotencyKey: input.data.idempotencyKey,
    roleId: input.data.roleId,
    transcript: prepared.transcript,
  });
  if (
    prepared.storedObject !== null &&
    (result === null || !result.ok || result.transcript.wasReplayed)
  ) {
    await removeTranscriptObject(prepared.storedObject);
  }
  if (result === null) return failed("unavailable");
  if (!result.ok) return mapTranscriptCommandFailure(result.error);

  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({
    status: "success",
    versionNumber: result.transcript.versionNumber,
  });
}
