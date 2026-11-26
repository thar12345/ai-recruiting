// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  setAutonomousSourcingMonthlyCap: vi.fn(),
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

import { setAutonomousSourcingMonthlyCapAction } from "./autonomous-sourcing-cap-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  expectedLockVersion: "3",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  monthlyCapUsd: "50",
  roleId: "00000000-0000-4000-8000-000000000201",
};
const idle = { status: "idle" } as const;
const rolePage = `/beta/autonomous-sourcing/${fields.roleId}`;
const answer = (overrides: Record<string, unknown> = {}) => ({
  effectiveCapMicroUsd: 50_000_000,
  lockVersion: 4,
  monthlyCapMicroUsd: 50_000_000,
  outcome: "saved",
  pauseDeferred: false,
  pauseReason: null,
  wasReplayed: false,
  ...overrides,
});
const refused = (outcome: string) =>
  answer({
    effectiveCapMicroUsd: null,
    lockVersion: null,
    monthlyCapMicroUsd: null,
    outcome,
  });

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides })) {
    submitted.set(key, value);
  }
  return submitted;
}

describe("setAutonomousSourcingMonthlyCapAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      setAutonomousSourcingMonthlyCap: mocks.setAutonomousSourcingMonthlyCap,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.setAutonomousSourcingMonthlyCap.mockResolvedValue(answer());
  });

  it("sends the cap in micro-dollars with the authenticated Member pair and a correlation id", async () => {
    await setAutonomousSourcingMonthlyCapAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(
      mocks.setAutonomousSourcingMonthlyCap,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      expectedLockVersion: 3,
      idempotencyKey: fields.idempotencyKey,
      monthlyCapMicroUsd: 50_000_000,
      roleId: fields.roleId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends the policy's cap as null when the form says default", async () => {
    await setAutonomousSourcingMonthlyCapAction(
      idle,
      form({ monthlyCapUsd: "default" }),
    );
    expect(mocks.setAutonomousSourcingMonthlyCap).toHaveBeenCalledWith(
      expect.objectContaining({ monthlyCapMicroUsd: null }),
    );
  });

  it("reports a saved cap and refreshes the Role's pages and the list", async () => {
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form()),
    ).resolves.toEqual({ deferred: false, result: "saved", status: "success" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(rolePage, "layout");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/beta/autonomous-sourcing",
    );
  });

  it.each([
    ["paused", "paused", false, "monthly_cap_reached"],
    ["unpaused", "unpaused", false, null],
    ["unchanged", "unchanged", false, null],
    ["saved", "saved", true, null],
    ["replayed", "saved", false, null],
  ] as const)(
    "reads a %s answer as %s with deferred %s",
    async (outcome, result, deferred, pauseReason) => {
      mocks.setAutonomousSourcingMonthlyCap.mockResolvedValueOnce(
        answer({
          outcome,
          pauseDeferred: deferred,
          pauseReason,
          wasReplayed: outcome === "replayed",
        }),
      );
      await expect(
        setAutonomousSourcingMonthlyCapAction(idle, form()),
      ).resolves.toEqual({ deferred, result, status: "success" });
      expect(mocks.revalidatePath).toHaveBeenCalledWith(rolePage, "layout");
    },
  );

  it.each([
    ["state_conflict", "state_conflict", true],
    ["idempotency_conflict", "state_conflict", true],
    ["not_switched_on", "not_switched_on", true],
    ["invalid_request", "invalid", false],
    ["role_not_found", "not_found", false],
  ] as const)(
    "maps the %s refusal to %s and refreshes the page only when the Role has a state to show",
    async (outcome, code, refreshes) => {
      mocks.setAutonomousSourcingMonthlyCap.mockResolvedValueOnce(
        refused(outcome),
      );
      await expect(
        setAutonomousSourcingMonthlyCapAction(idle, form()),
      ).resolves.toEqual({ code, status: "error" });
      expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 2 : 0);
    },
  );

  it("redirects a Member the database refuses", async () => {
    mocks.setAutonomousSourcingMonthlyCap.mockResolvedValueOnce(
      refused("actor_forbidden"),
    );
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form()),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("never reports success for an answer it does not know", async () => {
    mocks.setAutonomousSourcingMonthlyCap.mockResolvedValueOnce(
      refused("something_new"),
    );
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects every posted field it does not expect, and a field posted twice, before any database use", async () => {
    for (const extra of [
      "actorMemberId",
      "actorAuthUserId",
      "correlationId",
      "companyId",
    ]) {
      const submitted = form();
      submitted.set(extra, fields.roleId);
      await expect(
        setAutonomousSourcingMonthlyCapAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    const twice = form();
    twice.append("monthlyCapUsd", "60");
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, twice),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    const missing = form();
    missing.delete("expectedLockVersion");
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, missing),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("ignores the framework's own fields", async () => {
    const submitted = form();
    submitted.set("$ACTION_ID_abc", "x");
    submitted.set("$ACTION_REF_1", "");
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, submitted),
    ).resolves.toEqual({ deferred: false, result: "saved", status: "success" });
  });

  it.each([
    ["a role that is not a UUID", { roleId: "nope" }],
    ["a key that is not a UUID", { idempotencyKey: "nope" }],
    ["a negative lock version", { expectedLockVersion: "-1" }],
    ["a lock version with a leading zero", { expectedLockVersion: "01" }],
    ["a lock version that is not digits", { expectedLockVersion: "1.5" }],
    ["a decimal cap", { monthlyCapUsd: "12.5" }],
    ["a negative cap", { monthlyCapUsd: "-5" }],
    ["a cap with a unit", { monthlyCapUsd: "$50" }],
    ["a cap of zero", { monthlyCapUsd: "0" }],
    ["a cap over 10,000", { monthlyCapUsd: "10001" }],
    ["an empty cap", { monthlyCapUsd: "" }],
    ["a cap in words", { monthlyCapUsd: "lots" }],
  ] as const)("rejects %s before any database use", async (_name, change) => {
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form(change)),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("lets the authentication redirect through before any database use", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/login"));
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form()),
    ).rejects.toThrow("REDIRECT:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports a thrown command as unavailable and still closes", async () => {
    mocks.setAutonomousSourcingMonthlyCap.mockRejectedValueOnce(
      new Error("down"),
    );
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s",
    async (failure) => {
      if (failure === "configuration") {
        mocks.loadWebServerConfig.mockImplementation(() => {
          throw new Error("missing");
        });
      } else {
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("refused");
        });
      }
      await expect(
        setAutonomousSourcingMonthlyCapAction(idle, form()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
    },
  );

  it("keeps a stored cap when a page refresh fails", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("refresh failed");
    });
    await expect(
      setAutonomousSourcingMonthlyCapAction(idle, form()),
    ).resolves.toEqual({ deferred: false, result: "saved", status: "success" });
  });
});
