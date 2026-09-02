import "server-only";

import { createWritableSupabaseServerClient } from "@/lib/supabase/server";

const bucket = "intake-transcripts";

export type TranscriptStorageUpload = Readonly<{
  bytes: Uint8Array;
  companyId: string;
  extension: ".md" | ".txt" | ".vtt";
  mediaType: "text/markdown" | "text/plain" | "text/vtt";
  roleId: string;
  artifactId: string;
}>;

export type StoredTranscriptObject = Readonly<{
  bucket: typeof bucket;
  objectPath: string;
}>;

/** Upload validated bytes to the Role-scoped private Storage path. */
export async function uploadTranscriptObject(
  upload: TranscriptStorageUpload,
): Promise<
  | Readonly<{ object: StoredTranscriptObject; ok: true }>
  | Readonly<{ ok: false }>
> {
  const objectPath = `${upload.companyId}/${upload.roleId}/${upload.artifactId}/transcript${upload.extension}`;
  try {
    const { supabase } = await createWritableSupabaseServerClient();
    const { error } = await supabase.storage
      .from(bucket)
      .upload(objectPath, upload.bytes, {
        cacheControl: "0",
        contentType: upload.mediaType,
        upsert: false,
      });
    return error === null
      ? Object.freeze({
          object: Object.freeze({ bucket, objectPath }),
          ok: true as const,
        })
      : Object.freeze({ ok: false as const });
  } catch {
    return Object.freeze({ ok: false });
  }
}

/** Best-effort quarantine cleanup after a failed or replayed metadata commit. */
export async function removeTranscriptObject(
  object: StoredTranscriptObject,
): Promise<void> {
  try {
    const { supabase } = await createWritableSupabaseServerClient();
    await supabase.storage.from(object.bucket).remove([object.objectPath]);
  } catch {
    // An unreferenced opaque path remains eligible for lifecycle cleanup.
  }
}
