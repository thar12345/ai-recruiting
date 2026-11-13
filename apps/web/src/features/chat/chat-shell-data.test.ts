// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  listAgentConversations: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  agentConversationLimits: { listPageMaximum: 50 },
  listAgentConversations: mocks.listAgentConversations,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadChatShellData } from "./chat-shell-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const item = {
  archivedAt: null,
  companyId: null,
  createdAt: new Date(),
  hasRunningTurn: true,
  id: "00000000-0000-4000-8000-000000000201",
  lastActivityAt: new Date(),
  lockVersion: "3",
  roleId: null,
  title: "Acme search",
  titleSource: "member",
  unread: true,
  visibility: "private",
};

describe("loadChatShellData", () => {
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
    mocks.listAgentConversations.mockResolvedValue({
      hasMore: true,
      items: [item],
      nextCursor: {
        id: item.id,
        lastActivityAt: "2026-11-13T10:00:00.5+00:00",
      },
      outcome: "loaded",
    });
  });

  it("lists the newest recent chats and keeps only what the sidebar draws", async () => {
    await expect(loadChatShellData()).resolves.toEqual({
      hasMore: true,
      nextCursor: {
        id: item.id,
        lastActivityAt: "2026-11-13T10:00:00.5+00:00",
      },
      recent: [
        {
          hasRunningTurn: true,
          id: item.id,
          title: "Acme search",
          unread: true,
        },
      ],
      status: "ready",
    });
    expect(mocks.listAgentConversations).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        before: null,
        limit: 50,
        query: null,
        view: "recent",
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends a forbidden actor to the not-authorized page", async () => {
    mocks.listAgentConversations.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(loadChatShellData()).rejects.toThrow(
      "redirect:/not-authorized",
    );
  });

  it.each([
    [
      "a refused request",
      () =>
        mocks.listAgentConversations.mockResolvedValue({
          outcome: "invalid_request",
        }),
    ],
    [
      "a failed read",
      () => mocks.listAgentConversations.mockRejectedValue(new Error("down")),
    ],
    [
      "a failed connection",
      () =>
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("down");
        }),
    ],
  ])(
    "reports unavailable for %s and closes the database",
    async (_name, arrange) => {
      arrange();
      await expect(loadChatShellData()).resolves.toEqual({
        status: "unavailable",
      });
    },
  );
});
