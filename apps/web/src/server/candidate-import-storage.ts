import "server-only";

import { createWritableSupabaseServerClient } from "@/lib/supabase/server";

const bucket = "candidate-imports" as const;

export type StoredCandidateImportObject = Readonly<{
  bucket: typeof bucket;
  objectPath: string;
}>;

export async function uploadCandidateImportObject(
  input: Readonly<{
    artifactId: string;
    bytes: Uint8Array;
    companyId: string;
    roleId: string;
  }>,
): Promise<
  | Readonly<{ object: StoredCandidateImportObject; ok: true }>
  | Readonly<{ ok: false }>
> {
  const objectPath = `${input.companyId}/${input.roleId}/${input.artifactId}/candidates.csv`;
  try {
    const { supabase } = await createWritableSupabaseServerClient();
    const { error } = await supabase.storage
      .from(bucket)
      .upload(objectPath, input.bytes, {
        cacheControl: "0",
        contentType: "text/csv",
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

export async function downloadCandidateImportObject(
  object: StoredCandidateImportObject,
): Promise<
  Readonly<{ bytes: Uint8Array; ok: true }> | Readonly<{ ok: false }>
> {
  try {
    const { supabase } = await createWritableSupabaseServerClient();
    const { data, error } = await supabase.storage
      .from(object.bucket)
      .download(object.objectPath);
    if (error !== null || data === null)
      return Object.freeze({ ok: false as const });
    return Object.freeze({
      bytes: new Uint8Array(await data.arrayBuffer()),
      ok: true as const,
    });
  } catch {
    return Object.freeze({ ok: false as const });
  }
}

export async function removeCandidateImportObject(
  object: StoredCandidateImportObject,
): Promise<void> {
  try {
    const { supabase } = await createWritableSupabaseServerClient();
    await supabase.storage.from(object.bucket).remove([object.objectPath]);
  } catch {
    // Unreferenced opaque objects remain eligible for lifecycle cleanup.
  }
}
