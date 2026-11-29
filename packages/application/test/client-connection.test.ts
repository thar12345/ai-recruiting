import { describe, expect, it, vi, type Mock } from "vitest";

import {
  disconnectClientConnection,
  loadCompanyClientConnections,
  narrowClientConnectionSources,
  type ClientConnectionPort,
  type CompanyClientConnectionRecord,
} from "../src/client-connection.ts";

const memberId = "00000000-0000-4000-8000-000000000101";
const authId = "00000000-0000-4000-8000-000000000102";
const companyId = "00000000-0000-4000-8000-000000000103";
const connectionId = "00000000-0000-4000-8000-000000000104";
const correlationId = "00000000-0000-4000-8000-000000000105";
const actor = { actorMemberId: memberId, actorAuthUserId: authId };
const now = new Date("2026-12-01T12:00:00.000Z");
const hour = 3_600_000;
const day = 24 * hour;

type FakePort = {
  [K in keyof ClientConnectionPort]: Mock<ClientConnectionPort[K]>;
};

function port(): FakePort {
  return {
    loadCompanyClientConnections: vi
      .fn<ClientConnectionPort["loadCompanyClientConnections"]>()
      .mockResolvedValue({ outcome: "not_found" }),
    disconnectClientConnection: vi
      .fn<ClientConnectionPort["disconnectClientConnection"]>()
      .mockResolvedValue({ outcome: "not_found" }),
    narrowClientConnectionSources: vi
      .fn<ClientConnectionPort["narrowClientConnectionSources"]>()
      .mockResolvedValue({ outcome: "not_found" }),
  };
}

const groups = [
  "gmail",
  "google_drive",
  "meeting_notes",
  "notion",
  "other_documents",
  "slack",
] as const;

function sourceGroups(granted: readonly string[]) {
  return groups.map((sourceGroup) => ({
    sourceGroup,
    granted: granted.includes(sourceGroup),
    changedByKind: "client" as const,
    changedAt: "2026-11-20T00:00:00.000Z",
  }));
}

function active(
  overrides: Partial<
    Extract<CompanyClientConnectionRecord, { status: "active" }>
  > = {},
): CompanyClientConnectionRecord {
  return {
    connectionId,
    contactName: "Ada Active",
    contactTitle: "Head of Data",
    contactEmail: "ada@example.test",
    assistant: "claude",
    status: "active",
    connectedAt: new Date(now.getTime() - 30 * day).toISOString(),
    endedAt: null,
    endReason: null,
    disconnectReason: null,
    lastSeenAt: new Date(now.getTime() - hour).toISOString(),
    companyDomainMismatch: false,
    lockVersion: 2,
    refreshExpiresAt: new Date(now.getTime() + 30 * day).toISOString(),
    pendingCodeExpiresAt: null,
    callsLast7Days: 4,
    openRequest: false,
    reportedSourceGroups: null,
    sourcesReportedAt: null,
    sourceGroups: sourceGroups(["slack", "gmail", "notion"]),
    ...overrides,
  };
}

const invitation = {
  invitationId: "00000000-0000-4000-8000-000000000106",
  contactEmail: "next@example.test",
  contactName: null,
  status: "pending" as const,
  createdAt: "2026-11-30T00:00:00.000Z",
  expiresAt: "2026-12-07T00:00:00.000Z",
  openedAt: null,
  invitedByName: "Owner",
};

