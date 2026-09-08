import { createHash } from "node:crypto";

import { renderHeyReachCsvV1, type HeyReachExportScope } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createHeyReachExport,
  heyReachExportMaximumBytes,
  prepareHeyReachExportRequest,
  type HeyReachExportCandidate,
  type HeyReachExportCommit,
  type HeyReachExportPorts,
  type HeyReachExportQuery,
  type HeyReachExportReceipt,
  type HeyReachExportSnapshot,
  type HeyReachExportUpload,
} from "../src/index.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1);
const roleId = id(2);
const membershipId = id(3);
const actor = { actorMemberId: id(4), actorAuthUserId: id(5) };
const request = {
  roleId,
  scope: { kind: "campaign" } as const,
  idempotencyKey: id(6),
};
const input = { actor, request, correlationId: id(7) };
const candidate = (member = membershipId): HeyReachExportCandidate => ({
  kind: "exportable",
  membershipId: member,
  fullName: "Synthetic Candidate",
  row: {
    firstName: "Synthetic",
    lastName: "Candidate",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-candidate",
    company: "Example, Inc.",
    position: null,
    location: "Québec",
  },
});
const skipped = {
  kind: "skipped",
  membershipId: id(8),
  fullName: "Missing Identifier",
  reason: "no_linkedin_url",
} as const;
const path = (artifactId: string, company = companyId, role = roleId) =>
  `${company}/${role}/${artifactId}/heyreach-v1.csv`;
