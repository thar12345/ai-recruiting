// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  setAutonomousSourcing: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { setAutonomousSourcingAction } from "./autonomous-sourcing-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  enabled: "true",
  expectedLockVersion: "9007199254740993",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  roleId: "00000000-0000-4000-8000-000000000201",
};
const idle = { status: "idle" } as const;
const enabledResult = {
  enabled: true,
  lockVersion: BigInt(1),
  outcome: "enabled",
  wasReplayed: false,
};

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) {
    submitted.set(key, value);
  }
  return submitted;
}

describe("setAutonomousSourcingAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      setAutonomousSourcing: mocks.setAutonomousSourcing,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.setAutonomousSourcing.mockResolvedValue(enabledResult);
  });

  it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
    await setAutonomousSourcingAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.setAutonomousSourcing).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      enabled: true,
      expectedLockVersion: BigInt("9007199254740993"),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends false as the switched-off request", async () => {
    mocks.setAutonomousSourcing.mockResolvedValueOnce({
      enabled: false,
      lockVersion: BigInt(2),
      outcome: "disabled",
      wasReplayed: false,
    });

    await expect(
      setAutonomousSourcingAction(idle, form({ enabled: "false" })),
    ).resolves.toEqual({ enabled: false, status: "success" });
    expect(mocks.setAutonomousSourcing).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });

  it.each([
    ["enabled", true],
    ["disabled", false],
    ["unchanged", true],
    ["replayed", true],
  ])(
    "reports %s as success with the stored switch and revalidates the page",
    async (outcome, enabled) => {
      mocks.setAutonomousSourcing.mockResolvedValueOnce({
        enabled,
        lockVersion: BigInt(1),
        outcome,
        wasReplayed: outcome === "replayed",
      });

      await expect(setAutonomousSourcingAction(idle, form())).resolves.toEqual({
        enabled,
        status: "success",
      });
      expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
        "/beta/autonomous-sourcing",
      );
    },
  );

  it.each([
    { enabled: "yes" },
    { enabled: "" },
    { expectedLockVersion: "01" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "1.5" },
    { expectedLockVersion: "1000000000000000000" },
    { roleId: "invalid" },
    { idempotencyKey: "invalid" },
  ])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(
        setAutonomousSourcingAction(idle, form(overrides)),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor", "extra"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("roleId", fields.roleId);
      if (kind === "missing") submitted.delete("idempotencyKey");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "extra") submitted.set("monthlyCap", "1");

      await expect(
        setAutonomousSourcingAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.setAutonomousSourcing).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("ignores framework fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "");

    await expect(
      setAutonomousSourcingAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(setAutonomousSourcingAction(idle, form())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    mocks.setAutonomousSourcing.mockResolvedValueOnce({
      enabled: null,
      lockVersion: null,
      outcome: "actor_forbidden",
      wasReplayed: false,
    });

    await expect(setAutonomousSourcingAction(idle, form())).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["role_inactive", "role_inactive", false],
    ["role_brain_not_approved", "role_brain_not_approved", true],
    ["company_brain_missing", "company_brain_missing", true],
    ["seniority_band_missing", "seniority_band_missing", true],
    ["state_conflict", "state_conflict", true],
    ["idempotency_conflict", "state_conflict", true],
    ["role_not_found", "not_found", false],
    ["invalid_request", "invalid", false],
    ["an_outcome_nobody_mapped", "unavailable", false],
  ])("maps %s to %s", async (outcome, code, refreshesPage) => {
    mocks.setAutonomousSourcing.mockResolvedValueOnce({
      enabled: false,
      lockVersion: BigInt(0),
      outcome,
      wasReplayed: false,
    });

    await expect(setAutonomousSourcingAction(idle, form())).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshesPage ? 1 : 0);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("never reports success for a change that carries no switch state", async () => {
    mocks.setAutonomousSourcing.mockResolvedValueOnce({
      enabled: null,
      lockVersion: null,
      outcome: "enabled",
      wasReplayed: false,
    });

    await expect(setAutonomousSourcingAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
  });

  it("reports a command exception as unavailable", async () => {
    mocks.setAutonomousSourcing.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );

    await expect(setAutonomousSourcingAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      setAutonomousSourcingAction(idle, form()),
    ).resolves.toMatchObject({ status: "success" });
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing raw errors",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });

      await expect(setAutonomousSourcingAction(idle, form())).resolves.toEqual({
        code: "unavailable",
        status: "error",
      });
      expect(mocks.setAutonomousSourcing).not.toHaveBeenCalled();
    },
  );
});
