// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  workspace: vi.fn(),
  create: vi.fn(),
  close: vi.fn(),
  pause: vi.fn(),
  stop: vi.fn(),
  resume: vi.fn(),
  activate: vi.fn(),
  revalidate: vi.fn(),
  config: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@/features/roles/role-workspace-data", () => ({
  loadRoleWorkspaceData: mocks.workspace,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import {
  activateLinkedInRoleAction,
  pauseLinkedInRoleAction,
  resumeLinkedInRoleAction,
  stopLinkedInEnrollmentAction,
} from "./linkedin-control-actions";
import {
  idleLinkedInActivateState,
  idleLinkedInControlState,
  idleLinkedInResumeState,
} from "./linkedin-control-action-state";
const roleId = "00000000-0000-4000-8000-000000000101";
const enrollmentId = "00000000-0000-4000-8000-000000000102";
const companyId = "00000000-0000-4000-8000-000000000103";
const idempotencyKey = "00000000-0000-4000-8000-000000000104";
function form(kind: "pause" | "stop") {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    roleId,
    idempotencyKey,
    ...(kind === "pause"
      ? { expectedGeneration: "3" }
      : { enrollmentId, expectedStatus: "active" }),
  }))
    data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: "member", authUserId: "auth" });
  mocks.workspace.mockResolvedValue({ status: "ready", view: { companyId } });
  mocks.create.mockReturnValue({
    pauseLinkedInRole: mocks.pause,
    stopLinkedInEnrollment: mocks.stop,
    resumeLinkedInRole: mocks.resume,
    activateLinkedInRole: mocks.activate,
    close: mocks.close,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.config.mockReturnValue({
    databaseUrl: "postgresql://test-only",
    heyReachConnectionEnabled: false,
  });
  mocks.pause.mockResolvedValue({
    outcome: "paused",
    generation: 4,
    intentsCreated: 1,
  });
  mocks.stop.mockResolvedValue({
    outcome: "stopping",
    generation: null,
    intentsCreated: 1,
  });
  mocks.resume.mockResolvedValue({ outcome: "resumed", generation: 4 });
  mocks.activate.mockResolvedValue({
    outcome: "activated",
    activationId: "00000000-0000-4000-8000-000000000105",
  });
});
for (const kind of ["pause", "stop"] as const)
  describe(`${kind} LinkedIn control boundary`, () => {
    const action =
      kind === "pause" ? pauseLinkedInRoleAction : stopLinkedInEnrollmentAction;
    it.each([
      "actorMemberId",
      "actorAuthUserId",
      "companyId",
      "providerAccountId",
    ])(
      "rejects injected %s before trusted lookup or database",
      async (field) => {
        const data = form(kind);
        data.set(field, companyId);
        expect(await action(idleLinkedInControlState, data)).toEqual({
          status: "error",
          code: "invalid",
        });
        expect(mocks.workspace).not.toHaveBeenCalled();
        expect(mocks.create).not.toHaveBeenCalled();
      },
    );
    it("rejects duplicate pins and malformed identities", async () => {
      const duplicate = form(kind);
      duplicate.append("roleId", roleId);
      expect(await action(idleLinkedInControlState, duplicate)).toEqual({
        status: "error",
        code: "invalid",
      });
      const bad = form(kind);
      bad.set("idempotencyKey", "bad");
      expect(await action(idleLinkedInControlState, bad)).toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    });
    it("derives company from trusted role and preserves exact CAS/idempotency without provider gates", async () => {
      expect((await action(idleLinkedInControlState, form(kind))).status).toBe(
        "success",
      );
      expect(kind === "pause" ? mocks.pause : mocks.stop).toHaveBeenCalledWith(
        { actorMemberId: "member", actorAuthUserId: "auth" },
        expect.objectContaining({
          companyId,
          roleId,
          idempotencyKey,
          ...(kind === "pause"
            ? { expectedGeneration: 3 }
            : { enrollmentId, expectedStatus: "active" }),
        }),
      );
    });
    it.each([
      ["actor_forbidden", "forbidden"],
      ["not_found", "not_found"],
      ["not_activated", "not_activated"],
      ["invalid_request", "invalid"],
      ["conflict", "conflict"],
      ["incomplete", "incomplete"],
      ["future_outcome", "unavailable"],
    ])("maps %s closed", async (value, code) => {
      (kind === "pause" ? mocks.pause : mocks.stop).mockResolvedValue({
        outcome: value,
      });
      expect(await action(idleLinkedInControlState, form(kind))).toEqual({
        status: "error",
        code,
      });
    });
    it("retains accepted local result when refresh and close fail", async () => {
      mocks.revalidate.mockImplementation(() => {
        throw new Error("cache");
      });
      mocks.close.mockRejectedValue(new Error("close"));
      expect(await action(idleLinkedInControlState, form(kind))).toEqual({
        status: "success",
        outcome: kind === "pause" ? "paused" : "stopping",
      });
    });
    it("maps command/config failures without raw details", async () => {
      (kind === "pause" ? mocks.pause : mocks.stop).mockRejectedValue(
        new Error("private detail"),
      );
      expect(await action(idleLinkedInControlState, form(kind))).toEqual({
        status: "error",
        code: "unavailable",
      });
      mocks.config.mockImplementation(() => {
        throw new Error("private config");
      });
      expect(await action(idleLinkedInControlState, form(kind))).toEqual({
        status: "error",
        code: "unavailable",
      });
    });
    it("propagates authentication redirects", async () => {
      const redirect = new Error("redirect");
      mocks.actor.mockRejectedValue(redirect);
      await expect(action(idleLinkedInControlState, form(kind))).rejects.toBe(
        redirect,
      );
      expect(mocks.create).not.toHaveBeenCalled();
    });
    it("does not mutate when trusted role scope is unavailable", async () => {
      mocks.workspace.mockResolvedValue({ status: "unavailable" });
      expect(await action(idleLinkedInControlState, form(kind))).toEqual({
        status: "error",
        code: "unavailable",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    });
  });
it("rejects a new stop for already-stopping or terminal statuses", async () => {
  for (const status of ["stopping", "stopped", "replied", "suppressed"]) {
    const data = form("stop");
    data.set("expectedStatus", status);
    expect(
      await stopLinkedInEnrollmentAction(idleLinkedInControlState, data),
    ).toEqual({ status: "error", code: "invalid" });
  }
  expect(mocks.create).not.toHaveBeenCalled();
});
it("rejects invalid generation pins and action-mismatched success outcomes", async () => {
  for (const generation of ["-1", "01", "1.5", "9007199254740992"]) {
    const data = form("pause");
    data.set("expectedGeneration", generation);
    expect(
      await pauseLinkedInRoleAction(idleLinkedInControlState, data),
    ).toEqual({ status: "error", code: "invalid" });
  }
  mocks.pause.mockResolvedValue({ outcome: "stopped" });
  expect(
    await pauseLinkedInRoleAction(idleLinkedInControlState, form("pause")),
  ).toEqual({ status: "error", code: "unavailable" });
  mocks.stop.mockResolvedValue({ outcome: "paused" });
  expect(
    await stopLinkedInEnrollmentAction(idleLinkedInControlState, form("stop")),
  ).toEqual({ status: "error", code: "unavailable" });
});

function resumeForm() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    roleId,
    expectedGeneration: "3",
    reviewFingerprint: "sha256:abc123",
    idempotencyKey,
    reviewed: "true",
  }))
    data.set(key, value);
  return data;
}
describe("resume LinkedIn control boundary", () => {
  it("submits the reviewed generation, fingerprint and key with trusted company", async () => {
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).toEqual({ status: "success", generation: 4 });
    expect(mocks.resume).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      {
        companyId,
        roleId,
        expectedGeneration: 3,
        reviewFingerprint: "sha256:abc123",
        idempotencyKey,
        correlationId: expect.any(String),
      },
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(`/roles/${roleId}/outreach`);
    expect(mocks.pause).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });
  it.each([
    [
      "missing review confirmation",
      (data: FormData) => data.delete("reviewed"),
    ],
    ["false confirmation", (data: FormData) => data.set("reviewed", "on")],
    [
      "missing fingerprint",
      (data: FormData) => data.delete("reviewFingerprint"),
    ],
    [
      "malformed fingerprint",
      (data: FormData) => data.set("reviewFingerprint", "bad fingerprint"),
    ],
    [
      "bad generation",
      (data: FormData) => data.set("expectedGeneration", "01"),
    ],
    ["injected company", (data: FormData) => data.set("companyId", companyId)],
    [
      "duplicate key",
      (data: FormData) => data.append("idempotencyKey", idempotencyKey),
    ],
  ])("rejects %s before any read or mutation", async (_label, mutate) => {
    const data = resumeForm();
    mutate(data);
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, data),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([
    ["conflict", "conflict"],
    ["not_resumable", "not_resumable"],
    ["controls_in_flight", "controls_in_flight"],
    ["review_stale", "review_stale"],
    ["actor_forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["invalid_request", "invalid"],
    ["incomplete", "incomplete"],
    ["paused", "unavailable"],
    ["future_outcome", "unavailable"],
  ])("maps %s without claiming success", async (outcome, code) => {
    mocks.resume.mockResolvedValue({ outcome });
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).toEqual({ status: "error", code });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("refuses a resumed outcome without a safe generation", async () => {
    mocks.resume.mockResolvedValue({ outcome: "resumed", generation: "4" });
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).toEqual({ status: "error", code: "unavailable" });
  });
  it("maps failures closed and keeps a committed Resume when refresh fails", async () => {
    mocks.resume.mockRejectedValueOnce(new Error("private detail"));
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).toEqual({ status: "error", code: "unavailable" });
    mocks.revalidate.mockImplementation(() => {
      throw new Error("cache");
    });
    mocks.close.mockRejectedValue(new Error("close"));
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).toEqual({ status: "success", generation: 4 });
  });
  it("does not mutate when trusted role scope is unavailable", async () => {
    mocks.workspace.mockResolvedValue({ status: "not_found" });
    expect(
      await resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).toEqual({ status: "error", code: "not_found" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("propagates authentication redirects", async () => {
    const redirect = new Error("redirect");
    mocks.actor.mockRejectedValue(redirect);
    await expect(
      resumeLinkedInRoleAction(idleLinkedInResumeState, resumeForm()),
    ).rejects.toBe(redirect);
  });
});
describe("activate LinkedIn role boundary", () => {
  const versionId = "00000000-0000-4000-8000-000000000106";
  const senderContextId = "00000000-0000-4000-8000-000000000107";
  function activateForm(extra: Record<string, string> = {}) {
    const data = new FormData();
    for (const [key, value] of Object.entries({
      roleId,
      versionId,
      senderContextId,
      lockVersion: "7",
      idempotencyKey,
      ...extra,
    }))
      data.set(key, value);
    return data;
  }
  it("binds the reviewed version, sender and lock with the signed-in Member", async () => {
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, activateForm()),
    ).resolves.toEqual({ status: "success" });
    expect(mocks.activate).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      {
        roleId,
        expectedVersionId: versionId,
        expectedSenderContextId: senderContextId,
        expectedLockVersion: BigInt(7),
        idempotencyKey,
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
    );
    expect(mocks.revalidate).toHaveBeenCalledWith(`/roles/${roleId}/outreach`);
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["actorMemberId", "member"],
    ["companyId", companyId],
    ["lockVersion", "-1"],
    ["versionId", "not-a-uuid"],
  ])("rejects %s tampering before the database", async (key, value) => {
    const data = activateForm();
    if (key === "lockVersion" || key === "versionId") data.set(key, value);
    else data.append(key, value);
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, data),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("rejects a duplicated field", async () => {
    const data = activateForm();
    data.append("roleId", roleId);
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, data),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([
    ["replayed", { status: "success" }],
    ["actor_forbidden", { status: "error", code: "forbidden" }],
    ["invalid_request", { status: "error", code: "invalid" }],
    ["conflict", { status: "error", code: "conflict" }],
    ["not_found", { status: "error", code: "not_found" }],
    ["review_required", { status: "error", code: "review_required" }],
    ["sender_unavailable", { status: "error", code: "sender_unavailable" }],
    ["role_unavailable", { status: "error", code: "role_unavailable" }],
    ["surprise", { status: "error", code: "unavailable" }],
  ])("maps %s", async (outcome, expected) => {
    mocks.activate.mockResolvedValue({ outcome, activationId: "x" });
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, activateForm()),
    ).resolves.toEqual(expected);
  });
  it("fails closed when the database throws and keeps a committed activation when refresh fails", async () => {
    mocks.activate.mockRejectedValueOnce(new Error("synthetic"));
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, activateForm()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    mocks.revalidate.mockImplementation(() => {
      throw new Error("synthetic refresh");
    });
    mocks.close.mockRejectedValue(new Error("synthetic close"));
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, activateForm()),
    ).resolves.toEqual({ status: "success" });
  });
  it("propagates authentication redirects", async () => {
    mocks.actor.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(
      activateLinkedInRoleAction(idleLinkedInActivateState, activateForm()),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
