// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  updateRoleHiringManager: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  updateRoleHiringManager: mocks.updateRoleHiringManager,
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

import { updateRoleHiringManagerAction } from "./role-hiring-manager-actions";

const roleId = "33333333-3333-4333-8333-333333333333";
function form(
  values: Partial<
    Record<
      | "expectedHiringManagerEmail"
      | "expectedHiringManagerName"
      | "hiringManagerEmail"
      | "hiringManagerName",
      string
    >
  > = {},
) {
  const value = new FormData();
  value.set("roleId", roleId);
  value.set(
    "expectedHiringManagerName",
    values.expectedHiringManagerName ?? "",
  );
  value.set(
    "expectedHiringManagerEmail",
    values.expectedHiringManagerEmail ?? "",
  );
  value.set("hiringManagerName", values.hiringManagerName ?? " Sam  Lee ");
  value.set(
    "hiringManagerEmail",
    values.hiringManagerEmail ?? "Sam.Lee@Acme.Example",
  );
  return value;
}

describe("Role hiring manager action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireActiveMember.mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      authUserId: "22222222-2222-4222-8222-222222222222",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.updateRoleHiringManager.mockResolvedValue({ outcome: "updated" });
  });

  it("writes the normalized pair against the stored one and revalidates the Role and Company pages", async () => {
    await expect(updateRoleHiringManagerAction(form())).resolves.toEqual({
      status: "updated",
    });
    expect(mocks.updateRoleHiringManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorMemberId: "11111111-1111-4111-8111-111111111111",
        actorAuthUserId: "22222222-2222-4222-8222-222222222222",
        roleId,
        expectedHiringManagerName: null,
        expectedHiringManagerEmail: null,
        hiringManagerName: "Sam Lee",
        hiringManagerEmail: "sam.lee@acme.example",
      }),
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${roleId}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/companies/[companyId]",
      "page",
    );
  });

  it("clears the pair when both fields are blank", async () => {
    await updateRoleHiringManagerAction(
      form({
        expectedHiringManagerName: "Sam Lee",
        expectedHiringManagerEmail: "sam@acme.example",
        hiringManagerName: " ",
        hiringManagerEmail: "",
      }),
    );
    expect(mocks.updateRoleHiringManager).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        expectedHiringManagerName: "Sam Lee",
        expectedHiringManagerEmail: "sam@acme.example",
        hiringManagerName: null,
        hiringManagerEmail: null,
      }),
    );
  });

  it.each([
    [{ hiringManagerName: "x".repeat(201) }, "invalid_name"],
    [{ hiringManagerEmail: "sam@@acme.example" }, "invalid_email"],
  ] as const)(
    "names the refused field before opening the database",
    async (values, status) => {
      await expect(
        updateRoleHiringManagerAction(form(values)),
      ).resolves.toEqual({ status });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("refuses an unexpected or repeated form field", async () => {
    const extra = form();
    extra.set("hiringManagerPhone", "555");
    await expect(updateRoleHiringManagerAction(extra)).resolves.toEqual({
      status: "invalid",
    });
    const repeated = form();
    repeated.append("hiringManagerName", "Riley");
    await expect(updateRoleHiringManagerAction(repeated)).resolves.toEqual({
      status: "invalid",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["conflict", "not_found"] as const)(
    "returns %s without revalidating",
    async (outcome) => {
      mocks.updateRoleHiringManager.mockResolvedValue({ outcome });
      await expect(updateRoleHiringManagerAction(form())).resolves.toEqual({
        status: outcome,
      });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("maps a database refusal of the request to invalid", async () => {
    mocks.updateRoleHiringManager.mockResolvedValue({
      outcome: "invalid_request",
    });
    await expect(updateRoleHiringManagerAction(form())).resolves.toEqual({
      status: "invalid",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("sends a Member the database no longer admits to the refusal page", async () => {
    mocks.updateRoleHiringManager.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await updateRoleHiringManagerAction(form());
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports an unavailable database and still closes it", async () => {
    mocks.updateRoleHiringManager.mockRejectedValue(new Error("down"));
    mocks.close.mockResolvedValue(undefined);
    await expect(updateRoleHiringManagerAction(form())).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
