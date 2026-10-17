"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadRoleBrainWorkspace,
  loadRoleIdentity,
  recordRoleTranscript,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  parseTranscriptPaste,
  parseTranscriptUpload,
  transcriptMaximumBytes,
  type TranscriptLine,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  TranscriptActionErrorCode,
  TranscriptActionState,
} from "@/features/roles/role-brain/transcript-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import {
  removeTranscriptObject,
  uploadTranscriptObject,
} from "@/server/role-brain-transcript-storage";

const pasteKeys = new Set(["idempotencyKey", "roleId", "transcriptText"]);
const uploadKeys = new Set(["idempotencyKey", "roleId", "transcriptFile"]);
const commonSchema = z
  .object({ idempotencyKey: z.uuid(), roleId: z.uuid() })
  .strict();
const pasteSchema = commonSchema
  .extend({ transcriptText: z.string().max(transcriptMaximumBytes + 1) })
  .strict();

function exactFormData(
  formData: FormData,
  expected: ReadonlySet<string>,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expected.size ||
    Array.from(expected).some((key) => !keys.includes(key)) ||
    keys.some((key) => !expected.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  return Object.fromEntries(keys.map((key) => [key, formData.get(key)!]));
}

function failed(code: TranscriptActionErrorCode): TranscriptActionState {
  return Object.freeze({ code, status: "error" });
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

async function storeParsedTranscript(
  input: Readonly<{
    actor: Awaited<ReturnType<typeof requireActiveMember>>;
    artifact: Readonly<{
      bucket: "intake-transcripts";
      id: string;
      mediaType: "text/markdown" | "text/plain" | "text/vtt";
      objectPath: string;
      originalFilename: string;
      sha256: string;
      sizeBytes: number;
    }> | null;
    capturedAt: Date;
    contentChecksum: string;
    idempotencyKey: string;
    lines: readonly TranscriptLine[];
    rawText: string | null;
    roleId: string;
    sourceKind: "granola_paste" | "granola_upload";
  }>,
) {
  return executeDatabase((database) =>
    recordRoleTranscript(database, {
      actorAuthUserId: input.actor.authUserId,
      actorMemberId: input.actor.id,
      artifact: input.artifact,
      callOccurredAt: null,
      capturedAt: input.capturedAt,
      contentChecksum: input.contentChecksum,
      correlationId: randomUUID(),
      idempotencyKey: input.idempotencyKey,
      lines: input.lines,
      rawText: input.rawText,
      roleId: input.roleId,
      sourceKind: input.sourceKind,
    }),
  );
}

function mapCommandFailure(
  result: Exclude<
    Awaited<ReturnType<typeof storeParsedTranscript>>,
    null | Readonly<{ ok: true }>
  >,
): TranscriptActionState {
  switch (result.error.kind) {
    case "conflict":
      return failed("conflict");
    case "not_found":
      return failed("not_found");
    case "validation":
      return failed("invalid_input");
    case "forbidden":
      redirect("/not-authorized");
  }
}

/** Persist one pasted transcript after transport, member, and domain checks. */
export async function pasteRoleTranscriptAction(
  _previousState: TranscriptActionState,
  formData: FormData,
): Promise<TranscriptActionState> {
  const actor = await requireActiveMember();
  const parsedInput = pasteSchema.safeParse(exactFormData(formData, pasteKeys));
  if (!parsedInput.success) return failed("invalid_input");
  const parsedTranscript = await parseTranscriptPaste(
    parsedInput.data.transcriptText,
  );
  if (!parsedTranscript.ok) return failed(parsedTranscript.error.code);

  const result = await storeParsedTranscript({
    actor,
    artifact: null,
    capturedAt: new Date(),
    contentChecksum: parsedTranscript.value.contentChecksum,
    idempotencyKey: parsedInput.data.idempotencyKey,
    lines: parsedTranscript.value.lines,
    rawText: parsedInput.data.transcriptText,
    roleId: parsedInput.data.roleId,
    sourceKind: "granola_paste",
  });
  if (result === null) return failed("unavailable");
  if (!result.ok) return mapCommandFailure(result);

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
  if (!input.success || !(file instanceof File) || file.size === 0) {
    return failed("invalid_input");
  }
  if (file.size > transcriptMaximumBytes) return failed("too_large");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const parsedTranscript = await parseTranscriptUpload({
    bytes,
    filename: file.name,
    mediaType: file.type,
  });
  if (!parsedTranscript.ok) return failed(parsedTranscript.error.code);

  const workspace = await executeDatabase((database) =>
    loadRoleBrainWorkspace(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
    }),
  );
  if (workspace === null) return failed("unavailable");
  if (!workspace.ok) {
    if (workspace.error.kind === "forbidden") redirect("/not-authorized");
    return failed("not_found");
  }

  // The workspace read still answers for an archived Role, and the command
  // would refuse it only after the object is in Storage, so refuse it first.
  const identity = await executeDatabase((database) =>
    loadRoleIdentity(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
    }),
  );
  if (identity === null) return failed("unavailable");
  if (!identity.ok) {
    if (identity.error.kind === "forbidden") redirect("/not-authorized");
    return failed("not_found");
  }
  if (identity.identity.status === "archived") return failed("role_archived");

  const artifactId = randomUUID();
  const upload = await uploadTranscriptObject({
    artifactId,
    bytes,
    companyId: workspace.workspace.companyId,
    extension: parsedTranscript.value.extension,
    mediaType: parsedTranscript.value.mediaType,
    roleId: input.data.roleId,
  });
  if (!upload.ok) return failed("storage_unavailable");

  const result = await storeParsedTranscript({
    actor,
    artifact: Object.freeze({
      bucket: upload.object.bucket,
      id: artifactId,
      mediaType: parsedTranscript.value.mediaType,
      objectPath: upload.object.objectPath,
      originalFilename: parsedTranscript.value.originalFilename,
      sha256: parsedTranscript.value.contentChecksum,
      sizeBytes: parsedTranscript.value.byteCount,
    }),
    capturedAt: new Date(),
    contentChecksum: parsedTranscript.value.contentChecksum,
    idempotencyKey: input.data.idempotencyKey,
    lines: parsedTranscript.value.lines,
    rawText: null,
    roleId: input.data.roleId,
    sourceKind: "granola_upload",
  });
  if (result === null || !result.ok || result.transcript.wasReplayed) {
    await removeTranscriptObject(upload.object);
  }
  if (result === null) return failed("unavailable");
  if (!result.ok) return mapCommandFailure(result);

  revalidatePath(`/roles/${input.data.roleId}`);
  return Object.freeze({
    status: "success",
    versionNumber: result.transcript.versionNumber,
  });
}
