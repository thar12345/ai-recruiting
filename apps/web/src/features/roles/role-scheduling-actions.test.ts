// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  updateRoleSchedulingUrl: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  updateRoleSchedulingUrl: mocks.updateRoleSchedulingUrl,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { updateRoleSchedulingUrlAction } from "./role-scheduling-actions";

const roleId = "33333333-3333-4333-8333-333333333333";
function form(url = "https://cal.com/ari/interview", expected = "") {
  const value = new FormData();
  value.set("roleId", roleId);
  value.set("expectedSchedulingUrl", expected);
  value.set("schedulingUrl", url);
  return value;
}

describe("Role scheduling link action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireActiveMember.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      authUserId: "22222222-2222-4222-8222-222222222222",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.updateRoleSchedulingUrl.mockResolvedValue({ outcome: "updated" });
  });

  it("writes an approved link and revalidates the Role and Triage", async () => {
    await expect(updateRoleSchedulingUrlAction(form())).resolves.toEqual({
      status: "updated",
    });
    expect(mocks.updateRoleSchedulingUrl).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        roleId,
        expectedSchedulingUrl: null,
        schedulingUrl: "https://cal.com/ari/interview",
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${roleId}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
  });

  it("refuses a lookalike host before opening the database", async () => {
    await expect(
      updateRoleSchedulingUrlAction(
        form("https://cal.com.evil.example/interview"),
      ),
    ).resolves.toEqual({ status: "invalid" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("returns a stale edit conflict without revalidating", async () => {
    mocks.updateRoleSchedulingUrl.mockResolvedValue({ outcome: "conflict" });
    await expect(
      updateRoleSchedulingUrlAction(
        form("https://cal.com/ari/other", "https://cal.com/ari/old"),
      ),
    ).resolves.toEqual({ status: "conflict" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
