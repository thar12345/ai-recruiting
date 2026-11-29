import { describe, expect, it, vi } from "vitest";

import { createClientConnectionRepository } from "../src/client-connection-repository.ts";

const id = "10000000-0000-4000-8000-000000000001";
const otherId = "10000000-0000-4000-8000-000000000002";
const companyId = "10000000-0000-4000-8000-000000000003";
const connectionId = "10000000-0000-4000-8000-000000000004";
const correlationId = "10000000-0000-4000-8000-000000000005";
const actor = { actorMemberId: id, actorAuthUserId: otherId };
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const stamp = "2026-12-01T12:00:00.123456+00:00";

const groupNames = [
  "gmail",
  "google_drive",
  "meeting_notes",
  "notion",
  "other_documents",
  "slack",
] as const;
const sourceGroups = groupNames.map((sourceGroup) => ({
  sourceGroup,
  granted: sourceGroup === "slack" || sourceGroup === "gmail",
  changedByKind: sourceGroup === "notion" ? "member" : "client",
  changedAt: stamp,
}));

const activeConnection = {
  connectionId,
  contactName: "Ada Active",
  contactTitle: "Head of Data",
  contactEmail: "ada@example.test",
  assistant: "claude",
  status: "active",
  connectedAt: stamp,
  endedAt: null,
  endReason: null,
  disconnectReason: null,
  lastSeenAt: null,
  companyDomainMismatch: false,
  lockVersion: 2,
  refreshExpiresAt: stamp,
  pendingCodeExpiresAt: null,
  callsLast7Days: 3,
  openRequest: false,
  reportedSourceGroups: null,
  sourcesReportedAt: null,
  sourceGroups,
};
const disconnectedConnection = {
  ...activeConnection,
  status: "inactive",
  endedAt: stamp,
  endReason: "member_disconnect",
  disconnectReason: "person_left",
  refreshExpiresAt: null,
};
const invitation = {
  invitationId: otherId,
  contactEmail: "next@example.test",
  contactName: null,
  status: "pending",
  createdAt: stamp,
  expiresAt: stamp,
  openedAt: null,
  invitedByName: "Owner",
};
const loaded = {
  outcome: "loaded",
  companyId,
  connections: [activeConnection, disconnectedConnection],
  invitations: [invitation],
};
const disconnectCommand = {
  companyId,
  connectionId,
  reason: "person_left",
  expectedLockVersion: 2,
  correlationId,
} as const;
const narrowCommand = {
  companyId,
  connectionId,
  sourceGroups: ["slack", "gmail"],
  expectedLockVersion: 2,
  correlationId,
} as const;

function load(value: unknown) {
  return createClientConnectionRepository(
    rows(value),
    error,
  ).loadCompanyClientConnections(actor, companyId);
}
function disconnect(value: unknown) {
  return createClientConnectionRepository(
    rows(value),
    error,
  ).disconnectClientConnection(actor, disconnectCommand);
}
function narrow(value: unknown) {
  return createClientConnectionRepository(
    rows(value),
    error,
  ).narrowClientConnectionSources(actor, narrowCommand);
}

