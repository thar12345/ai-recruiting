import { describe, expect, it, vi } from "vitest";
import { createClientLinkedInRepository } from "../src/client-linkedin-repository.ts";
const memberId = "00000000-0000-4000-8000-000000031411";
const actor = {
  actorMemberId: memberId,
  actorAuthUserId: "00000000-0000-4000-8000-000000031401",
};
const roleId = "00000000-0000-4000-8000-000000031431";
const companyId = "00000000-0000-4000-8000-000000031421";
const tokenHash = "a".repeat(64);
function repo(value: unknown) {
  const execute = vi.fn(async () => value);
  return {
    execute,
    port: createClientLinkedInRepository(
      execute,
      () => new Error("safe failure"),
    ),
  };
}
describe("client LinkedIn repository", () => {
  it("returns capability unavailable without exposing internal data", async () => {
    const { port } = repo([{ value: { outcome: "unavailable" } }]);
    await expect(port.loadClientLinkedInInvitation(tokenHash)).resolves.toEqual(
      { outcome: "unavailable" },
    );
  });
  it("rejects raw tokens before the database boundary", async () => {
    const { port, execute } = repo([]);
    await expect(
      port.loadClientLinkedInInvitation("raw-token"),
    ).rejects.toThrow("safe failure");
    expect(execute).not.toHaveBeenCalled();
  });
  it("loads only closed public status fields", async () => {
    const snapshot = {
      outcome: "loaded",
      companyName: "Example",
      roleTitle: "Engineer",
      expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
      expiresAt: "2026-11-29T00:00:00Z",
      status: "connecting",
      attemptId: roleId,
      canConnect: false,
      canSubmitPin: true,
      canReconnect: false,
      lockVersion: 2,
    };
    const { port } = repo([{ value: snapshot }]);
    await expect(port.loadClientLinkedInInvitation(tokenHash)).resolves.toEqual(
      snapshot,
    );
  });
  it.each(["pending", "rejected"] as const)(
    "retains trusted canConnect for %s recovery",
    async (status) => {
      const snapshot = {
        outcome: "loaded",
        companyName: "Example",
        roleTitle: "Engineer",
        expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
        expiresAt: "2026-11-29T00:00:00Z",
        status,
        attemptId: null,
        canConnect: true,
        canSubmitPin: false,
        canReconnect: false,
        lockVersion: 2,
      };
      await expect(
        repo([{ value: snapshot }]).port.loadClientLinkedInInvitation(
          tokenHash,
        ),
      ).resolves.toEqual(snapshot);
    },
  );
  it.each([undefined, "true", 1])(
    "rejects missing or nonboolean Connect permission %s",
    async (canConnect) => {
      const snapshot = {
        outcome: "loaded",
        companyName: "Example",
        roleTitle: "Engineer",
        expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
        expiresAt: "2026-11-29T00:00:00Z",
        status: "rejected",
        attemptId: null,
        canSubmitPin: false,
        canReconnect: false,
        lockVersion: 2,
        ...(canConnect === undefined ? {} : { canConnect }),
      };
      await expect(
        repo([{ value: snapshot }]).port.loadClientLinkedInInvitation(
          tokenHash,
        ),
      ).rejects.toThrow("safe failure");
    },
  );
  it("refuses a Connect capability contradicting an unknown state", async () => {
    await expect(
      repo([
        {
          value: {
            outcome: "loaded",
            companyName: "Example",
            roleTitle: "Engineer",
            expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
            expiresAt: "2026-11-29T00:00:00Z",
            status: "unknown",
            attemptId: null,
            canConnect: true,
            canSubmitPin: false,
            canReconnect: false,
            lockVersion: 2,
          },
        },
      ]).port.loadClientLinkedInInvitation(tokenHash),
    ).rejects.toThrow("safe failure");
  });
  it("rejects leaked provider identifiers in public status", async () => {
    const { port } = repo([
      { value: { outcome: "unavailable", providerAccountId: "123" } },
    ]);
    await expect(port.loadClientLinkedInInvitation(tokenHash)).rejects.toThrow(
      "safe failure",
    );
  });
  it("refuses unrecognized challenge status", async () => {
    const { port } = repo([
      {
        value: {
          outcome: "loaded",
          companyName: "Example",
          roleTitle: "Engineer",
          expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
          expiresAt: "2026-11-29T00:00:00Z",
          status: "MysteryPin",
          attemptId: null,
          canConnect: false,
          canSubmitPin: false,
          canReconnect: false,
          lockVersion: 0,
        },
      },
    ]);
    await expect(port.loadClientLinkedInInvitation(tokenHash)).rejects.toThrow(
      "safe failure",
    );
  });
  it("keeps ambiguous intent held", async () => {
    const { port } = repo([{ value: { outcome: "uncertain" } }]);
    await expect(
      port.claimClientLinkedInAttempt({
        tokenHash,
        operation: "connect",
        expectedAttemptId: null,
        expectedLockVersion: 0,
      }),
    ).resolves.toEqual({ outcome: "uncertain" });
  });
  it("validates trusted claimed workspace and country", async () => {
    const claim = {
      outcome: "claimed",
      attemptId: roleId,
      claimToken: memberId,
      generation: 1,
      operation: "connect",
      providerConnectionId: companyId,
      providerWorkspaceId: "123",
      proxyCountryCode: "CA",
      providerAccountId: null,
      expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
    };
    const { port } = repo([{ value: claim }]);
    await expect(
      port.claimClientLinkedInAttempt({
        tokenHash,
        operation: "connect",
        expectedAttemptId: null,
        expectedLockVersion: 0,
      }),
    ).resolves.toEqual(claim);
  });
  it("rejects invalid country and synthetic account strings", async () => {
    const { port } = repo([
      {
        value: {
          outcome: "claimed",
          attemptId: roleId,
          claimToken: memberId,
          generation: 1,
          operation: "pin",
          providerConnectionId: companyId,
          providerWorkspaceId: "123",
          proxyCountryCode: "Canada",
          providerAccountId: "unknown",
          expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
        },
      },
    ]);
    await expect(
      port.claimClientLinkedInAttempt({
        tokenHash,
        operation: "pin",
        expectedAttemptId: roleId,
        expectedLockVersion: 2,
      }),
    ).rejects.toThrow("safe failure");
  });
  it("rejects an out of range revision before dispatch", async () => {
    const { port, execute } = repo([]);
    await expect(
      port.claimClientLinkedInAttempt({
        tokenHash,
        operation: "connect",
        expectedAttemptId: null,
        expectedLockVersion: Number.MAX_SAFE_INTEGER + 1,
      }),
    ).rejects.toThrow("safe failure");
    expect(execute).not.toHaveBeenCalled();
  });
  it("retains stale settle as a refusal", async () => {
    const { port } = repo([{ value: { outcome: "stale" } }]);
    await expect(
      port.settleClientLinkedInAttempt({
        attemptId: roleId,
        claimToken: memberId,
        generation: 1,
        observation: { status: "unknown", failureCode: "outcome_unknown" },
      }),
    ).resolves.toEqual({ outcome: "stale" });
  });
  it("rejects fabricated connection setup readiness", async () => {
    const { port } = repo([
      {
        value: {
          outcome: "loaded",
          roleSender: null,
          invitations: [],
          hasMore: false,
          senders: [
            {
              id: roleId,
              profileUrl: "https://www.linkedin.com/in/synthetic/",
              fullName: "Synthetic",
              status: "available",
              verifiedAt: "2026-11-22T00:00:00Z",
              ownerName: null,
            },
          ],
        },
      },
    ]);
    await expect(
      port.loadClientLinkedInSetup(actor, { companyId, roleId }),
    ).rejects.toThrow("safe failure");
  });
  it("validates exact assignment receipt", async () => {
    const { port } = repo([
      {
        value: { outcome: "accepted", senderAccountId: roleId, lockVersion: 0 },
      },
    ]);
    await expect(
      port.attachClientLinkedInSender(actor, {
        companyId,
        roleId,
        senderAccountId: roleId,
        senderTitle: "Manager",
        expectedLockVersion: 0,
        idempotencyKey: "attach",
        correlationId: memberId,
      }),
    ).resolves.toEqual({
      outcome: "accepted",
      senderAccountId: roleId,
      lockVersion: 0,
    });
  });
});

