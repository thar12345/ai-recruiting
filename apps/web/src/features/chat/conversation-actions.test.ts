// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  archiveAgentConversation: vi.fn(),
  assertChatPilot: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  markAgentConversationViewed: vi.fn(),
  redirect: vi.fn(),
  renameAgentConversation: vi.fn(),
  requireActiveMember: vi.fn(),
  restoreAgentConversation: vi.fn(),
  revalidatePath: vi.fn(),
  setAgentConversationFocus: vi.fn(),
  setAgentConversationVisibility: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  archiveAgentConversation: mocks.archiveAgentConversation,
  markAgentConversationViewed: mocks.markAgentConversationViewed,
  renameAgentConversation: mocks.renameAgentConversation,
  restoreAgentConversation: mocks.restoreAgentConversation,
  setAgentConversationFocus: mocks.setAgentConversationFocus,
  setAgentConversationVisibility: mocks.setAgentConversationVisibility,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  assertChatPilot: mocks.assertChatPilot,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  archiveConversationAction,
  markConversationViewedAction,
  renameConversationAction,
  restoreConversationAction,
  setConversationFocusAction,
  setConversationVisibilityAction,
} from "./conversation-actions";

const idle = { status: "idle" } as const;
const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const conversationId = "00000000-0000-4000-8000-000000000201";
const companyId = "00000000-0000-4000-8000-000000000301";
const roleId = "00000000-0000-4000-8000-000000000302";
const change = { conversationId, expectedLockVersion: "7" };

function form(fields: Record<string, string>): FormData {
  const submitted = new FormData();
  for (const [name, value] of Object.entries(fields))
    submitted.set(name, value);
  return submitted;
}

const withActor = {
  actorAuthUserId: actor.authUserId,
  actorMemberId: actor.id,
};
const anyUuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

type Case = Readonly<{
  action: (state: typeof idle, formData: FormData) => Promise<unknown>;
  command: ReturnType<typeof vi.fn>;
  fields: Record<string, string>;
  name: string;
  sent: Record<string, unknown>;
  written: readonly string[];
}>;

const cases: readonly Case[] = [
  {
    action: renameConversationAction,
    command: mocks.renameAgentConversation,
    fields: { ...change, title: "Acme search" },
    name: "rename",
    sent: { source: "member", title: "Acme search" },
    written: ["renamed", "unchanged"],
  },
  {
    action: archiveConversationAction,
    command: mocks.archiveAgentConversation,
    fields: change,
    name: "archive",
    sent: {},
    written: ["archived", "already_archived"],
  },
  {
    action: restoreConversationAction,
    command: mocks.restoreAgentConversation,
    fields: change,
    name: "restore",
    sent: {},
    written: ["restored", "not_archived"],
  },
  {
    action: setConversationFocusAction,
    command: mocks.setAgentConversationFocus,
    fields: { ...change, companyId, roleId },
    name: "focus",
    sent: { companyId, roleId, source: "member" },
    written: ["focused", "unchanged"],
  },
  {
    action: setConversationVisibilityAction,
    command: mocks.setAgentConversationVisibility,
    fields: { ...change, visibility: "link" },
    name: "visibility",
    sent: { visibility: "link" },
    written: ["updated", "unchanged"],
  },
];

