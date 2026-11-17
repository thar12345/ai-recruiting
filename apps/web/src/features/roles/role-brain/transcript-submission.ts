import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadRoleBrainWorkspace,
  loadRoleIdentity,
  type TranscriptArtifact,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  parseTranscriptPaste,
  parseTranscriptUpload,
  transcriptMaximumBytes,
  type TranscriptLine,
} from "@provena/domain";
import { redirect } from "next/navigation";

import type {
  TranscriptActionErrorCode,
  TranscriptActionState,
} from "@/features/roles/role-brain/transcript-action-state";
import type { requireActiveMember } from "@/lib/auth/require-member";
import {
  uploadTranscriptObject,
  type StoredTranscriptObject,
} from "@/server/role-brain-transcript-storage";

export type TranscriptSubmissionActor = Awaited<
  ReturnType<typeof requireActiveMember>
>;

/** A parsed transcript, ready to be recorded as one new Role transcript version. */
export type ParsedTranscriptSubmission = Readonly<{
  artifact: TranscriptArtifact | null;
  contentChecksum: string;
  lines: readonly TranscriptLine[];
  rawText: string | null;
  sourceKind: "granola_paste" | "granola_upload";
}>;

export type TranscriptPreparation =
  | Readonly<{
      ok: true;
      /** The object to remove if the record is refused or replayed; null for a paste. */
      storedObject: StoredTranscriptObject | null;
      transcript: ParsedTranscriptSubmission;
    }>
  | Readonly<{ code: TranscriptActionErrorCode; ok: false }>;

/**
 * Read a form that holds exactly the expected keys, each once, ignoring the
 * framework's own `$ACTION_` fields. Anything else is not the form we rendered.
 */
export function exactFormData(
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

export function failedTranscriptAction(
  code: TranscriptActionErrorCode,
): Extract<TranscriptActionState, { status: "error" }> {
  return Object.freeze({ code, status: "error" });
}

/** Run one database operation; null when the connection or the operation throws. */
export async function executeDatabase<T>(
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

/** Word a refused record or request; a forbidden actor leaves for the not-authorized page. */
export function mapTranscriptCommandFailure(
  error: Readonly<{
    kind: "conflict" | "forbidden" | "not_found" | "validation";
  }>,
): Extract<TranscriptActionState, { status: "error" }> {
  switch (error.kind) {
    case "conflict":
      return failedTranscriptAction("conflict");
    case "not_found":
      return failedTranscriptAction("not_found");
    case "validation":
      return failedTranscriptAction("invalid_input");
    case "forbidden":
      redirect("/not-authorized");
  }
}

/** Parse a pasted transcript without truncating it. */
export async function prepareTranscriptPaste(
  rawText: string,
): Promise<TranscriptPreparation> {
  const parsed = await parseTranscriptPaste(rawText);
  if (!parsed.ok) return Object.freeze({ code: parsed.error.code, ok: false });
  return Object.freeze({
    ok: true,
    storedObject: null,
    transcript: Object.freeze({
      artifact: null,
      contentChecksum: parsed.value.contentChecksum,
      lines: parsed.value.lines,
      rawText,
      sourceKind: "granola_paste",
    }),
  });
}

/**
 * Validate an uploaded transcript file, then, only for a Role the Member may
 * write to, put its bytes in private Storage. The caller records the metadata
 * and removes `storedObject` when that record is refused or replayed.
 */
export async function prepareTranscriptUpload(
  input: Readonly<{
    actor: TranscriptSubmissionActor;
    file: File;
    roleId: string;
  }>,
): Promise<TranscriptPreparation> {
  const { actor, file, roleId } = input;
  if (file.size === 0) {
    return Object.freeze({ code: "invalid_input", ok: false });
  }
  if (file.size > transcriptMaximumBytes) {
    return Object.freeze({ code: "too_large", ok: false });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const parsed = await parseTranscriptUpload({
    bytes,
    filename: file.name,
    mediaType: file.type,
  });
  if (!parsed.ok) return Object.freeze({ code: parsed.error.code, ok: false });

  const workspace = await executeDatabase((database) =>
    loadRoleBrainWorkspace(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    }),
  );
  if (workspace === null) {
    return Object.freeze({ code: "unavailable", ok: false });
  }
  if (!workspace.ok) {
    if (workspace.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ code: "not_found", ok: false });
  }

  // The workspace read still answers for an archived Role, and the command
  // would refuse it only after the object is in Storage, so refuse it first.
  const identity = await executeDatabase((database) =>
    loadRoleIdentity(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    }),
  );
  if (identity === null) {
    return Object.freeze({ code: "unavailable", ok: false });
  }
  if (!identity.ok) {
    if (identity.error.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ code: "not_found", ok: false });
  }
  if (identity.identity.status === "archived") {
    return Object.freeze({ code: "role_archived", ok: false });
  }

  const artifactId = randomUUID();
  const upload = await uploadTranscriptObject({
    artifactId,
    bytes,
    companyId: workspace.workspace.companyId,
    extension: parsed.value.extension,
    mediaType: parsed.value.mediaType,
    roleId,
  });
  if (!upload.ok) {
    return Object.freeze({ code: "storage_unavailable", ok: false });
  }

  return Object.freeze({
    ok: true,
    storedObject: upload.object,
    transcript: Object.freeze({
      artifact: Object.freeze({
        bucket: upload.object.bucket,
        id: artifactId,
        mediaType: parsed.value.mediaType,
        objectPath: upload.object.objectPath,
        originalFilename: parsed.value.originalFilename,
        sha256: parsed.value.contentChecksum,
        sizeBytes: parsed.value.byteCount,
      }),
      contentChecksum: parsed.value.contentChecksum,
      lines: parsed.value.lines,
      rawText: null,
      sourceKind: "granola_upload",
    }),
  });
}
