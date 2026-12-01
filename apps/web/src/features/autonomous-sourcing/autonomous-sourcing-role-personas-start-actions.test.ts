// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  startAutonomousSourcingRolePersonas: vi.fn(),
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

import { startAutonomousSourcingRolePersonasAction } from "./autonomous-sourcing-role-personas-start-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  expectedLockVersion: "9007199254740993",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  roleId: "00000000-0000-4000-8000-000000000201",
};
const startId = "00000000-0000-4000-8000-000000000301";
const idle = { status: "idle" } as const;
const startedResult = {
  lockVersion: BigInt(1),
  outcome: "started",
  startId,
  wasReplayed: false,
};
const config = (enabled: boolean) => ({
  autonomousSourcingRolePersonasEnabled: enabled,
  databaseUrl: "postgresql://synthetic-only",
});

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) {
    submitted.set(key, value);
  }
  return submitted;
}

describe("startAutonomousSourcingRolePersonasAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue(config(true));
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      startAutonomousSourcingRolePersonas:
        mocks.startAutonomousSourcingRolePersonas,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.startAutonomousSourcingRolePersonas.mockResolvedValue(startedResult);
  });

  it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
    await expect(
      startAutonomousSourcingRolePersonasAction(idle, form()),
    ).resolves.toEqual({ status: "success" });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(
      mocks.startAutonomousSourcingRolePersonas,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      expectedLockVersion: BigInt("9007199254740993"),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      "/beta/autonomous-sourcing",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([false, "unreadable"] as const)(
    "refuses with feature_disabled and never calls the door while the gate is %s",
    async (gate) => {
      if (gate === false) {
        mocks.loadWebServerConfig.mockReturnValue(config(false));
      } else {
        mocks.loadWebServerConfig
          .mockReturnValueOnce(config(true))
          .mockImplementationOnce(() => {
            throw new Error("synthetic private configuration");
          });
      }

      await expect(
        startAutonomousSourcingRolePersonasAction(idle, form()),
      ).resolves.toEqual({ code: "feature_disabled", status: "error" });
      expect(mocks.startAutonomousSourcingRolePersonas).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["started", startId],
    ["replayed", startId],
    ["unchanged", null],
  ])(
    "reports %s as success and revalidates the page",
    async (outcome, answeredStartId) => {
      mocks.startAutonomousSourcingRolePersonas.mockResolvedValueOnce({
        lockVersion: BigInt(1),
        outcome,
        startId: answeredStartId,
        wasReplayed: outcome === "replayed",
      });

      await expect(
        startAutonomousSourcingRolePersonasAction(idle, form()),
      ).resolves.toEqual({ status: "success" });
      expect(mocks.revalidatePath).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["started", null],
    ["replayed", null],
    ["unchanged", startId],
  ])(
    "never reports success for %s with a start that does not fit it",
    async (outcome, answeredStartId) => {
      mocks.startAutonomousSourcingRolePersonas.mockResolvedValueOnce({
        lockVersion: BigInt(1),
        outcome,
        startId: answeredStartId,
        wasReplayed: outcome === "replayed",
      });

      await expect(
        startAutonomousSourcingRolePersonasAction(idle, form()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it.each([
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
        startAutonomousSourcingRolePersonasAction(idle, form(overrides)),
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
      if (kind === "extra") submitted.set("personaMode", "per_company");

      await expect(
        startAutonomousSourcingRolePersonasAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.startAutonomousSourcingRolePersonas).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("ignores framework fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "");

    await expect(
      startAutonomousSourcingRolePersonasAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(
      startAutonomousSourcingRolePersonasAction(idle, form()),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    mocks.startAutonomousSourcingRolePersonas.mockResolvedValueOnce({
      lockVersion: null,
      outcome: "actor_forbidden",
      startId: null,
      wasReplayed: false,
    });

    await expect(
      startAutonomousSourcingRolePersonasAction(idle, form()),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["state_conflict", "state_conflict", true],
    ["idempotency_conflict", "state_conflict", true],
    ["not_role_personas", "not_role_personas", false],
    ["role_inactive", "role_inactive", false],
    ["role_brain_not_approved", "role_brain_not_approved", false],
    ["company_brain_missing", "company_brain_missing", false],
    ["seniority_band_missing", "seniority_band_missing", false],
    ["monthly_cap_reached", "monthly_cap_reached", false],
    ["role_not_found", "not_found", false],
    ["invalid_request", "invalid", false],
    ["an_outcome_nobody_mapped", "unavailable", false],
  ])("maps %s to %s", async (outcome, code, refreshesPage) => {
    mocks.startAutonomousSourcingRolePersonas.mockResolvedValueOnce({
      lockVersion: BigInt(0),
      outcome,
      startId: null,
      wasReplayed: false,
    });

    await expect(
      startAutonomousSourcingRolePersonasAction(idle, form()),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshesPage ? 1 : 0);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a command exception as unavailable", async () => {
    mocks.startAutonomousSourcingRolePersonas.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );

    await expect(
      startAutonomousSourcingRolePersonasAction(idle, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      startAutonomousSourcingRolePersonasAction(idle, form()),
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

      await expect(
        startAutonomousSourcingRolePersonasAction(idle, form()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
      expect(mocks.startAutonomousSourcingRolePersonas).not.toHaveBeenCalled();
    },
  );
});
