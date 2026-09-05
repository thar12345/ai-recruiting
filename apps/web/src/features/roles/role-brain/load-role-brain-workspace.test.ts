// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleBrainDiffWorkspace: vi.fn(),
  loadRoleBrainWorkspace: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadRoleBrainDiffWorkspace: mocks.loadRoleBrainDiffWorkspace,
  loadRoleBrainWorkspace: mocks.loadRoleBrainWorkspace,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadRoleBrainWorkspaceData } from "./load-role-brain-workspace";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});
const roleId = "00000000-0000-4000-8000-000000000301";
const workspace = Object.freeze({
  companyId: "00000000-0000-4000-8000-000000000401",
  currentVersionId: null,
  latestApprovedVersionId: null,
  roleBrainId: "00000000-0000-4000-8000-000000000501",
  roleId,
  transcripts: Object.freeze([]),
});
const database = Object.freeze({ close: mocks.close });
const diffWorkspace = Object.freeze({
  brainLockVersion: 0,
  currentVersionId: null,
  currentVersionTranscriptId: null,
  latestChangeSet: null,
  recovery: Object.freeze({
    action: "none",
    attemptNumber: null,
    latestTranscriptId: null,
    retryChangeSetId: null,
  }),
  roleId,
});

describe("loadRoleBrainWorkspaceData", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadRoleBrainWorkspace.mockReset().mockResolvedValue({
      ok: true,
      workspace,
    });
    mocks.loadRoleBrainDiffWorkspace.mockReset().mockResolvedValue({
      ok: true,
      workspace: diffWorkspace,
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("loads the overview-owned Role Brain and closes its connection", async () => {
    await expect(loadRoleBrainWorkspaceData(roleId)).resolves.toEqual({
      diffWorkspace,
      status: "ready",
      workspace,
    });
    expect(mocks.loadRoleBrainWorkspace).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    expect(mocks.loadRoleBrainDiffWorkspace).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("fails closed for unavailable, missing, and forbidden reads", async () => {
    mocks.loadRoleBrainWorkspace.mockRejectedValueOnce(new Error("private"));
    await expect(loadRoleBrainWorkspaceData(roleId)).resolves.toEqual({
      status: "unavailable",
    });

    mocks.loadRoleBrainWorkspace.mockResolvedValueOnce({
      error: { code: "role_brain_not_found", kind: "not_found" },
      ok: false,
    });
    await expect(loadRoleBrainWorkspaceData(roleId)).resolves.toEqual({
      status: "not_found",
    });

    mocks.loadRoleBrainWorkspace.mockResolvedValueOnce({
      error: { code: "role_brain_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(loadRoleBrainWorkspaceData(roleId)).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledTimes(3);
  });
});
