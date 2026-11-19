// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requestAutonomousSourcingCycle: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleCommittedOutboxWake: vi.fn(),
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
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleCommittedOutboxWake,
}));

import { startAutonomousSourcingCycleAction } from "./autonomous-sourcing-cycle-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  roleId: "00000000-0000-4000-8000-000000000201",
};
const idle = { status: "idle" } as const;
const requested = {
  cycleId: "00000000-0000-4000-8000-000000000301",
  cycleNumber: 1,
  outboxEventId: "00000000-0000-4000-8000-000000000302",
  outcome: "requested",
  wasReplayed: false,
};
const refused = (outcome: string) => ({
  cycleId: null,
  cycleNumber: null,
  outboxEventId: null,
  outcome,
  wasReplayed: false,
});
const rolePage = `/beta/autonomous-sourcing/${fields.roleId}`;

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) {
    submitted.set(key, value);
  }
  return submitted;
}

describe("startAutonomousSourcingCycleAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      requestAutonomousSourcingCycle: mocks.requestAutonomousSourcingCycle,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.requestAutonomousSourcingCycle.mockResolvedValue(requested);
  });

  it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
    await startAutonomousSourcingCycleAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(
      mocks.requestAutonomousSourcingCycle,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      idempotencyKey: fields.idempotencyKey,
      roleId: fields.roleId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("wakes the dispatcher after the commit with the same correlation id and the outbox event", async () => {
    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).resolves.toEqual({ status: "success" });

    const command = mocks.requestAutonomousSourcingCycle.mock.calls[0]?.[0] as {
      correlationId: string;
    };
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledExactlyOnceWith({
      correlationId: command.correlationId,
      outboxEventId: requested.outboxEventId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(rolePage, "layout");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/beta/autonomous-sourcing",
    );
  });

  it("reports a replay as success without waking the dispatcher again", async () => {
    mocks.requestAutonomousSourcingCycle.mockResolvedValueOnce({
      ...requested,
      outcome: "replayed",
      wasReplayed: true,
    });

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).resolves.toEqual({ status: "success" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("never reports success for a request that carries no cycle", async () => {
    mocks.requestAutonomousSourcingCycle.mockResolvedValueOnce({
      ...requested,
      cycleId: null,
    });

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    { roleId: "invalid" },
    { roleId: "" },
    { idempotencyKey: "invalid" },
    { idempotencyKey: "" },
  ])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(
        startAutonomousSourcingCycleAction(idle, form(overrides)),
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
        startAutonomousSourcingCycleAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.requestAutonomousSourcingCycle).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("ignores framework fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "");

    await expect(
      startAutonomousSourcingCycleAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer knows, after closing the handle", async () => {
    mocks.requestAutonomousSourcingCycle.mockResolvedValueOnce(
      refused("actor_forbidden"),
    );

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    ["not_enabled", "not_enabled", true],
    ["paused", "paused", true],
    ["role_inactive", "role_inactive", true],
    ["role_brain_not_approved", "role_brain_not_approved", true],
    ["company_brain_missing", "company_brain_missing", true],
    ["cycle_active", "cycle_active", true],
    ["sourcing_search_active", "sourcing_search_active", true],
    ["monthly_cap_reached", "monthly_cap_reached", true],
    ["no_target_companies", "no_target_companies", true],
    ["idempotency_conflict", "state_conflict", true],
    ["role_not_found", "not_found", false],
    ["invalid_request", "invalid", false],
    ["an_outcome_nobody_mapped", "unavailable", false],
  ])("maps %s to %s", async (outcome, code, refreshesPage) => {
    mocks.requestAutonomousSourcingCycle.mockResolvedValueOnce(
      refused(outcome),
    );

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshesPage ? 2 : 0);
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a command exception as unavailable and wakes nothing", async () => {
    mocks.requestAutonomousSourcingCycle.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      startAutonomousSourcingCycleAction(idle, form()),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(2);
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
        startAutonomousSourcingCycleAction(idle, form()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
      expect(mocks.requestAutonomousSourcingCycle).not.toHaveBeenCalled();
    },
  );
});
