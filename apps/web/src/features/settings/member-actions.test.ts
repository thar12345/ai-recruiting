// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addAllowlistMember: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  revokeAllowlistMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/application", () => ({
  addAllowlistMember: mocks.addAllowlistMember,
  revokeAllowlistMember: mocks.revokeAllowlistMember,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { initialMemberMutationState } from "./member-action-state";
import { addMemberAction, revokeMemberAction } from "./member-actions";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const targetMemberId = "00000000-0000-4000-8000-000000000102";
const database = Object.freeze({ close: mocks.close });

function formData(entries: readonly (readonly [string, string])[]): FormData {
  const result = new FormData();
  for (const [key, value] of entries) result.append(key, value);
  return result;
}

describe("Settings member actions", () => {
  beforeEach(() => {
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
  });

  it("authorizes before rejecting malformed add input without database access", async () => {
    const input = formData([
      ["email", "first@example.com"],
      ["email", "second@example.com"],
    ]);

    await expect(
      addMemberAction(initialMemberMutationState, input),
    ).resolves.toEqual({ code: "invalid-email", status: "error" });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["created", "added"],
    ["reactivated", "reactivated"],
    ["already_active", "already-active"],
  ] as const)(
    "maps the %s add outcome to safe client state",
    async (outcome, expectedCode) => {
      mocks.addAllowlistMember.mockResolvedValue({
        member: { id: targetMemberId },
        ok: true,
        outcome,
      });
      const input = formData([
        ["email", "  Member@Example.COM  "],
        ["$ACTION_ID_test-only", "framework-metadata"],
      ]);

      await expect(
        addMemberAction(initialMemberMutationState, input),
      ).resolves.toEqual({ code: expectedCode, status: "success" });

      expect(mocks.createDatabase).toHaveBeenCalledWith(
        "postgresql://test-only",
        { runtime: "web" },
      );
      expect(mocks.addAllowlistMember).toHaveBeenCalledWith(
        database,
        { actorAuthUserId, actorMemberId },
        "  Member@Example.COM  ",
      );
      expect(mocks.close).toHaveBeenCalledOnce();
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/settings");
    },
  );

  it("allows normalization to trim a canonical maximum-length email", async () => {
    mocks.addAllowlistMember.mockResolvedValue({
      member: { id: targetMemberId },
      ok: true,
      outcome: "created",
    });
    const canonicalEmail = `${"a".repeat(308)}@example.com`;
    const rawEmail = ` ${canonicalEmail}\t`;
    expect(canonicalEmail).toHaveLength(320);

    await expect(
      addMemberAction(
        initialMemberMutationState,
        formData([["email", rawEmail]]),
      ),
    ).resolves.toEqual({ code: "added", status: "success" });
    expect(mocks.addAllowlistMember).toHaveBeenCalledWith(
      database,
      { actorAuthUserId, actorMemberId },
      rawEmail,
    );
  });

  it("returns only a generic validation code when the application rejects an email", async () => {
    mocks.addAllowlistMember.mockResolvedValue({
      error: { code: "invalid_member_email", kind: "validation" },
      ok: false,
    });

    const result = await addMemberAction(
      initialMemberMutationState,
      formData([["email", "not-an-email"]]),
    );

    expect(result).toEqual({ code: "invalid-email", status: "error" });
    expect(JSON.stringify(result)).not.toContain("not-an-email");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("rejects non-framework add fields without database access", async () => {
    await expect(
      addMemberAction(
        initialMemberMutationState,
        formData([
          ["email", "member@example.com"],
          ["role", "administrator"],
        ]),
      ),
    ).resolves.toEqual({ code: "invalid-email", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("denies an actor rejected by the add command", async () => {
    mocks.addAllowlistMember.mockResolvedValue({
      error: { code: "member_administration_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(
      addMemberAction(
        initialMemberMutationState,
        formData([["email", "member@example.com"]]),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("degrades an add dependency or close failure to an unavailable state", async () => {
    mocks.addAllowlistMember.mockResolvedValue({
      member: { id: targetMemberId },
      ok: true,
      outcome: "created",
    });
    mocks.close.mockRejectedValue(new Error("database detail"));

    await expect(
      addMemberAction(
        initialMemberMutationState,
        formData([["email", "member@example.com"]]),
      ),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects malformed revoke input before database access", async () => {
    await expect(
      revokeMemberAction(
        initialMemberMutationState,
        formData([
          ["memberId", targetMemberId],
          ["lockVersion", "-1"],
        ]),
      ),
    ).resolves.toEqual({ code: "conflict", status: "error" });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["member_version_conflict", "conflict", "conflict"],
    ["last_active_member", "final_member", "last-active"],
  ] as const)(
    "maps %s without exposing database detail",
    async (errorCode, kind, expectedCode) => {
      mocks.revokeAllowlistMember.mockResolvedValue({
        error: { code: errorCode, kind },
        ok: false,
      });

      await expect(
        revokeMemberAction(
          initialMemberMutationState,
          formData([
            ["memberId", targetMemberId],
            ["lockVersion", "7"],
          ]),
        ),
      ).resolves.toEqual({ code: expectedCode, status: "error" });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("denies an actor rejected by the revoke command", async () => {
    mocks.revokeAllowlistMember.mockResolvedValue({
      error: { code: "member_administration_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(
      revokeMemberAction(
        initialMemberMutationState,
        formData([
          ["memberId", targetMemberId],
          ["lockVersion", "7"],
          ["$ACTION_REF_test-only", "framework-metadata"],
        ]),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
  });

  it("revokes another Member with optimistic concurrency", async () => {
    mocks.revokeAllowlistMember.mockResolvedValue({
      member: { id: targetMemberId },
      ok: true,
      outcome: "revoked",
    });

    await expect(
      revokeMemberAction(
        initialMemberMutationState,
        formData([
          ["memberId", targetMemberId],
          ["lockVersion", "7"],
        ]),
      ),
    ).resolves.toEqual({ code: "revoked", status: "success" });
    expect(mocks.revokeAllowlistMember).toHaveBeenCalledWith(database, {
      actorAuthUserId,
      actorMemberId,
      expectedLockVersion: BigInt(7),
      targetMemberId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/settings");
  });

  it("immediately moves a successfully self-revoked actor to denial", async () => {
    mocks.revokeAllowlistMember.mockResolvedValue({
      member: { id: actorMemberId },
      ok: true,
      outcome: "revoked",
    });

    await expect(
      revokeMemberAction(
        initialMemberMutationState,
        formData([
          ["memberId", actorMemberId],
          ["lockVersion", "2"],
        ]),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/settings");
  });
});