describe("client connection database boundary: read", () => {
  it("reads a Company's connections, keeping timestamps as the database wrote them", async () => {
    await expect(load(loaded)).resolves.toStrictEqual(loaded);
  });

  it("reads the groups an assistant reported and when", async () => {
    const reported = {
      ...loaded,
      connections: [
        {
          ...activeConnection,
          reportedSourceGroups: ["gmail", "slack"],
          sourcesReportedAt: stamp,
        },
        {
          ...activeConnection,
          reportedSourceGroups: [],
          sourcesReportedAt: stamp,
        },
      ],
    };
    await expect(load(reported)).resolves.toStrictEqual(reported);
  });

  it("reads an empty Company", async () => {
    await expect(
      load({ ...loaded, connections: [], invitations: [] }),
    ).resolves.toStrictEqual({
      ...loaded,
      connections: [],
      invitations: [],
    });
  });

  it("maps every refusal", async () => {
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"]) {
      await expect(load({ outcome })).resolves.toStrictEqual({ outcome });
    }
  });

  it("sends the Member pair and the Company to the door", async () => {
    const execute = rows({ outcome: "not_found" });
    await createClientConnectionRepository(
      execute,
      error,
    ).loadCompanyClientConnections(actor, companyId.toUpperCase());
    expect(execute.mock.calls.map(([, ...values]) => values)).toStrictEqual([
      [id, otherId, companyId],
    ]);
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["a top-level extra key", { ...loaded, hash: "x" }],
    ["a top-level missing key", { ...loaded, invitations: undefined }],
    ["a refusal that carries detail", { outcome: "not_found", companyId }],
    ["connections that are not a list", { ...loaded, connections: {} }],
    ["a non-object", "loaded"],
    [
      "a connection with an extra key",
      { ...loaded, connections: [{ ...activeConnection, grantId: id }] },
    ],
    [
      "a connection missing a key",
      {
        ...loaded,
        connections: [{ ...activeConnection, assistant: undefined }],
      },
    ],
    [
      "an unknown assistant",
      {
        ...loaded,
        connections: [{ ...activeConnection, assistant: "gemini" }],
      },
    ],
    [
      "an unknown status",
      { ...loaded, connections: [{ ...activeConnection, status: "quiet" }] },
    ],
    [
      "a negative version",
      { ...loaded, connections: [{ ...activeConnection, lockVersion: -1 }] },
    ],
    [
      "a fractional call count",
      {
        ...loaded,
        connections: [{ ...activeConnection, callsLast7Days: 1.5 }],
      },
    ],
    [
      "a timestamp that is not a time",
      {
        ...loaded,
        connections: [{ ...activeConnection, connectedAt: "soon" }],
      },
    ],
    [
      "an active connection that names an end",
      {
        ...loaded,
        connections: [{ ...activeConnection, endReason: "client_revocation" }],
      },
    ],
    [
      "an active connection with a disconnect reason",
      {
        ...loaded,
        connections: [{ ...activeConnection, disconnectReason: "other" }],
      },
    ],
    [
      "an inactive connection without an end time",
      {
        ...loaded,
        connections: [{ ...disconnectedConnection, endedAt: null }],
      },
    ],
    [
      "an inactive connection with an unknown end reason",
      {
        ...loaded,
        connections: [{ ...disconnectedConnection, endReason: "expired" }],
      },
    ],
    [
      "a Member disconnect without a reason code",
      {
        ...loaded,
        connections: [{ ...disconnectedConnection, disconnectReason: null }],
      },
    ],
    [
      "a reason code on a revocation",
      {
        ...loaded,
        connections: [
          { ...disconnectedConnection, endReason: "client_revocation" },
        ],
      },
    ],
    [
      "an unknown disconnect reason",
      {
        ...loaded,
        connections: [{ ...disconnectedConnection, disconnectReason: "mood" }],
      },
    ],
    [
      "a source group row with an extra key",
      {
        ...loaded,
        connections: [
          {
            ...activeConnection,
            sourceGroups: [
              { ...sourceGroups[0], changedByMemberId: id },
              ...sourceGroups.slice(1),
            ],
          },
        ],
      },
    ],
    [
      "an unknown source group",
      {
        ...loaded,
        connections: [
          {
            ...activeConnection,
            sourceGroups: [
              { ...sourceGroups[0], sourceGroup: "dropbox" },
              ...sourceGroups.slice(1),
            ],
          },
        ],
      },
    ],
    [
      "fewer than six source groups",
      {
        ...loaded,
        connections: [
          { ...activeConnection, sourceGroups: sourceGroups.slice(1) },
        ],
      },
    ],
    [
      "a repeated source group",
      {
        ...loaded,
        connections: [
          {
            ...activeConnection,
            sourceGroups: [sourceGroups[0], ...sourceGroups.slice(0, 5)],
          },
        ],
      },
    ],
    [
      "reported groups with no report time",
      {
        ...loaded,
        connections: [{ ...activeConnection, reportedSourceGroups: ["slack"] }],
      },
    ],
    [
      "a report time with no groups",
      {
        ...loaded,
        connections: [{ ...activeConnection, sourcesReportedAt: stamp }],
      },
    ],
    [
      "an unknown reported group",
      {
        ...loaded,
        connections: [
          {
            ...activeConnection,
            reportedSourceGroups: ["dropbox"],
            sourcesReportedAt: stamp,
          },
        ],
      },
    ],
    [
      "reported groups out of name order",
      {
        ...loaded,
        connections: [
          {
            ...activeConnection,
            reportedSourceGroups: ["slack", "gmail"],
            sourcesReportedAt: stamp,
          },
        ],
      },
    ],
    [
      "a repeated reported group",
      {
        ...loaded,
        connections: [
          {
            ...activeConnection,
            reportedSourceGroups: ["slack", "slack"],
            sourcesReportedAt: stamp,
          },
        ],
      },
    ],
    [
      "a connection missing the reported groups key",
      {
        ...loaded,
        connections: [{ ...activeConnection, reportedSourceGroups: undefined }],
      },
    ],
    [
      "an invitation with an extra key",
      { ...loaded, invitations: [{ ...invitation, tokenHash: "x" }] },
    ],
    [
      "an invitation that is not open",
      { ...loaded, invitations: [{ ...invitation, status: "accepted" }] },
    ],
  ])("fails closed on %s", async (_label, value) => {
    await expect(load(value)).rejects.toThrow("database_unavailable");
  });
});

