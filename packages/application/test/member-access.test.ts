import { describe, expect, it, vi } from "vitest";

import {
  normalizeMemberEmail,
  type ActiveMember,
  type VerifiedGoogleMemberIdentity,
} from "@provena/domain";

import {
  authorizeActiveMember,
  bindFirstLoginMember,
  loadActingMember,
  type ActingMemberPort,
  type MemberAccessPort,
} from "../src/index.js";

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

const member: ActiveMember = Object.freeze({
  ...identity,
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  lockVersion: 1n,
  status: "active",
});

describe("Member email", () => {
  it("normalizes ASCII boundary whitespace and case", () => {
    expect(normalizeMemberEmail("\t Operator+Auth@Example.COM \r\n")).toEqual({
      ok: true,
      value: "operator+auth@example.com",
    });
  });

  it("accepts the 320-character contract boundary", () => {
    const email = `${"a".repeat(308)}@example.com`;

    expect(normalizeMemberEmail(email)).toEqual({ ok: true, value: email });
  });

  it.each([
    undefined,
    "",
    "operator@example",
    "operator@@example.com",
    "operator@.example.com",
    "operator@example..com",
    "operator name@example.com",
    "operator@example.com\u007f",
    "opérator@example.com",
    "K@example.com",
    `${"a".repeat(309)}@example.com`,
  ])("rejects a non-canonical Member email without echoing it: %s", (value) => {
    const result = normalizeMemberEmail(value);

    expect(result).toEqual({
      error: { code: "invalid_member_email", kind: "validation" },
      ok: false,
    });
    if (typeof value === "string" && value.length > 0) {
      expect(JSON.stringify(result)).not.toContain(value);
    }
    expect(Object.isFrozen(result)).toBe(true);
  });
});

describe("Member access use cases", () => {
  it("authorizes only the active Member returned for the verified identity", async () => {
    const findActiveMember = vi.fn().mockResolvedValue(member);
    const port: Pick<MemberAccessPort, "findActiveMember"> = {
      findActiveMember,
    };

    const result = await authorizeActiveMember(port, identity);

    expect(findActiveMember).toHaveBeenCalledWith({
      authUserId: identity.authUserId,
      email: identity.email,
    });
    expect(result).toEqual({ member, ok: true });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("returns one generic forbidden outcome when no active binding exists", async () => {
    const result = await authorizeActiveMember(
      { findActiveMember: vi.fn().mockResolvedValue(null) },
      identity,
    );

    expect(result).toEqual({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });
    expect(JSON.stringify(result)).not.toContain(identity.email);
  });

  it("passes the verified profile to the atomic first-login bind", async () => {
    const bindAuthenticatedMember = vi.fn().mockResolvedValue(member);

    await expect(
      bindFirstLoginMember({ bindAuthenticatedMember }, identity),
    ).resolves.toEqual({ member, ok: true });
    expect(bindAuthenticatedMember).toHaveBeenCalledWith(identity);
  });

  it("does not relabel a dependency failure as an authorization decision", async () => {
    const dependencyError = new Error("safe dependency failure");

    await expect(
      bindFirstLoginMember(
        {
          bindAuthenticatedMember: vi.fn().mockRejectedValue(dependencyError),
        },
        identity,
      ),
    ).rejects.toBe(dependencyError);
  });
});

describe("Acting Member read", () => {
  const actor = Object.freeze({
    actorAuthUserId: identity.authUserId,
    actorMemberId: member.id,
  });
  const acting = Object.freeze({
    displayName: "Provena Operator",
    memberId: member.id,
  });

  it("returns the acting Member the door loaded", async () => {
    const loadActingMemberPort = vi
      .fn()
      .mockResolvedValue({ member: acting, outcome: "loaded" });
    const port: ActingMemberPort = {
      loadActingMember: loadActingMemberPort,
    };

    const result = await loadActingMember(port, actor);

    expect(loadActingMemberPort).toHaveBeenCalledWith(actor);
    expect(result).toEqual({ member: acting, ok: true });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it("returns one forbidden outcome when the pair is no longer active", async () => {
    const result = await loadActingMember(
      {
        loadActingMember: vi
          .fn()
          .mockResolvedValue({ outcome: "actor_forbidden" }),
      },
      actor,
    );

    expect(result).toEqual({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });
  });

  it.each([
    { ...actor, actorAuthUserId: "not-a-uuid" },
    { ...actor, actorMemberId: "" },
  ])("does not query for a malformed actor pair", async (malformed) => {
    const port = { loadActingMember: vi.fn() };

    await expect(loadActingMember(port, malformed)).resolves.toEqual({
      error: { code: "member_access_denied", kind: "forbidden" },
      ok: false,
    });
    expect(port.loadActingMember).not.toHaveBeenCalled();
  });

  it("does not relabel a dependency failure as an authorization decision", async () => {
    const dependencyError = new Error("safe dependency failure");

    await expect(
      loadActingMember(
        { loadActingMember: vi.fn().mockRejectedValue(dependencyError) },
        actor,
      ),
    ).rejects.toBe(dependencyError);
  });
});
