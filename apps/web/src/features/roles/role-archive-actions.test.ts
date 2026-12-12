// @vitest-environment node

import { LinkedInControlInventoryIncompleteError } from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  archiveRole: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (original) => ({
  ...(await original<typeof import("@provena/application")>()),
  archiveRole: mocks.archiveRole,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { archiveRoleAction } from "./role-archive-actions";

const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const idle = { status: "idle" } as const;

function form(value: string = roleId) {
  const submitted = new FormData();
  submitted.set("roleId", value);
  return submitted;
}

describe("archiveRoleAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      archiveRole: mocks.archiveRole,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    });
    mocks.archiveRole.mockResolvedValue({
      outcome: "archived",
      releasedInboxCount: 2,
    });
  });

  it("sends the Role with the authenticated Member pair and a correlation id", async () => {
    await archiveRoleAction(idle, form());
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.archiveRole).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        roleId,
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["archived", "already_archived"])(
    "reports %s as success and revalidates the Role and the list",
    async (outcome) => {
      mocks.archiveRole.mockResolvedValueOnce({
        outcome,
        ...(outcome === "archived" ? { releasedInboxCount: 0 } : {}),
      });
      await expect(archiveRoleAction(idle, form())).resolves.toEqual({
        status: "success",
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith(
        `/roles/${roleId}`,
        "layout",
      );
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/roles");
    },
  );

  it.each(["not-a-uuid", "", " "])(
    "rejects the invalid Role id %j without opening a database",
    async (value) => {
      await expect(archiveRoleAction(idle, form(value))).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "extra", "actor"])(
    "rejects a %s field attack without opening a database",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("roleId", roleId);
      if (kind === "missing") submitted.delete("roleId");
      if (kind === "extra") submitted.set("companyId", roleId);
      if (kind === "actor") {
        submitted.delete("roleId");
        submitted.set("actorMemberId", actor.id);
      }
      await expect(archiveRoleAction(idle, submitted)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.archiveRole).not.toHaveBeenCalled();
    },
  );

  it("ignores the framework action fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_synthetic", "");
    await expect(archiveRoleAction(idle, submitted)).resolves.toEqual({
      status: "success",
    });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(archiveRoleAction(idle, form())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the door refuses to the not-authorized page", async () => {
    mocks.archiveRole.mockResolvedValueOnce({ outcome: "actor_forbidden" });
    await expect(archiveRoleAction(idle, form())).rejects.toThrow(
      "NEXT_REDIRECT:/not-authorized",
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["outreach_in_flight", "outreach_in_flight"],
    ["intro_send_in_flight", "intro_send_in_flight"],
    ["not_found", "not_found"],
    ["invalid_request", "invalid"],
    ["an_outcome_nobody_mapped", "unavailable"],
  ])("maps %s to the %s error without revalidating", async (outcome, code) => {
    mocks.archiveRole.mockResolvedValueOnce({ outcome });
    await expect(archiveRoleAction(idle, form())).resolves.toEqual({
      status: "error",
      code,
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown command as unavailable and still closes the database", async () => {
    mocks.archiveRole.mockRejectedValueOnce(new Error("synthetic lost reply"));
    await expect(archiveRoleAction(idle, form())).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing a raw error",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(archiveRoleAction(idle, form())).resolves.toEqual({
        status: "error",
        code: "unavailable",
      });
      expect(mocks.archiveRole).not.toHaveBeenCalled();
    },
  );

  it("keeps the stored archive when revalidation throws or the close fails", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(archiveRoleAction(idle, form())).resolves.toEqual({
      status: "success",
    });
  });
  it("reports incomplete LinkedIn stop scope without claiming archive success", async () => {
    mocks.archiveRole.mockRejectedValue(
      new LinkedInControlInventoryIncompleteError(),
    );
    expect(await archiveRoleAction(idle, form())).toEqual({
      status: "error",
      code: "linkedin_control_incomplete",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
