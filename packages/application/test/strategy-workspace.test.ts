import { describe, expect, it, vi } from "vitest";

import {
  loadStrategyWorkspace,
  type StrategyReadStore,
  type StrategyWorkspaceSnapshot,
} from "../src/index.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  company: "00000000-0000-4000-8000-000000000401",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000501",
  strategy: "00000000-0000-4000-8000-000000000701",
});

const snapshot: StrategyWorkspaceSnapshot = Object.freeze({
  company: Object.freeze({
    id: ids.company,
    name: "Example",
    status: "active",
  }),
  companyBrain: Object.freeze({
    coverageState: "unavailable",
    currentSchemaVersion: null,
    currentVersionId: null,
    id: null,
  }),
  currentVersion: null,
  generationEligible: false,
  generationRoutePools: null,
  latestApproval: null,
  regenerationReason: null,
  latestGeneration: null,
  role: Object.freeze({ id: ids.role, status: "draft", title: "Engineer" }),
  roleBrain: Object.freeze({
    currentSchemaVersion: null,
    currentVersionId: null,
    id: ids.roleBrain,
    latestApprovedVersionId: null,
  }),
  state: "unavailable",
  strategy: Object.freeze({ id: ids.strategy, lockVersion: 0 }),
  unavailableReason: "role_brain_not_approved",
});

const input = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  roleId: ids.role,
});

describe("Strategy workspace", () => {
  it("returns an authorized unavailable projection without treating it as 404", async () => {
    const store: StrategyReadStore = {
      loadWorkspace: vi
        .fn()
        .mockResolvedValue({ outcome: "unavailable", workspace: snapshot }),
    };
    await expect(loadStrategyWorkspace(store, input)).resolves.toEqual({
      ok: true,
      workspace: snapshot,
    });
  });

  it.each([
    ["actor_forbidden", "strategy_workspace_forbidden", "forbidden"],
    ["not_found", "strategy_workspace_not_found", "not_found"],
  ] as const)("maps %s without a workspace", async (outcome, code, kind) => {
    const store: StrategyReadStore = {
      loadWorkspace: vi.fn().mockResolvedValue({ outcome }),
    };
    await expect(loadStrategyWorkspace(store, input)).resolves.toEqual({
      error: { code, kind },
      ok: false,
    });
  });

  it("rejects malformed identity before loading", async () => {
    const store: StrategyReadStore = { loadWorkspace: vi.fn() };
    await loadStrategyWorkspace(store, { ...input, roleId: "invalid" });
    expect(store.loadWorkspace).not.toHaveBeenCalled();
  });
});
