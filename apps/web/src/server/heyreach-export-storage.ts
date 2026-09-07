import "server-only";

import {
  heyReachExportMaximumBytes,
  parseHeyReachExportArtifact,
  parseHeyReachExportReceipt,
  prepareHeyReachExportRequest,
  type CampaignPublicationActor,
  type HeyReachExportPorts,
  type HeyReachExportReceipt,
} from "@provena/application";
import { parseHeyReachExportRequest } from "@provena/domain";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import { createWritableSupabaseServerClient } from "@/lib/supabase/server";

const bucket = "heyreach-exports";
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
const actorSchema = z.strictObject({
  actorAuthUserId: uuid,
  actorMemberId: uuid,
});
const uploadSchema = z.strictObject({
  actor: actorSchema,
  companyId: uuid,
  roleId: uuid,
  bucket: z.literal(bucket),
  contentType: z.literal("text/csv"),
  upsert: z.literal(false),
  artifact: z.unknown(),
  // Check before encoding; the actual UTF-8 byte count is also enforced below.
  utf8Csv: z.string().min(1).max(heyReachExportMaximumBytes),
});
const downloadSchema = z.strictObject({
  actor: actorSchema,
  roleId: uuid,
  exportId: uuid,
});
export type HeyReachExportDownloadQuery = z.infer<typeof downloadSchema>;

/**
 * M6 must supply an active-pair protected read of a COMMITTED export joined to
 * its same-Role/Company artifact. Archived committed history remains readable.
 * A structurally coherent receipt cannot prove that SQL association by itself.
 */
export type LoadCommittedHeyReachExport = (
  query: Readonly<HeyReachExportDownloadQuery>,
) => Promise<unknown>; // {outcome:"loaded",receipt} | {outcome:"not_found"|"actor_forbidden"|"unavailable"}

type UploadOptions = Readonly<{
  cacheControl: "0";
  contentType: "text/csv";
  upsert: false;
}>;
/** Narrow SDK boundary, never a service-role client, signed URL, overwrite or delete capability. */
export interface HeyReachExportStorageTransport {
  readonly upload: (
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    options: UploadOptions,
  ) => Promise<unknown>;
  readonly download: (path: string) => Promise<unknown>;
}
type StorageDependencies = Readonly<{
  /** Continuing request authorization, not an actor supplied by the browser. */
  authorizeActor: () => Promise<unknown>;
  openTransport: () => Promise<HeyReachExportStorageTransport>;
}>;
export type HeyReachExportUploadResult = Readonly<{
  outcome:
    | "uploaded"
    | "invalid_request"
    | "actor_forbidden"
    | "storage_unavailable"
    | "upload_refused"
    | "upload_outcome_unknown";
}>;
export type HeyReachExportDownloadResult =
  | Readonly<{
      outcome:
        | "invalid_request"
        | "actor_forbidden"
        | "not_found"
        | "unavailable"
        | "corrupt";
    }>
  | Readonly<{
      outcome: "downloaded";
      receipt: HeyReachExportReceipt;
      /** Immutable original bytes. The future Route Handler streams body.stream(). */
      body: Blob;
      headers: Readonly<{
        "Content-Type": "text/csv";
        "Cache-Control": "private, no-store";
        "Content-Length": string;
      }>;
    }>;

