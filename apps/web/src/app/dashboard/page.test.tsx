// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readCurrentMemberChatPilot: vi.fn(),
  redirect: vi.fn(),
  requireMember: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  readCurrentMemberChatPilot: mocks.readCurrentMemberChatPilot,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));

import Dashboard from "./page";

describe("dashboard entry", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireMember.mockResolvedValue({});
  });

  it.each([
    ["enrolled", "/chat"],
    ["not_enrolled", "/roles"],
    ["unavailable", "/roles"],
  ])("sends a Member who reads %s to %s", async (pilot, destination) => {
    mocks.readCurrentMemberChatPilot.mockResolvedValue(pilot);
    await Dashboard();
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(destination);
  });

  it("checks the Member before reading the pilot", async () => {
    mocks.requireMember.mockRejectedValue(new Error("redirect"));
    await expect(Dashboard()).rejects.toThrow("redirect");
    expect(mocks.readCurrentMemberChatPilot).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
