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
  createAutonomousSourcingLearningsRepository,
  type AutonomousSourcingLearningsQueryExecutor,
} from "../src/autonomous-sourcing-learnings-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  correlation: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  decision: "33333333-3333-4333-8333-333333333333",
  decisionTwo: "44444444-4444-4444-8444-444444444444",
  key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  lineOne: "11111111-1111-4111-8111-111111111111",
  lineTwo: "22222222-2222-4222-8222-222222222222",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  version: "55555555-5555-4555-8555-555555555555",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const decisionRow = {
  decidedAt: "2026-11-20T10:00:00.123456+00:00",
  decision: "rejected",
  decisionId: ids.decision,
  judgeVerdict: "strong",
  note: null,
  quickPicks: ["wrong_level"],
  superseded: true,
};
const agentLine = {
  createdByName: null,
  decisions: [decisionRow],
  editedFromLineId: null,
  lineId: ids.lineOne,
  ordinal: 0,
  originKind: "agent",
  stableKey: "agent:1",
  text: "Prefers a platform background",
};
const humanLine = {
  createdByName: "Active Member",
  decisions: [],
  editedFromLineId: ids.lineOne,
  lineId: ids.lineTwo,
  ordinal: 1,
  originKind: "human",
  stableKey: "agent:2",
  text: "Likes people who have been on call",
};
const learnings = {
  createdAt: "2026-11-20T12:00:00+00:00",
  createdByName: "Active Member",
  examples: [{ decisionId: ids.decision, kind: "reject", ordinal: 0 }],
  limits: { examples: 10, lineMaxLength: 300, lines: 15 },
  lines: [agentLine, humanLine],
  lockVersion: 2,
  source: "human_edit",
  versionId: ids.version,
  versionNumber: 2,
};
const emptyLearnings = {
  createdAt: null,
  createdByName: null,
  examples: [],
  limits: { examples: 10, lineMaxLength: 300, lines: 15 },
  lines: [],
  lockVersion: 0,
  source: null,
  versionId: null,
  versionNumber: null,
};
const loaded = { learningsJson: learnings, outcome: "loaded" };

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingLearningsQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingLearningsRepository(execute, error),
  };
}
const read = (port: ReturnType<typeof repository>["port"]) =>
  port.loadAutonomousSourcingLearnings(actor, ids.role);

