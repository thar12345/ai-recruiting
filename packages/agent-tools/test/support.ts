import { vi } from "vitest";

import type {
  AgentToolPorts,
  ToolContext,
  ToolProposalPort,
} from "../src/index.js";

const ids = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000001",
  companyA: "00000000-0000-4000-8000-0000000000a1",
  companyB: "00000000-0000-4000-8000-0000000000b1",
  memberId: "00000000-0000-4000-8000-000000000002",
  roleA: "00000000-0000-4000-8000-0000000000a2",
  roleB: "00000000-0000-4000-8000-0000000000b2",
});

export { ids };

/** Ports whose methods fail the test if a runner test reaches a real one. */
export function unusedPorts(): AgentToolPorts {
  return {
    loadActingMember: vi.fn(),
    loadAgentConversationHead: vi.fn(),
    loadAgentRoleBrief: vi.fn(),
    loadAgentSourcingPacks: vi.fn(),
    loadAgentSourcingResults: vi.fn(),
    loadCompanyIdentityById: vi.fn(),
    loadCompanyRoles: vi.fn(),
    loadRoleDashboard: vi.fn(),
    loadRoleIdentity: vi.fn(),
    loadSourcingWorkspace: vi.fn(),
    renameAgentConversation: vi.fn(),
    loadSourcingCardProfiles: vi.fn(),
    loadSourcingRunResultsPage: vi.fn(),
    searchActiveRoleCompanies: vi.fn(),
    setAgentConversationFocus: vi.fn(),
  };
}

/** A proposal port that fails the test if a tool that must not propose does. */
export function unusedProposals(): ToolProposalPort {
  return { create: vi.fn() };
}

export function testContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
    agent: {
      conversationId: "00000000-0000-4000-8000-000000000010",
      toolCallId: "00000000-0000-4000-8000-000000000011",
      turnId: "00000000-0000-4000-8000-000000000012",
    },
    correlationId: "00000000-0000-4000-8000-000000000013",
    idempotencyKey: "00000000-0000-4000-8000-000000000011",
    now: () => new Date("2026-11-13T12:00:00.000Z"),
    ports: unusedPorts(),
    proposals: unusedProposals(),
    scope: { companyId: null, roleId: null },
    ...overrides,
  };
}
