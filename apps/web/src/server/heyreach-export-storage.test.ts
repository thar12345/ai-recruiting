// @vitest-environment node

import { createHash } from "node:crypto";

import {
  createHeyReachExport,
  heyReachExportMaximumBytes,
  prepareHeyReachExportRequest,
  type HeyReachExportReceipt,
  type HeyReachExportDownloadDescriptor,
  type HeyReachExportUpload,
} from "@provena/application";
import { normalizeMemberEmail, renderHeyReachCsvV1 } from "@provena/domain";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({ requireActiveMember: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createWritableSupabaseServerClient: vi.fn(),
}));

import { requireActiveMember } from "@/lib/auth/require-member";
import { createWritableSupabaseServerClient } from "@/lib/supabase/server";

import {
  createHeyReachExportStorage,
  type HeyReachExportStorageTransport,
} from "./heyreach-export-storage";

const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const companyId = id(1);
const roleId = id(2);
const artifactId = id(3);
const exportId = id(4);
const actor = { actorMemberId: id(5), actorAuthUserId: id(6) };
const request = {
  roleId,
  scope: { kind: "campaign" } as const,
  idempotencyKey: id(7),
};
const row = {
  firstName: "Élodie",
  lastName: "李",
  linkedinUrl: "https://www.linkedin.com/in/synthetic-export",
  company: "Example, Inc.",
  position: "=Synthetic",
  location: "Montréal",
};
const csv = renderHeyReachCsvV1([row]);
const path = `${companyId}/${roleId}/${artifactId}/heyreach-v1.csv`;
const query = { actor, roleId, exportId };
const digest = (bytes: string | Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
function uploadInput(value = csv): HeyReachExportUpload {
  return {
    actor: { ...actor },
    companyId,
    roleId,
    bucket: "heyreach-exports",
    contentType: "text/csv",
    upsert: false,
    artifact: {
      artifactId,
      objectPath: path,
      sha256: digest(value),
      sizeBytes: Buffer.byteLength(value, "utf8"),
    },
    utf8Csv: value,
  };
}
async function receipt(): Promise<HeyReachExportReceipt> {
  const prepared = await prepareHeyReachExportRequest(request);
  if (!prepared.ok) throw new Error("Invalid synthetic request");
  return {
    exportId,
    idempotencyKey: request.idempotencyKey,
    companyId,
    roleId,
    scope: request.scope,
    formatVersion: 1,
    requestHash: prepared.value.requestHash,
    rowCount: 1,
    artifact: uploadInput().artifact,
  };
}
function downloadDescriptor(): HeyReachExportDownloadDescriptor {
  return {
    exportId,
    companyId,
    roleId,
    formatVersion: 1,
    artifact: uploadInput().artifact,
  };
}
const success = (objectPath = path) => ({
  data: {
    id: id(99),
    path: objectPath,
    fullPath: `heyreach-exports/${objectPath}`,
  },
  error: null,
});
const failure = (status: number) => ({
  data: null,
  error: {
    name: "StorageApiError",
    status,
    statusCode: String(status),
    message: "private diagnostic",
  },
});
async function fixture() {
  const original = downloadDescriptor();
  const order: string[] = [];
  const upload = vi.fn<HeyReachExportStorageTransport["upload"]>(async () => {
    order.push("upload");
    return success();
  });
  const download = vi.fn<HeyReachExportStorageTransport["download"]>(
    async () => {
      order.push("download");
      return { data: new Blob([csv]).stream(), error: null };
    },
  );
  const authorizeActor = vi.fn(async (): Promise<unknown> => {
    order.push("authorize");
    return actor;
  });
  const openTransport = vi.fn(async () => {
    order.push("open");
    return { upload, download };
  });
  const loadCommitted = vi.fn(async (): Promise<unknown> => {
    order.push("read");
    return { outcome: "loaded", descriptor: original };
  });
  const storage = createHeyReachExportStorage({
    authorizeActor,
    openTransport,
  });
  return {
    storage,
    upload,
    download,
    authorizeActor,
    openTransport,
    loadCommitted,
    original,
    order,
  };
}

describe("immutable HeyReach private Storage upload", () => {
  it("stores exact canonical UTF-8 without BOM using only insert and no cache", async () => {
    const h = await fixture();
    expect(await h.storage.uploadExportObject(uploadInput())).toEqual({
      outcome: "uploaded",
    });
    expect(h.order).toEqual(["authorize", "open", "upload"]);
    expect(h.upload).toHaveBeenCalledExactlyOnceWith(
      path,
      new TextEncoder().encode(csv),
      { cacheControl: "0", contentType: "text/csv", upsert: false },
    );
    expect(h.download).not.toHaveBeenCalled();
  });

  it("pins actor, association and bytes before the first await", async () => {
    const h = await fixture();
    const input = {
      ...uploadInput(),
      actor: { ...actor },
      artifact: { ...uploadInput().artifact },
    };
    const pending = h.storage.uploadExportObject(input);
    input.actor.actorMemberId = id(100);
    input.artifact.objectPath = "changed";
    input.artifact.sha256 = "0".repeat(64);
    input.utf8Csv = "changed";
    expect(await pending).toEqual({ outcome: "uploaded" });
    expect(h.upload.mock.calls[0]?.[0]).toBe(path);
    expect(new TextDecoder().decode(h.upload.mock.calls[0]?.[1])).toBe(csv);
  });

  it.each([
    ["bucket", { bucket: "public" }],
    ["upsert", { upsert: true }],
    ["mime", { contentType: "text/plain" }],
    ["role", { roleId: id(80) }],
    ["company", { companyId: id(80) }],
    ["invalid UUID", { companyId: "../other" }],
    ["extra field", { signedUrl: "https://example.invalid" }],
    ["missing actor", { actor: null }],
    ["extra actor", { actor: { ...actor, admin: true } }],
    ["empty CSV", { utf8Csv: "" }],
  ])(
    "refuses invalid %s without authorization or Storage",
    async (_label, patch) => {
      const h = await fixture();
      expect(
        await h.storage.uploadExportObject({ ...uploadInput(), ...patch }),
      ).toEqual({ outcome: "invalid_request" });
      expect(h.authorizeActor).not.toHaveBeenCalled();
      expect(h.openTransport).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "path",
      { objectPath: `${companyId}/${roleId}/${artifactId}/../heyreach-v1.csv` },
    ],
    ["artifact UUID", { artifactId: id(81) }],
    ["hash", { sha256: "0".repeat(64) }],
    ["hash case", { sha256: "A".repeat(64) }],
    ["byte size", { sizeBytes: csv.length }],
    ["zero size", { sizeBytes: 0 }],
    ["extra metadata", { secret: "not allowed" }],
  ])("refuses wrong artifact %s before upload", async (_label, patch) => {
    const h = await fixture();
    expect(
      await h.storage.uploadExportObject({
        ...uploadInput(),
        artifact: { ...uploadInput().artifact, ...patch },
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(h.openTransport).not.toHaveBeenCalled();
  });

  it("accepts the exact byte ceiling but rejects multi-byte overflow before Storage", async () => {
    const h = await fixture();
    expect(
      await h.storage.uploadExportObject(
        uploadInput("x".repeat(heyReachExportMaximumBytes)),
      ),
    ).toEqual({ outcome: "uploaded" });
    h.openTransport.mockClear();
    expect(
      await h.storage.uploadExportObject(
        uploadInput("é".repeat(heyReachExportMaximumBytes / 2 + 1)),
      ),
    ).toEqual({ outcome: "invalid_request" });
    expect(h.openTransport).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...actor, actorMemberId: id(9) },
    { ...actor, actorAuthUserId: id(9) },
  ])(
    "refuses absent/revoked/different continuing actor %j",
    async (current) => {
      const h = await fixture();
      h.authorizeActor.mockResolvedValue(current);
      expect(await h.storage.uploadExportObject(uploadInput())).toEqual({
        outcome: "actor_forbidden",
      });
      expect(h.openTransport).not.toHaveBeenCalled();
    },
  );
  it.each(["guard", "client"])(
    "classifies pre-dispatch %s exceptions as unavailable",
    async (at) => {
      const h = await fixture();
      (at === "guard" ? h.authorizeActor : h.openTransport).mockRejectedValue(
        new Error("private failure"),
      );
      expect(await h.storage.uploadExportObject(uploadInput())).toEqual({
        outcome: "storage_unavailable",
      });
      expect(h.upload).not.toHaveBeenCalled();
    },
  );
  it.each([400, 401, 403, 404, 409, 413, 415, 422, 429])(
    "retains definite HTTP %i rejection without retry or cleanup",
    async (status) => {
      const h = await fixture();
      h.upload.mockResolvedValue(failure(status));
      expect(await h.storage.uploadExportObject(uploadInput())).toEqual({
        outcome: "upload_refused",
      });
      expect(h.upload).toHaveBeenCalledTimes(1);
      expect(h.download).not.toHaveBeenCalled();
    },
  );
  it.each([
    failure(408),
    failure(500),
    failure(503),
    null,
    { data: null, error: null },
    { data: success().data, error: failure(403).error },
    { outcome: "uploaded" },
    { data: { ...success().data, path: `${path}/wrong` }, error: null },
    { data: { ...success().data, fullPath: `wrong/${path}` }, error: null },
    { data: { ...success().data, id: null }, error: null },
    { data: null, error: { name: "StorageApiError", status: "403" } },
  ])(
    "keeps unknown/malformed upload response ambiguous: %j",
    async (response) => {
      const h = await fixture();
      h.upload.mockResolvedValue(response);
      expect(await h.storage.uploadExportObject(uploadInput())).toEqual({
        outcome: "upload_outcome_unknown",
      });
      expect(h.upload).toHaveBeenCalledTimes(1);
      expect(h.download).not.toHaveBeenCalled();
    },
  );
  it("preserves lost upload response and request identity without committing or deleting", async () => {
    const h = await fixture();
    const stored: Uint8Array[] = [];
    h.upload.mockImplementation(async (_path, bytes) => {
      stored.push(bytes.slice());
      throw new Error("lost response");
    });
    const commitExport = vi.fn();
    const result = await createHeyReachExport(
      { actor, request, correlationId: id(8) },
      {
        loadExportReplay: async () => ({ outcome: "not_created" }),
        loadExportCandidates: async () => ({
          outcome: "loaded",
          snapshot: {
            companyId,
            roleId,
            scope: request.scope,
            candidates: [
              {
                kind: "exportable",
                membershipId: id(9),
                fullName: "Synthetic",
                row,
              },
            ],
          },
        }),
        allocateArtifactId: () => artifactId,
        uploadExportObject: h.storage.uploadExportObject,
        commitExport,
      },
    );
    expect(result).toEqual({ outcome: "upload_unavailable", request });
    expect(commitExport).not.toHaveBeenCalled();
    expect(stored).toHaveLength(1);
    expect(new TextDecoder().decode(stored[0])).toBe(csv);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(h.download).not.toHaveBeenCalled();
  });
});

describe("authorized immutable export download preparation", () => {
  it("reads the committed original artifact and verifies the actual bytes before returning an immutable private body", async () => {
    const h = await fixture();
    const result = await h.storage.downloadExportObject(query, h.loadCommitted);
    expect(result.outcome).toBe("downloaded");
    if (result.outcome !== "downloaded") throw new Error("Expected download");
    expect(h.order).toEqual(["authorize", "read", "open", "download"]);
    expect(h.loadCommitted).toHaveBeenCalledExactlyOnceWith(query);
    expect(h.download).toHaveBeenCalledExactlyOnceWith(path);
    expect(await result.body.text()).toBe(csv);
    expect(
      new Uint8Array(await new Response(result.body.stream()).arrayBuffer()),
    ).toEqual(new TextEncoder().encode(csv));
    expect(result.headers).toEqual({
      "Content-Type": "text/csv",
      "Cache-Control": "private, no-store",
      "Content-Length": String(Buffer.byteLength(csv)),
    });
    expect(result.descriptor).toEqual(h.original);
    expect(h.upload).not.toHaveBeenCalled();
  });
  it.each([
    { roleId: "../other" },
    { exportId: "not-uuid" },
    { signedUrl: "https://example.invalid" },
    { actor: null },
  ])("refuses invalid download query %j", async (patch) => {
    const h = await fixture();
    expect(
      await h.storage.downloadExportObject(
        { ...query, ...patch },
        h.loadCommitted,
      ),
    ).toEqual({ outcome: "invalid_request" });
    expect(h.authorizeActor).not.toHaveBeenCalled();
    expect(h.loadCommitted).not.toHaveBeenCalled();
  });
  it("refuses a revoked actor before metadata or Storage access", async () => {
    const h = await fixture();
    h.authorizeActor.mockResolvedValue(null);
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "actor_forbidden" });
    expect(h.loadCommitted).not.toHaveBeenCalled();
    expect(h.openTransport).not.toHaveBeenCalled();
  });
  it.each(["not_found", "actor_forbidden", "unavailable"])(
    "does not download an orphan or a %s protected read",
    async (outcome) => {
      const h = await fixture();
      h.loadCommitted.mockResolvedValue({ outcome });
      expect(
        await h.storage.downloadExportObject(query, h.loadCommitted),
      ).toEqual({ outcome });
      expect(h.openTransport).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["wrong Role", { roleId: id(90) }],
    ["wrong export", { exportId: id(90) }],
    ["wrong Company path", { companyId: id(90) }],
    [
      "unexpected scope from a replay receipt",
      { scope: { kind: "member", membershipId: id(90) } },
    ],
    ["unknown format", { formatVersion: 2 }],
    ["unexpected request hash", { requestHash: "a".repeat(64) }],
    ["missing association", { artifact: null }],
    [
      "wrong artifact UUID",
      { artifact: { ...uploadInput().artifact, artifactId: id(90) } },
    ],
    [
      "wrong artifact path",
      {
        artifact: {
          ...uploadInput().artifact,
          objectPath: `${companyId}/${id(90)}/${artifactId}/heyreach-v1.csv`,
        },
      },
    ],
    [
      "zero artifact bytes",
      { artifact: { ...uploadInput().artifact, sizeBytes: 0 } },
    ],
    ["unexpected row count", { rowCount: 0 }],
    ["additional field", { token: "private" }],
  ])("refuses %s metadata before any Storage read", async (_label, patch) => {
    const h = await fixture();
    h.loadCommitted.mockResolvedValue({
      outcome: "loaded",
      descriptor: { ...h.original, ...patch },
    });
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "unavailable" });
    expect(h.openTransport).not.toHaveBeenCalled();
  });
  it("rejects a full replay receipt rather than requiring or deriving its unpersisted scope", async () => {
    const h = await fixture();
    h.loadCommitted.mockResolvedValue({
      outcome: "loaded",
      descriptor: await receipt(),
    });
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "unavailable" });
    expect(h.openTransport).not.toHaveBeenCalled();
  });
  it("accepts a protected committed read for archived Role history without mutation eligibility", async () => {
    const h = await fixture();
    // M6's protected reader, not this adapter, decides the archived same-Role association.
    h.loadCommitted.mockResolvedValue({
      outcome: "loaded",
      descriptor: downloadDescriptor(),
    });
    expect(
      (await h.storage.downloadExportObject(query, h.loadCommitted)).outcome,
    ).toBe("downloaded");
    expect(h.loadCommitted).toHaveBeenCalledExactlyOnceWith(query);
    expect(h.upload).not.toHaveBeenCalled();
  });
  it("uses its immutable descriptor snapshot when metadata changes after validation", async () => {
    const h = await fixture();
    const mutable = {
      ...h.original,
      artifact: { ...h.original.artifact },
    };
    h.loadCommitted.mockResolvedValue({
      outcome: "loaded",
      descriptor: mutable,
    });
    h.openTransport.mockImplementation(async () => {
      mutable.artifact.objectPath = "changed";
      mutable.artifact.sha256 = "0".repeat(64);
      return { upload: h.upload, download: h.download };
    });
    const result = await h.storage.downloadExportObject(query, h.loadCommitted);
    expect(result.outcome).toBe("downloaded");
    if (result.outcome !== "downloaded")
      throw new Error("Expected immutable descriptor");
    expect(result.descriptor.artifact).toEqual(uploadInput().artifact);
    expect(h.download).toHaveBeenCalledExactlyOnceWith(path);
  });
  it.each([
    [404, "not_found"],
    [401, "actor_forbidden"],
    [403, "actor_forbidden"],
    [500, "unavailable"],
    [408, "unavailable"],
  ] as const)("classifies download HTTP %i as %s", async (status, outcome) => {
    const h = await fixture();
    h.download.mockResolvedValue(failure(status));
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome });
    expect(h.download).toHaveBeenCalledTimes(1);
  });
  it.each(["metadata", "client", "download"])(
    "contains %s transport errors without diagnostic disclosure",
    async (at) => {
      const h = await fixture();
      const fn =
        at === "metadata"
          ? h.loadCommitted
          : at === "client"
            ? h.openTransport
            : h.download;
      fn.mockRejectedValue(new Error("private provider diagnostic"));
      expect(
        await h.storage.downloadExportObject(query, h.loadCommitted),
      ).toEqual({ outcome: "unavailable" });
      expect(h.upload).not.toHaveBeenCalled();
    },
  );
  it.each([
    null,
    { data: null, error: null },
    { data: csv, error: null },
    { data: new Blob([csv]), error: failure(403).error },
  ])("refuses malformed download results %j", async (response) => {
    const h = await fixture();
    h.download.mockResolvedValue(response);
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "unavailable" });
  });
  it.each(["empty", "short", "same-size", "large"])(
    "refuses %s corrupt bytes without emitting content",
    async (kind) => {
      const h = await fixture();
      const corrupt =
        kind === "empty"
          ? ""
          : kind === "short"
            ? "x"
            : kind === "large"
              ? "x".repeat(heyReachExportMaximumBytes + 1)
              : "x".repeat(Buffer.byteLength(csv));
      h.download.mockResolvedValue({
        data: new Blob([corrupt]).stream(),
        error: null,
      });
      expect(
        await h.storage.downloadExportObject(query, h.loadCommitted),
      ).toEqual({ outcome: "corrupt" });
    },
  );
  it("cancels immediately beyond the committed size without waiting for the rest of a stream", async () => {
    const h = await fixture();
    const cancel = vi.fn();
    const pull = vi.fn(
      (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(new Uint8Array(h.original.artifact.sizeBytes + 1));
      },
    );
    h.download.mockResolvedValue({
      data: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
      error: null,
    });
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "corrupt" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalledTimes(1);
  });
  it("enforces the 5MiB ceiling while consuming an otherwise valid committed maximum artifact", async () => {
    const h = await fixture();
    const text = "x".repeat(heyReachExportMaximumBytes);
    h.loadCommitted.mockResolvedValue({
      outcome: "loaded",
      descriptor: {
        ...h.original,
        artifact: {
          ...h.original.artifact,
          sizeBytes: heyReachExportMaximumBytes,
          sha256: digest(text),
        },
      },
    });
    const cancel = vi.fn();
    const pull = vi.fn(
      (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(new Uint8Array(heyReachExportMaximumBytes + 1));
      },
    );
    h.download.mockResolvedValue({
      data: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }),
      error: null,
    });
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "corrupt" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalledTimes(1);
  });
  it("cancels a malformed byte stream and never returns partial content", async () => {
    const h = await fixture();
    const cancel = vi.fn();
    h.download.mockResolvedValue({
      data: new ReadableStream({
        start(controller) {
          controller.enqueue("private not-bytes");
        },
        cancel,
      }),
      error: null,
    });
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "corrupt" });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it("cancels/releases a failed read and classifies it as unavailable", async () => {
    const h = await fixture();
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("private transport failure");
      },
    });
    const getReader = stream.getReader.bind(stream);
    const reader = getReader();
    const cancel = vi.spyOn(reader, "cancel");
    const release = vi.spyOn(reader, "releaseLock");
    vi.spyOn(stream, "getReader").mockReturnValue(reader);
    h.download.mockResolvedValue({ data: stream, error: null });
    expect(
      await h.storage.downloadExportObject(query, h.loadCommitted),
    ).toEqual({ outcome: "unavailable" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
  it("assembles exact multi-chunk bytes and copies each mutable chunk before awaiting more", async () => {
    const h = await fixture();
    const encoded = new TextEncoder().encode(csv);
    const first = encoded.slice(0, 7);
    let ordinal = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (ordinal === 0) {
            controller.enqueue(first);
          } else if (ordinal === 1) {
            first.fill(0);
            controller.enqueue(encoded.slice(7));
          } else {
            controller.close();
          }
          ordinal += 1;
        },
      },
      { highWaterMark: 0 },
    );
    h.download.mockResolvedValue({ data: stream, error: null });
    const result = await h.storage.downloadExportObject(query, h.loadCommitted);
    expect(result.outcome).toBe("downloaded");
    if (result.outcome !== "downloaded")
      throw new Error("Expected multi-chunk download");
    expect(await result.body.text()).toBe(csv);
  });
  it("preserves original committed bytes across repeat downloads without uploading or re-rendering", async () => {
    const h = await fixture();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await h.storage.downloadExportObject(
        query,
        h.loadCommitted,
      );
      if (result.outcome !== "downloaded")
        throw new Error("Expected original artifact");
      expect(digest(new Uint8Array(await result.body.arrayBuffer()))).toBe(
        h.original.artifact.sha256,
      );
    }
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.download).toHaveBeenCalledTimes(2);
  });
});

