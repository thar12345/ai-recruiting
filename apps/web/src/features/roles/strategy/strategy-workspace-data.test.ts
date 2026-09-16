// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadConfig: vi.fn(),
  loadStrategyWorkspace: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  webLogger: { error: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadStrategyWorkspace: mocks.loadStrategyWorkspace,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));

import { loadStrategyWorkspaceData } from "./strategy-workspace-data";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const roleId = "33333333-3333-4333-8333-33333333333a";
const database = Object.freeze({ close: mocks.close });
const workspace = Object.freeze({
  company: Object.freeze({
    id: "44444444-4444-4444-8444-444444444444",
    name: "Synthetic Systems",
    status: "active",
  }),
  companyBrain: Object.freeze({
    coverageState: "all_supported",
    currentSchemaVersion: 2,
    currentVersionId: "55555555-5555-4555-8555-555555555555",
    id: "66666666-6666-4666-8666-666666666666",
  }),
  currentVersion: null,
  generationEligible: true,
  generationRoutePools: null,
  latestApproval: null,
  regenerationReason: null,
  latestGeneration: null,
  role: Object.freeze({ id: roleId, status: "draft", title: "Engineer" }),
  roleBrain: Object.freeze({
    currentSchemaVersion: 1,
    currentVersionId: "77777777-7777-4777-8777-777777777777",
    id: "88888888-8888-4888-8888-888888888888",
    latestApprovedVersionId: "77777777-7777-4777-8777-777777777777",
  }),
  state: "not_started",
  strategy: Object.freeze({
    id: "99999999-9999-4999-8999-999999999999",
    lockVersion: 0,
  }),
  unavailableReason: null,
});

describe("loadStrategyWorkspaceData", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.loadStrategyWorkspace.mockReset().mockResolvedValue({
      ok: true,
      workspace,
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.webLogger.error.mockReset();
  });

  it("loads the exact persisted projection for the active Member pair", async () => {
    const result = await loadStrategyWorkspaceData(roleId);

    expect(result).toEqual({ status: "ready", workspace });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadStrategyWorkspace).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each(["not_started", "unavailable"] as const)(
    "keeps an authorized %s workspace distinct from transport failure",
    async (state) => {
      const persisted = Object.freeze({
        ...workspace,
        generationEligible: state === "not_started",
        state,
        unavailableReason:
          state === "unavailable" ? "prompt_unavailable" : null,
      });
      mocks.loadStrategyWorkspace.mockResolvedValueOnce({
        ok: true,
        workspace: persisted,
      });

      await expect(loadStrategyWorkspaceData(roleId)).resolves.toEqual({
        status: "ready",
        workspace: persisted,
      });
    },
  );

  it("maps not-found only after closing the database", async () => {
    mocks.loadStrategyWorkspace.mockResolvedValueOnce({
      error: { code: "strategy_workspace_not_found", kind: "not_found" },
      ok: false,
    });

    await expect(loadStrategyWorkspaceData(roleId)).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("closes before redirecting a forbidden Member pair", async () => {
    mocks.loadStrategyWorkspace.mockResolvedValueOnce({
      error: { code: "strategy_workspace_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(loadStrategyWorkspaceData(roleId)).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
  });

  it("does not catch the authentication boundary", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(
      new Error("redirect:/login"),
    );

    await expect(loadStrategyWorkspaceData(roleId)).rejects.toThrow(
      "redirect:/login",
    );
    expect(mocks.loadConfig).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["config", "create", "query", "close"] as const)(
    "degrades a private %s failure to unavailable",
    async (failure) => {
      if (failure === "config") {
        mocks.loadConfig.mockImplementationOnce(() => {
          throw new Error("private configuration detail");
        });
      } else if (failure === "create") {
        mocks.createDatabase.mockImplementationOnce(() => {
          throw new Error("private connection detail");
        });
      } else if (failure === "query") {
        mocks.loadStrategyWorkspace.mockRejectedValueOnce(
          new Error("private query detail"),
        );
      } else {
        mocks.close.mockRejectedValueOnce(new Error("private close detail"));
      }

      const result = await loadStrategyWorkspaceData(roleId);
      expect(result).toEqual({
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        status: "unavailable",
      });
      if (result.status === "unavailable") {
        expect(mocks.webLogger.error).toHaveBeenCalledWith(
          {
            correlation_id: result.correlationId,
            failure_stage:
              failure === "config" || failure === "create"
                ? "configuration"
                : failure === "query"
                  ? "load"
                  : "close",
          },
          "strategy_workspace_load_failed",
        );
      }
      expect(mocks.redirect).not.toHaveBeenCalled();
      if (failure === "query") expect(mocks.close).toHaveBeenCalledOnce();
    },
  );
});
