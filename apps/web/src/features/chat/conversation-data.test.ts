// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAgentConversation: vi.fn(),
  loadCompanyIdentityById: vi.fn(),
  loadRoleIdentity: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  agentConversationLimits: { loadPageMaximum: 200 },
  loadAgentConversation: mocks.loadAgentConversation,
  loadCompanyIdentityById: mocks.loadCompanyIdentityById,
  loadRoleIdentity: mocks.loadRoleIdentity,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadConversationData } from "./conversation-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const conversationId = "00000000-0000-4000-8000-000000000201";
const companyId = "00000000-0000-4000-8000-000000000301";
const roleId = "00000000-0000-4000-8000-000000000302";
const page = (focused: boolean) => ({
  conversation: {
    companyId: focused ? companyId : null,
    id: conversationId,
    roleId: focused ? roleId : null,
  },
  hasMore: false,
  items: [],
  turns: [],
});

describe("loadConversationData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://x",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    mocks.loadAgentConversation.mockResolvedValue({
      outcome: "loaded",
      page: page(true),
    });
    mocks.loadCompanyIdentityById.mockResolvedValue({
      identity: { name: "Northwind Synthetic" },
      ok: true,
    });
    mocks.loadRoleIdentity.mockResolvedValue({
      identity: { title: "Staff Engineer" },
      ok: true,
    });
  });

  it("loads the newest 200 items and names the focus", async () => {
    await expect(loadConversationData(conversationId)).resolves.toEqual({
      focusNames: { company: "Northwind Synthetic", role: "Staff Engineer" },
      page: page(true),
      status: "ready",
    });
    expect(mocks.loadAgentConversation).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        beforeOrdinal: null,
        conversationId,
        limit: 200,
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads no names for a chat with no focus", async () => {
    mocks.loadAgentConversation.mockResolvedValue({
      outcome: "loaded",
      page: page(false),
    });
    await expect(loadConversationData(conversationId)).resolves.toMatchObject({
      focusNames: { company: null, role: null },
    });
    expect(mocks.loadCompanyIdentityById).not.toHaveBeenCalled();
    expect(mocks.loadRoleIdentity).not.toHaveBeenCalled();
  });

  it("still opens the chat when a name cannot be read", async () => {
    mocks.loadCompanyIdentityById.mockResolvedValue({ ok: false });
    mocks.loadRoleIdentity.mockRejectedValue(new Error("down"));
    await expect(loadConversationData(conversationId)).resolves.toEqual({
      focusNames: { company: null, role: null },
      page: page(true),
      status: "ready",
    });
  });

  it.each(["not_found", "invalid_request"])(
    "answers not found for %s",
    async (outcome) => {
      mocks.loadAgentConversation.mockResolvedValue({ outcome });
      await expect(loadConversationData(conversationId)).resolves.toEqual({
        status: "not_found",
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("sends a forbidden actor to the not-authorized page", async () => {
    mocks.loadAgentConversation.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(loadConversationData(conversationId)).rejects.toThrow(
      "redirect:/not-authorized",
    );
  });

  it("reports unavailable when the read fails, and closes the database", async () => {
    mocks.loadAgentConversation.mockRejectedValue(new Error("down"));
    await expect(loadConversationData(conversationId)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
