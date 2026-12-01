import { describe, expect, it, vi } from "vitest";

import { createClientConnectInvitationRepository } from "../src/client-connect-invitation-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const otherId = "10000000-0000-4000-8000-000000000002";
const actor = { actorMemberId: id, actorAuthUserId: otherId };
const hash = "a".repeat(64);
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const existingCommand = {
  company: { kind: "existing", companyId: id },
  contactEmail: "client@example.test",
  contactName: "Cam Client",
  tokenHash: hash,
  idempotencyKey: id,
  correlationId: otherId,
} as const;
const loaded = {
  outcome: "loaded",
  invitationId: id,
  invitedByName: "Ivy Inviter",
  companyName: "Acme Client",
  contactName: null,
  expiresAt: "2026-12-06T00:00:00+00:00",
};

describe("client connect invitation database boundary", () => {
  it("reads an accepted invitation and every refusal", async () => {
    await expect(
      createClientConnectInvitationRepository(
        rows({
          outcome: "accepted",
          invitationId: id,
          expiresAt: "2026-12-06T00:00:00+00:00",
          lockVersion: 0,
        }),
        error,
      ).createClientConnectInvitation(actor, existingCommand),
    ).resolves.toEqual({
      outcome: "accepted",
      invitationId: id,
      expiresAt: "2026-12-06T00:00:00+00:00",
      lockVersion: 0,
    });
    for (const outcome of [
      "actor_forbidden",
      "company_exists",
      "idempotency_conflict",
      "invalid_request",
      "not_found",
    ]) {
      await expect(
        createClientConnectInvitationRepository(
          rows({ outcome }),
          error,
        ).createClientConnectInvitation(actor, existingCommand),
      ).resolves.toEqual({ outcome });
    }
  });

  it("sends an existing Company or a proposed company with its data-use choice, never both", async () => {
    const execute = rows({ outcome: "not_found" });
    const repository = createClientConnectInvitationRepository(execute, error);
    await repository.createClientConnectInvitation(actor, existingCommand);
    await repository.createClientConnectInvitation(actor, {
      ...existingCommand,
      company: { kind: "new", name: "Newco Labs", trainingUse: "denied" },
      contactName: null,
    });
    const [existingCall, proposedCall] = execute.mock.calls.map(
      ([, ...values]) => values,
    );
    expect(existingCall).toEqual([
      id,
      otherId,
      id,
      null,
      null,
      "client@example.test",
      "Cam Client",
      hash,
      id,
      otherId,
    ]);
    expect(proposedCall).toEqual([
      id,
      otherId,
      null,
      "Newco Labs",
      "denied",
      "client@example.test",
      null,
      hash,
      id,
      otherId,
    ]);
  });

  it("reads a revoke result strictly", async () => {
    await expect(
      createClientConnectInvitationRepository(
        rows({ outcome: "accepted", invitationId: id, lockVersion: 2 }),
        error,
      ).revokeClientConnectInvitation(actor, {
        invitationId: id,
        correlationId: otherId,
      }),
    ).resolves.toEqual({
      outcome: "accepted",
      invitationId: id,
      lockVersion: 2,
    });
    for (const outcome of [
      "actor_forbidden",
      "already_closed",
      "invalid_request",
      "not_found",
    ]) {
      await expect(
        createClientConnectInvitationRepository(
          rows({ outcome }),
          error,
        ).revokeClientConnectInvitation(actor, {
          invitationId: id,
          correlationId: otherId,
        }),
      ).resolves.toEqual({ outcome });
    }
  });

  it("reads the public invitation with exactly the public keys", async () => {
    await expect(
      createClientConnectInvitationRepository(
        rows(loaded),
        error,
      ).openClientConnectInvitation(hash),
    ).resolves.toEqual(loaded);
    await expect(
      createClientConnectInvitationRepository(
        rows({ outcome: "unavailable" }),
        error,
      ).openClientConnectInvitation(hash),
    ).resolves.toEqual({ outcome: "unavailable" });
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    [
      "a loaded invitation with an extra key",
      { ...loaded, contactEmail: "a@b.cc" },
    ],
    [
      "a loaded invitation missing a key",
      { ...loaded, contactName: undefined },
    ],
    [
      "an unavailable result that carries detail",
      { outcome: "unavailable", companyName: "Acme" },
    ],
    ["a non-object", "loaded"],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      createClientConnectInvitationRepository(
        rows(value),
        error,
      ).openClientConnectInvitation(hash),
    ).rejects.toThrow("database_unavailable");
  });

  it("fails closed on a malformed create receipt", async () => {
    await expect(
      createClientConnectInvitationRepository(
        rows({
          outcome: "accepted",
          invitationId: id,
          expiresAt: "2026-12-06T00:00:00+00:00",
        }),
        error,
      ).createClientConnectInvitation(actor, existingCommand),
    ).rejects.toThrow("database_unavailable");
  });

  it("refuses malformed identifiers and hashes before touching the database", async () => {
    const execute = vi.fn();
    const repository = createClientConnectInvitationRepository(execute, error);
    await expect(
      repository.openClientConnectInvitation("nope"),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.createClientConnectInvitation(actor, {
        ...existingCommand,
        tokenHash: "nope",
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.createClientConnectInvitation(actor, {
        ...existingCommand,
        company: { kind: "existing", companyId: "nope" },
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.revokeClientConnectInvitation(actor, {
        invitationId: "nope",
        correlationId: otherId,
      }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("hides a driver failure behind the supplied error", async () => {
    await expect(
      createClientConnectInvitationRepository(
        vi.fn().mockRejectedValue(new Error("connection string leaked")),
        error,
      ).openClientConnectInvitation(hash),
    ).rejects.toThrow("database_unavailable");
  });
});