function fromCommit(command: HeyReachExportCommit): HeyReachExportReceipt {
  return {
    exportId: id(50),
    idempotencyKey: command.request.idempotencyKey,
    companyId: command.companyId,
    roleId: command.request.roleId,
    scope: command.request.scope,
    requestHash: command.requestHash,
    formatVersion: 1,
    rowCount: command.members.length,
    artifact: command.artifact,
  };
}
async function original(
  scope: HeyReachExportScope = request.scope,
): Promise<HeyReachExportReceipt> {
  const prepared = await prepareHeyReachExportRequest({ ...request, scope });
  if (!prepared.ok) throw new Error("Invalid synthetic fixture");
  return {
    exportId: id(51),
    idempotencyKey: request.idempotencyKey,
    companyId,
    roleId,
    scope,
    requestHash: prepared.value.requestHash,
    formatVersion: 1,
    rowCount: 1,
    artifact: {
      artifactId: id(90),
      objectPath: path(id(90)),
      sha256: "a".repeat(64),
      sizeBytes: 123,
    },
  };
}
function fixture(
  candidates: readonly HeyReachExportCandidate[] = [candidate(), skipped],
) {
  let ordinal = 100;
  const order: string[] = [];
  const uploads: HeyReachExportUpload[] = [];
  const commands: HeyReachExportCommit[] = [];
  const snapshot: HeyReachExportSnapshot = {
    companyId,
    roleId,
    scope: request.scope,
    candidates,
  };
  const loadExportReplay = vi.fn<
    (query: HeyReachExportQuery) => Promise<unknown>
  >(async () => {
    order.push("replay");
    return { outcome: "not_created" };
  });
  const loadExportCandidates = vi.fn<
    (query: HeyReachExportQuery) => Promise<unknown>
  >(async () => {
    order.push("snapshot");
    return { outcome: "loaded", snapshot };
  });
  const allocateArtifactId = vi.fn(() => {
    order.push("allocate");
    return id(ordinal++);
  });
  const uploadExportObject = vi.fn(
    async (upload: HeyReachExportUpload): Promise<unknown> => {
      order.push("upload");
      uploads.push(upload);
      return { outcome: "uploaded" };
    },
  );
  const commitExport = vi.fn(
    async (command: HeyReachExportCommit): Promise<unknown> => {
      order.push("commit");
      commands.push(command);
      return { outcome: "created", receipt: fromCommit(command) };
    },
  );
  const ports = {
    loadExportReplay,
    loadExportCandidates,
    allocateArtifactId,
    uploadExportObject,
    commitExport,
  } satisfies HeyReachExportPorts;
  return { ports, order, uploads, commands, snapshot };
}
function deferred<T>() {
  let resolve: (value: T) => void = () => {
    throw new Error("Not initialized");
  };
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("immutable HeyReach export orchestration", () => {
  it("replays before snapshot, renders once, uploads exact UTF-8 and commits only matching keys", async () => {
    const f = fixture();
    const result = await createHeyReachExport(input, f.ports);
    expect(result).toMatchObject({
      outcome: "created",
      request,
      skipped: [
        {
          membershipId: id(8),
          fullName: "Missing Identifier",
          reason: "no_linkedin_url",
        },
      ],
    });
    expect(f.order).toEqual([
      "replay",
      "snapshot",
      "allocate",
      "upload",
      "commit",
    ]);
    expect(f.uploads).toHaveLength(1);
    const upload = f.uploads[0];
    expect(upload).toBeDefined();
    if (upload === undefined) return;
    const row = candidate();
    if (row.kind !== "exportable") throw new Error("Invalid fixture");
    expect(upload.utf8Csv).toBe(renderHeyReachCsvV1([row.row]));
    expect(upload.artifact.sha256).toBe(
      createHash("sha256").update(upload.utf8Csv, "utf8").digest("hex"),
    );
    expect(upload.artifact.sizeBytes).toBe(
      Buffer.byteLength(upload.utf8Csv, "utf8"),
    );
    expect(upload).toMatchObject({
      bucket: "heyreach-exports",
      contentType: "text/csv",
      upsert: false,
      artifact: { artifactId: id(100), objectPath: path(id(100)) },
    });
    expect(f.commands[0]).toEqual({
      actor,
      request,
      requestHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      companyId,
      correlationId: id(7),
      artifact: upload.artifact,
      members: [{ membershipId, linkedinUrlSnapshot: row.row.linkedinUrl }],
    });
    expect(upload.utf8Csv).not.toContain(membershipId);
    expect(Object.isFrozen(f.commands[0]?.members)).toBe(true);
    expect(Object.isFrozen(upload)).toBe(true);
  });

  it.each([{ rows: [] }, { rows: [skipped] }])(
    "does not allocate/upload/commit empty or all-skipped snapshots: %j",
    async ({ rows }) => {
      const f = fixture(rows);
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "nothing_to_export",
        request,
        skipped: rows.map(({ membershipId, fullName, reason }) => ({
          membershipId,
          fullName,
          reason,
        })),
      });
      expect(f.order).toEqual(["replay", "snapshot"]);
    },
  );

  it("returns the original committed artifact without current eligibility or a new UUID", async () => {
    const f = fixture();
    const receipt = await original();
    f.ports.loadExportReplay.mockResolvedValue({
      outcome: "replayed",
      receipt,
    });
    f.ports.loadExportCandidates.mockRejectedValue(
      new Error("Role archived, profile changed, now suppressed"),
    );
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "replayed",
      request,
      receipt,
    });
    expect(f.ports.loadExportCandidates).not.toHaveBeenCalled();
    expect(f.ports.allocateArtifactId).not.toHaveBeenCalled();
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "idempotency_conflict",
  ])(
    "stops on protected replay %s and preserves request identity",
    async (outcome) => {
      const f = fixture();
      f.ports.loadExportReplay.mockResolvedValue({ outcome });
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome,
        request,
      });
      expect(f.ports.loadExportCandidates).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    { outcome: "unavailable" },
    { outcome: "not_created", trusted: true },
  ])(
    "does not treat malformed/unavailable replay %j as not_created",
    async (replay) => {
      const f = fixture();
      f.ports.loadExportReplay.mockResolvedValue(replay);
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "export_outcome_unknown",
        request,
      });
      expect(f.ports.loadExportCandidates).not.toHaveBeenCalled();
    },
  );

  it("preserves identity after an unavailable initial replay read", async () => {
    const f = fixture();
    f.ports.loadExportReplay.mockRejectedValue(new Error("lost read"));
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "export_outcome_unknown",
      request,
    });
    expect(f.ports.uploadExportObject).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...input, roleId },
    { ...input, correlationId: "invalid" },
    { ...input, actor: { ...actor, actorMemberId: "invalid" } },
    { ...input, actor: { ...actor, trusted: true } },
    { ...input, request: { ...request, objectPath: path(id(100)) } },
    {
      ...input,
      request: { ...request, scope: { kind: "campaign", batchId: id(9) } },
    },
    {
      ...input,
      request: { ...request, scope: { kind: "batch", batchId: "bad" } },
    },
  ])("refuses invalid caller input before any port: %j", async (bad) => {
    const f = fixture();
    expect(await createHeyReachExport(bad, f.ports)).toEqual({
      outcome: "invalid_request",
      request: null,
    });
    expect(f.order).toEqual([]);
  });

  it("copies actor/request before hashing yields and canonicalizes UUID/scope identity", async () => {
    const f = fixture();
    const mutable = {
      actor: { ...actor },
      request: {
        ...request,
        roleId: "ABCDEFAB-0000-4000-8000-000000000002",
        scope: {
          kind: "batch",
          batchId: "ABCDEFAB-0000-4000-8000-000000000009",
        },
      },
      correlationId: id(7),
    };
    f.ports.loadExportReplay.mockResolvedValue({ outcome: "actor_forbidden" });
    const pending = createHeyReachExport(mutable, f.ports);
    mutable.actor.actorMemberId = id(99);
    mutable.request.scope.batchId = id(99);
    mutable.request.roleId = id(99);
    mutable.correlationId = id(99);
    await pending;
    expect(f.ports.loadExportReplay).toHaveBeenCalledWith({
      actor,
      request: {
        ...request,
        roleId: "abcdefab-0000-4000-8000-000000000002",
        scope: {
          kind: "batch",
          batchId: "abcdefab-0000-4000-8000-000000000009",
        },
      },
      requestHash: expect.any(String),
    });
  });

  it.each([
    "role",
    "idempotency-key",
    "scope",
    "format",
    "hash",
    "company-path",
    "role-path",
    "artifact-path",
    "basename",
    "size",
    "empty-count",
    "extra",
  ])("rejects malicious replay association: %s", async (change) => {
    const f = fixture();
    const receipt = await original();
    const bad = { ...receipt, artifact: { ...receipt.artifact } };
    let value: unknown = bad;
    switch (change) {
      case "idempotency-key":
        bad.idempotencyKey = id(99);
        break;
      case "role":
        bad.roleId = id(99);
        break;
      case "scope":
        bad.scope = { kind: "batch", batchId: id(99) };
        break;
      case "format":
        value = { ...bad, formatVersion: 2 };
        break;
      case "hash":
        bad.requestHash = "b".repeat(64);
        break;
      case "company-path":
        bad.companyId = id(99);
        break;
      case "role-path":
        bad.artifact.objectPath = path(id(90), companyId, id(99));
        break;
      case "artifact-path":
        bad.artifact.artifactId = id(99);
        break;
      case "basename":
        bad.artifact.objectPath = path(id(90)).replace(
          "heyreach-v1.csv",
          "../private.csv",
        );
        break;
      case "size":
        bad.artifact.sizeBytes = heyReachExportMaximumBytes + 1;
        break;
      case "empty-count":
        bad.rowCount = 0;
        break;
      case "extra":
        value = { ...bad, downloadUrl: "https://example.invalid/public" };
        break;
    }
    f.ports.loadExportReplay.mockResolvedValue({
      outcome: "replayed",
      receipt: value,
    });
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "export_outcome_unknown",
      request,
    });
    expect(f.ports.loadExportCandidates).not.toHaveBeenCalled();
  });

  it.each([
    "role",
    "scope",
    "company",
    "duplicate",
    "unknown-row",
    "unknown-skip",
    "noncanonical-url",
    "malformed-cell",
  ])(
    "refuses the whole incoherent snapshot before upload: %s",
    async (change) => {
      const f = fixture();
      let snapshot: unknown = f.snapshot;
      switch (change) {
        case "role":
          snapshot = { ...f.snapshot, roleId: id(99) };
          break;
        case "scope":
          snapshot = { ...f.snapshot, scope: { kind: "member", membershipId } };
          break;
        case "company":
          snapshot = { ...f.snapshot, companyId: "unknown" };
          break;
        case "duplicate":
          snapshot = {
            ...f.snapshot,
            candidates: [candidate(), { ...skipped, membershipId }],
          };
          break;
        case "unknown-row":
          snapshot = { ...f.snapshot, candidates: [candidate(), {}] };
          break;
        case "unknown-skip":
          snapshot = {
            ...f.snapshot,
            candidates: [candidate(), { ...skipped, reason: "unknown" }],
          };
          break;
        case "noncanonical-url": {
          const row = candidate();
          if (row.kind === "exportable")
            snapshot = {
              ...f.snapshot,
              candidates: [
                {
                  ...row,
                  row: {
                    ...row.row,
                    linkedinUrl: "linkedin.com/in/synthetic-candidate",
                  },
                },
              ],
            };
          break;
        }
        case "malformed-cell": {
          const row = candidate();
          if (row.kind === "exportable")
            snapshot = {
              ...f.snapshot,
              candidates: [{ ...row, row: { ...row.row, company: 42 } }],
            };
          break;
        }
      }
      f.ports.loadExportCandidates.mockResolvedValue({
        outcome: "loaded",
        snapshot,
      });
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "precommit_unavailable",
        request,
      });
      expect(f.ports.allocateArtifactId).not.toHaveBeenCalled();
    },
  );

  it.each(["campaign", "batch", "member"] as const)(
    "preserves %s scope rather than expanding it",
    async (kind) => {
      const scope: HeyReachExportScope =
        kind === "batch"
          ? { kind, batchId: id(9) }
          : kind === "member"
            ? { kind, membershipId }
            : { kind };
      const f = fixture([candidate()]);
      f.ports.loadExportCandidates.mockResolvedValue({
        outcome: "loaded",
        snapshot: { ...f.snapshot, scope },
      });
      expect(
        await createHeyReachExport(
          { ...input, request: { ...request, scope } },
          f.ports,
        ),
      ).toMatchObject({ outcome: "created", request: { ...request, scope } });
      expect(f.commands[0]?.request.scope).toEqual(scope);
    },
  );

  it("refuses an explicit member snapshot containing another member", async () => {
    const f = fixture([candidate(), candidate(id(99))]);
    const scope = { kind: "member", membershipId } as const;
    f.ports.loadExportCandidates.mockResolvedValue({
      outcome: "loaded",
      snapshot: { ...f.snapshot, scope },
    });
    expect(
      await createHeyReachExport(
        { ...input, request: { ...request, scope } },
        f.ports,
      ),
    ).toMatchObject({ outcome: "precommit_unavailable" });
    expect(f.ports.uploadExportObject).not.toHaveBeenCalled();
  });

  it("freezes the copied snapshot before upload yields, preserving all cells and matching keys", async () => {
    const row = {
      firstName: "Original",
      lastName: "Candidate",
      linkedinUrl: "https://www.linkedin.com/in/original",
      company: null,
      position: null,
      location: null,
    };
    const mutable = {
      kind: "exportable",
      membershipId,
      fullName: "Original Candidate",
      row,
    } as const;
    const f = fixture([mutable]);
    const gate = deferred<unknown>();
    f.ports.uploadExportObject.mockImplementation(async (upload) => {
      f.uploads.push(upload);
      row.firstName = "Changed";
      row.linkedinUrl = "https://www.linkedin.com/in/changed";
      gate.resolve({ outcome: "uploaded" });
      return gate.promise;
    });
    expect(await createHeyReachExport(input, f.ports)).toMatchObject({
      outcome: "created",
    });
    expect(f.uploads[0]?.utf8Csv).toContain(
      "Original,Candidate,https://www.linkedin.com/in/original",
    );
    expect(f.commands[0]?.members).toEqual([
      {
        membershipId,
        linkedinUrlSnapshot: "https://www.linkedin.com/in/original",
      },
    ]);
  });

  it.each([
    "stale_selection",
    "nothing_to_export",
    "idempotency_conflict",
    "actor_forbidden",
    "role_not_found",
    "invalid_request",
  ])(
    "preserves protected commit %s without deleting or rewriting the upload",
    async (outcome) => {
      const f = fixture();
      f.ports.commitExport.mockResolvedValue({ outcome });
      expect(await createHeyReachExport(input, f.ports)).toMatchObject({
        outcome,
        request,
      });
      expect(f.uploads).toHaveLength(1);
      expect(f.ports.loadExportReplay).toHaveBeenCalledTimes(1);
      expect(f.ports.uploadExportObject).toHaveBeenCalledTimes(1);
    },
  );

  it("a losing same-key commit replay returns the original artifact, not this invocation's upload", async () => {
    const f = fixture();
    const receipt = await original();
    f.ports.commitExport.mockResolvedValue({ outcome: "replayed", receipt });
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "replayed",
      request,
      receipt,
    });
    expect(f.uploads[0]?.artifact.artifactId).not.toBe(
      receipt.artifact.artifactId,
    );
    expect(f.uploads).toHaveLength(1);
  });

  it("resolves a committed metadata transaction with a lost response through the protected replay only", async () => {
    const f = fixture();
    let committed: HeyReachExportReceipt | null = null;
    f.ports.commitExport.mockImplementation(async (command) => {
      committed = fromCommit(command);
      throw new Error("Lost commit response");
    });
    f.ports.loadExportReplay.mockImplementation(async () =>
      committed === null
        ? { outcome: "not_created" }
        : { outcome: "replayed", receipt: committed },
    );
    expect(await createHeyReachExport(input, f.ports)).toMatchObject({
      outcome: "replayed",
      request,
      receipt: { artifact: { artifactId: id(100) } },
    });
    expect(f.ports.loadExportReplay).toHaveBeenCalledTimes(2);
    expect(f.ports.loadExportCandidates).toHaveBeenCalledTimes(1);
    expect(f.ports.uploadExportObject).toHaveBeenCalledTimes(1);
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "not_created",
    "idempotency_conflict",
    "unavailable",
  ])(
    "a recovery read of %s cannot disprove an unknown commit",
    async (outcome) => {
      const f = fixture();
      f.ports.commitExport.mockRejectedValue(new Error("Lost commit"));
      f.ports.loadExportReplay
        .mockResolvedValueOnce({ outcome: "not_created" })
        .mockResolvedValueOnce({ outcome });
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "export_outcome_unknown",
        request,
      });
      expect(f.ports.loadExportReplay).toHaveBeenCalledTimes(2);
      expect(f.ports.uploadExportObject).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    "rowCount",
    "artifact",
    "sha256",
    "sizeBytes",
    "company",
    "malformed",
  ])(
    "treats an inconsistent created receipt as an unknown commit: %s",
    async (change) => {
      const f = fixture();
      f.ports.commitExport.mockImplementation(async (command) => {
        const receipt = fromCommit(command);
        switch (change) {
          case "rowCount":
            return { outcome: "created", receipt: { ...receipt, rowCount: 2 } };
          case "artifact":
            return {
              outcome: "created",
              receipt: {
                ...receipt,
                artifact: {
                  ...receipt.artifact,
                  artifactId: id(99),
                  objectPath: path(id(99)),
                },
              },
            };
          case "sha256":
            return {
              outcome: "created",
              receipt: {
                ...receipt,
                artifact: { ...receipt.artifact, sha256: "b".repeat(64) },
              },
            };
          case "sizeBytes":
            return {
              outcome: "created",
              receipt: {
                ...receipt,
                artifact: { ...receipt.artifact, sizeBytes: 1 },
              },
            };
          case "company":
            return {
              outcome: "created",
              receipt: {
                ...receipt,
                companyId: id(99),
                artifact: {
                  ...receipt.artifact,
                  objectPath: path(receipt.artifact.artifactId, id(99)),
                },
              },
            };
          default:
            return { outcome: "created" };
        }
      });
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "export_outcome_unknown",
        request,
      });
      expect(f.ports.loadExportReplay).toHaveBeenCalledTimes(2);
    },
  );

  it("an upload lost response never calls commit and retry allocates a new artifact after replay", async () => {
    const f = fixture();
    const uploaded: HeyReachExportUpload[] = [];
    f.ports.uploadExportObject
      .mockImplementationOnce(async (upload) => {
        uploaded.push(upload);
        throw new Error("Stored, response lost");
      })
      .mockImplementationOnce(async (upload) => {
        uploaded.push(upload);
        return { outcome: "uploaded" };
      });
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "upload_unavailable",
      request,
    });
    expect(f.ports.commitExport).not.toHaveBeenCalled();
    expect(await createHeyReachExport(input, f.ports)).toMatchObject({
      outcome: "created",
      request,
    });
    expect(uploaded.map((upload) => upload.artifact.artifactId)).toEqual([
      id(100),
      id(101),
    ]);
    expect(f.ports.loadExportReplay).toHaveBeenCalledTimes(2);
  });

  it("unknown commit retries preserve the key while fresh not-created invocations never reuse paths", async () => {
    const f = fixture();
    f.ports.commitExport.mockRejectedValueOnce(new Error("Lost response"));
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "export_outcome_unknown",
      request,
    });
    expect(await createHeyReachExport(input, f.ports)).toMatchObject({
      outcome: "created",
      request,
    });
    expect(f.uploads.map((upload) => upload.artifact.objectPath)).toEqual([
      path(id(100)),
      path(id(101)),
    ]);
    expect(
      f.ports.commitExport.mock.calls.map(
        ([command]) => command.request.idempotencyKey,
      ),
    ).toEqual([request.idempotencyKey, request.idempotencyKey]);
  });

  it.each([
    null,
    { outcome: "uploaded", objectPath: "untrusted" },
    { outcome: "unavailable" },
  ])("does not commit an unconfirmed upload %j", async (value) => {
    const f = fixture();
    f.ports.uploadExportObject.mockResolvedValue(value);
    expect(await createHeyReachExport(input, f.ports)).toEqual({
      outcome: "upload_unavailable",
      request,
    });
    expect(f.ports.commitExport).not.toHaveBeenCalled();
  });

  it.each(["bad", request.idempotencyKey])(
    "rejects artifact allocation %s before upload",
    async (artifactId) => {
      const f = fixture();
      f.ports.allocateArtifactId.mockReturnValue(artifactId);
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "precommit_unavailable",
        request,
      });
      expect(f.ports.uploadExportObject).not.toHaveBeenCalled();
    },
  );

  it("checks exact UTF-8 byte budget, including multibyte cells, before allocating an artifact", async () => {
    const base = candidate();
    if (base.kind !== "exportable") throw new Error("Invalid fixture");
    const emptySize = Buffer.byteLength(
      renderHeyReachCsvV1([{ ...base.row, firstName: "" }]),
      "utf8",
    );
    const remaining = heyReachExportMaximumBytes - emptySize;
    const exactName =
      "é".repeat(Math.floor(remaining / 2)) + "x".repeat(remaining % 2);
    const exact = fixture([
      { ...base, row: { ...base.row, firstName: exactName } },
    ]);
    expect(await createHeyReachExport(input, exact.ports)).toMatchObject({
      outcome: "created",
    });
    expect(exact.uploads[0]?.artifact.sizeBytes).toBe(
      heyReachExportMaximumBytes,
    );
    const over = fixture([
      { ...base, row: { ...base.row, firstName: `${exactName}é` } },
    ]);
    expect(await createHeyReachExport(input, over.ports)).toEqual({
      outcome: "export_too_large",
      request,
    });
    expect(over.ports.allocateArtifactId).not.toHaveBeenCalled();
  });

  it.each(["commit", "recovery"])(
    "refuses a %s replay from a different Company after a canonical snapshot",
    async (stage) => {
      const f = fixture();
      const receipt = await original();
      const wrongCompany = {
        ...receipt,
        companyId: id(99),
        artifact: {
          ...receipt.artifact,
          objectPath: path(receipt.artifact.artifactId, id(99)),
        },
      };
      if (stage === "commit")
        f.ports.commitExport.mockResolvedValue({
          outcome: "replayed",
          receipt: wrongCompany,
        });
      else f.ports.commitExport.mockRejectedValue(new Error("Lost response"));
      f.ports.loadExportReplay
        .mockResolvedValueOnce({ outcome: "not_created" })
        .mockResolvedValueOnce({ outcome: "replayed", receipt: wrongCompany });
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "export_outcome_unknown",
        request,
      });
    },
  );

  it.each(["added", "removed", "url-changed"])(
    "passes the complete original matching set for the protected commit to reject %s drift",
    async (drift) => {
      const row = candidate();
      if (row.kind !== "exportable") throw new Error("Invalid fixture");
      const f = fixture([row]);
      const originalSet = [
        { membershipId, linkedinUrlSnapshot: row.row.linkedinUrl },
      ];
      const currentSet =
        drift === "added"
          ? [
              ...originalSet,
              {
                membershipId: id(99),
                linkedinUrlSnapshot: "https://www.linkedin.com/in/new",
              },
            ]
          : drift === "removed"
            ? []
            : [
                {
                  membershipId,
                  linkedinUrlSnapshot: "https://www.linkedin.com/in/edited",
                },
              ];
      // This fake models the required future locked check; it is not SQL proof.
      f.ports.commitExport.mockImplementation(async (command) => {
        expect(command.members).toEqual(originalSet);
        return JSON.stringify(command.members) === JSON.stringify(currentSet)
          ? { outcome: "created", receipt: fromCommit(command) }
          : { outcome: "stale_selection" };
      });
      expect(await createHeyReachExport(input, f.ports)).toEqual({
        outcome: "stale_selection",
        request,
      });
      expect(f.uploads).toHaveLength(1);
    },
  );

  it.each(["same-key", "different-key"])(
    "overlapping %s invocations keep independent objects and honor the protected commit winner",
    async (mode) => {
      const f = fixture([candidate()]);
      const bothRead = deferred<void>();
      let reads = 0;
      let winner: { key: string; receipt: HeyReachExportReceipt } | null = null;
      const objects = new Map<string, string>();
      f.ports.loadExportCandidates.mockImplementation(async () => {
        reads += 1;
        if (reads === 2) bothRead.resolve();
        await bothRead.promise;
        return { outcome: "loaded", snapshot: f.snapshot };
      });
      f.ports.uploadExportObject.mockImplementation(async (upload) => {
        expect(upload.upsert).toBe(false);
        expect(objects.has(upload.artifact.objectPath)).toBe(false);
        objects.set(upload.artifact.objectPath, upload.utf8Csv);
        return { outcome: "uploaded" };
      });
      // One synchronous critical section models the future database barrier.
      f.ports.commitExport.mockImplementation(async (command) => {
        if (winner !== null)
          return winner.key === command.request.idempotencyKey
            ? { outcome: "replayed", receipt: winner.receipt }
            : { outcome: "stale_selection" };
        winner = {
          key: command.request.idempotencyKey,
          receipt: fromCommit(command),
        };
        return { outcome: "created", receipt: winner.receipt };
      });
      const secondRequest =
        mode === "same-key" ? request : { ...request, idempotencyKey: id(99) };
      const results = await Promise.all([
        createHeyReachExport(input, f.ports),
        createHeyReachExport({ ...input, request: secondRequest }, f.ports),
      ]);
      expect(results.map((result) => result.outcome).sort()).toEqual(
        mode === "same-key"
          ? ["created", "replayed"]
          : ["created", "stale_selection"],
      );
      expect(objects.size).toBe(2);
      expect(f.ports.allocateArtifactId).toHaveBeenCalledTimes(2);
      expect(f.ports.loadExportReplay).toHaveBeenCalledTimes(2);
      if (mode === "same-key") {
        const receipts = results.flatMap((result) =>
          result.outcome === "created" || result.outcome === "replayed"
            ? [result.receipt]
            : [],
        );
        expect(receipts[0]).toEqual(receipts[1]);
        expect(
          objects.get(receipts[0]?.artifact.objectPath ?? ""),
        ).toBeDefined();
      }
    },
  );
});
