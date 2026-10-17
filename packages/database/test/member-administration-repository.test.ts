import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeMemberEmail } from "@provena/domain";

import {
  createMemberAdministrationRepository,
  type MemberAdministrationQueryExecutor,
} from "../src/member-administration-repository.js";

const actorMemberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const actorAuthUserId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const targetMemberId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const actor = Object.freeze({ actorAuthUserId, actorMemberId });
const safeDatabaseError = "The runtime database is unavailable.";

function normalizedEmail(value: string) {
  const result = normalizeMemberEmail(value);
  if (!result.ok) throw new Error("Invalid test fixture.");
  return result.value;
}

const actorRow = Object.freeze({
  avatarUrl: "https://example.invalid/actor.png",
  displayName: "Actor",
  email: normalizedEmail("actor@example.com"),
  lockVersion: 2n,
  memberId: actorMemberId,
  status: "active",
});

const targetRow = Object.freeze({
  avatarUrl: null,
  displayName: null,
  email: normalizedEmail("target@example.com"),
  lockVersion: 7n,
  memberId: targetMemberId,
  status: "active",
});

const nullMemberProjection = Object.freeze({
  avatarUrl: null,
  displayName: null,
  email: null,
  lockVersion: null,
  memberId: null,
  status: null,
});

describe("Member administration database repository", () => {
  let execute: ReturnType<typeof vi.fn<MemberAdministrationQueryExecutor>>;

  beforeEach(() => {
    execute = vi.fn<MemberAdministrationQueryExecutor>();
  });

  function repository() {
    return createMemberAdministrationRepository(
      execute,
      () => new Error(safeDatabaseError),
    );
  }

  it("lists a bounded, ordered active projection through only the protected function", async () => {
    execute.mockResolvedValue([actorRow, targetRow]);

    const result = await repository().listActiveMembers(actor);

    expect(result).toEqual([
      {
        avatarUrl: actorRow.avatarUrl,
        displayName: actorRow.displayName,
        email: actorRow.email,
        id: actorMemberId,
        lockVersion: actorRow.lockVersion,
        status: "active",
      },
      {
        avatarUrl: targetRow.avatarUrl,
        displayName: targetRow.displayName,
        email: targetRow.email,
        id: targetMemberId,
        lockVersion: targetRow.lockVersion,
        status: "active",
      },
    ]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.every((member) => Object.isFrozen(member))).toBe(true);
    const [query, ...values] = execute.mock.calls[0] ?? [];
    const sql = query?.join("?") ?? "";
    expect(sql).toContain("private.list_active_members(");
    expect(sql).toContain('collate pg_catalog."C"');
    expect(sql).toContain("fetch first 10001 rows only");
    expect(sql).not.toContain("app.members");
    expect(values).toEqual([actorMemberId, actorAuthUserId]);
  });

  it("preserves the zero-row forbidden result without inventing a Member", async () => {
    execute.mockResolvedValue([]);

    await expect(repository().listActiveMembers(actor)).resolves.toEqual([]);
  });

  it("fails closed before mapping a result beyond the transport safety bound", async () => {
    execute.mockResolvedValue(Array.from({ length: 10_001 }, () => actorRow));

    await expect(repository().listActiveMembers(actor)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("canonicalizes a valid UUID input before querying and comparing rows", async () => {
    execute.mockResolvedValue([actorRow]);

    await expect(
      repository().listActiveMembers({
        actorAuthUserId: actorAuthUserId.toUpperCase(),
        actorMemberId: actorMemberId.toUpperCase(),
      }),
    ).resolves.toHaveLength(1);
    const [, ...values] = execute.mock.calls[0] ?? [];
    expect(values).toEqual([actorMemberId, actorAuthUserId]);
  });

  it.each([
    [[targetRow, actorRow]],
    [[actorRow, actorRow]],
    [[{ ...actorRow, email: " Actor@Example.com " }]],
    [[{ ...actorRow, lockVersion: -1n }]],
    [[{ ...actorRow, memberId: "not-a-uuid" }]],
    [[{ ...actorRow, status: "revoked" }]],
    [[{ ...actorRow, unexpected: true }]],
    [[targetRow]],
    [[actorRow, { ...targetRow, email: actorRow.email }]],
  ])(
    "fails closed on malformed, duplicate, or unsorted list rows",
    async (rows) => {
      execute.mockResolvedValue(rows);

      await expect(repository().listActiveMembers(actor)).rejects.toThrow(
        safeDatabaseError,
      );
    },
  );

  it("calls only the protected add command with a canonical email", async () => {
    execute.mockResolvedValue([{ ...targetRow, outcome: "created" }]);

    await expect(
      repository().addAllowlistMember({
        actorAuthUserId,
        actorMemberId,
        email: targetRow.email,
      }),
    ).resolves.toEqual({
      member: {
        avatarUrl: null,
        displayName: null,
        email: targetRow.email,
        id: targetMemberId,
        lockVersion: 7n,
        status: "active",
      },
      outcome: "created",
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.manage_member_add(");
    expect(query?.join("?")).not.toContain("app.members");
    expect(values).toEqual([actorMemberId, actorAuthUserId, targetRow.email]);
  });

  it.each(["created", "reactivated", "already_active"] as const)(
    "accepts one complete active projection for %s",
    async (outcome) => {
      execute.mockResolvedValue([{ ...targetRow, outcome }]);

      await expect(
        repository().addAllowlistMember({
          actorAuthUserId,
          actorMemberId,
          email: targetRow.email,
        }),
      ).resolves.toMatchObject({ outcome });
    },
  );

  it.each(["actor_forbidden", "invalid_email"] as const)(
    "accepts one disclosure-free %s add result",
    async (outcome) => {
      execute.mockResolvedValue([{ ...nullMemberProjection, outcome }]);

      await expect(
        repository().addAllowlistMember({
          actorAuthUserId,
          actorMemberId,
          email: targetRow.email,
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    { rows: [] },
    {
      rows: [
        { ...targetRow, outcome: "created" },
        { ...targetRow, outcome: "created" },
      ],
    },
    {
      rows: [{ ...targetRow, email: "other@example.com", outcome: "created" }],
    },
    { rows: [{ ...targetRow, outcome: "conflict" }] },
    {
      rows: [
        {
          ...nullMemberProjection,
          memberId: targetMemberId,
          outcome: "invalid_email",
        },
      ],
    },
  ])(
    "fails closed on malformed or ambiguous add command rows",
    async ({ rows }) => {
      execute.mockResolvedValue(rows);

      await expect(
        repository().addAllowlistMember({
          actorAuthUserId,
          actorMemberId,
          email: targetRow.email,
        }),
      ).rejects.toThrow(safeDatabaseError);
    },
  );

  it("calls only the protected optimistic revoke command", async () => {
    execute.mockResolvedValue([
      {
        ...targetRow,
        lockVersion: 8n,
        outcome: "revoked",
        status: "revoked",
      },
    ]);

    await expect(
      repository().revokeAllowlistMember({
        actorAuthUserId,
        actorMemberId,
        expectedLockVersion: 7n,
        targetMemberId,
      }),
    ).resolves.toEqual({
      member: {
        avatarUrl: null,
        displayName: null,
        email: targetRow.email,
        id: targetMemberId,
        lockVersion: 8n,
        status: "revoked",
      },
      outcome: "revoked",
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.manage_member_revoke(");
    expect(query?.join("?")).toContain("::pg_catalog.int8");
    expect(query?.join("?")).not.toContain("::pg_catalog.bigint");
    expect(query?.join("?")).not.toContain("app.members");
    expect(values).toEqual([
      actorMemberId,
      actorAuthUserId,
      targetMemberId,
      7n,
    ]);
  });

  it.each(["actor_forbidden", "conflict", "last_active"] as const)(
    "accepts one disclosure-free %s revoke result",
    async (outcome) => {
      execute.mockResolvedValue([{ ...nullMemberProjection, outcome }]);

      await expect(
        repository().revokeAllowlistMember({
          actorAuthUserId,
          actorMemberId,
          expectedLockVersion: 7n,
          targetMemberId,
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    [{ ...targetRow, outcome: "revoked", status: "active" }],
    [
      {
        ...targetRow,
        lockVersion: 9n,
        outcome: "revoked",
        status: "revoked",
      },
    ],
    [
      {
        ...targetRow,
        memberId: actorMemberId,
        lockVersion: 8n,
        outcome: "revoked",
        status: "revoked",
      },
    ],
    [{ ...targetRow, outcome: "conflict" }],
  ])("fails closed on malformed revoke command rows", async (rows) => {
    execute.mockResolvedValue(rows);

    await expect(
      repository().revokeAllowlistMember({
        actorAuthUserId,
        actorMemberId,
        expectedLockVersion: 7n,
        targetMemberId,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("rejects malformed commands before querying", async () => {
    await expect(
      repository().listActiveMembers({
        actorAuthUserId,
        actorMemberId: "not-a-uuid",
      }),
    ).rejects.toThrow(safeDatabaseError);
    await expect(
      repository().addAllowlistMember({
        actorAuthUserId: "not-a-uuid",
        actorMemberId,
        email: targetRow.email,
      }),
    ).rejects.toThrow(safeDatabaseError);
    await expect(
      repository().revokeAllowlistMember({
        actorAuthUserId,
        actorMemberId,
        expectedLockVersion: -1n,
        targetMemberId,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sanitizes query and mapping failures without driver or Member detail", async () => {
    const driverDetail = `driver failed for ${targetRow.email}`;
    execute.mockRejectedValue(new Error(driverDetail));

    let thrown: unknown;
    try {
      await repository().addAllowlistMember({
        actorAuthUserId,
        actorMemberId,
        email: targetRow.email,
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).toContain(safeDatabaseError);
    expect(String(thrown)).not.toContain(driverDetail);
    expect(String(thrown)).not.toContain(targetRow.email);
  });
});
