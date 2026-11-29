import { describe, expect, it, vi, type Mock } from "vitest";

import {
  createClientConnectInvitation,
  openClientConnectInvitation,
  revokeClientConnectInvitation,
  type ClientConnectInvitationPort,
  type CreateClientConnectInvitationCommand,
} from "../src/client-connect-invitation.ts";

const id = "00000000-0000-4000-8000-000000000101";
const otherId = "00000000-0000-4000-8000-000000000102";
const tokenHash = "a".repeat(64);
const actor = { actorAuthUserId: id, actorMemberId: otherId };

type FakePort = {
  [K in keyof ClientConnectInvitationPort]: Mock<
    ClientConnectInvitationPort[K]
  >;
};

function port(): FakePort {
  return {
    createClientConnectInvitation: vi
      .fn<ClientConnectInvitationPort["createClientConnectInvitation"]>()
      .mockResolvedValue({
        outcome: "accepted",
        invitationId: id,
        expiresAt: "2026-12-06T00:00:00.000Z",
        lockVersion: 0,
      }),
    revokeClientConnectInvitation: vi
      .fn<ClientConnectInvitationPort["revokeClientConnectInvitation"]>()
      .mockResolvedValue({ outcome: "already_closed" }),
    openClientConnectInvitation: vi
      .fn<ClientConnectInvitationPort["openClientConnectInvitation"]>()
      .mockResolvedValue({ outcome: "unavailable" }),
  };
}

const existing: CreateClientConnectInvitationCommand = {
  actor,
  company: { kind: "existing", companyId: id.toUpperCase() },
  contactEmail: "  Client@Example.TEST ",
  contactName: "  Cam   Client ",
  tokenHash,
  idempotencyKey: id,
  correlationId: otherId,
};

describe("client connect invitation commands", () => {
  it("normalizes an existing Company invite and hands it to the port", async () => {
    const fake = port();
    const result = await createClientConnectInvitation(fake, existing);
    expect(result.outcome).toBe("accepted");
    expect(fake.createClientConnectInvitation).toHaveBeenCalledExactlyOnceWith(
      actor,
      {
        company: { kind: "existing", companyId: id },
        contactEmail: "client@example.test",
        contactName: "Cam Client",
        tokenHash,
        idempotencyKey: id,
        correlationId: otherId,
      },
    );
  });

  it("normalizes a proposed company and keeps its explicit data-use choice", async () => {
    const fake = port();
    await createClientConnectInvitation(fake, {
      ...existing,
      company: { kind: "new", name: "  Newco   Labs ", trainingUse: "denied" },
      contactName: "   ",
    });
    expect(fake.createClientConnectInvitation).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        company: { kind: "new", name: "Newco Labs", trainingUse: "denied" },
        contactName: null,
      }),
    );
  });

  it.each([
    ["a missing email", { contactEmail: undefined }],
    ["a malformed email", { contactEmail: "not-an-email" }],
    [
      "an email over 254 characters",
      { contactEmail: `${"a".repeat(250)}@b.cc` },
    ],
    ["a contact name that is not text", { contactName: 7 }],
    ["a contact name over 200 characters", { contactName: "n".repeat(201) }],
    ["a malformed token hash", { tokenHash: "A".repeat(64) }],
    ["a missing token hash", { tokenHash: undefined }],
    ["a malformed idempotency key", { idempotencyKey: "not-a-uuid" }],
    ["a malformed correlation id", { correlationId: "not-a-uuid" }],
    [
      "a malformed Company id",
      { company: { kind: "existing", companyId: "x" } },
    ],
    [
      "a blank proposed name",
      { company: { kind: "new", name: " ", trainingUse: "allowed" } },
    ],
    [
      "a missing data-use choice",
      { company: { kind: "new", name: "Newco", trainingUse: undefined } },
    ],
    [
      "a data-use choice that is not allowed or denied",
      { company: { kind: "new", name: "Newco", trainingUse: "maybe" } },
    ],
    [
      "a malformed actor",
      { actor: { actorAuthUserId: "x", actorMemberId: id } },
    ],
  ] as const)("refuses %s before calling the port", async (_label, invalid) => {
    const fake = port();
    const result = await createClientConnectInvitation(fake, {
      ...existing,
      ...invalid,
    } as CreateClientConnectInvitationCommand);
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(fake.createClientConnectInvitation).not.toHaveBeenCalled();
  });

  it("passes every port refusal through unchanged", async () => {
    for (const outcome of [
      "actor_forbidden",
      "company_exists",
      "idempotency_conflict",
      "not_found",
    ] as const) {
      const fake = port();
      fake.createClientConnectInvitation.mockResolvedValue({ outcome });
      expect(await createClientConnectInvitation(fake, existing)).toEqual({
        outcome,
      });
    }
  });

  it("lets a thrown port error reach the caller", async () => {
    const fake = port();
    fake.createClientConnectInvitation.mockRejectedValue(new Error("down"));
    await expect(createClientConnectInvitation(fake, existing)).rejects.toThrow(
      "down",
    );
  });

  it("revokes by invitation id and takes no version", async () => {
    const fake = port();
    expect(
      await revokeClientConnectInvitation(fake, {
        actor,
        invitationId: id,
        correlationId: otherId,
      }),
    ).toEqual({ outcome: "already_closed" });
    expect(fake.revokeClientConnectInvitation).toHaveBeenCalledExactlyOnceWith(
      actor,
      { invitationId: id, correlationId: otherId },
    );
  });

  it.each([
    { invitationId: "x" },
    { invitationId: undefined },
    { correlationId: "x" },
    { actor: { actorAuthUserId: id, actorMemberId: "x" } },
  ])(
    "refuses a malformed revoke %j before calling the port",
    async (invalid) => {
      const fake = port();
      expect(
        await revokeClientConnectInvitation(fake, {
          actor,
          invitationId: id,
          correlationId: otherId,
          ...invalid,
        }),
      ).toEqual({ outcome: "invalid_request" });
      expect(fake.revokeClientConnectInvitation).not.toHaveBeenCalled();
    },
  );

  it("opens a link by a well-formed hash only", async () => {
    const fake = port();
    expect(await openClientConnectInvitation(fake, tokenHash)).toEqual({
      outcome: "unavailable",
    });
    expect(fake.openClientConnectInvitation).toHaveBeenCalledExactlyOnceWith(
      tokenHash,
    );
    for (const malformed of ["", "abc", "A".repeat(64), null, undefined, 7]) {
      expect(await openClientConnectInvitation(fake, malformed)).toEqual({
        outcome: "unavailable",
      });
    }
    expect(fake.openClientConnectInvitation).toHaveBeenCalledTimes(1);
  });
});
