import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import {
  createAutonomousSourcingExclusionRepository,
  type AutonomousSourcingExclusionQueryExecutor,
} from "../src/autonomous-sourcing-exclusion-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  client: "11111111-1111-4111-8111-111111111111",
  correlation: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  exclusion: "22222222-2222-4222-8222-222222222222",
  key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  target: "55555555-5555-4555-8555-555555555555",
  user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const clientRow = {
  createdAt: "2026-11-20T10:00:00.123456+00:00",
  createdByName: null,
  displayName: "Synthetic Client",
  domain: "client.example.test",
  exclusionId: ids.client,
  kind: "client_self",
  liftable: false,
  lockVersion: 0,
  matchedCount: 1,
  note: null,
  origin: "system",
};
const memberRow = {
  createdAt: "2026-11-20T11:00:00+00:00",
  createdByName: "Active Member",
  displayName: "Partner Co",
  domain: null,
  exclusionId: ids.exclusion,
  kind: "member_added",
  liftable: true,
  lockVersion: 2,
  matchedCount: 0,
  note: "No poaching agreement",
  origin: "member",
};
const loaded = {
  exclusionsJson: [clientRow, memberRow],
  matchesJson: [{ exclusionId: ids.client, targetCompanyId: ids.target }],
  outcome: "loaded",
  truncated: false,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingExclusionQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingExclusionRepository(execute, error),
  };
}
const read = (port: ReturnType<typeof repository>["port"]) =>
  port.loadAutonomousSourcingExclusions(actor, ids.role);

