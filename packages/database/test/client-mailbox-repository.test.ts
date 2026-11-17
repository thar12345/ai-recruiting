import { describe, it, expect, vi } from "vitest";
import {
  createClientMailboxRepository,
  createClientMailboxWorkerRepository,
} from "../src/client-mailbox-repository.ts";
const id = "10000000-0000-4000-8000-000000000001";
const actor = { actorMemberId: id, actorAuthUserId: id };
const error = () => new Error("database_unavailable");
describe("client mailbox database boundary", () => {
  it.each([null, id])(
    "reads the canonical workspace binding %s",
    async (providerWorkspaceId) => {
      const value = {
        id,
        claimToken: id,
        correlationId: id,
        operation: "initialize",
        providerConnectionId: id,
        providerWorkspaceId,
        sessionId: null,
        email: null,
      };
      const execute = vi.fn().mockResolvedValue([{ value }]);
      expect(
        await createClientMailboxWorkerRepository(
          execute,
          error,
        ).claimClientMailboxWork(),
      ).toEqual(value);
    },
  );
  it.each([undefined, "malformed"])(
    "rejects missing or malformed workspace identity %s",
    async (providerWorkspaceId) => {
      const value = {
        id,
        claimToken: id,
        correlationId: id,
        operation: "initialize",
        providerConnectionId: id,
        providerWorkspaceId,
        sessionId: null,
        email: null,
      };
      const execute = vi.fn().mockResolvedValue([{ value }]);
      await expect(
        createClientMailboxWorkerRepository(
          execute,
          error,
        ).claimClientMailboxWork(),
      ).rejects.toThrow("database_unavailable");
    },
  );
  it("rejects malformed capabilities without database access", async () => {
    const execute = vi.fn();
    const repository = createClientMailboxRepository(execute, error);
    await expect(
      repository.loadClientMailboxInvitation("raw-secret-token", "connect"),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
  it("does not leak administrator OAuth URL if database shape regresses", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        value: {
          outcome: "loaded",
          companyName: "Synthetic",
          roleTitle: "Engineer",
          email: "test@example.test",
          expiresAt: "2026-11-20T00:00:00Z",
          status: "connecting",
          remediationRequired: false,
          authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        },
      },
    ]);
    await expect(
      createClientMailboxRepository(execute, error).loadClientMailboxInvitation(
        "a".repeat(64),
        "admin",
      ),
    ).rejects.toThrow("database_unavailable");
  });
  it("rejects unknown inventory fields", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        value: {
          outcome: "loaded",
          companyId: id,
          roleId: id,
          mailboxes: [],
          invitations: [],
          privateToken: "secret",
        },
      },
    ]);
    await expect(
      createClientMailboxRepository(execute, error).loadClientMailboxes(actor, {
        companyId: id,
        roleId: id,
      }),
    ).rejects.toThrow("database_unavailable");
  });
  it("loads a company inventory without inventing a role", async () => {
    const value = {
      outcome: "loaded",
      companyId: id,
      roleId: null,
      mailboxes: [
        {
          id,
          email: "available@example.test",
          roleId: null,
          roleTitle: null,
          lockVersion: 0,
          status: "connected",
        },
      ],
      invitations: [],
    };
    const execute = vi.fn().mockResolvedValue([{ value }]);
    expect(
      await createClientMailboxRepository(execute, error).loadClientMailboxes(
        actor,
        { companyId: id, roleId: null },
      ),
    ).toEqual(value);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([id, id, id, null]);
  });
  it("rejects malformed company inventory scope before calling the database", async () => {
    const execute = vi.fn();
    await expect(
      createClientMailboxRepository(execute, error).loadClientMailboxes(actor, {
        companyId: "not-a-company",
        roleId: null,
      }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
  it("accepts company consent with no destination role title", async () => {
    const value = {
      outcome: "loaded",
      companyName: "Synthetic Company",
      roleTitle: null,
      email: "available@example.test",
      expiresAt: "2026-11-20T00:00:00Z",
      status: "pending",
      authorizationUrl: null,
      remediationRequired: false,
    };
    const execute = vi.fn().mockResolvedValue([{ value }]);
    expect(
      await createClientMailboxRepository(
        execute,
        error,
      ).loadClientMailboxInvitation("a".repeat(64), "connect"),
    ).toEqual(value);
  });
  it("validates private worker claim without exposing it in an error", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        value: {
          id,
          claimToken: id,
          correlationId: id,
          operation: "unknown",
          providerConnectionId: id,
          providerWorkspaceId: id,
          sessionId: "private-session",
          email: null,
        },
      },
    ]);
    await expect(
      createClientMailboxWorkerRepository(
        execute,
        error,
      ).claimClientMailboxWork(),
    ).rejects.toThrow("database_unavailable");
  });
  it("limits remediation detail to the deliberate Member door and validates evidence", async () => {
    const value = {
      outcome: "loaded",
      invitationId: id,
      lockVersion: 2,
      entries: [
        {
          sessionId: id,
          observedEmail: null,
          canResolve: false,
          reason: "connection_unconfirmed",
          createdAt: "2026-11-20T00:00:00Z",
          resolvedAt: null,
        },
      ],
    };
    const execute = vi.fn().mockResolvedValue([{ value }]);
    expect(
      await createClientMailboxRepository(
        execute,
        error,
      ).loadClientMailboxRemediation(actor, id),
    ).toEqual(value);
    execute.mockResolvedValue([
      {
        value: {
          ...value,
          entries: [{ ...value.entries[0], reason: "ignore_and_connect" }],
        },
      },
    ]);
    await expect(
      createClientMailboxRepository(
        execute,
        error,
      ).loadClientMailboxRemediation(actor, id),
    ).rejects.toThrow("database_unavailable");
  });
  it("rejects provider evidence accidentally added to public invitation", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        value: {
          outcome: "loaded",
          companyName: "Synthetic",
          roleTitle: "Engineer",
          email: "test@example.test",
          expiresAt: "2026-11-20T00:00:00Z",
          status: "failed",
          authorizationUrl: null,
          remediationRequired: true,
          observedEmail: "other@example.test",
        },
      },
    ]);
    await expect(
      createClientMailboxRepository(execute, error).loadClientMailboxInvitation(
        "a".repeat(64),
        "connect",
      ),
    ).rejects.toThrow("database_unavailable");
  });
  it("preserves a missing claim", async () => {
    const execute = vi.fn().mockResolvedValue([{ value: null }]);
    expect(
      await createClientMailboxWorkerRepository(
        execute,
        error,
      ).claimClientMailboxWork(),
    ).toBeNull();
  });
});
