// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  requireMember: vi.fn(),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));

import Home from "./page";

describe("landing", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireMember.mockResolvedValue({});
  });

  it("sends a Member to the chat", async () => {
    await Home();
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/chat");
  });

  it("checks the Member before redirecting", async () => {
    mocks.requireMember.mockRejectedValue(new Error("redirect"));
    await expect(Home()).rejects.toThrow("redirect");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
