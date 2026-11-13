import { describe, expect, it, vi } from "vitest";

import {
  loadAgentRoleBrief,
  type AgentRoleBrief,
  type AgentRoleBriefOutcome,
} from "../src/agent-role-brief.ts";

const actor = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
};
const roleId = "00000000-0000-4000-8000-0000000000a2";

const brief: AgentRoleBrief = {
  companyBrain: {
    itemCount: 0,
    items: [],
    versionId: null,
    versionNumber: null,
  },
  companyId: "00000000-0000-4000-8000-0000000000a1",
  companyName: "Northwind Synthetic",
  companySlug: "northwind-synthetic",
  jobDescription: null,
  roleBrain: {
    itemCount: 1,
    items: [
      {
        ordinal: 0,
        section: "must_have",
        text: "Owns payments",
        truncated: false,
      },
    ],
    state: "approved",
    versionId: "00000000-0000-4000-8000-0000000000b1",
    versionNumber: 1,
  },
  roleId,
  roleStatus: "active",
  roleTitle: "Staff Engineer",
};

function port(outcome: AgentRoleBriefOutcome) {
  return { loadAgentRoleBrief: vi.fn(() => Promise.resolve(outcome)) };
}

describe("loadAgentRoleBrief", () => {
  it("returns the brief the door loaded", async () => {
    const reads = port({ brief, outcome: "loaded" });

    const result = await loadAgentRoleBrief(reads, { ...actor, roleId });

    expect(reads.loadAgentRoleBrief).toHaveBeenCalledWith({ ...actor, roleId });
    expect(result).toEqual({ brief, ok: true });
  });

  it.each([
    ["actor_forbidden", "role_brief_forbidden", "forbidden"],
    ["role_not_found", "role_brief_role_not_found", "not_found"],
    ["invalid_request", "role_brief_role_not_found", "not_found"],
  ] as const)("maps %s to %s", async (outcome, code, kind) => {
    const result = await loadAgentRoleBrief(port({ outcome }), {
      ...actor,
      roleId,
    });

    expect(result).toEqual({ error: { code, kind }, ok: false });
  });

  it("does not ask the door about an id that is not a UUID", async () => {
    const reads = port({ brief, outcome: "loaded" });

    const result = await loadAgentRoleBrief(reads, {
      ...actor,
      roleId: "not-a-role",
    });

    expect(reads.loadAgentRoleBrief).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      error: { code: "role_brief_role_not_found" },
      ok: false,
    });
  });
});
