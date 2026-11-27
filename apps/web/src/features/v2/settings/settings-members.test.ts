import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  sampleSettings,
  sampleSettingsConflictEmail,
  sampleSettingsFailEmail,
} from "../sample-data/settings";
import {
  addMember,
  isMemberFailure,
  normaliseEmail,
  removeMember,
  validateMemberEmail,
  type MemberList,
  type MemberResult,
} from "./settings-members";

if (sampleSettings.members.status !== "available") {
  throw new Error("The sample members must be available.");
}

const list: MemberList = {
  members: sampleSettings.members.members,
  revoked: sampleSettings.members.revoked,
};

async function settle(request: Promise<MemberResult>): Promise<MemberResult> {
  await vi.advanceTimersByTimeAsync(600);

  return request;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("member email checks", () => {
  it("trims and lower-cases an email", () => {
    expect(normaliseEmail("  Alex@Example.COM ")).toBe("alex@example.com");
  });

  it("accepts an address and rejects text that is not one", () => {
    expect(validateMemberEmail(" New@Example.com ")).toBe("new@example.com");
    expect(validateMemberEmail("")).toBeNull();
    expect(validateMemberEmail("no-at-sign")).toBeNull();
    expect(validateMemberEmail("a@b")).toBeNull();
    expect(validateMemberEmail("two words@example.com")).toBeNull();
    expect(validateMemberEmail(`${"a".repeat(250)}@example.com`)).toBeNull();
  });

  it("names the outcomes that are problems to fix", () => {
    expect(isMemberFailure("conflict")).toBe(true);
    expect(isMemberFailure("unavailable")).toBe(true);
    expect(isMemberFailure("invalidEmail")).toBe(true);
    expect(isMemberFailure("lastActive")).toBe(true);
    expect(isMemberFailure("added")).toBe(false);
    expect(isMemberFailure("alreadyActive")).toBe(false);
  });
});

describe("addMember", () => {
  it("answers an invalid email at once, without a request", async () => {
    const result = await addMember(list, "not an email");

    expect(result).toEqual({ outcome: "invalidEmail", list });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("adds a new member as added just now", async () => {
    const result = await settle(addMember(list, "New@example.com"));

    expect(result.outcome).toBe("added");
    expect(result.list.members.at(-1)).toEqual({
      email: "new@example.com",
      addedAt: null,
    });
    expect(result.list.members).toHaveLength(list.members.length + 1);
  });

  it("reports an email that is already on the list and changes nothing", async () => {
    const result = await settle(addMember(list, "ALEX@example.com"));

    expect(result).toEqual({ outcome: "alreadyActive", list });
  });

  it("restores an email whose access was removed", async () => {
    const result = await settle(addMember(list, "riley@example.com"));

    expect(result.outcome).toBe("reactivated");
    expect(result.list.revoked).not.toContain("riley@example.com");
    expect(result.list.members.map(({ email }) => email)).toContain(
      "riley@example.com",
    );
  });

  it("returns the conflict for its trigger email", async () => {
    const result = await settle(addMember(list, sampleSettingsConflictEmail));

    expect(result).toEqual({ outcome: "conflict", list });
  });

  it("returns unavailable when the simulated request fails", async () => {
    const result = await settle(addMember(list, sampleSettingsFailEmail));

    expect(result).toEqual({ outcome: "unavailable", list });
  });
});

describe("removeMember", () => {
  it("removes a member and remembers the removal", async () => {
    const result = await settle(removeMember(list, "sam@example.com"));

    expect(result.outcome).toBe("revoked");
    expect(result.list.members.map(({ email }) => email)).not.toContain(
      "sam@example.com",
    );
    expect(result.list.revoked).toContain("sam@example.com");
  });

  it("restores a removed member when the email is added again", async () => {
    const removed = await settle(removeMember(list, "sam@example.com"));
    const restored = await settle(addMember(removed.list, "sam@example.com"));

    expect(restored.outcome).toBe("reactivated");
  });

  it("refuses to remove the final active member", async () => {
    const [only] = list.members;
    if (only === undefined) throw new Error("The sample has no members.");
    const single: MemberList = { members: [only], revoked: [] };

    const result = await removeMember(single, only.email);

    expect(result).toEqual({ outcome: "lastActive", list: single });
  });

  it("reports a conflict for an email that is no longer listed", async () => {
    const result = await settle(removeMember(list, "gone@example.com"));

    expect(result).toEqual({ outcome: "conflict", list });
  });
});