const defaults: StorageDependencies = {
  async authorizeActor() {
    const member = await requireActiveMember();
    return { actorMemberId: member.id, actorAuthUserId: member.authUserId };
  },
  async openTransport() {
    const { supabase } = await createWritableSupabaseServerClient();
    const storage = supabase.storage.from(bucket);
    return {
      upload: (path, bytes, options) => storage.upload(path, bytes, options),
      download: async (path) =>
        storage.download(path, {}, { cache: "no-store" }).asStream(),
    };
  },
};
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function onlyOutcome(value: unknown, outcome: string) {
  return (
    record(value) && exact(value, ["outcome"]) && value.outcome === outcome
  );
}
async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
/** Consume only bounded bytes; do not let the SDK buffer an oversized Blob first. */
async function readBoundedBytes(
  stream: ReadableStream<unknown>,
  expectedSize: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = stream.getReader();
  const bytes = new Uint8Array(expectedSize);
  let size = 0;
  let complete = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        complete = true;
        break;
      }
      if (!(chunk.value instanceof Uint8Array)) return null;
      const nextSize = size + chunk.value.byteLength;
      if (nextSize > expectedSize || nextSize > heyReachExportMaximumBytes)
        return null;
      // Copy into one bounded allocation before awaiting the next mutable chunk.
      bytes.set(chunk.value, size);
      size = nextSize;
    }
    if (size !== expectedSize) return null;
    return bytes;
  } finally {
    // Cancel on over-limit, invalid chunks or a failed read; no cleanup of the object.
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function authorized(
  actor: CampaignPublicationActor,
  dependencies: StorageDependencies,
) {
  const current = actorSchema.safeParse(await dependencies.authorizeActor());
  return (
    current.success &&
    current.data.actorAuthUserId === actor.actorAuthUserId &&
    current.data.actorMemberId === actor.actorMemberId
  );
}
function apiStatus(result: unknown): number | null {
  if (
    !record(result) ||
    !exact(result, ["data", "error"]) ||
    result.data !== null ||
    !record(result.error) ||
    result.error.name !== "StorageApiError" ||
    typeof result.error.status !== "number" ||
    !Number.isInteger(result.error.status)
  )
    return null;
  return result.error.status;
}

/**
 * Disconnected preparation. M6 must create private INSERT/SELECT-only policies:
 * insert admits a fresh scoped path before metadata commit; select admits only
 * committed artifacts. No upload readback can bypass that orphan-read refusal.
 * This factory creates no client until an authorized operation is invoked.
 */
export function createHeyReachExportStorage(
  dependencies: StorageDependencies = defaults,
) {
  const uploadExportObject = async (
    input: unknown,
  ): Promise<HeyReachExportUploadResult> => {
    const parsed = uploadSchema.safeParse(input);
    if (!parsed.success) return { outcome: "invalid_request" };
    const upload = parsed.data;
    const artifact = parseHeyReachExportArtifact(
      upload.artifact,
      upload.companyId,
      upload.roleId,
    );
    if (artifact === null) return { outcome: "invalid_request" };
    // Take the byte snapshot before any await; never hand caller-owned mutable bytes to Storage.
    const bytes = new TextEncoder().encode(upload.utf8Csv);
    if (
      bytes.byteLength !== artifact.sizeBytes ||
      bytes.byteLength > heyReachExportMaximumBytes
    )
      return { outcome: "invalid_request" };
    let transport: HeyReachExportStorageTransport;
    try {
      if ((await sha256(bytes)) !== artifact.sha256)
        return { outcome: "invalid_request" };
      if (!(await authorized(upload.actor, dependencies)))
        return { outcome: "actor_forbidden" };
      transport = await dependencies.openTransport();
    } catch {
      return { outcome: "storage_unavailable" };
    }
    try {
      const response = await transport.upload(artifact.objectPath, bytes, {
        cacheControl: "0",
        contentType: "text/csv",
        upsert: false,
      });
      if (
        record(response) &&
        exact(response, ["data", "error"]) &&
        response.error === null &&
        record(response.data) &&
        exact(response.data, ["id", "path", "fullPath"]) &&
        uuid.safeParse(response.data.id).success &&
        response.data.path === artifact.objectPath &&
        response.data.fullPath === `${bucket}/${artifact.objectPath}`
      )
        return { outcome: "uploaded" };
      const status = apiStatus(response);
      // Explicit rejection only. Timeouts, server errors and malformed successes
      // may have stored the object; preserve that uncertainty and never retry here.
      return {
        outcome:
          status !== null &&
          [400, 401, 403, 404, 409, 413, 415, 422, 429].includes(status)
            ? "upload_refused"
            : "upload_outcome_unknown",
      };
    } catch {
      return { outcome: "upload_outcome_unknown" };
    }
  };

  const downloadExportObject = async (
    input: unknown,
    loadCommittedExport: LoadCommittedHeyReachExport,
  ): Promise<HeyReachExportDownloadResult> => {
    const parsed = downloadSchema.safeParse(input);
    if (!parsed.success) return { outcome: "invalid_request" };
    const query = Object.freeze({
      ...parsed.data,
      actor: Object.freeze(parsed.data.actor),
    });
    try {
      if (!(await authorized(query.actor, dependencies)))
        return { outcome: "actor_forbidden" };
      const loaded = await loadCommittedExport(query);
      if (onlyOutcome(loaded, "not_found")) return { outcome: "not_found" };
      if (onlyOutcome(loaded, "actor_forbidden"))
        return { outcome: "actor_forbidden" };
      if (
        !record(loaded) ||
        !exact(loaded, ["outcome", "receipt"]) ||
        loaded.outcome !== "loaded" ||
        !record(loaded.receipt)
      )
        return { outcome: "unavailable" };
      const raw = loaded.receipt;
      const request = parseHeyReachExportRequest({
        roleId: query.roleId,
        scope: raw.scope,
        idempotencyKey: raw.idempotencyKey,
      });
      if (request === null || typeof raw.requestHash !== "string")
        return { outcome: "unavailable" };
      // Copy/validate the entire receipt before digesting. The echoed hash is
      // independently recomputed below, never accepted as association evidence.
      const receipt = parseHeyReachExportReceipt(raw, {
        actor: query.actor,
        request,
        requestHash: raw.requestHash,
      });
      if (receipt === null || receipt.exportId !== query.exportId)
        return { outcome: "unavailable" };
      const prepared = await prepareHeyReachExportRequest(request);
      if (!prepared.ok || prepared.value.requestHash !== receipt.requestHash)
        return { outcome: "unavailable" };
      const transport = await dependencies.openTransport();
      const response = await transport.download(receipt.artifact.objectPath);
      const status = apiStatus(response);
      if (status === 404) return { outcome: "not_found" };
      if (status === 401 || status === 403)
        return { outcome: "actor_forbidden" };
      if (
        !record(response) ||
        !exact(response, ["data", "error"]) ||
        response.error !== null ||
        !(response.data instanceof ReadableStream)
      )
        return { outcome: "unavailable" };
      const bytes = await readBoundedBytes(
        response.data,
        receipt.artifact.sizeBytes,
      );
      if (bytes === null || (await sha256(bytes)) !== receipt.artifact.sha256)
        return { outcome: "corrupt" };
      return Object.freeze({
        outcome: "downloaded",
        receipt,
        body: new Blob([bytes], { type: "text/csv" }),
        // The future route adds its protected Role-slug/date attachment filename.
        headers: Object.freeze({
          "Content-Type": "text/csv",
          "Cache-Control": "private, no-store",
          "Content-Length": String(bytes.byteLength),
        }),
      });
    } catch {
      return { outcome: "unavailable" };
    }
  };
  return Object.freeze({
    uploadExportObject:
      uploadExportObject satisfies HeyReachExportPorts["uploadExportObject"],
    downloadExportObject,
  });
}
