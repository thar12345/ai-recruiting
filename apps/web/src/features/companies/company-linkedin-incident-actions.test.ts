// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  changeOwner: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { changeLinkedInSenderIncidentOwnerAction } from "./company-linkedin-incident-actions";

const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
};
const fields = {
  incidentId: "00000000-0000-4000-8000-000000000201",
  targetMemberId: "00000000-0000-4000-8000-000000000202",
  expectedOwnerLockVersion: "3",
  idempotencyKey: "00000000-0000-4000-8000-000000000203",
};
const idle = { status: "idle" } as const;

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(key, value);
  return submitted;
}

describe("changeLinkedInSenderIncidentOwnerAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      changeLinkedInSenderIncidentOwner: mocks.changeOwner,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.changeOwner.mockResolvedValue({
      outcome: "reassigned",
      incidentId: fields.incidentId,
      ownerMemberId: fields.targetMemberId,
      ownerLockVersion: 4,
    });
  });

  it("sends the posted intent with the authenticated Member pair", async () => {
    await changeLinkedInSenderIncidentOwnerAction(idle, form());
    expect(mocks.changeOwner).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        incidentId: fields.incidentId,
        targetMemberId: fields.targetMemberId,
        expectedOwnerLockVersion: 3,
        idempotencyKey: fields.idempotencyKey,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
      },
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["claimed", "reassigned", "replayed"] as const)(
    "reports a confirmed %s owner and revalidates the incident views",
    async (outcome) => {
      mocks.changeOwner.mockResolvedValueOnce({
        outcome,
        incidentId: fields.incidentId,
        ownerMemberId: fields.targetMemberId,
        ownerLockVersion: 4,
      });
      await expect(
        changeLinkedInSenderIncidentOwnerAction(idle, form()),
      ).resolves.toEqual({
        status: "success",
        outcome,
        ownerMemberId: fields.targetMemberId,
        ownerLockVersion: 4,
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith(
        "/companies/[companyId]",
        "page",
      );
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/tasks", "page");
      expect(mocks.revalidatePath).toHaveBeenCalledWith(
        "/roles/[roleId]/outreach",
        "page",
      );
    },
  );

  it.each([
    { incidentId: "not-a-uuid" },
    { targetMemberId: "not-a-uuid" },
    { idempotencyKey: "not-a-uuid" },
    { expectedOwnerLockVersion: "01" },
    { expectedOwnerLockVersion: "-1" },
  ])(
    "rejects invalid values %# without opening a database",
    async (overrides) => {
      await expect(
        changeLinkedInSenderIncidentOwnerAction(idle, form(overrides)),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor", "company"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate")
        submitted.append("targetMemberId", fields.targetMemberId);
      if (kind === "missing") submitted.delete("expectedOwnerLockVersion");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "company") submitted.set("companyId", fields.incidentId);
      await expect(
        changeLinkedInSenderIncidentOwnerAction(idle, submitted),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      changeLinkedInSenderIncidentOwnerAction(idle, form()),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["resolved", "resolved"],
    ["target_ineligible", "target_ineligible"],
    ["idempotency_conflict", "unavailable"],
    ["an_outcome_nobody_mapped", "unavailable"],
  ])("maps %s to %s without revalidating", async (outcome, code) => {
    mocks.changeOwner.mockResolvedValueOnce({ outcome });
    await expect(
      changeLinkedInSenderIncidentOwnerAction(idle, form()),
    ).resolves.toEqual({ status: "error", code });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a no-op change as unchanged without revalidating", async () => {
    mocks.changeOwner.mockResolvedValueOnce({
      outcome: "unchanged",
      incidentId: fields.incidentId,
      ownerMemberId: fields.targetMemberId,
      ownerLockVersion: 3,
    });
    await expect(
      changeLinkedInSenderIncidentOwnerAction(idle, form()),
    ).resolves.toEqual({
      status: "unchanged",
      ownerMemberId: fields.targetMemberId,
      ownerLockVersion: 3,
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("returns the current owner on a stale lock version", async () => {
    mocks.changeOwner.mockResolvedValueOnce({
      outcome: "state_conflict",
      ownerMemberId: "00000000-0000-4000-8000-000000000299",
      ownerLockVersion: 5,
    });
    await expect(
      changeLinkedInSenderIncidentOwnerAction(idle, form()),
    ).resolves.toEqual({
      status: "error",
      code: "conflict",
      ownerMemberId: "00000000-0000-4000-8000-000000000299",
      ownerLockVersion: 5,
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports an uncertain command exception as unavailable", async () => {
    mocks.changeOwner.mockRejectedValueOnce(new Error("synthetic lost reply"));
    await expect(
      changeLinkedInSenderIncidentOwnerAction(idle, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });

  it("keeps a confirmed change when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(
      changeLinkedInSenderIncidentOwnerAction(idle, form()),
    ).resolves.toMatchObject({ status: "success", outcome: "reassigned" });
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(
        changeLinkedInSenderIncidentOwnerAction(idle, form()),
      ).resolves.toEqual({ status: "error", code: "unavailable" });
      expect(mocks.changeOwner).not.toHaveBeenCalled();
    },
  );
});
