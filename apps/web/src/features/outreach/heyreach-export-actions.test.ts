// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HeyReachExportCommit,
  HeyReachExportReceipt,
} from "@provena/application";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  loadExportReplay: vi.fn(),
  loadExportCandidates: vi.fn(),
  commitExport: vi.fn(),
  uploadExportObject: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/heyreach-export-storage", () => ({
  createHeyReachExportStorage: () => ({
    uploadExportObject: mocks.uploadExportObject,
  }),
}));
import { createHeyReachExportAction } from "./heyreach-export-actions";
import type { HeyReachExportActionState } from "./heyreach-export-state";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { id: id(1), authUserId: id(2) };
const request = {
  roleId: id(3),
  scope: { kind: "campaign" } as const,
  idempotencyKey: id(4),
};
const companyId = id(5);
const candidate = {
  kind: "exportable",
  membershipId: id(6),
  fullName: "Synthetic Candidate",
  row: {
    firstName: "Synthetic",
    lastName: "Candidate",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-export",
    company: null,
    position: null,
    location: null,
  },
};
const skipped = {
  kind: "skipped",
  membershipId: id(7),
  fullName: "Missing Identifier",
  reason: "no_linkedin_url",
};
const idle = { status: "idle" } as const;
function form() {
  const f = new FormData();
  f.set("roleId", request.roleId);
  f.set("scope", JSON.stringify(request.scope));
  f.set("idempotencyKey", request.idempotencyKey);
  return f;
}
function receipt(c: HeyReachExportCommit): HeyReachExportReceipt {
  return {
    exportId: id(8),
    idempotencyKey: c.request.idempotencyKey,
    companyId: c.companyId,
    roleId: c.request.roleId,
    scope: c.request.scope,
    requestHash: c.requestHash,
    formatVersion: 1,
    rowCount: c.members.length,
    artifact: c.artifact,
  };
}
describe("guarded immutable HeyReach export action", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.loadExportReplay.mockResolvedValue({ outcome: "not_created" });
    mocks.loadExportCandidates.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        companyId,
        roleId: request.roleId,
        scope: request.scope,
        candidates: [candidate, skipped],
      },
    });
    mocks.uploadExportObject.mockResolvedValue({ outcome: "uploaded" });
    mocks.commitExport.mockImplementation(async (c: HeyReachExportCommit) => ({
      outcome: "created",
      receipt: receipt(c),
    }));
  });
  it("executes real orchestration with protected actor, server bytes and exact request; exposes no artifact path", async () => {
    const f = form();
    f.set("$ACTION_ID_synthetic", "framework");
    const result = await createHeyReachExportAction(idle, f);
    expect(result).toEqual({
      status: "exported",
      request,
      exportId: id(8),
      rowCount: 1,
      skipped: [
        {
          membershipId: id(7),
          fullName: "Missing Identifier",
          reason: "no_linkedin_url",
        },
      ],
    });
    expect(mocks.loadExportReplay).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
        request,
      }),
    );
    expect(mocks.uploadExportObject).toHaveBeenCalledWith(
      expect.objectContaining({
        bucket: "heyreach-exports",
        upsert: false,
        contentType: "text/csv",
        utf8Csv: expect.stringContaining("Synthetic"),
      }),
    );
    expect(mocks.commitExport).toHaveBeenCalledWith(
      expect.objectContaining({
        members: [
          {
            membershipId: id(6),
            linkedinUrlSnapshot: candidate.row.linkedinUrl,
          },
        ],
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${request.roleId}/outreach`,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each(["extra", "duplicate", "bad_uuid", "file", "json", "unknown_scope"])(
    "refuses %s before database or upload",
    async (kind) => {
      const f = form();
      if (kind === "extra") f.set("artifactId", id(9));
      if (kind === "duplicate") f.append("roleId", request.roleId);
      if (kind === "bad_uuid") f.set("roleId", "invalid");
      if (kind === "file") f.set("scope", new Blob(["{}"]));
      if (kind === "json") f.set("scope", "{");
      if (kind === "unknown_scope")
        f.set("scope", '{"kind":"campaign","ids":[]}');
      expect(await createHeyReachExportAction(idle, f)).toEqual({
        status: "error",
        code: "invalid_request",
        request: null,
        skipped: [],
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.uploadExportObject).not.toHaveBeenCalled();
    },
  );
  it("auth guard refusal precedes parsing and database construction", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("synthetic redirect"),
    );
    await expect(
      createHeyReachExportAction(idle, new FormData()),
    ).rejects.toThrow("synthetic redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it("all missing URLs retain named skips and upload nothing", async () => {
    mocks.loadExportCandidates.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        companyId,
        roleId: request.roleId,
        scope: request.scope,
        candidates: [skipped],
      },
    });
    expect(await createHeyReachExportAction(idle, form())).toEqual({
      status: "error",
      code: "nothing_to_export",
      request,
      skipped: [
        {
          membershipId: id(7),
          fullName: "Missing Identifier",
          reason: "no_linkedin_url",
        },
      ],
    });
    expect(mocks.uploadExportObject).not.toHaveBeenCalled();
    expect(mocks.commitExport).not.toHaveBeenCalled();
  });
  it("replay returns the original export without re-reading candidates or uploading", async () => {
    await createHeyReachExportAction(idle, form());
    const command = mocks.commitExport.mock
      .calls[0]?.[0] as HeyReachExportCommit;
    mocks.loadExportReplay.mockResolvedValue({
      outcome: "replayed",
      receipt: receipt(command),
    });
    mocks.loadExportCandidates.mockClear();
    mocks.uploadExportObject.mockClear();
    expect(await createHeyReachExportAction(idle, form())).toMatchObject({
      status: "exported",
      exportId: id(8),
      request,
    });
    expect(mocks.loadExportCandidates).not.toHaveBeenCalled();
    expect(mocks.uploadExportObject).not.toHaveBeenCalled();
  });
  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_not_found",
    "not_created",
  ])(
    "closed-box unknown retry stays sticky after replay %s",
    async (outcome) => {
      mocks.commitExport.mockRejectedValue(new Error("private lost commit"));
      mocks.loadExportReplay
        .mockResolvedValueOnce({ outcome: "not_created" })
        .mockRejectedValueOnce(new Error("private lost replay"));
      const first = await createHeyReachExportAction(idle, form());
      expect(first).toEqual({
        status: "error",
        code: "export_outcome_unknown",
        request,
        skipped: [],
      });
      mocks.loadExportReplay.mockResolvedValue({ outcome });
      mocks.loadExportCandidates.mockResolvedValue({
        outcome: "role_not_found",
      });
      expect(await createHeyReachExportAction(first, form())).toEqual(first);
    },
  );
  it.each(["key", "scope", "invalid"])(
    "a prior unknown refuses changed %s without new intent",
    async (kind) => {
      const previous: HeyReachExportActionState = {
        status: "error",
        code: "export_outcome_unknown",
        request,
        skipped: [],
      };
      const f = form();
      if (kind === "key") f.set("idempotencyKey", id(50));
      if (kind === "scope")
        f.set("scope", JSON.stringify({ kind: "member", membershipId: id(6) }));
      if (kind === "invalid") f.delete("scope");
      expect(await createHeyReachExportAction(previous, f)).toEqual(previous);
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );
  it("a committed result survives revalidation and close failure", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("private refresh");
    });
    mocks.close.mockRejectedValue(new Error("private close"));
    expect(await createHeyReachExportAction(idle, form())).toMatchObject({
      status: "exported",
      exportId: id(8),
    });
  });
  it("lost upload response never commits and retains a safe retry key", async () => {
    mocks.uploadExportObject.mockResolvedValue({
      outcome: "upload_outcome_unknown",
    });
    expect(await createHeyReachExportAction(idle, form())).toMatchObject({
      status: "error",
      code: "upload_unavailable",
      request,
    });
    expect(mocks.commitExport).not.toHaveBeenCalled();
  });
});
