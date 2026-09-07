// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  createDatabase: vi.fn(),
  close: vi.fn(),
  loadReadyPool: vi.fn(),
  requireActiveMember: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://synthetic-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
import {
  publishRoleId,
  readyCandidate,
} from "@/test/publish-selection-fixture";
import { loadReadyPoolAction } from "./publish-selection-actions";
const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
};
describe("protected Ready read action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.close.mockResolvedValue(undefined);
    mocks.loadReadyPool.mockResolvedValue({
      outcome: "loaded",
      rows: [readyCandidate(1)],
    });
    mocks.redirect.mockImplementation(() => {
      throw new Error("REDIRECT");
    });
  });
  it("uses the authenticated pair, returns the minimal ordered DTO, and closes its handle", async () => {
    expect(await loadReadyPoolAction({ roleId: publishRoleId })).toMatchObject({
      outcome: "loaded",
      rows: [{ fullName: "Synthetic candidate 1" }],
    });
    expect(mocks.loadReadyPool).toHaveBeenCalledExactlyOnceWith({
      roleId: publishRoleId,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each([
    null,
    {},
    { roleId: "bad" },
    { roleId: publishRoleId, actorMemberId: actor.id },
  ])("refuses malformed input before opening a database", async (input) => {
    expect(await loadReadyPoolAction(input)).toEqual({
      outcome: "unavailable",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
  });
  it("does not swallow the active-pair redirect", async () => {
    mocks.loadReadyPool.mockResolvedValue({ outcome: "actor_forbidden" });
    await expect(
      loadReadyPoolAction({ roleId: publishRoleId }),
    ).rejects.toThrow("REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each(["role_not_found", "unavailable"])(
    "fails closed for %s",
    async (outcome) => {
      mocks.loadReadyPool.mockResolvedValue({ outcome });
      expect(await loadReadyPoolAction({ roleId: publishRoleId })).toEqual({
        outcome: "unavailable",
      });
    },
  );
  it("fails closed on a read exception and still closes", async () => {
    mocks.loadReadyPool.mockRejectedValue(new Error("synthetic"));
    expect(await loadReadyPoolAction({ roleId: publishRoleId })).toEqual({
      outcome: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
