import { describe, expect, it, vi } from "vitest";

import { normalizeMemberEmail, type AllowlistMember } from "@provena/domain";

import {
  addAllowlistMember,
  listActiveAllowlistMembers,
  revokeAllowlistMember,
  type MemberAdministrationPort,
} from "../src/index.js";

const actorMemberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actorAuthUserId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const targetMemberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const actor = Object.freeze({ actorAuthUserId, actorMemberId });

function normalizedEmail(value = "operator@example.com") {
  const result = normalizeMemberEmail(value);
  if (!result.ok) throw new Error("Invalid test fixture.");
  return result.value;
}

const activeMember: AllowlistMember = Object.freeze({
  avatarUrl: null,
  displayName: "Provena Operator",
  email: normalizedEmail(),
  id: actorMemberId,
  lockVersion: 3n,
  status: "active",
});

const revokedMember: AllowlistMember = Object.freeze({
  ...activeMember,
  id: targetMemberId,
  lockVersion: 8n,
  status: "revoked",
});

describe("Member administration use cases", () => {
  it("returns the active allowlist for a continuing active actor", async () => {
    const listActiveMembers = vi.fn().mockResolvedValue([activeMember]);

    const result = await listActiveAllowlistMembers(
      { listActiveMembers },
      actor,
    );

    expect(listActiveMembers).toHaveBeenCalledWith(actor);
    expect(result).toEqual({ members: [activeMember], ok: true });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("fails a zero-row allowlist closed as actor-forbidden", async () => {
    const result = await listActiveAllowlistMembers(
      { listActiveMembers: vi.fn().mockResolvedValue([]) },
      actor,
    );

    expect(result).toEqual({
      error: {
        code: "member_administration_forbidden",
        kind: "forbidden",
      },
      ok: false,
    });
  });

  it("normalizes an untrusted email before issuing an add command", async () => {
    const add = vi.fn().mockResolvedValue({
      member: activeMember,
      outcome: "created",
    });

    const result = await addAllowlistMember(
      { addAllowlistMember: add },
      actor,
      "  Operator@Example.COM\t",
    );

    expect(add).toHaveBeenCalledWith({
      actorAuthUserId,
      actorMemberId,
      email: "operator@example.com",
    });
    expect(result).toEqual({
      member: activeMember,
      ok: true,
      outcome: "created",
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each(["created", "reactivated", "already_active"] as const)(
    "preserves the stable %s add outcome",
    async (outcome) => {
      const result = await addAllowlistMember(
        {
          addAllowlistMember: vi.fn().mockResolvedValue({
            member: activeMember,
            outcome,
          }),
        },
        actor,
        activeMember.email,
      );

      expect(result).toEqual({ member: activeMember, ok: true, outcome });
    },
  );

  it("rejects an invalid add email without invoking the port or echoing input", async () => {
    const untrustedEmail = "Private Person <private@example.com>";
    const addAllowlistMemberPort =
      vi.fn<MemberAdministrationPort["addAllowlistMember"]>();

    const result = await addAllowlistMember(
      { addAllowlistMember: addAllowlistMemberPort },
      actor,
      untrustedEmail,
    );

    expect(addAllowlistMemberPort).not.toHaveBeenCalled();
    expect(result).toEqual({
      error: { code: "invalid_member_email", kind: "validation" },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain(untrustedEmail);
  });

  it.each([
    [
      "actor_forbidden",
      {
        code: "member_administration_forbidden",
        kind: "forbidden",
      },
    ],
    ["invalid_email", { code: "invalid_member_email", kind: "validation" }],
  ] as const)("maps the safe %s add failure", async (outcome, error) => {
    const result = await addAllowlistMember(
      {
        addAllowlistMember: vi.fn().mockResolvedValue({ outcome }),
      },
      actor,
      activeMember.email,
    );

    expect(result).toEqual({ error, ok: false });
  });

  it("preserves a successful optimistic revoke", async () => {
    const revoke = vi.fn().mockResolvedValue({
      member: revokedMember,
      outcome: "revoked",
    });
    const command = Object.freeze({
      actorAuthUserId,
      actorMemberId,
      expectedLockVersion: 7n,
      targetMemberId,
    });

    const result = await revokeAllowlistMember(
      { revokeAllowlistMember: revoke },
      command,
    );

    expect(revoke).toHaveBeenCalledWith(command);
    expect(result).toEqual({
      member: revokedMember,
      ok: true,
      outcome: "revoked",
    });
  });

  it.each([
    [
      "actor_forbidden",
      {
        code: "member_administration_forbidden",
        kind: "forbidden",
      },
    ],
    ["conflict", { code: "member_version_conflict", kind: "conflict" }],
    ["last_active", { code: "last_active_member", kind: "final_member" }],
  ] as const)("maps the safe %s revoke failure", async (outcome, error) => {
    const result = await revokeAllowlistMember(
      {
        revokeAllowlistMember: vi.fn().mockResolvedValue({ outcome }),
      },
      {
        actorAuthUserId,
        actorMemberId,
        expectedLockVersion: 7n,
        targetMemberId,
      },
    );

    expect(result).toEqual({ error, ok: false });
  });

  it.each(["list", "add", "revoke"] as const)(
    "does not relabel a thrown %s dependency failure",
    async (operation) => {
      const dependencyError = new Error("safe dependency failure");

      const promise =
        operation === "list"
          ? listActiveAllowlistMembers(
              { listActiveMembers: vi.fn().mockRejectedValue(dependencyError) },
              actor,
            )
          : operation === "add"
            ? addAllowlistMember(
                {
                  addAllowlistMember: vi
                    .fn()
                    .mockRejectedValue(dependencyError),
                },
                actor,
                activeMember.email,
              )
            : revokeAllowlistMember(
                {
                  revokeAllowlistMember: vi
                    .fn()
                    .mockRejectedValue(dependencyError),
                },
                {
                  actorAuthUserId,
                  actorMemberId,
                  expectedLockVersion: 7n,
                  targetMemberId,
                },
              );

      await expect(promise).rejects.toBe(dependencyError);
    },
  );
});
