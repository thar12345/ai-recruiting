import { createHash } from "node:crypto";
import {
  createHeyReachExport,
  prepareHeyReachExportRequest,
  type HeyReachExportCommit,
  type HeyReachExportQuery,
  type HeyReachExportReceipt,
  type HeyReachExportSnapshot,
  type HeyReachExportUpload,
} from "@provena/application";
import { describe, expect, it, vi } from "vitest";
import { createHeyReachExportRepository } from "../src/heyreach-export-repository.ts";
import type { CampaignPublicationQueryExecutor } from "../src/campaign-publication-repository.ts";

const id = (value: number) =>
  `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const roleId = id(3);
const companyId = id(4);
const artifactId = id(5);
const exportId = id(6);
const membershipId = id(7);
const request = {
  roleId,
  scope: { kind: "campaign" } as const,
  idempotencyKey: id(8),
};
const objectPath = (
  artifact = artifactId,
  role = roleId,
  company = companyId,
) => `${company}/${role}/${artifact}/heyreach-v1.csv`;
const artifact = {
  artifactId,
  objectPath: objectPath(),
  sha256: "a".repeat(64),
  sizeBytes: 500,
};
const candidate = {
  kind: "exportable" as const,
  membershipId,
  fullName: "Synthetic Candidate",
  row: {
    firstName: "Synthetic",
    lastName: "Candidate",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-export",
    company: null,
    position: "Engineer",
    location: "Montréal",
  },
};
const snapshot: HeyReachExportSnapshot = {
  companyId,
  roleId,
  scope: request.scope,
  candidates: [candidate],
};
async function fixture() {
  const prepared = await prepareHeyReachExportRequest(request);
  if (!prepared.ok) throw new Error("Invalid synthetic request");
  const query: HeyReachExportQuery = { actor, ...prepared.value };
  const command: HeyReachExportCommit = {
    ...query,
    companyId,
    correlationId: id(9),
    artifact,
    members: [{ membershipId, linkedinUrlSnapshot: candidate.row.linkedinUrl }],
  };
  const receipt: HeyReachExportReceipt = {
    exportId,
    idempotencyKey: request.idempotencyKey,
    roleId,
    companyId,
    scope: request.scope,
    formatVersion: 1,
    rowCount: 1,
    requestHash: query.requestHash,
    artifact,
  };
  const descriptor = {
    exportId,
    roleId,
    companyId,
    formatVersion: 1,
    artifact,
  };
  const downloadQuery = { actor, roleId, exportId };
  const historyQuery = { ...actor, roleId };
  const execute = vi.fn<CampaignPublicationQueryExecutor>();
  const port = createHeyReachExportRepository(
    execute,
    () => new Error("safe export database failure"),
  );
  return {
    query,
    command,
    receipt,
    descriptor,
    downloadQuery,
    historyQuery,
    execute,
    port,
  };
}

describe("prepared protected export repository", () => {
  it("binds replay to actor/Role/canonical scope/key, never a trusted request hash", async () => {
    const h = await fixture();
    h.execute.mockResolvedValue([{ outcome: "replayed", receipt: h.receipt }]);
    expect(await h.port.loadExportReplay(h.query)).toEqual({
      outcome: "replayed",
      receipt: h.receipt,
    });
    expect(h.execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      '{"kind":"campaign"}',
      request.idempotencyKey,
    ]);
    expect(h.execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_heyreach_export_replay(",
    );
  });
  it.each([
    "not_created",
    "idempotency_conflict",
    "role_not_found",
    "invalid_request",
    "actor_forbidden",
  ])("preserves exact replay refusal %s without a payload", async (outcome) => {
    const h = await fixture();
    h.execute.mockResolvedValue([{ outcome, receipt: null }]);
    expect(await h.port.loadExportReplay(h.query)).toEqual({ outcome });
  });
  it.each([
    "role",
    "scope",
    "key",
    "hash",
    "artifact",
    "extra",
    "multiple",
    "empty",
    "refusal-payload",
  ])(
    "rejects malformed replay %s as unknown, never not_created",
    async (kind) => {
      const h = await fixture();
      const patch =
        kind === "role"
          ? { roleId: id(90) }
          : kind === "scope"
            ? { scope: { kind: "member", membershipId } }
            : kind === "key"
              ? { idempotencyKey: id(90) }
              : kind === "hash"
                ? { requestHash: "0".repeat(64) }
                : kind === "artifact"
                  ? {
                      artifact: { ...artifact, objectPath: objectPath(id(90)) },
                    }
                  : { secret: "private" };
      const result = {
        outcome: "replayed",
        receipt: { ...h.receipt, ...patch },
      };
      h.execute.mockResolvedValue(
        kind === "multiple"
          ? [result, result]
          : kind === "empty"
            ? []
            : kind === "refusal-payload"
              ? [{ outcome: "not_created", receipt: h.receipt }]
              : [result],
      );
      await expect(h.port.loadExportReplay(h.query)).rejects.toThrow(
        "safe export database failure",
      );
    },
  );
  it.each(["query", "hash", "actor"])(
    "refuses invalid %s before SQL",
    async (kind) => {
      const h = await fixture();
      const query =
        kind === "query"
          ? { ...h.query, request: { ...request, extra: true } }
          : kind === "hash"
            ? { ...h.query, requestHash: "0".repeat(64) }
            : { ...h.query, actor: { ...actor, actorMemberId: "bad" } };
      expect(await h.port.loadExportReplay(query)).toEqual({
        outcome: "invalid_request",
      });
      expect(await h.port.loadExportCandidates(query)).toEqual({
        outcome: "invalid_request",
      });
      expect(h.execute).not.toHaveBeenCalled();
    },
  );
  it("copies candidate cells and returns explicit named skips without dropping rows", async () => {
    const h = await fixture();
    const current = structuredClone(snapshot);
    const skipped = {
      kind: "skipped",
      membershipId: id(90),
      fullName: "No URL",
      reason: "no_linkedin_url",
    };
    h.execute.mockResolvedValue([
      {
        outcome: "loaded",
        snapshot: { ...current, candidates: [...current.candidates, skipped] },
      },
    ]);
    const read = await h.port.loadExportCandidates(h.query);
    expect(read).toEqual({
      outcome: "loaded",
      snapshot: { ...snapshot, candidates: [...snapshot.candidates, skipped] },
    });
    expect(h.execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      '{"kind":"campaign"}',
    ]);
    const first = current.candidates[0];
    if (first?.kind === "exportable")
      Object.assign(first.row, { firstName: "Changed after read" });
    expect(read).toMatchObject({
      snapshot: { candidates: [candidate, skipped] },
    });
  });
  it.each([
    { roleId: id(90) },
    { scope: { kind: "batch", batchId: id(90) } },
    { candidates: [candidate, candidate] },
    {
      candidates: [
        {
          ...candidate,
          row: {
            ...candidate.row,
            linkedinUrl: "https://example.invalid/person",
          },
        },
      ],
    },
    { candidates: [{ ...candidate, extra: "private" }] },
  ])("refuses incoherent candidate snapshot %j", async (patch) => {
    const h = await fixture();
    h.execute.mockResolvedValue([
      { outcome: "loaded", snapshot: { ...snapshot, ...patch } },
    ]);
    await expect(h.port.loadExportCandidates(h.query)).rejects.toThrow(
      "safe export database failure",
    );
  });
  it.each(["actor_forbidden", "role_not_found", "invalid_request"])(
    "preserves candidate refusal %s",
    async (outcome) => {
      const h = await fixture();
      h.execute.mockResolvedValue([{ outcome, snapshot: null }]);
      expect(await h.port.loadExportCandidates(h.query)).toEqual({ outcome });
    },
  );
  it("passes exactly immutable matching IDs/URLs and artifact metadata to commit, without CSV cells or request hash", async () => {
    const h = await fixture();
    h.execute.mockResolvedValue([{ outcome: "created", receipt: h.receipt }]);
    expect(await h.port.commitExport(h.command)).toEqual({
      outcome: "created",
      receipt: h.receipt,
    });
    expect(h.execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      '{"kind":"campaign"}',
      JSON.stringify(h.command.members),
      artifactId,
      objectPath(),
      artifact.sha256,
      500,
      request.idempotencyKey,
      h.command.correlationId,
    ]);
    expect(JSON.stringify(h.execute.mock.calls)).not.toContain(
      candidate.fullName,
    );
    expect(h.execute.mock.calls[0]?.slice(1)).not.toContain(
      h.query.requestHash,
    );
  });
  it("preserves the full uploaded row order and matching keys without sorting or trimming the set", async () => {
    const h = await fixture();
    const members = [
      {
        membershipId: id(90),
        linkedinUrlSnapshot: "https://www.linkedin.com/in/another-synthetic",
      },
      ...h.command.members,
    ];
    h.execute.mockResolvedValue([
      { outcome: "created", receipt: { ...h.receipt, rowCount: 2 } },
    ]);
    expect(await h.port.commitExport({ ...h.command, members })).toMatchObject({
      outcome: "created",
    });
    expect(h.execute.mock.calls[0]?.[5]).toBe(JSON.stringify(members));
  });
  it("does not turn a local hashing failure into a definitive request refusal", async () => {
    const h = await fixture();
    const digest = vi
      .spyOn(crypto.subtle, "digest")
      .mockRejectedValueOnce(new Error("synthetic crypto unavailable"));
    await expect(h.port.loadExportReplay(h.query)).rejects.toThrow(
      "safe export database failure",
    );
    expect(h.execute).not.toHaveBeenCalled();
    digest.mockRestore();
  });
  it("pins the complete command before async hash work and explicit-abort retries", async () => {
    const h = await fixture();
    const input = structuredClone(h.command);
    h.execute
      .mockRejectedValueOnce({ code: "40001" })
      .mockResolvedValue([{ outcome: "created", receipt: h.receipt }]);
    const pending = h.port.commitExport(input);
    Object.assign(input.actor, { actorMemberId: id(90) });
    Object.assign(input.artifact, {
      sha256: "0".repeat(64),
      objectPath: "changed",
    });
    Object.assign(input.members[0]!, {
      linkedinUrlSnapshot: "https://www.linkedin.com/in/changed",
    });
    expect(await pending).toEqual({ outcome: "created", receipt: h.receipt });
    expect(h.execute).toHaveBeenCalledTimes(2);
    expect(h.execute.mock.calls[1]?.slice(1)).toEqual(
      h.execute.mock.calls[0]?.slice(1),
    );
    expect(h.execute.mock.calls[0]?.[5]).toBe(
      JSON.stringify(h.command.members),
    );
  });
  it.each([
    { members: [] },
    {
      members: [
        { membershipId, linkedinUrlSnapshot: "https://example.invalid" },
      ],
    },
    {
      members: [
        { membershipId, linkedinUrlSnapshot: candidate.row.linkedinUrl },
        { membershipId, linkedinUrlSnapshot: candidate.row.linkedinUrl },
      ],
    },
    {
      members: [
        {
          membershipId,
          linkedinUrlSnapshot: candidate.row.linkedinUrl,
          firstName: "must not enter SQL",
        },
      ],
    },
    { artifact: { ...artifact, objectPath: objectPath(id(90)) } },
    { companyId: id(90) },
    { requestHash: "0".repeat(64) },
  ])("refuses invalid commit snapshot %j before SQL", async (patch) => {
    const h = await fixture();
    expect(await h.port.commitExport({ ...h.command, ...patch })).toEqual({
      outcome: "invalid_request",
    });
    expect(h.execute).not.toHaveBeenCalled();
  });
  it.each([
    "stale_selection",
    "nothing_to_export",
    "idempotency_conflict",
    "role_not_found",
    "invalid_request",
    "actor_forbidden",
  ])("preserves protected commit refusal %s", async (outcome) => {
    const h = await fixture();
    h.execute.mockResolvedValue([{ outcome, receipt: null }]);
    expect(await h.port.commitExport(h.command)).toEqual({ outcome });
  });
  it.each(["company", "count", "id", "path", "sha256", "bytes"])(
    "refuses a created receipt that differs from uploaded %s",
    async (kind) => {
      const h = await fixture();
      const delta =
        kind === "company"
          ? {
              companyId: id(90),
              artifact: {
                ...artifact,
                objectPath: objectPath(artifactId, roleId, id(90)),
              },
            }
          : kind === "count"
            ? { rowCount: 2 }
            : {
                artifact: {
                  ...artifact,
                  ...(kind === "id"
                    ? { artifactId: id(90), objectPath: objectPath(id(90)) }
                    : kind === "path"
                      ? { objectPath: objectPath(id(90)) }
                      : kind === "sha256"
                        ? { sha256: "0".repeat(64) }
                        : { sizeBytes: 501 }),
                },
              };
      h.execute.mockResolvedValue([
        { outcome: "created", receipt: { ...h.receipt, ...delta } },
      ]);
      await expect(h.port.commitExport(h.command)).rejects.toThrow(
        "safe export database failure",
      );
    },
  );
  it("allows replay's original artifact to differ from this invocation's immutable upload", async () => {
    const h = await fixture();
    const original = {
      ...h.receipt,
      artifact: {
        ...artifact,
        artifactId: id(90),
        objectPath: objectPath(id(90)),
        sha256: "0".repeat(64),
        sizeBytes: 600,
      },
    };
    h.execute.mockResolvedValue([{ outcome: "replayed", receipt: original }]);
    expect(await h.port.commitExport(h.command)).toEqual({
      outcome: "replayed",
      receipt: original,
    });
  });
  it("retries only confirmed PostgreSQL aborts, with a three-attempt ceiling", async () => {
    const h = await fixture();
    h.execute.mockRejectedValue({ code: "40P01" });
    await expect(h.port.commitExport(h.command)).rejects.toThrow(
      "safe export database failure",
    );
    expect(h.execute).toHaveBeenCalledTimes(3);
    h.execute.mockClear().mockRejectedValue(new Error("private lost response"));
    await expect(h.port.commitExport(h.command)).rejects.toThrow(
      "safe export database failure",
    );
    expect(h.execute).toHaveBeenCalledTimes(1);
  });
  it("a lost commit response flows through application replay to the original artifact without another upload", async () => {
    const h = await fixture();
    let committed: HeyReachExportReceipt | null = null;
    h.execute.mockImplementation(async (sql, ...values) => {
      const statement = sql.join("?");
      if (statement.includes("load_heyreach_export_replay"))
        return [
          {
            outcome: committed === null ? "not_created" : "replayed",
            receipt: committed,
          },
        ];
      if (statement.includes("load_heyreach_export_candidates"))
        return [{ outcome: "loaded", snapshot }];
      if (statement.includes("create_heyreach_export")) {
        committed = {
          ...h.receipt,
          artifact: {
            artifactId,
            objectPath: objectPath(),
            sha256: String(values[7]),
            sizeBytes: Number(values[8]),
          },
        };
        throw new Error("response lost after commit");
      }
      throw new Error("unexpected query");
    });
    const upload = vi
      .fn<(upload: HeyReachExportUpload) => Promise<{ outcome: "uploaded" }>>()
      .mockResolvedValue({ outcome: "uploaded" });
    const result = await createHeyReachExport(
      { actor, request, correlationId: id(9) },
      {
        ...h.port,
        allocateArtifactId: () => artifactId,
        uploadExportObject: upload,
      },
    );
    expect(result).toEqual({
      outcome: "replayed",
      request,
      receipt: committed,
    });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(
      h.execute.mock.calls.filter(([sql]) =>
        sql.join("?").includes("create_heyreach_export"),
      ),
    ).toHaveLength(1);
    if (result.outcome !== "replayed")
      throw new Error("Expected committed original");
    const uploaded = upload.mock.calls[0]?.[0];
    if (uploaded === undefined)
      throw new Error("Expected one immutable upload");
    expect(result.receipt.artifact.sha256).toBe(
      createHash("sha256").update(uploaded.utf8Csv).digest("hex"),
    );
    expect(result.receipt.artifact).toEqual(uploaded.artifact);
  });
});

describe("protected committed export download and same-snapshot history", () => {
  it("loads a minimal committed descriptor by actor/Role/export, without reconstructing request scope", async () => {
    const h = await fixture();
    h.execute.mockResolvedValue([
      { outcome: "loaded", descriptor: h.descriptor },
    ]);
    expect(await h.port.loadCommittedExport(h.downloadQuery)).toEqual({
      outcome: "loaded",
      descriptor: h.descriptor,
    });
    expect(h.execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      exportId,
    ]);
  });
  it.each(["not_found", "actor_forbidden", "invalid_request"])(
    "preserves committed read refusal %s",
    async (outcome) => {
      const h = await fixture();
      h.execute.mockResolvedValue([{ outcome, descriptor: null }]);
      expect(await h.port.loadCommittedExport(h.downloadQuery)).toEqual({
        outcome,
      });
    },
  );
  it.each([
    { roleId: id(90) },
    { exportId: id(90) },
    { companyId: id(90) },
    { artifact: null },
    { scope: request.scope },
  ])("refuses a wrong committed descriptor %j", async (patch) => {
    const h = await fixture();
    h.execute.mockResolvedValue([
      { outcome: "loaded", descriptor: { ...h.descriptor, ...patch } },
    ]);
    await expect(h.port.loadCommittedExport(h.downloadQuery)).rejects.toThrow(
      "safe export database failure",
    );
  });
  const history = {
    exportId,
    createdAt: "2026-09-07T00:00:00.000Z",
    createdByName: null,
    rowCount: 1,
    formatVersion: 1,
    fileArtifactId: artifactId,
    objectPath: objectPath(),
  };
  it("reads all ordered original history using only the protected Role and actor pair", async () => {
    const h = await fixture();
    h.execute.mockResolvedValue([
      { outcome: "loaded", row: null },
      { outcome: "loaded", row: history },
    ]);
    expect(await h.port.loadExportHistory(h.historyQuery)).toEqual({
      kind: "available",
      value: [{ ...history, createdAt: new Date(history.createdAt) }],
    });
    expect(h.execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
    ]);
  });
  it("distinguishes real empty history from unavailable or missing functions", async () => {
    const h = await fixture();
    h.execute.mockResolvedValue([{ outcome: "loaded", row: null }]);
    expect(await h.port.loadExportHistory(h.historyQuery)).toEqual({
      kind: "available",
      value: [],
    });
    h.execute.mockRejectedValue({
      code: "42883",
      message: "private missing function",
    });
    expect(await h.port.loadExportHistory(h.historyQuery)).toEqual({
      kind: "unavailable",
    });
  });
  it.each([
    { rows: [] },
    { rows: [{ outcome: "actor_forbidden", row: null }] },
    { rows: [{ outcome: "loaded", row: history }] },
    {
      rows: [
        { outcome: "loaded", row: null },
        {
          outcome: "loaded",
          row: { ...history, objectPath: objectPath(artifactId, id(90)) },
        },
      ],
    },
    {
      rows: [
        { outcome: "loaded", row: null },
        { outcome: "loaded", row: history },
        { outcome: "loaded", row: history },
      ],
    },
    {
      rows: [
        { outcome: "loaded", row: null },
        { outcome: "loaded", row: history },
        {
          outcome: "loaded",
          row: {
            ...history,
            exportId: id(90),
            fileArtifactId: id(91),
            objectPath: objectPath(id(91)),
            createdAt: "2026-09-08T00:00:00.000Z",
          },
        },
      ],
    },
  ])(
    "refuses malformed, cross-Role, duplicated or unsorted history %#",
    async ({ rows }) => {
      const h = await fixture();
      h.execute.mockResolvedValue(rows);
      expect(await h.port.loadExportHistory(h.historyQuery)).toEqual({
        kind: "unavailable",
      });
    },
  );
  it("preserves explicit serialization aborts for the owning coordinator to retry the whole snapshot", async () => {
    const h = await fixture();
    const error = { code: "40001" };
    h.execute.mockRejectedValue(error);
    await expect(h.port.loadExportHistory(h.historyQuery)).rejects.toBe(error);
    expect(h.execute).toHaveBeenCalledTimes(1);
  });
});
