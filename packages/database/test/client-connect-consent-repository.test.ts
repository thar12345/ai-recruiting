import { describe, expect, it, vi } from "vitest";

import { createClientConnectConsentRepository } from "../src/client-connect-consent-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const handleHash = "a".repeat(64);
const inviteHash = "b".repeat(64);
const codeHash = "c".repeat(64);
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const ready = {
  outcome: "ready",
  clientKind: "dynamic",
  cimdClientId: null,
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  handleExpiresAt: "2026-11-29T08:10:00+00:00",
  contactEmail: "pat@example.test",
  contactName: null,
  companyMode: "new",
  companyName: "Nova Labs",
  inviterName: "Ivy Inviter",
};
const acceptCommand = {
  handleHash,
  inviteTokenHash: inviteHash,
  contactName: "Pat Contact",
  contactTitle: "CEO",
  companyName: "Nova Labs",
  companyDomain: null,
  sourceGroups: ["slack", "gmail"],
  codeHash,
  correlationId: id,
} as const;
const connected = {
  outcome: "connected",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  state: "state",
  outboxEventId: id,
};

describe("client connect consent database boundary", () => {
  it("reads a ready page with exactly its keys", async () => {
    await expect(
      createClientConnectConsentRepository(
        rows(ready),
        error,
      ).loadClientConnectConsent(handleHash, inviteHash),
    ).resolves.toEqual(ready);
    const cimd = {
      ...ready,
      clientKind: "cimd",
      cimdClientId: "https://claude.ai/oauth/meta",
    };
    await expect(
      createClientConnectConsentRepository(
        rows(cimd),
        error,
      ).loadClientConnectConsent(handleHash, inviteHash),
    ).resolves.toEqual(cimd);
  });

  it("sends a browser with no invite link as a null hash", async () => {
    const execute = rows({ outcome: "invite_required" });
    await expect(
      createClientConnectConsentRepository(
        execute,
        error,
      ).loadClientConnectConsent(handleHash, null),
    ).resolves.toEqual({ outcome: "invite_required" });
    const [, ...values] = execute.mock.calls[0] ?? [];
    expect(values).toEqual([handleHash, null]);
  });

  it("reads both closed refusals of the load door", async () => {
    for (const outcome of ["unavailable", "invite_required"]) {
      await expect(
        createClientConnectConsentRepository(
          rows({ outcome }),
          error,
        ).loadClientConnectConsent(handleHash, inviteHash),
      ).resolves.toEqual({ outcome });
    }
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["a ready page with an extra key", { ...ready, clientName: "Claude" }],
    ["a ready page carrying the state", { ...ready, state: "s" }],
    ["a ready page missing a key", { ...ready, inviterName: undefined }],
    [
      "a ready page with an unknown company mode",
      { ...ready, companyMode: "x" },
    ],
    ["a ready page with an unknown client kind", { ...ready, clientKind: "x" }],
    [
      "a document client without its document",
      { ...ready, clientKind: "cimd", cimdClientId: null },
    ],
    [
      "a registered client with a document id",
      { ...ready, cimdClientId: "https://claude.ai/oauth/meta" },
    ],
    [
      "an unavailable result that carries detail",
      { outcome: "unavailable", redirectUri: "x" },
    ],
    ["a non-object", "ready"],
  ])("fails closed loading %s", async (_label, value) => {
    await expect(
      createClientConnectConsentRepository(
        rows(value),
        error,
      ).loadClientConnectConsent(handleHash, inviteHash),
    ).rejects.toThrow("database_unavailable");
  });

  it("reads a connection and every closed refusal of the accept door", async () => {
    await expect(
      createClientConnectConsentRepository(
        rows(connected),
        error,
      ).acceptClientConnection(acceptCommand),
    ).resolves.toEqual(connected);
    await expect(
      createClientConnectConsentRepository(
        rows({ ...connected, outboxEventId: null }),
        error,
      ).acceptClientConnection(acceptCommand),
    ).resolves.toEqual({ ...connected, outboxEventId: null });
    for (const outcome of [
      "needs_review",
      "unavailable",
      "invite_required",
      "invalid_request",
    ]) {
      await expect(
        createClientConnectConsentRepository(
          rows({ outcome }),
          error,
        ).acceptClientConnection(acceptCommand),
      ).resolves.toEqual({ outcome });
    }
  });

  it.each([
    ["an unknown outcome", { outcome: "done" }],
    ["a connection missing its state", { ...connected, state: undefined }],
    ["a connection with an extra key", { ...connected, companyId: id }],
    [
      "a connection with a malformed event id",
      { ...connected, outboxEventId: "x" },
    ],
    ["a refusal that carries detail", { outcome: "needs_review", reason: "x" }],
  ])("fails closed accepting %s", async (_label, value) => {
    await expect(
      createClientConnectConsentRepository(
        rows(value),
        error,
      ).acceptClientConnection(acceptCommand),
    ).rejects.toThrow("database_unavailable");
  });

  it("sends the arguments in the door's order, with the sources as a list", async () => {
    const execute = rows({ outcome: "unavailable" });
    await createClientConnectConsentRepository(
      execute,
      error,
    ).acceptClientConnection({
      ...acceptCommand,
      correlationId: id.toUpperCase(),
    });
    const [, ...values] = execute.mock.calls[0] ?? [];
    expect(values).toEqual([
      handleHash,
      inviteHash,
      "Pat Contact",
      "CEO",
      "Nova Labs",
      null,
      ["slack", "gmail"],
      codeHash,
      id,
    ]);
  });

  it("reads a decline and its refusal", async () => {
    const declined = {
      outcome: "declined",
      redirectUri: "https://claude.ai/cb",
      state: "state",
    };
    await expect(
      createClientConnectConsentRepository(
        rows(declined),
        error,
      ).declineClientConnectConsent(handleHash),
    ).resolves.toEqual(declined);
    await expect(
      createClientConnectConsentRepository(
        rows({ outcome: "unavailable" }),
        error,
      ).declineClientConnectConsent(handleHash),
    ).resolves.toEqual({ outcome: "unavailable" });
    for (const value of [
      { outcome: "declined", redirectUri: "x" },
      { outcome: "needs_review" },
      { ...declined, extra: 1 },
    ]) {
      await expect(
        createClientConnectConsentRepository(
          rows(value),
          error,
        ).declineClientConnectConsent(handleHash),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("refuses malformed hashes, identifiers and source groups before touching the database", async () => {
    const execute = vi.fn();
    const repository = createClientConnectConsentRepository(execute, error);
    await expect(
      repository.loadClientConnectConsent("nope", inviteHash),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.loadClientConnectConsent(handleHash, "nope"),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.declineClientConnectConsent("nope"),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.acceptClientConnection({ ...acceptCommand, codeHash: "nope" }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.acceptClientConnection({
        ...acceptCommand,
        correlationId: "nope",
      }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.acceptClientConnection({
        ...acceptCommand,
        sourceGroups: ["slack", "dropbox"] as never,
      }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("hides a driver failure behind the supplied error", async () => {
    await expect(
      createClientConnectConsentRepository(
        vi.fn().mockRejectedValue(new Error("connection string leaked")),
        error,
      ).loadClientConnectConsent(handleHash, inviteHash),
    ).rejects.toThrow("database_unavailable");
  });
});
