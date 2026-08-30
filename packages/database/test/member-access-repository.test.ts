import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  normalizeMemberEmail,
  type VerifiedGoogleMemberIdentity,
} from "@provena/domain";

import {
  createMemberAccessRepository,
  type MemberAccessQueryExecutor,
} from "../src/member-access-repository.js";

function normalizedEmail(value = "operator@example.com") {
  const result = normalizeMemberEmail(value);
  if (!result.ok) throw new Error("Invalid test fixture.");
  return result.value;
}

const identity: VerifiedGoogleMemberIdentity = Object.freeze({
  authUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  avatarUrl: "https://example.invalid/avatar.png",
  displayName: "Provena Operator",
  email: normalizedEmail(),
});

const memberRow = Object.freeze({
  authUserId: identity.authUserId,
  avatarUrl: identity.avatarUrl,
  displayName: identity.displayName,
  email: identity.email,
  lockVersion: 1n,
  memberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const safeDatabaseError = "The runtime database is unavailable.";

describe("Member access database repository", () => {
  let execute: ReturnType<typeof vi.fn<MemberAccessQueryExecutor>>;

  beforeEach(() => {
    execute = vi.fn<MemberAccessQueryExecutor>();
  });

  function repository() {
    return createMemberAccessRepository(
      execute,
      () => new Error(safeDatabaseError),
    );
  }

  it("looks up the active binding through only the protected function", async () => {
    execute.mockResolvedValue([memberRow]);

    await expect(repository().findActiveMember(identity)).resolves.toEqual({
      authUserId: memberRow.authUserId,
      avatarUrl: memberRow.avatarUrl,
      displayName: memberRow.displayName,
      email: memberRow.email,
      id: memberRow.memberId,
      lockVersion: memberRow.lockVersion,
      status: "active",
    });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.find_active_member(");
    expect(query?.join("?")).not.toContain("app.members");
    expect(values).toEqual([identity.authUserId, identity.email]);
  });

  it("returns null when the protected lookup finds no active binding", async () => {
    execute.mockResolvedValue([]);

    await expect(repository().findActiveMember(identity)).resolves.toBeNull();
  });

  it("passes the complete verified profile to the atomic bind function", async () => {
    execute.mockResolvedValue([memberRow]);

    await expect(
      repository().bindAuthenticatedMember(identity),
    ).resolves.toMatchObject({ id: memberRow.memberId, status: "active" });
    const [query, ...values] = execute.mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.bind_authenticated_member(");
    expect(query?.join("?")).not.toContain("app.members");
    expect(values).toEqual([
      identity.authUserId,
      identity.email,
      identity.displayName,
      identity.avatarUrl,
    ]);
  });

  it.each([
    [[memberRow, memberRow]],
    [[{ ...memberRow, authUserId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }]],
    [[{ ...memberRow, email: "another@example.com" }]],
    [[{ ...memberRow, email: " Operator@Example.com " }]],
    [[{ ...memberRow, lockVersion: -1n }]],
    [[{ ...memberRow, memberId: "not-a-uuid" }]],
    [[{ ...memberRow, displayName: 123 }]],
  ])("fails closed on malformed or ambiguous rows", async (rows) => {
    execute.mockResolvedValue(rows);

    await expect(repository().findActiveMember(identity)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("sanitizes query failures without exposing identity or driver detail", async () => {
    const secretDetail = `driver failed for ${identity.email}`;
    execute.mockRejectedValue(new Error(secretDetail));

    let thrown: unknown;
    try {
      await repository().findActiveMember(identity);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(String(thrown)).toContain(safeDatabaseError);
    expect(String(thrown)).not.toContain(secretDetail);
    expect(String(thrown)).not.toContain(identity.email);
  });
});
