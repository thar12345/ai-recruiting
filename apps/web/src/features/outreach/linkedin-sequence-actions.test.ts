// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  createDatabase: vi.fn(),
  close: vi.fn(),
  save: vi.fn(),
  review: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
import {
  saveLinkedInSequenceAction,
  reviewLinkedInSequenceAction,
} from "./linkedin-sequence-actions";
import { idleLinkedInSequenceState } from "./linkedin-sequence-view";
const roleId = "00000000-0000-4000-8000-000000000301";
const versionId = "00000000-0000-4000-8000-000000000501";
function form() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    roleId,
    currentVersionId: "",
    lockVersion: "",
    connectionNote: "Hello {first_name}",
    recruitingMessage: "We are hiring.",
    restoredFromVersionId: "",
    idempotencyKey: "00000000-0000-4000-8000-000000000601",
  }))
    data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue({
    id: "member",
    authUserId: "auth",
  });
  mocks.createDatabase.mockReturnValue({
    saveLinkedInSequence: mocks.save,
    reviewLinkedInSequence: mocks.review,
    close: mocks.close,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.save.mockResolvedValue({
    outcome: "saved",
    versionId,
    lockVersion: BigInt(1),
  });
});
describe("LinkedIn sequence save boundary", () => {
  it.each(["actorMemberId", "companyId", "senderContextId"])(
    "rejects injected %s before opening the database",
    async (field) => {
      const data = form();
      data.set(field, roleId);
      expect(
        await saveLinkedInSequenceAction(idleLinkedInSequenceState, data),
      ).toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );
  it("rejects repeated fields and overflowing lock versions", async () => {
    const duplicate = form();
    duplicate.append("roleId", roleId);
    expect(
      await saveLinkedInSequenceAction(idleLinkedInSequenceState, duplicate),
    ).toEqual({ status: "error", code: "invalid" });
    const overflow = form();
    overflow.set("lockVersion", "9223372036854775808");
    expect(
      await saveLinkedInSequenceAction(idleLinkedInSequenceState, overflow),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it("keeps stored success when revalidation and close fail", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("cache unavailable");
    });
    mocks.close.mockRejectedValue(new Error("close unavailable"));
    expect(
      await saveLinkedInSequenceAction(idleLinkedInSequenceState, form()),
    ).toEqual({
      status: "success",
      versionId,
      lockVersion: "1",
      idempotencyKey: "00000000-0000-4000-8000-000000000601",
    });
  });
  it("preserves the authenticated actor and restore identity", async () => {
    const data = form();
    data.set("restoredFromVersionId", versionId);
    data.set("lockVersion", "2");
    await saveLinkedInSequenceAction(idleLinkedInSequenceState, data);
    expect(mocks.save).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      expect.objectContaining({
        roleId,
        restoredFromVersionId: versionId,
        expectedLockVersion: BigInt(2),
      }),
    );
  });
  it.each([
    ["conflict", "conflict"],
    ["actor_forbidden", "forbidden"],
    ["role_not_found", "forbidden"],
    ["campaign_locked", "locked"],
    ["invalid_request", "invalid"],
    ["future_outcome", "unavailable"],
  ])("maps %s safely", async (outcome, code) => {
    mocks.save.mockResolvedValue({ outcome });
    expect(
      await saveLinkedInSequenceAction(idleLinkedInSequenceState, form()),
    ).toEqual({ status: "error", code });
  });
  it("allows authentication redirects to propagate", async () => {
    const redirect = new Error("redirect");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(
      saveLinkedInSequenceAction(idleLinkedInSequenceState, form()),
    ).rejects.toThrow(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("LinkedIn review boundary", () => {
  function reviewForm() {
    const data = new FormData();
    for (const [key, value] of Object.entries({
      roleId,
      versionId,
      lockVersion: "2",
      senderContextId: "00000000-0000-4000-8000-000000000701",
    }))
      data.set(key, value);
    return data;
  }
  it("pins review to the saved copy and observed sender context", async () => {
    mocks.review.mockResolvedValue({ outcome: "reviewed" });
    expect(
      await reviewLinkedInSequenceAction({ status: "idle" }, reviewForm()),
    ).toEqual({ status: "success" });
    expect(mocks.review).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      {
        roleId,
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(2),
        expectedSenderContextId: "00000000-0000-4000-8000-000000000701",
      },
    );
  });
  it("rejects substituted identity fields before a database read", async () => {
    const data = reviewForm();
    data.set("actorMemberId", roleId);
    expect(
      await reviewLinkedInSequenceAction({ status: "idle" }, data),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it.each([
    ["sender_unavailable", "sender_unavailable"],
    ["conflict", "conflict"],
    ["actor_forbidden", "forbidden"],
    ["future_outcome", "unavailable"],
  ])("holds review on %s", async (outcome, code) => {
    mocks.review.mockResolvedValue({ outcome });
    expect(
      await reviewLinkedInSequenceAction({ status: "idle" }, reviewForm()),
    ).toEqual({ status: "error", code });
  });
});