describe("loadCompanyClientConnections", () => {
  it("passes the reported source groups and their time through unchanged", async () => {
    const fake = port();
    const reported = active({
      reportedSourceGroups: ["gmail", "slack"],
      sourcesReportedAt: "2026-11-29T10:00:00.000Z",
    });
    fake.loadCompanyClientConnections.mockResolvedValue({
      outcome: "loaded",
      companyId,
      connections: [reported, active()],
      invitations: [],
    });
    const result = await loadCompanyClientConnections(fake, {
      actor,
      companyId,
      now,
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(
      result.connections.map(({ reportedSourceGroups, sourcesReportedAt }) => ({
        reportedSourceGroups,
        sourcesReportedAt,
      })),
    ).toStrictEqual([
      {
        reportedSourceGroups: ["gmail", "slack"],
        sourcesReportedAt: "2026-11-29T10:00:00.000Z",
      },
      { reportedSourceGroups: null, sourcesReportedAt: null },
    ]);
  });

  it("attaches derived health and the allowed groups to every connection", async () => {
    const fake = port();
    const quiet = active({
      connectionId: "00000000-0000-4000-8000-000000000107",
      lastSeenAt: new Date(now.getTime() - 15 * day).toISOString(),
    });
    const ended: CompanyClientConnectionRecord = {
      ...active({ connectionId: "00000000-0000-4000-8000-000000000108" }),
      status: "inactive",
      endedAt: "2026-11-25T00:00:00.000Z",
      endReason: "client_revocation",
      disconnectReason: null,
    };
    fake.loadCompanyClientConnections.mockResolvedValue({
      outcome: "loaded",
      companyId,
      connections: [active(), quiet, ended],
      invitations: [invitation],
    });
    const result = await loadCompanyClientConnections(fake, {
      actor,
      companyId: companyId.toUpperCase(),
      now,
    });
    expect(fake.loadCompanyClientConnections).toHaveBeenCalledExactlyOnceWith(
      actor,
      companyId.toUpperCase(),
    );
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.invitations).toStrictEqual([invitation]);
    expect(
      result.connections.map(({ health, allowedSourceGroups }) => ({
        health,
        allowedSourceGroups,
      })),
    ).toStrictEqual([
      {
        health: {
          state: "active",
          quiet: false,
          silentSince: new Date(now.getTime() - hour),
        },
        allowedSourceGroups: ["gmail", "notion", "slack"],
      },
      {
        health: {
          state: "active",
          quiet: true,
          silentSince: new Date(now.getTime() - 15 * day),
        },
        allowedSourceGroups: ["gmail", "notion", "slack"],
      },
      {
        health: {
          state: "inactive",
          endReason: "client_revocation",
          endedAt: new Date("2026-11-25T00:00:00.000Z"),
          revocationReceived: true,
        },
        allowedSourceGroups: ["gmail", "notion", "slack"],
      },
    ]);
    expect(result.connections[0]).toMatchObject({
      contactName: "Ada Active",
      lockVersion: 2,
      callsLast7Days: 4,
    });
  });

  it("derives an expired refresh token as inactive without a write", async () => {
    const fake = port();
    const expiredAt = new Date(now.getTime() - day).toISOString();
    fake.loadCompanyClientConnections.mockResolvedValue({
      outcome: "loaded",
      companyId,
      connections: [active({ refreshExpiresAt: expiredAt })],
      invitations: [],
    });
    const result = await loadCompanyClientConnections(fake, {
      actor,
      companyId,
      now,
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.connections[0]?.status).toBe("active");
    expect(result.connections[0]?.health).toStrictEqual({
      state: "inactive",
      endReason: "refresh_token_expired",
      endedAt: new Date(expiredAt),
      revocationReceived: false,
    });
  });

  it("returns a refusal as the port gave it", async () => {
    const fake = port();
    fake.loadCompanyClientConnections.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(
      loadCompanyClientConnections(fake, { actor, companyId, now }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
  });

  it.each([
    ["a malformed Company id", { actor, companyId: "x", now }],
    ["a missing Company id", { actor, companyId: undefined, now }],
    [
      "a malformed Member",
      {
        actor: { actorMemberId: "x", actorAuthUserId: authId },
        companyId,
        now,
      },
    ],
    [
      "a malformed auth user",
      {
        actor: { actorMemberId: memberId, actorAuthUserId: "" },
        companyId,
        now,
      },
    ],
  ])("refuses %s without calling the port", async (_label, command) => {
    const fake = port();
    await expect(
      loadCompanyClientConnections(fake, command),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(fake.loadCompanyClientConnections).not.toHaveBeenCalled();
  });

  it("fails closed on a timestamp the database could not have produced", async () => {
    const fake = port();
    fake.loadCompanyClientConnections.mockResolvedValue({
      outcome: "loaded",
      companyId,
      connections: [active({ connectedAt: "not a time" })],
      invitations: [],
    });
    await expect(
      loadCompanyClientConnections(fake, { actor, companyId, now }),
    ).rejects.toThrow("Invalid timestamp.");
  });
});

describe("disconnectClientConnection", () => {
  const command = {
    actor,
    companyId,
    connectionId,
    reason: "person_left",
    expectedLockVersion: 2,
    correlationId,
  };

  it("hands a valid command to the port", async () => {
    const fake = port();
    fake.disconnectClientConnection.mockResolvedValue({
      outcome: "disconnected",
      connectionId,
      endedAt: "2026-12-01T12:00:00.000Z",
      lockVersion: 3,
    });
    const result = await disconnectClientConnection(fake, command);
    expect(result.outcome).toBe("disconnected");
    expect(fake.disconnectClientConnection).toHaveBeenCalledExactlyOnceWith(
      actor,
      {
        companyId,
        connectionId,
        reason: "person_left",
        expectedLockVersion: 2,
        correlationId,
      },
    );
  });

  it.each([
    ["an unknown reason", { reason: "because" }],
    ["a missing reason", { reason: undefined }],
    ["free text in place of a code", { reason: "They left the company" }],
    ["a negative version", { expectedLockVersion: -1 }],
    ["a fractional version", { expectedLockVersion: 1.5 }],
    ["an unsafe version", { expectedLockVersion: 2 ** 53 }],
    ["a version that is a string", { expectedLockVersion: "2" }],
    ["a missing version", { expectedLockVersion: undefined }],
    ["a malformed connection id", { connectionId: "x" }],
    ["a malformed Company id", { companyId: "x" }],
    ["a malformed correlation id", { correlationId: "x" }],
    [
      "a malformed Member",
      { actor: { actorMemberId: "x", actorAuthUserId: authId } },
    ],
  ])("refuses %s without calling the port", async (_label, override) => {
    const fake = port();
    await expect(
      disconnectClientConnection(fake, { ...command, ...override }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(fake.disconnectClientConnection).not.toHaveBeenCalled();
  });

  it("accepts a version of zero", async () => {
    const fake = port();
    await disconnectClientConnection(fake, {
      ...command,
      expectedLockVersion: 0,
    });
    expect(fake.disconnectClientConnection).toHaveBeenCalledOnce();
  });
});

describe("narrowClientConnectionSources", () => {
  const command = {
    actor,
    companyId,
    connectionId,
    sourceGroups: ["gmail", "slack"],
    expectedLockVersion: 2,
    correlationId,
  };

  it("sorts the kept groups into canonical order before the port", async () => {
    const fake = port();
    fake.narrowClientConnectionSources.mockResolvedValue({
      outcome: "narrowed",
      allowedSourceGroups: ["gmail", "slack"],
      lockVersion: 3,
    });
    const result = await narrowClientConnectionSources(fake, command);
    expect(result.outcome).toBe("narrowed");
    expect(fake.narrowClientConnectionSources).toHaveBeenCalledExactlyOnceWith(
      actor,
      {
        companyId,
        connectionId,
        sourceGroups: ["slack", "gmail"],
        expectedLockVersion: 2,
        correlationId,
      },
    );
  });

  it.each([
    ["an empty set", { sourceGroups: [] }],
    ["a repeated group", { sourceGroups: ["slack", "slack"] }],
    ["an unknown group", { sourceGroups: ["slack", "dropbox"] }],
    ["a non-array", { sourceGroups: "slack" }],
    ["a missing set", { sourceGroups: undefined }],
    ["a null group", { sourceGroups: ["slack", null] }],
    ["a negative version", { expectedLockVersion: -1 }],
    ["a malformed connection id", { connectionId: "x" }],
    ["a malformed Company id", { companyId: "x" }],
    ["a malformed correlation id", { correlationId: "x" }],
    [
      "a malformed Member",
      { actor: { actorMemberId: memberId, actorAuthUserId: "x" } },
    ],
  ])("refuses %s without calling the port", async (_label, override) => {
    const fake = port();
    await expect(
      narrowClientConnectionSources(fake, { ...command, ...override }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(fake.narrowClientConnectionSources).not.toHaveBeenCalled();
  });

  it("returns the port's refusal untouched", async () => {
    const fake = port();
    fake.narrowClientConnectionSources.mockResolvedValue({
      outcome: "cannot_widen",
      sourceGroups: ["notion"],
    });
    await expect(
      narrowClientConnectionSources(fake, command),
    ).resolves.toStrictEqual({
      outcome: "cannot_widen",
      sourceGroups: ["notion"],
    });
  });
});