describe("conversation actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.assertChatPilot.mockResolvedValue(undefined);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
  });

  describe.each(cases)("$name", (testCase) => {
    const { action, command, fields, sent, written } = testCase;

    it("sends the authenticated Member pair, the seen version and a correlation id", async () => {
      command.mockResolvedValue({ lockVersion: "8", outcome: written[0] });

      await expect(action(idle, form(fields))).resolves.toEqual({
        status: "success",
      });

      expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
        "postgresql://synthetic-only",
        { runtime: "web" },
      );
      expect(command).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        ...withActor,
        conversationId,
        correlationId: anyUuid,
        expectedLockVersion: "7",
        ...sent,
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/chat", "layout");
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it.each(written)("treats %s as done", async (outcome) => {
      command.mockResolvedValue({ lockVersion: "8", outcome });
      await expect(action(idle, form(fields))).resolves.toEqual({
        status: "success",
      });
    });

    it("checks the Member, then the input, then the pilot, before any database", async () => {
      mocks.requireActiveMember.mockRejectedValue(new Error("redirect"));
      await expect(action(idle, form(fields))).rejects.toThrow("redirect");
      expect(mocks.assertChatPilot).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();

      mocks.requireActiveMember.mockResolvedValue(actor);
      await expect(
        action(idle, form({ ...fields, conversationId: "nope" })),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.assertChatPilot).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("answers not found and writes nothing for a Member who is not enrolled", async () => {
      mocks.assertChatPilot.mockRejectedValue(
        new Error("NEXT_HTTP_ERROR_FALLBACK;404"),
      );
      await expect(action(idle, form(fields))).rejects.toThrow(
        "NEXT_HTTP_ERROR_FALLBACK;404",
      );
      expect(mocks.assertChatPilot).toHaveBeenCalledExactlyOnceWith(actor);
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
    });

    it("refuses extra, missing and repeated fields before the pilot or the database", async () => {
      const extra = form({ ...fields, extra: "x" });
      const missing = form(Object.fromEntries(Object.entries(fields).slice(1)));
      const repeated = form(fields);
      repeated.append("conversationId", conversationId);
      for (const submitted of [extra, missing, repeated]) {
        await expect(action(idle, submitted)).resolves.toEqual({
          code: "invalid",
          status: "error",
        });
      }
      expect(mocks.assertChatPilot).not.toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
    });

    it("refuses a version that is not a base-10 count", async () => {
      for (const expectedLockVersion of ["", "-1", "01", "1.5", "x"]) {
        await expect(
          action(idle, form({ ...fields, expectedLockVersion })),
        ).resolves.toEqual({ code: "invalid", status: "error" });
      }
      expect(command).not.toHaveBeenCalled();
    });

    it.each([
      ["not_found", "not_found"],
      ["invalid_request", "invalid"],
      ["surprise", "unavailable"],
    ])("maps the %s outcome to %s", async (outcome, code) => {
      command.mockResolvedValue({ outcome });
      await expect(action(idle, form(fields))).resolves.toEqual({
        code,
        status: "error",
      });
    });

    it("reports a stale version and reloads the page's data", async () => {
      command.mockResolvedValue({ lockVersion: "9", outcome: "conflict" });
      await expect(action(idle, form(fields))).resolves.toEqual({
        code: "conflict",
        status: "error",
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/chat", "layout");
    });

    it("sends a forbidden actor to the not-authorized page", async () => {
      command.mockResolvedValue({ outcome: "actor_forbidden" });
      await expect(action(idle, form(fields))).rejects.toThrow(
        "redirect:/not-authorized",
      );
    });

    it("never reports done when the door fails, and closes the database", async () => {
      command.mockRejectedValue(new Error("down"));
      await expect(action(idle, form(fields))).resolves.toEqual({
        code: "unavailable",
        status: "error",
      });
      expect(mocks.close).toHaveBeenCalledOnce();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("still answers done when the page refresh fails", async () => {
      command.mockResolvedValue({ lockVersion: "8", outcome: written[0] });
      mocks.revalidatePath.mockImplementation(() => {
        throw new Error("no store");
      });
      await expect(action(idle, form(fields))).resolves.toEqual({
        status: "success",
      });
    });
  });

  it("archive answers busy while a turn is running", async () => {
    mocks.archiveAgentConversation.mockResolvedValue({
      lockVersion: "7",
      outcome: "turn_in_progress",
    });
    await expect(
      archiveConversationAction(idle, form(change)),
    ).resolves.toEqual({ code: "busy", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("focus clears with empty ids and sends no source", async () => {
    mocks.setAgentConversationFocus.mockResolvedValue({
      lockVersion: "8",
      outcome: "focused",
    });
    await setConversationFocusAction(
      idle,
      form({ ...change, companyId: "", roleId: "" }),
    );
    expect(mocks.setAgentConversationFocus).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ companyId: null, roleId: null, source: null }),
    );
  });

  it("focus refuses a malformed Company or Role id", async () => {
    for (const fields of [
      { companyId: "nope", roleId: "" },
      { companyId: companyId, roleId: "nope" },
    ]) {
      await expect(
        setConversationFocusAction(idle, form({ ...change, ...fields })),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    expect(mocks.setAgentConversationFocus).not.toHaveBeenCalled();
  });

  it("focus maps an unknown Company or Role to not found", async () => {
    mocks.setAgentConversationFocus.mockResolvedValue({
      lockVersion: "7",
      outcome: "focus_not_found",
    });
    await expect(
      setConversationFocusAction(
        idle,
        form({ ...change, companyId, roleId: "" }),
      ),
    ).resolves.toEqual({ code: "not_found", status: "error" });
  });

  it("visibility refuses a value other than private or link", async () => {
    await expect(
      setConversationVisibilityAction(
        idle,
        form({ ...change, visibility: "public" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
  });

  it("keeps the Member's words and the title out of the call to anything but the door", async () => {
    mocks.renameAgentConversation.mockResolvedValue({
      lockVersion: "8",
      outcome: "renamed",
    });
    await renameConversationAction(
      idle,
      form({ ...change, title: "  Synthetic title  " }),
    );
    expect(mocks.renameAgentConversation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: "  Synthetic title  " }),
    );
    expect(JSON.stringify(mocks.revalidatePath.mock.calls)).not.toContain(
      "Synthetic title",
    );
  });
});

describe("markConversationViewedAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.assertChatPilot.mockResolvedValue(undefined);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
  });

  it("marks the conversation read without refreshing", async () => {
    mocks.markAgentConversationViewed.mockResolvedValue({
      lastViewedAt: new Date(),
      outcome: "viewed",
    });

    await expect(
      markConversationViewedAction(form({ conversationId })),
    ).resolves.toEqual({ status: "success" });

    expect(mocks.markAgentConversationViewed).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { ...withActor, conversationId },
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["not_found", { code: "not_found", status: "error" }],
    ["invalid_request", { code: "invalid", status: "error" }],
  ])("maps %s", async (outcome, expected) => {
    mocks.markAgentConversationViewed.mockResolvedValue({ outcome });
    await expect(
      markConversationViewedAction(form({ conversationId })),
    ).resolves.toEqual(expected);
  });

  it("refuses bad input and a Member who is not enrolled before the database", async () => {
    await expect(
      markConversationViewedAction(form({ conversationId: "nope" })),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    mocks.assertChatPilot.mockRejectedValue(new Error("404"));
    await expect(
      markConversationViewedAction(form({ conversationId })),
    ).rejects.toThrow("404");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("answers unavailable when the door fails", async () => {
    mocks.markAgentConversationViewed.mockRejectedValue(new Error("down"));
    await expect(
      markConversationViewedAction(form({ conversationId })),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
  });
});
