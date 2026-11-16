// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  findAgentConversationForRole: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  findAgentConversationForRole: mocks.findAgentConversationForRole,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadRoleChatConversation } from "./role-chat-conversation-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const conversationId = "00000000-0000-4000-8000-000000000301";

describe("loadRoleChatConversation", () => {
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
  });

  it("asks for the Member's own chat about the Role through the web runtime", async () => {
    mocks.findAgentConversationForRole.mockResolvedValue({
      conversationId,
      outcome: "loaded",
    });
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      conversationId,
      status: "ready",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith("postgresql://x", {
      runtime: "web",
    });
    expect(mocks.findAgentConversationForRole).toHaveBeenCalledWith(
      { close: mocks.close },
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id, roleId },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers ready with no chat when the Member has none about the Role", async () => {
    mocks.findAgentConversationForRole.mockResolvedValue({
      conversationId: null,
      outcome: "loaded",
    });
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      conversationId: null,
      status: "ready",
    });
  });

  it("answers not found for a Role the door does not know", async () => {
    mocks.findAgentConversationForRole.mockResolvedValue({
      outcome: "role_not_found",
    });
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("sends a forbidden Member to the not-authorized page", async () => {
    mocks.findAgentConversationForRole.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(loadRoleChatConversation(roleId)).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers unavailable for an invalid request, a thrown read and a failed open", async () => {
    mocks.findAgentConversationForRole.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      status: "unavailable",
    });

    mocks.findAgentConversationForRole.mockRejectedValueOnce(
      new Error("owner-secret"),
    );
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledTimes(2);

    mocks.createDatabase.mockImplementationOnce(() => {
      throw new Error("no database");
    });
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("never lets a failed close hide the answer", async () => {
    mocks.findAgentConversationForRole.mockResolvedValue({
      conversationId,
      outcome: "loaded",
    });
    mocks.close.mockRejectedValue(new Error("close failed"));
    await expect(loadRoleChatConversation(roleId)).resolves.toEqual({
      conversationId,
      status: "ready",
    });
  });
});