describe("autonomous sourcing exclusions read", () => {
  it("reads each exclusion with who added it, whether it can be lifted and what it covers", async () => {
    const { execute, port } = repository([loaded]);

    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        exclusions: [
          {
            createdAt: new Date("2026-11-20T10:00:00.123Z"),
            createdByName: null,
            displayName: "Synthetic Client",
            domain: "client.example.test",
            exclusionId: ids.client,
            kind: "client_self",
            liftable: false,
            lockVersion: 0,
            matchedCount: 1,
            note: null,
            origin: "system",
          },
          {
            createdAt: new Date("2026-11-20T11:00:00Z"),
            createdByName: "Active Member",
            displayName: "Partner Co",
            domain: null,
            exclusionId: ids.exclusion,
            kind: "member_added",
            liftable: true,
            lockVersion: 2,
            matchedCount: 0,
            note: "No poaching agreement",
            origin: "member",
          },
        ],
        matches: [{ exclusionId: ids.client, targetCompanyId: ids.target }],
        truncated: false,
      },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("normalizes the identifiers it sends", async () => {
    const { execute, port } = repository([loaded]);
    await port.loadAutonomousSourcingExclusions(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      ids.role.toUpperCase(),
    );
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toEqual([ids.member, ids.user, ids.role]);
  });

  it("reads a Role with no exclusion", async () => {
    const { port } = repository([
      { ...loaded, exclusionsJson: [], matchesJson: [] },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: { exclusions: [], matches: [], truncated: false },
    });
  });

  it("returns a refusal that carries nothing", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = repository([
        {
          exclusionsJson: null,
          matchesJson: null,
          outcome,
          truncated: null,
        },
      ]);
      expect(await read(port)).toEqual({ outcome });
    }
  });

  it("refuses a refusal that carries data", async () => {
    const { port } = repository([{ ...loaded, outcome: "actor_forbidden" }]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses an identifier that is not a UUID before any query", async () => {
    const { execute, port } = repository([loaded]);
    await expect(
      port.loadAutonomousSourcingExclusions(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingExclusions(
        { actorAuthUserId: "x", actorMemberId: ids.member },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["a missing key", { exclusionsJson: undefined }],
    ["an extra key", { extra: 1 }],
    ["a truncated list that is short", { truncated: true }],
    [
      "an exclusion with an unknown kind",
      { exclusionsJson: [{ ...memberRow, kind: "made_up" }] },
    ],
    [
      "an exclusion with an unknown origin",
      { exclusionsJson: [{ ...memberRow, origin: "robot" }] },
    ],
    [
      "a client exclusion written by a Member",
      {
        exclusionsJson: [
          { ...clientRow, createdByName: "Active Member", origin: "member" },
        ],
      },
    ],
    [
      "a member exclusion that names nobody",
      { exclusionsJson: [{ ...memberRow, createdByName: null }] },
    ],
    [
      "a client exclusion that can be lifted",
      { exclusionsJson: [{ ...clientRow, liftable: true }] },
    ],
    [
      "a member exclusion that cannot be lifted",
      { exclusionsJson: [{ ...memberRow, liftable: false }] },
    ],
    [
      "a blank name",
      { exclusionsJson: [{ ...memberRow, displayName: "   " }] },
    ],
    ["an empty website", { exclusionsJson: [{ ...memberRow, domain: "" }] }],
    ["a blank reason", { exclusionsJson: [{ ...memberRow, note: "  " }] }],
    [
      "a negative lock version",
      { exclusionsJson: [{ ...memberRow, lockVersion: -1 }] },
    ],
    [
      "a time that is not a time",
      { exclusionsJson: [{ ...memberRow, createdAt: "later" }] },
    ],
    [
      "an extra key on an exclusion",
      { exclusionsJson: [{ ...memberRow, extra: true }] },
    ],
    [
      "the client exclusion after another",
      { exclusionsJson: [memberRow, clientRow] },
    ],
    [
      "two client exclusions",
      {
        exclusionsJson: [
          clientRow,
          { ...clientRow, exclusionId: ids.exclusion },
        ],
      },
    ],
    [
      "the same exclusion twice",
      { exclusionsJson: [memberRow, memberRow], matchesJson: [] },
    ],
    [
      "a match that names an unknown exclusion",
      {
        matchesJson: [
          {
            exclusionId: "99999999-9999-4999-8999-999999999999",
            targetCompanyId: ids.target,
          },
        ],
      },
    ],
    [
      "a company matched twice",
      {
        matchesJson: [
          { exclusionId: ids.client, targetCompanyId: ids.target },
          { exclusionId: ids.exclusion, targetCompanyId: ids.target },
        ],
      },
    ],
    [
      "an exclusion first matching more companies than it covers",
      {
        matchesJson: [
          { exclusionId: ids.exclusion, targetCompanyId: ids.target },
        ],
      },
    ],
    [
      "a match with an extra key",
      {
        matchesJson: [
          { exclusionId: ids.client, extra: 1, targetCompanyId: ids.target },
        ],
      },
    ],
    ["a match list that is not a list", { matchesJson: {} }],
    ["an exclusion list that is not a list", { exclusionsJson: {} }],
  ] as const)("refuses %s", async (_name, change) => {
    const { port } = repository([{ ...loaded, ...change }]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses an answer that is not exactly one row", async () => {
    for (const rows of [[], [loaded, loaded], {}, null]) {
      const { port } = repository(rows);
      await expect(read(port)).rejects.toThrow("database unavailable");
    }
  });

  it("reads a truncated list whose first match was cut off", async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      ...memberRow,
      exclusionId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    }));
    const { port } = repository([
      {
        exclusionsJson: many,
        matchesJson: [
          {
            exclusionId: "99999999-9999-4999-8999-999999999999",
            targetCompanyId: ids.target,
          },
        ],
        outcome: "loaded",
        truncated: true,
      },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: { truncated: true },
    });
  });

  it("refuses more exclusions than the door lists", async () => {
    const many = Array.from({ length: 201 }, (_, index) => ({
      ...memberRow,
      exclusionId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    }));
    const { port } = repository([
      { ...loaded, exclusionsJson: many, matchesJson: [] },
    ]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingExclusionQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingExclusionRepository(execute, error);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });
});

const typedCommand = {
  ...actor,
  correlationId: ids.correlation,
  idempotencyKey: ids.key,
  note: "No poaching agreement",
  roleId: ids.role,
  subject: {
    displayName: "Partner Co",
    domain: "partner.example.test",
    source: "typed",
  },
} as const;
const listedCommand = {
  ...typedCommand,
  note: null,
  subject: { source: "listed", targetCompanyId: ids.target },
} as const;
const added = {
  cancelledSearchCount: 1,
  exclusionId: ids.exclusion,
  lockVersion: 0,
  matchedCount: 2,
  outcome: "excluded",
  wasReplayed: false,
};
const empty = {
  cancelledSearchCount: null,
  exclusionId: null,
  lockVersion: null,
  matchedCount: null,
  wasReplayed: false,
};

describe("autonomous sourcing exclusion add", () => {
  it("sends a typed name with its website and reads the effect", async () => {
    const { execute, port } = repository([added]);
    expect(await port.addAutonomousSourcingExclusion(typedCommand)).toEqual({
      cancelledSearchCount: 1,
      exclusionId: ids.exclusion,
      lockVersion: BigInt(0),
      matchedCount: 2,
      outcome: "excluded",
      wasReplayed: false,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      null,
      "Partner Co",
      "partner.example.test",
      "No poaching agreement",
      ids.key,
      ids.correlation,
    ]);
  });

  it("sends a listed company with no name and no website", async () => {
    const { execute, port } = repository([added]);
    await port.addAutonomousSourcingExclusion(listedCommand);
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.target,
      null,
      null,
      null,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads a replay and an already excluded answer", async () => {
    for (const row of [
      { ...added, outcome: "replayed", wasReplayed: true },
      {
        ...added,
        cancelledSearchCount: 0,
        matchedCount: 0,
        outcome: "already_excluded",
      },
    ]) {
      const { port } = repository([row]);
      expect(
        await port.addAutonomousSourcingExclusion(typedCommand),
      ).toMatchObject({ outcome: row.outcome, wasReplayed: row.wasReplayed });
    }
  });

  it("reads every refusal that carries nothing", async () => {
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_found",
      "name_invalid",
      "idempotency_conflict",
    ] as const) {
      const { port } = repository([{ ...empty, outcome }]);
      expect(await port.addAutonomousSourcingExclusion(typedCommand)).toEqual({
        ...empty,
        outcome,
      });
    }
  });

  it("refuses a refusal that carries an exclusion", async () => {
    const { port } = repository([
      { ...empty, exclusionId: ids.exclusion, outcome: "name_invalid" },
    ]);
    await expect(
      port.addAutonomousSourcingExclusion(typedCommand),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["a replay flag that disagrees", { wasReplayed: true }],
    ["a replay that is not flagged", { outcome: "replayed" }],
    ["an extra key", { extra: 1 }],
    ["a missing exclusion", { exclusionId: null }],
    ["a negative count", { matchedCount: -1 }],
    ["a search count that is not a number", { cancelledSearchCount: "1" }],
    [
      "an already excluded answer that settled a search",
      { outcome: "already_excluded", cancelledSearchCount: 1 },
    ],
    [
      "an already excluded answer that covers a company",
      { outcome: "already_excluded", cancelledSearchCount: 0, matchedCount: 1 },
    ],
  ] as const)("refuses %s", async (_name, change) => {
    const { port } = repository([{ ...added, ...change }]);
    await expect(
      port.addAutonomousSourcingExclusion(typedCommand),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an answer that is not exactly one row", async () => {
    for (const rows of [[], [added, added]]) {
      const { port } = repository(rows);
      await expect(
        port.addAutonomousSourcingExclusion(typedCommand),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("refuses a command with a bad identifier or subject before any query", async () => {
    const { execute, port } = repository([added]);
    for (const command of [
      { ...typedCommand, roleId: "x" },
      { ...typedCommand, actorMemberId: "x" },
      { ...typedCommand, actorAuthUserId: "x" },
      { ...typedCommand, idempotencyKey: "x" },
      { ...typedCommand, correlationId: "x" },
      { ...listedCommand, subject: { source: "listed", targetCompanyId: "x" } },
      {
        ...typedCommand,
        subject: { displayName: 3, domain: null, source: "typed" },
      },
      {
        ...typedCommand,
        subject: { displayName: "A Name", domain: 3, source: "typed" },
      },
      { ...typedCommand, note: 3 },
      { ...typedCommand, subject: { source: "other" } },
    ]) {
      await expect(
        port.addAutonomousSourcingExclusion(
          command as unknown as Parameters<
            typeof port.addAutonomousSourcingExclusion
          >[0],
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingExclusionQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingExclusionRepository(execute, error);
    await expect(
      port.addAutonomousSourcingExclusion(typedCommand),
    ).rejects.toThrow("database unavailable");
  });
});

const liftCommand = {
  ...actor,
  correlationId: ids.correlation,
  exclusionId: ids.exclusion,
  expectedLockVersion: BigInt(2),
  idempotencyKey: ids.key,
  roleId: ids.role,
} as const;

describe("autonomous sourcing exclusion lift", () => {
  it("sends the lock version the page showed and reads the new one", async () => {
    const { execute, port } = repository([
      { lockVersion: 3, outcome: "lifted", wasReplayed: false },
    ]);
    expect(await port.liftAutonomousSourcingExclusion(liftCommand)).toEqual({
      lockVersion: BigInt(3),
      outcome: "lifted",
      wasReplayed: false,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.exclusion,
      BigInt(2),
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads the answers that carry the exclusion's lock version", async () => {
    for (const outcome of [
      "unchanged",
      "exclusion_locked",
      "state_conflict",
      "idempotency_conflict",
    ] as const) {
      const { port } = repository([
        { lockVersion: 0, outcome, wasReplayed: false },
      ]);
      expect(await port.liftAutonomousSourcingExclusion(liftCommand)).toEqual({
        lockVersion: BigInt(0),
        outcome,
        wasReplayed: false,
      });
    }
    const { port } = repository([
      { lockVersion: 1, outcome: "replayed", wasReplayed: true },
    ]);
    expect(await port.liftAutonomousSourcingExclusion(liftCommand)).toEqual({
      lockVersion: BigInt(1),
      outcome: "replayed",
      wasReplayed: true,
    });
  });

  it("reads the refusals that carry nothing", async () => {
    for (const outcome of [
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_found",
    ] as const) {
      const { port } = repository([
        { lockVersion: null, outcome, wasReplayed: false },
      ]);
      expect(await port.liftAutonomousSourcingExclusion(liftCommand)).toEqual({
        lockVersion: null,
        outcome,
        wasReplayed: false,
      });
    }
  });

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["a refusal that carries a version", { outcome: "not_found" }],
    ["a lift with no version", { lockVersion: null }],
    ["a lift at version 0", { lockVersion: 0 }],
    ["a replay flag that disagrees", { wasReplayed: true }],
    ["an extra key", { extra: 1 }],
  ] as const)("refuses %s", async (_name, change) => {
    const { port } = repository([
      { lockVersion: 3, outcome: "lifted", wasReplayed: false, ...change },
    ]);
    await expect(
      port.liftAutonomousSourcingExclusion(liftCommand),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses a command with a bad identifier or lock version before any query", async () => {
    const { execute, port } = repository([
      { lockVersion: 3, outcome: "lifted", wasReplayed: false },
    ]);
    for (const command of [
      { ...liftCommand, exclusionId: "x" },
      { ...liftCommand, roleId: "x" },
      { ...liftCommand, idempotencyKey: "x" },
      { ...liftCommand, expectedLockVersion: BigInt(-1) },
      { ...liftCommand, expectedLockVersion: 2 },
    ]) {
      await expect(
        port.liftAutonomousSourcingExclusion(
          command as unknown as Parameters<
            typeof port.liftAutonomousSourcingExclusion
          >[0],
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingExclusionQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingExclusionRepository(execute, error);
    await expect(
      port.liftAutonomousSourcingExclusion(liftCommand),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing exclusion runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";

  it("keeps the read, the add and the lift to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingExclusions(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.addAutonomousSourcingExclusion(typedCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.liftAutonomousSourcingExclusion(liftCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses all three on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingExclusions(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.addAutonomousSourcingExclusion(typedCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.liftAutonomousSourcingExclusion(liftCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