function fakeSdk(response: () => Promise<Response>) {
  const transport = vi.fn<typeof fetch>(async () => response());
  const supabase = createClient(
    "https://storage.example.invalid",
    "synthetic-publishable-key",
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false,
      },
      global: { fetch: transport },
    },
  );
  const email = normalizeMemberEmail("synthetic@example.invalid");
  if (!email.ok) throw new Error("Invalid synthetic member");
  vi.mocked(requireActiveMember).mockResolvedValue({
    id: actor.actorMemberId,
    authUserId: actor.actorAuthUserId,
    status: "active",
    email: email.value,
    avatarUrl: null,
    displayName: null,
    lockVersion: BigInt(0),
  });
  vi.mocked(createWritableSupabaseServerClient).mockImplementation(
    async () => ({
      supabase,
      responseHeaders: new Headers(),
      commitCookies() {},
      discardCookies() {},
    }),
  );
  return transport;
}

describe("request-scoped SSR composition", () => {
  beforeEach(() => {
    vi.mocked(requireActiveMember).mockReset();
    vi.mocked(createWritableSupabaseServerClient).mockReset();
  });
  it("constructs no client at import/factory creation and guards before creating a request client", async () => {
    const storage = createHeyReachExportStorage();
    expect(createWritableSupabaseServerClient).not.toHaveBeenCalled();
    vi.mocked(requireActiveMember).mockRejectedValue(new Error("not admitted"));
    expect(await storage.uploadExportObject(uploadInput())).toEqual({
      outcome: "storage_unavailable",
    });
    expect(requireActiveMember).toHaveBeenCalledTimes(1);
    expect(createWritableSupabaseServerClient).not.toHaveBeenCalled();
  });
  it("uses the installed SDK's insert-only wire request with a fresh request client per operation", async () => {
    const transport = fakeSdk(async () =>
      Response.json({ Id: id(99), Key: `heyreach-exports/${path}` }),
    );
    const storage = createHeyReachExportStorage();
    expect(await storage.uploadExportObject(uploadInput())).toEqual({
      outcome: "uploaded",
    });
    const call = transport.mock.calls[0];
    expect(call?.[0]).toBe(
      `https://storage.example.invalid/storage/v1/object/heyreach-exports/${path}`,
    );
    expect(call?.[1]?.method).toBe("POST");
    const headers = new Headers(call?.[1]?.headers);
    expect(headers.get("x-upsert")).toBe("false");
    expect(headers.get("content-type")).toBe("text/csv");
    expect(headers.get("cache-control")).toBe("max-age=0");
    expect(call?.[1]?.body).toEqual(new TextEncoder().encode(csv));
    expect(await storage.uploadExportObject(uploadInput())).toEqual({
      outcome: "uploaded",
    });
    expect(createWritableSupabaseServerClient).toHaveBeenCalledTimes(2);
    expect(requireActiveMember).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("uses the installed SDK's authorized no-store download, never its signed URL APIs", async () => {
    const transport = fakeSdk(
      async () =>
        new Response(csv, { headers: { "Content-Type": "text/csv" } }),
    );
    const storage = createHeyReachExportStorage();
    const committed = downloadDescriptor();
    const result = await storage.downloadExportObject(query, async () => ({
      outcome: "loaded",
      descriptor: committed,
    }));
    expect(result.outcome).toBe("downloaded");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]).toBe(
      `https://storage.example.invalid/storage/v1/object/heyreach-exports/${path}`,
    );
    expect(transport.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      cache: "no-store",
    });
  });
  it.each([403, 409, 500])(
    "classifies actual SDK HTTP %i upload output without retry",
    async (status) => {
      const transport = fakeSdk(async () =>
        Response.json(
          { statusCode: String(status), message: "private synthetic error" },
          { status },
        ),
      );
      expect(
        await createHeyReachExportStorage().uploadExportObject(uploadInput()),
      ).toEqual({
        outcome: status === 500 ? "upload_outcome_unknown" : "upload_refused",
      });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );
  it("retains actual SDK network uncertainty without retrying or cleanup", async () => {
    const transport = fakeSdk(async () => {
      throw new Error("response lost");
    });
    expect(
      await createHeyReachExportStorage().uploadExportObject(uploadInput()),
    ).toEqual({ outcome: "upload_outcome_unknown" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