describe("read-only LinkedIn account health repository", () => {
  it("bounds claims before the database call", async () => {
    const { createLinkedInAccountHealthRepository } =
      await import("../src/client-linkedin-repository.ts");
    const execute = vi.fn(async () => []);
    const health = createLinkedInAccountHealthRepository(
      execute,
      () => new Error("safe failure"),
    );
    await expect(
      health.claimLinkedInAccountHealth({
        providerWorkspaceId: "123",
        limit: 11,
      }),
    ).rejects.toThrow("safe failure");
    expect(execute).not.toHaveBeenCalled();
  });
  it("validates bounded exact identity claims", async () => {
    const { createLinkedInAccountHealthRepository } =
      await import("../src/client-linkedin-repository.ts");
    const claim = {
      senderAccountId: roleId,
      companyId,
      providerConnectionId: memberId,
      providerWorkspaceId: "123",
      providerAccountId: "501",
      expectedProfileUrl: "https://www.linkedin.com/in/synthetic/",
      claimToken: memberId,
      generation: 1,
    };
    const health = createLinkedInAccountHealthRepository(
      async () => [{ value: [claim] }],
      () => new Error("safe failure"),
    );
    await expect(
      health.claimLinkedInAccountHealth({
        providerWorkspaceId: "123",
        limit: 10,
      }),
    ).resolves.toEqual([claim]);
  });
  it("preserves stale health settlement", async () => {
    const { createLinkedInAccountHealthRepository } =
      await import("../src/client-linkedin-repository.ts");
    const health = createLinkedInAccountHealthRepository(
      async () => [{ value: "stale" }],
      () => new Error("safe failure"),
    );
    await expect(
      health.settleLinkedInAccountHealth({
        senderAccountId: roleId,
        claimToken: memberId,
        generation: 1,
        status: "unknown",
        profileUrl: null,
      }),
    ).resolves.toBe("stale");
  });
});
