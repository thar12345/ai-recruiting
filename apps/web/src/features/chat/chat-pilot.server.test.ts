// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadChatPilotEnrollment: vi.fn(),
  loadWebServerConfig: vi.fn(),
  notFound: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@provena/application", () => ({
  loadChatPilotEnrollment: mocks.loadChatPilotEnrollment,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  assertChatPilot,
  readChatPilot,
  requireChatPilot,
} from "./chat-pilot.server";

const member = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};

describe("chat pilot gate", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(member);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadChatPilotEnrollment.mockResolvedValue({
      enrolled: true,
      outcome: "loaded",
    });
    mocks.notFound.mockImplementation(() => {
      throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    });
  });

  it("reads the Member's own enrollment on the web runtime and closes", async () => {
    await expect(readChatPilot(member)).resolves.toBe("enrolled");
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.loadChatPilotEnrollment).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { actorAuthUserId: member.authUserId, actorMemberId: member.id },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads not enrolled", async () => {
    mocks.loadChatPilotEnrollment.mockResolvedValue({
      enrolled: false,
      outcome: "loaded",
    });
    await expect(readChatPilot(member)).resolves.toBe("not_enrolled");
  });

  it.each([
    [
      "a forbidden actor",
      () =>
        mocks.loadChatPilotEnrollment.mockResolvedValue({
          outcome: "actor_forbidden",
        }),
    ],
    [
      "an invalid actor",
      () =>
        mocks.loadChatPilotEnrollment.mockResolvedValue({
          outcome: "invalid_request",
        }),
    ],
    [
      "a failed read",
      () => mocks.loadChatPilotEnrollment.mockRejectedValue(new Error("down")),
    ],
    [
      "a failed connection",
      () =>
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("down");
        }),
    ],
    [
      "a missing configuration",
      () =>
        mocks.loadWebServerConfig.mockImplementation(() => {
          throw new Error("missing");
        }),
    ],
  ])("reports unavailable for %s", async (_name, arrange) => {
    arrange();
    await expect(readChatPilot(member)).resolves.toBe("unavailable");
  });

  it("closes the database when the read fails", async () => {
    mocks.loadChatPilotEnrollment.mockRejectedValue(new Error("down"));
    await readChatPilot(member);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns the Member when enrolled", async () => {
    await expect(requireChatPilot()).resolves.toBe(member);
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it("answers not found for a Member who is not enrolled", async () => {
    mocks.loadChatPilotEnrollment.mockResolvedValue({
      enrolled: false,
      outcome: "loaded",
    });
    await expect(requireChatPilot()).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;404",
    );
    expect(mocks.notFound).toHaveBeenCalledOnce();
  });

  it("raises when the pilot state cannot be read, instead of showing or hiding chat", async () => {
    mocks.loadChatPilotEnrollment.mockRejectedValue(new Error("down"));
    await expect(requireChatPilot()).rejects.toThrow("Chat is unavailable.");
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it("checks the Member first", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect"));
    await expect(requireChatPilot()).rejects.toThrow("redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("asserts the pilot for a Member an action already holds", async () => {
    await expect(assertChatPilot(member)).resolves.toBeUndefined();
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();

    mocks.loadChatPilotEnrollment.mockResolvedValue({
      enrolled: false,
      outcome: "loaded",
    });
    await expect(assertChatPilot(member)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;404",
    );

    mocks.loadChatPilotEnrollment.mockRejectedValue(new Error("down"));
    await expect(assertChatPilot(member)).rejects.toThrow(
      "Chat is unavailable.",
    );
  });
});