describe("client connection database boundary: disconnect", () => {
  it("reads each outcome strictly", async () => {
    await expect(
      disconnect({
        outcome: "disconnected",
        connectionId,
        endedAt: stamp,
        lockVersion: 3,
      }),
    ).resolves.toStrictEqual({
      outcome: "disconnected",
      connectionId,
      endedAt: stamp,
      lockVersion: 3,
    });
    await expect(
      disconnect({
        outcome: "already_inactive",
        endReason: "client_revocation",
        endedAt: stamp,
      }),
    ).resolves.toStrictEqual({
      outcome: "already_inactive",
      endReason: "client_revocation",
      endedAt: stamp,
    });
    await expect(
      disconnect({ outcome: "stale", lockVersion: 5 }),
    ).resolves.toStrictEqual({ outcome: "stale", lockVersion: 5 });
    for (const outcome of ["actor_forbidden", "invalid_request", "not_found"]) {
      await expect(disconnect({ outcome })).resolves.toStrictEqual({ outcome });
    }
  });

  it("sends every argument in order", async () => {
    const execute = rows({ outcome: "not_found" });
    await createClientConnectionRepository(
      execute,
      error,
    ).disconnectClientConnection(actor, disconnectCommand);
    expect(execute.mock.calls.map(([, ...values]) => values)).toStrictEqual([
      [id, otherId, companyId, connectionId, "person_left", 2, correlationId],
    ]);
  });

  it.each([
    ["an unknown outcome", { outcome: "gone" }],
    [
      "a disconnected result with an extra key",
      {
        outcome: "disconnected",
        connectionId,
        endedAt: stamp,
        lockVersion: 3,
        reason: "other",
      },
    ],
    [
      "a disconnected result missing a key",
      { outcome: "disconnected", connectionId, endedAt: stamp },
    ],
    [
      "a disconnected result that did not move the version",
      { outcome: "disconnected", connectionId, endedAt: stamp, lockVersion: 0 },
    ],
    [
      "an already inactive result with an unknown reason",
      { outcome: "already_inactive", endReason: "expired", endedAt: stamp },
    ],
    [
      "an already inactive result with an extra key",
      {
        outcome: "already_inactive",
        endReason: "member_disconnect",
        endedAt: stamp,
        lockVersion: 1,
      },
    ],
    ["a stale result without a version", { outcome: "stale" }],
    [
      "a stale result with a negative version",
      { outcome: "stale", lockVersion: -1 },
    ],
    ["a refusal that carries detail", { outcome: "not_found", lockVersion: 1 }],
  ])("fails closed on %s", async (_label, value) => {
    await expect(disconnect(value)).rejects.toThrow("database_unavailable");
  });

  it("refuses bad input before touching the database", async () => {
    const execute = vi.fn();
    const repository = createClientConnectionRepository(execute, error);
    for (const command of [
      { ...disconnectCommand, reason: "because" },
      { ...disconnectCommand, expectedLockVersion: -1 },
      { ...disconnectCommand, expectedLockVersion: 1.5 },
      { ...disconnectCommand, connectionId: "nope" },
      { ...disconnectCommand, companyId: "nope" },
      { ...disconnectCommand, correlationId: "nope" },
    ]) {
      await expect(
        repository.disconnectClientConnection(
          actor,
          command as unknown as typeof disconnectCommand,
        ),
      ).rejects.toThrow("database_unavailable");
    }
    await expect(
      repository.disconnectClientConnection(
        { actorMemberId: "nope", actorAuthUserId: otherId },
        disconnectCommand,
      ),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("client connection database boundary: narrow", () => {
  it("reads each outcome strictly", async () => {
    await expect(
      narrow({
        outcome: "narrowed",
        allowedSourceGroups: ["gmail", "slack"],
        lockVersion: 3,
      }),
    ).resolves.toStrictEqual({
      outcome: "narrowed",
      allowedSourceGroups: ["gmail", "slack"],
      lockVersion: 3,
    });
    await expect(
      narrow({ outcome: "unchanged", lockVersion: 2 }),
    ).resolves.toStrictEqual({ outcome: "unchanged", lockVersion: 2 });
    await expect(
      narrow({ outcome: "cannot_widen", sourceGroups: ["notion"] }),
    ).resolves.toStrictEqual({
      outcome: "cannot_widen",
      sourceGroups: ["notion"],
    });
    await expect(
      narrow({ outcome: "stale", lockVersion: 4 }),
    ).resolves.toStrictEqual({ outcome: "stale", lockVersion: 4 });
    for (const outcome of [
      "actor_forbidden",
      "inactive",
      "invalid_request",
      "not_found",
    ]) {
      await expect(narrow({ outcome })).resolves.toStrictEqual({ outcome });
    }
  });

  it("sends every argument in order, the groups as a text array", async () => {
    const execute = rows({ outcome: "not_found" });
    await createClientConnectionRepository(
      execute,
      error,
    ).narrowClientConnectionSources(actor, narrowCommand);
    expect(execute.mock.calls.map(([, ...values]) => values)).toStrictEqual([
      [
        id,
        otherId,
        companyId,
        connectionId,
        ["slack", "gmail"],
        2,
        correlationId,
      ],
    ]);
  });

  it.each([
    ["an unknown outcome", { outcome: "gone" }],
    [
      "a narrowed result that kept nothing",
      { outcome: "narrowed", allowedSourceGroups: [], lockVersion: 3 },
    ],
    [
      "a narrowed result with an unknown group",
      { outcome: "narrowed", allowedSourceGroups: ["dropbox"], lockVersion: 3 },
    ],
    [
      "a narrowed result that is not a list",
      { outcome: "narrowed", allowedSourceGroups: "slack", lockVersion: 3 },
    ],
    [
      "a narrowed result with an extra key",
      {
        outcome: "narrowed",
        allowedSourceGroups: ["slack"],
        lockVersion: 3,
        removed: [],
      },
    ],
    [
      "a narrowed result that did not move the version",
      { outcome: "narrowed", allowedSourceGroups: ["slack"], lockVersion: 0 },
    ],
    [
      "a cannot widen result that names nothing",
      { outcome: "cannot_widen", sourceGroups: [] },
    ],
    [
      "a cannot widen result with an unknown group",
      { outcome: "cannot_widen", sourceGroups: ["dropbox"] },
    ],
    ["an unchanged result without a version", { outcome: "unchanged" }],
    [
      "a stale result with an extra key",
      { outcome: "stale", lockVersion: 1, sourceGroups: [] },
    ],
    ["a refusal that carries detail", { outcome: "inactive", lockVersion: 1 }],
  ])("fails closed on %s", async (_label, value) => {
    await expect(narrow(value)).rejects.toThrow("database_unavailable");
  });

  it("refuses bad input before touching the database", async () => {
    const execute = vi.fn();
    const repository = createClientConnectionRepository(execute, error);
    for (const command of [
      { ...narrowCommand, sourceGroups: [] },
      { ...narrowCommand, sourceGroups: ["slack", "dropbox"] },
      { ...narrowCommand, expectedLockVersion: -1 },
      { ...narrowCommand, connectionId: "nope" },
      { ...narrowCommand, companyId: "nope" },
      { ...narrowCommand, correlationId: "nope" },
    ]) {
      await expect(
        repository.narrowClientConnectionSources(
          actor,
          command as unknown as typeof narrowCommand,
        ),
      ).rejects.toThrow("database_unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("client connection database boundary: failures", () => {
  it("hides a driver failure behind the supplied error", async () => {
    const repository = createClientConnectionRepository(
      vi.fn().mockRejectedValue(new Error("connection string leaked")),
      error,
    );
    await expect(
      repository.loadCompanyClientConnections(actor, companyId),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.disconnectClientConnection(actor, disconnectCommand),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.narrowClientConnectionSources(actor, narrowCommand),
    ).rejects.toThrow("database_unavailable");
  });

  it("fails closed when the door returns no row or two", async () => {
    for (const result of [
      [],
      [
        { value: { outcome: "not_found" } },
        { value: { outcome: "not_found" } },
      ],
    ]) {
      await expect(
        createClientConnectionRepository(
          vi.fn().mockResolvedValue(result),
          error,
        ).loadCompanyClientConnections(actor, companyId),
      ).rejects.toThrow("database_unavailable");
    }
  });
});
