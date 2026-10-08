// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleSourcingActivation: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  requireActiveMember: vi.fn(),
  toSourcingWorkspaceView: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadRoleSourcingActivation: mocks.loadRoleSourcingActivation,
  loadSourcingWorkspace: mocks.loadSourcingWorkspace,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));
vi.mock("@/features/roles/sourcing-view-model", () => ({
  toSourcingWorkspaceView: mocks.toSourcingWorkspaceView,
}));

import { loadSourcingActivationData } from "./sourcing-activation-data";
import {
  loadSourcingWorkspaceData,
  readSourcingWorkspaceForThread,
} from "./sourcing-data";

const database = { close: mocks.close };
const actor = { id: "member-id", authUserId: "auth-id" };
const session = { actorAuthUserId: "auth-id", actorMemberId: "member-id" };
const chatId = "30000000-0000-4000-8000-000000000001";
const snapshot = Object.freeze({ strategyId: chatId });
const notFound = Object.freeze({
  error: { code: "sourcing_workspace_thread_not_found" },
  ok: false,
});

describe("reading a Role's workspace for one chat (PRO-327)", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadRoleSourcingActivation.mockReset();
    mocks.loadSourcingWorkspace.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.toSourcingWorkspaceView
      .mockReset()
      .mockImplementation((_snapshot, roleId, options) => ({
        options,
        roleId,
      }));
  });

  describe("readSourcingWorkspaceForThread", () => {
    it("reads exactly the chat it is given", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        chatId,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        chatId,
      );
      expect(read.threadNotFound).toBe(false);
    });

    it("reads the default chat for no chat at all, without a notice", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        null,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        null,
      );
      expect(read.threadNotFound).toBe(false);
    });

    it("falls back to the default chat and says so when the chat is not the Role's", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ ok: true, snapshot });

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        chatId,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenNthCalledWith(
        2,
        database,
        session,
        "role-id",
        null,
      );
      expect(read).toMatchObject({
        result: { ok: true },
        threadNotFound: true,
      });
    });

    it("does not retry a Role that cannot be seen", async () => {
      const forbidden = {
        error: { code: "sourcing_workspace_forbidden" },
        ok: false,
      };
      mocks.loadSourcingWorkspace.mockResolvedValue(forbidden);

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        chatId,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      expect(read.result).toBe(forbidden);
    });
  });

  describe("loadSourcingWorkspaceData", () => {
    it("builds the view for the named chat and carries the stale-link notice", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ ok: true, snapshot });

      const data = await loadSourcingWorkspaceData("role-id", chatId);

      expect(data).toEqual({
        status: "ready",
        view: { options: { threadNotFound: true }, roleId: "role-id" },
      });
      expect(mocks.close).toHaveBeenCalled();
    });

    it("reads the default chat when none is named", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      await loadSourcingWorkspaceData("role-id");

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        null,
      );
    });

    it("reads a Role that cannot be named as not found and a failing database as unavailable", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        error: { code: "sourcing_workspace_role_not_found" },
        ok: false,
      });
      expect(await loadSourcingWorkspaceData("role-id", chatId)).toEqual({
        status: "not_found",
      });

      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("down"));
      expect(await loadSourcingWorkspaceData("role-id", chatId)).toEqual({
        status: "unavailable",
      });
    });
  });

  describe("loadSourcingActivationData", () => {
    const loaded = {
      outcome: "loaded",
      snapshot: {
        companyBrainVersionId: null,
        companyId: "company-id",
        readiness: "strategy_not_approved",
        roleBrainVersionId: null,
        roleId: "role-id",
        roleLockVersion: BigInt(1),
        roleStatus: "draft",
        strategyId: chatId,
        strategyLockVersion: BigInt(2),
        strategyVersionId: null,
        timeZone: null,
      },
    };

    it("reads readiness for the chat the workspace resolved", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
      mocks.loadRoleSourcingActivation.mockResolvedValue(loaded);

      const data = await loadSourcingActivationData("role-id", chatId);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        chatId,
      );
      expect(mocks.loadRoleSourcingActivation).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        chatId,
      );
      expect(data).toMatchObject({
        status: "ready",
        view: { strategyId: chatId, strategyLockVersion: "2" },
      });
    });

    it("reads the default chat's readiness when the named chat is not the Role's", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({
          ok: true,
          snapshot: { strategyId: "default-chat" },
        });
      mocks.loadRoleSourcingActivation.mockResolvedValue(loaded);

      await loadSourcingActivationData("role-id", chatId);

      expect(mocks.loadRoleSourcingActivation).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        "default-chat",
      );
    });

    it("reads a Role with no chat as having no strategy", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: { strategyId: null },
      });
      mocks.loadRoleSourcingActivation.mockResolvedValue(loaded);

      await loadSourcingActivationData("role-id", null);

      expect(mocks.loadRoleSourcingActivation).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        null,
      );
    });
  });
});
