// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  recordCandidateStage: vi.fn(),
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

import { recordCandidateStageAction } from "./candidate-stage-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  candidacyId: "00000000-0000-4000-8000-000000000204",
  expectedLockVersion: "9007199254740993",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  occurredAt: "2026-10-01T10:00:00.000Z",
  reason: "  Phone screen booked ",
  roleId: "00000000-0000-4000-8000-000000000201",
  toState: "scheduled",
};
const receipt = {
  candidacyId: fields.candidacyId,
  fromState: "introduced",
  occurredAt: new Date("2026-10-01T10:00:00Z"),
  resultingLockVersion: "9007199254740994",
  stateEventId: "00000000-0000-4000-8000-000000000208",
  toState: "scheduled",
};
const idle = { status: "idle" } as const;

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(key, value);
  return submitted;
}

describe("recordCandidateStageAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      recordCandidateStage: mocks.recordCandidateStage,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.recordCandidateStage.mockResolvedValue({
      outcome: "recorded",
      receipt,
    });
  });

  it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
    await recordCandidateStageAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.recordCandidateStage).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      candidacyId: fields.candidacyId,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      expectedLockVersion: fields.expectedLockVersion,
      idempotencyKey: fields.idempotencyKey,
      occurredAt: new Date(fields.occurredAt),
      reason: fields.reason,
      toState: "scheduled",
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns the stored result and revalidates the Candidates tab", async () => {
    await expect(recordCandidateStageAction(idle, form())).resolves.toEqual({
      saved: {
        candidacyId: fields.candidacyId,
        occurredAt: "2026-10-01T10:00:00.000Z",
        resultingLockVersion: "9007199254740994",
        toState: "scheduled",
      },
      status: "success",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      `/roles/${fields.roleId}/candidates`,
    );
  });

  it.each(["hired", "offer_declined", "rejected_by_client"] as const)(
    "passes the %s outcome through to the command",
    async (toState) => {
      await expect(
        recordCandidateStageAction(idle, form({ toState })),
      ).resolves.toMatchObject({ status: "success" });
      expect(mocks.recordCandidateStage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ toState }),
      );
    },
  );

  it("treats a replay as success", async () => {
    mocks.recordCandidateStage.mockResolvedValueOnce({
      outcome: "replayed",
      receipt,
    });

    await expect(
      recordCandidateStageAction(idle, form()),
    ).resolves.toMatchObject({ status: "success" });
  });

  it.each([
    { roleId: "invalid" },
    { candidacyId: "invalid" },
    { toState: "archived" },
    { toState: "introduced" },
    { expectedLockVersion: "01" },
    { occurredAt: "yesterday" },
    { occurredAt: "2026-10-01T10:00:00" },
    { idempotencyKey: "invalid" },
    { reason: "x".repeat(4_001) },
  ])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(
        recordCandidateStageAction(idle, form(overrides)),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate")
        submitted.append("candidacyId", fields.candidacyId);
      if (kind === "missing") submitted.delete("occurredAt");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);

      await expect(
        recordCandidateStageAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.recordCandidateStage).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(recordCandidateStageAction(idle, form())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["state_conflict", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["illegal_transition", "illegal"],
    ["role_inactive", "roleInactive"],
    ["invalid_request", "invalid"],
    ["not_found", "unavailable"],
    ["an_outcome_nobody_mapped", "unavailable"],
  ])("maps %s to %s without revalidating", async (outcome, code) => {
    mocks.recordCandidateStage.mockResolvedValueOnce({ outcome });

    await expect(recordCandidateStageAction(idle, form())).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an uncertain command exception as unavailable", async () => {
    mocks.recordCandidateStage.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );

    await expect(recordCandidateStageAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
  });

  it("keeps confirmed truth when revalidation throws or close fails", async () => {
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("revalidation unavailable");
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      recordCandidateStageAction(idle, form()),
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

      await expect(recordCandidateStageAction(idle, form())).resolves.toEqual({
        code: "unavailable",
        status: "error",
      });
      expect(mocks.recordCandidateStage).not.toHaveBeenCalled();
    },
  );
});