describe("autonomous sourcing learnings read", () => {
  it("reads each line with its origin, its author and the decisions it cites", async () => {
    const { execute, port } = repository([loaded]);

    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        createdAt: new Date("2026-11-20T12:00:00Z"),
        createdByName: "Active Member",
        examples: [{ decisionId: ids.decision, kind: "reject", ordinal: 0 }],
        limits: { examples: 10, lineMaxLength: 300, lines: 15 },
        lines: [
          {
            createdByName: null,
            decisions: [
              {
                decidedAt: new Date("2026-11-20T10:00:00.123Z"),
                decision: "rejected",
                decisionId: ids.decision,
                judgeVerdict: "strong",
                note: null,
                quickPicks: ["wrong_level"],
                superseded: true,
              },
            ],
            editedFromLineId: null,
            lineId: ids.lineOne,
            ordinal: 0,
            originKind: "agent",
            stableKey: "agent:1",
            text: "Prefers a platform background",
          },
          {
            createdByName: "Active Member",
            decisions: [],
            editedFromLineId: ids.lineOne,
            lineId: ids.lineTwo,
            ordinal: 1,
            originKind: "human",
            stableKey: "agent:2",
            text: "Likes people who have been on call",
          },
        ],
        lockVersion: 2n,
        source: "human_edit",
        versionId: ids.version,
        versionNumber: 2,
      },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("calls the read door with the pair and the Role, and nothing else", async () => {
    const { execute, port } = repository([loaded]);
    await read(port);
    const [strings, ...values] = execute.mock.calls[0]!;
    const sql = strings.join("?");
    expect(sql).toContain("private.load_autonomous_sourcing_learnings_v2(");
    expect(sql).not.toMatch(/\bapp\./u);
    expect(values).toEqual([ids.member, ids.user, ids.role]);
  });

  it("normalizes the identifiers it sends", async () => {
    const { execute, port } = repository([loaded]);
    await port.loadAutonomousSourcingLearnings(
      {
        actorAuthUserId: ids.user.toUpperCase(),
        actorMemberId: ids.member.toUpperCase(),
      },
      ids.role.toUpperCase(),
    );
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
    ]);
  });

  it("reads a Role with no learnings as lock version 0 and no lines", async () => {
    const { port } = repository([
      { learningsJson: emptyLearnings, outcome: "loaded" },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: {
        createdAt: null,
        examples: [],
        lines: [],
        lockVersion: 0n,
        source: null,
        versionId: null,
        versionNumber: null,
      },
    });
  });

  it("reads an agent version, which has no author", async () => {
    const { port } = repository([
      {
        learningsJson: {
          ...learnings,
          createdByName: null,
          lines: [agentLine],
          lockVersion: 1,
          source: "agent",
          versionNumber: 1,
        },
        outcome: "loaded",
      },
    ]);
    expect(await read(port)).toMatchObject({
      outcome: "loaded",
      view: { createdByName: null, source: "agent", versionNumber: 1 },
    });
  });

  it("reads a decision with no verdict and a note", async () => {
    const { port } = repository([
      {
        learningsJson: {
          ...learnings,
          lines: [
            {
              ...agentLine,
              decisions: [
                {
                  ...decisionRow,
                  judgeVerdict: null,
                  note: "Wrong city entirely",
                  quickPicks: [],
                },
              ],
            },
          ],
        },
        outcome: "loaded",
      },
    ]);
    const result = await read(port);
    expect(result).toMatchObject({
      view: {
        lines: [
          {
            decisions: [
              {
                judgeVerdict: null,
                note: "Wrong city entirely",
                quickPicks: [],
              },
            ],
          },
        ],
      },
    });
  });

  it("returns a refusal that carries nothing", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = repository([{ learningsJson: null, outcome }]);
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
      port.loadAutonomousSourcingLearnings(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingLearnings(
        { actorAuthUserId: "x", actorMemberId: ids.member },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  const withView = (patch: Record<string, unknown>) => ({
    learningsJson: { ...learnings, ...patch },
    outcome: "loaded",
  });
  const withLine = (patch: Record<string, unknown>) =>
    withView({ lines: [{ ...agentLine, ...patch }] });
  const withDecision = (patch: Record<string, unknown>) =>
    withLine({ decisions: [{ ...decisionRow, ...patch }] });

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["a missing key", { learningsJson: undefined }],
    ["an extra key", { extra: 1 }],
    ["a view with an extra key", withView({ extra: 1 })],
    ["a view with a missing key", withView({ examples: undefined })],
    ["a source it does not know", withView({ source: "robot" })],
    [
      "an agent version that names an author",
      withView({ source: "agent", lines: [agentLine] }),
    ],
    ["a Member version that names nobody", withView({ createdByName: null })],
    ["a version number of zero", withView({ versionNumber: 0 })],
    ["a lock version of zero on a version", withView({ lockVersion: 0 })],
    [
      "a version with no id but a lock version",
      withView({ ...emptyLearnings, lockVersion: 1 }),
    ],
    [
      "a Role with no version that has lines",
      withView({ ...emptyLearnings, lines: [agentLine] }),
    ],
    [
      "a limit of zero lines",
      withView({ limits: { examples: 10, lineMaxLength: 300, lines: 0 } }),
    ],
    [
      "a limit over the ceiling",
      withView({ limits: { examples: 10, lineMaxLength: 300, lines: 51 } }),
    ],
    [
      "a line length that is not the table's",
      withView({ limits: { examples: 10, lineMaxLength: 200, lines: 15 } }),
    ],
    ["a limits object with an extra key", withView({ limits: { lines: 15 } })],
    [
      "more lines than the ceiling",
      withView({
        lines: Array.from({ length: 51 }, (_, index) => ({
          ...agentLine,
          lineId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          ordinal: index,
          stableKey: `agent:${index}`,
          text: `Line ${index}`,
        })),
      }),
    ],
    ["a line that is out of place", withLine({ ordinal: 1 })],
    [
      "a line with an origin it does not know",
      withLine({ originKind: "robot" }),
    ],
    ["a line with an id that is not a UUID", withLine({ lineId: "x" })],
    ["a line with an empty stable key", withLine({ stableKey: "" })],
    [
      "a line with a stable key over 100 characters",
      withLine({ stableKey: "k".repeat(101) }),
    ],
    ["a line with untrimmed text", withLine({ text: " padded" })],
    ["a line with empty text", withLine({ text: "" })],
    [
      "a line with text over 300 characters",
      withLine({ text: "x".repeat(301) }),
    ],
    [
      "an agent line that names an author",
      withLine({ createdByName: "Active Member" }),
    ],
    [
      "a human line that names nobody",
      withLine({ createdByName: null, originKind: "human" }),
    ],
    ["a line with an extra key", withLine({ extra: 1 })],
    ["a line with a profile link", withLine({ profileUrl: "https://x.test" })],
    ["a line whose decisions are not a list", withLine({ decisions: null })],
    [
      "a line that cites the same decision twice",
      withLine({ decisions: [decisionRow, decisionRow] }),
    ],
    ["a decision with an extra key", withDecision({ candidateName: "Zed" })],
    ["a decision with an unknown outcome", withDecision({ decision: "maybe" })],
    [
      "a decision with an unknown quick pick",
      withDecision({ quickPicks: ["x"] }),
    ],
    [
      "a decision with a repeated quick pick",
      withDecision({ quickPicks: ["wrong_level", "wrong_level"] }),
    ],
    [
      "a decision with an unknown verdict",
      withDecision({ judgeVerdict: "yes" }),
    ],
    ["a decision with a blank note", withDecision({ note: "" })],
    [
      "a decision with a date that is not one",
      withDecision({ decidedAt: "x" }),
    ],
    [
      "a rejection with no pick and no note",
      withDecision({ note: null, quickPicks: [] }),
    ],
    [
      "a decision with a superseded flag that is not a boolean",
      withDecision({ superseded: 1 }),
    ],
    [
      "an example with an unknown kind",
      withView({
        examples: [{ decisionId: ids.decision, kind: "x", ordinal: 0 }],
      }),
    ],
    [
      "an example that is out of place",
      withView({
        examples: [{ decisionId: ids.decision, kind: "reject", ordinal: 1 }],
      }),
    ],
    [
      "an example with an extra key",
      withView({
        examples: [
          { decisionId: ids.decision, extra: 1, kind: "reject", ordinal: 0 },
        ],
      }),
    ],
    [
      "the same decision as two examples",
      withView({
        examples: [
          { decisionId: ids.decision, kind: "reject", ordinal: 0 },
          { decisionId: ids.decision, kind: "approval", ordinal: 1 },
        ],
      }),
    ],
    [
      "two lines with one id",
      withView({ lines: [agentLine, { ...humanLine, lineId: ids.lineOne }] }),
    ],
    [
      "two lines with one stable key",
      withView({ lines: [agentLine, { ...humanLine, stableKey: "agent:1" }] }),
    ],
  ])("refuses %s", async (_label, patch) => {
    const rows =
      Object.hasOwn(patch, "learningsJson") ||
      Object.hasOwn(patch, "outcome") ||
      Object.hasOwn(patch, "extra")
        ? [{ ...loaded, ...patch }]
        : [patch];
    const { port } = repository(rows);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses more than one row and no row", async () => {
    await expect(read(repository([loaded, loaded]).port)).rejects.toThrow(
      "database unavailable",
    );
    await expect(read(repository([]).port)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingLearningsQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingLearningsRepository(execute, error);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });
});

const command = {
  ...actor,
  correlationId: ids.correlation,
  expectedLockVersion: 2n,
  expectedVersionId: ids.version,
  idempotencyKey: ids.key,
  lines: [
    { sourceLineId: ids.lineOne, text: "Prefers a platform background" },
    { sourceLineId: null, text: "Likes people who have been on call" },
  ],
  roleId: ids.role,
};
const editedRow = {
  lineLimit: 15,
  lockVersion: 3,
  outcome: "edited",
  versionId: ids.version,
  versionNumber: 3,
  wasReplayed: false,
};
const edit = (port: ReturnType<typeof repository>["port"]) =>
  port.editAutonomousSourcingLearnings(command);

describe("autonomous sourcing learnings edit", () => {
  it("sends the pair, the Role, what was read, the whole list and the keys", async () => {
    const { execute, port } = repository([editedRow]);
    expect(await edit(port)).toEqual({
      lineLimit: 15,
      lockVersion: 3n,
      outcome: "edited",
      versionId: ids.version,
      versionNumber: 3,
      wasReplayed: false,
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    const sql = strings.join("?");
    expect(sql).toContain("private.edit_autonomous_sourcing_learnings(");
    expect(sql).toContain("::pg_catalog.jsonb");
    expect(sql).toContain("::pg_catalog.int8");
    expect(sql).not.toMatch(/\bapp\./u);
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.version,
      2n,
      JSON.stringify(command.lines),
      ids.key,
      ids.correlation,
    ]);
  });

  it("sends null for a Role that had no version, and lower-cases every id", async () => {
    const { execute, port } = repository([editedRow]);
    await port.editAutonomousSourcingLearnings({
      ...command,
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
      expectedLockVersion: 0n,
      expectedVersionId: null,
      idempotencyKey: ids.key.toUpperCase(),
      lines: [{ sourceLineId: ids.lineOne.toUpperCase(), text: "One" }],
      roleId: ids.role.toUpperCase(),
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values[3]).toBeNull();
    expect(values[4]).toBe(0n);
    expect(values[5]).toBe(
      JSON.stringify([{ sourceLineId: ids.lineOne, text: "One" }]),
    );
    expect(values.slice(0, 3)).toEqual([ids.member, ids.user, ids.role]);
    expect(values[6]).toBe(ids.key);
  });

  it.each([
    ["replayed", { ...editedRow, outcome: "replayed", wasReplayed: true }],
    ["unchanged", { ...editedRow, outcome: "unchanged" }],
    ["stale", { ...editedRow, lockVersion: 4, outcome: "stale" }],
  ] as const)("reads %s with the version in force", async (outcome, row) => {
    const { port } = repository([row]);
    expect(await edit(port)).toMatchObject({
      outcome,
      versionId: ids.version,
      versionNumber: 3,
      wasReplayed: outcome === "replayed",
    });
  });

  it("reads an empty list on a Role with no version as unchanged at lock 0", async () => {
    const { port } = repository([
      {
        lineLimit: 15,
        lockVersion: 0,
        outcome: "unchanged",
        versionId: null,
        versionNumber: null,
        wasReplayed: false,
      },
    ]);
    expect(await edit(port)).toEqual({
      lineLimit: 15,
      lockVersion: 0n,
      outcome: "unchanged",
      versionId: null,
      versionNumber: null,
      wasReplayed: false,
    });
  });

  it("reads too_many_lines with the limit and nothing else", async () => {
    const { port } = repository([
      {
        lineLimit: 3,
        lockVersion: null,
        outcome: "too_many_lines",
        versionId: null,
        versionNumber: null,
        wasReplayed: false,
      },
    ]);
    expect(await edit(port)).toEqual({
      lineLimit: 3,
      lockVersion: null,
      outcome: "too_many_lines",
      versionId: null,
      versionNumber: null,
      wasReplayed: false,
    });
  });

  it.each([
    ["actor_forbidden", null],
    ["invalid_request", null],
    ["invalid_request", 15],
    ["role_not_found", 15],
    ["idempotency_conflict", 15],
  ] as const)(
    "reads %s that carries no version",
    async (outcome, lineLimit) => {
      const { port } = repository([
        {
          lineLimit,
          lockVersion: null,
          outcome,
          versionId: null,
          versionNumber: null,
          wasReplayed: false,
        },
      ]);
      expect(await edit(port)).toMatchObject({ lineLimit, outcome });
    },
  );

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["a replay flag that disagrees", { wasReplayed: true }],
    ["a replayed outcome that is not flagged", { outcome: "replayed" }],
    ["a limit of zero", { lineLimit: 0 }],
    ["a limit over the ceiling", { lineLimit: 51 }],
    ["an edit with no limit", { lineLimit: null }],
    ["an edit with no lock version", { lockVersion: null }],
    ["an edit at lock version 0", { lockVersion: 0 }],
    ["an edit with no version id", { versionId: null }],
    ["an edit with no version number", { versionNumber: null }],
    ["a version number of zero", { versionNumber: 0 }],
    ["a version id that is not a UUID", { versionId: "x" }],
    ["an extra key", { extra: 1 }],
    [
      "a refusal that names a version",
      { lineLimit: null, outcome: "actor_forbidden" },
    ],
    [
      "too many lines with no limit",
      { lineLimit: null, outcome: "too_many_lines" },
    ],
    [
      "too many lines that names a version",
      { lockVersion: null, outcome: "too_many_lines", versionNumber: null },
    ],
    [
      "an unknown Role that carries no limit",
      {
        lineLimit: null,
        lockVersion: null,
        outcome: "role_not_found",
        versionId: null,
        versionNumber: null,
      },
    ],
    ["a conflict that names a version", { outcome: "idempotency_conflict" }],
    [
      "an edit with no version at lock 0",
      { lockVersion: 0, versionId: null, versionNumber: null },
    ],
  ])("refuses %s", async (_label, patch) => {
    const { port } = repository([{ ...editedRow, ...patch }]);
    await expect(edit(port)).rejects.toThrow("database unavailable");
  });

  it("refuses more than one row and no row", async () => {
    await expect(edit(repository([editedRow, editedRow]).port)).rejects.toThrow(
      "database unavailable",
    );
    await expect(edit(repository([]).port)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["an actor id", { actorMemberId: "x" }],
    ["an auth user id", { actorAuthUserId: "x" }],
    ["a Role id", { roleId: "x" }],
    ["an idempotency key", { idempotencyKey: "x" }],
    ["a correlation id", { correlationId: "x" }],
    ["an expected version id", { expectedVersionId: "x" }],
    ["a negative lock version", { expectedLockVersion: -1n }],
    [
      "a lock version that is not a bigint",
      { expectedLockVersion: 1 as never },
    ],
    ["a source line id", { lines: [{ sourceLineId: "x", text: "One" }] }],
    [
      "a line with an extra key",
      { lines: [{ extra: 1, sourceLineId: null, text: "One" }] as never },
    ],
    ["a line without a text", { lines: [{ sourceLineId: null }] as never }],
    [
      "a line with a text that is not a string",
      { lines: [{ sourceLineId: null, text: 1 }] as never },
    ],
    ["lines that are not a list", { lines: "x" as never }],
    [
      "more than fifty lines",
      {
        lines: Array.from({ length: 51 }, (_, index) => ({
          sourceLineId: null,
          text: `Line ${index}`,
        })),
      },
    ],
  ])("refuses %s before any query", async (_label, patch) => {
    const { execute, port } = repository([editedRow]);
    await expect(
      port.editAutonomousSourcingLearnings({ ...command, ...patch }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingLearningsQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingLearningsRepository(execute, error);
    await expect(edit(port)).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing learnings runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";

  it("keeps the read and the edit to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingLearnings(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.editAutonomousSourcingLearnings(command),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses both on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingLearnings(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.editAutonomousSourcingLearnings(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
