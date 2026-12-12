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
  createAutonomousSourcingRoleBrainSuggestionsRepository,
  createAutonomousSourcingRoleBrainSuggestionsWorkerRepository,
  type AutonomousSourcingRoleBrainSuggestionQueryExecutor,
} from "../src/autonomous-sourcing-role-brain-suggestion-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  correlation: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  decision: "33333333-3333-4333-8333-333333333333",
  decisionTwo: "44444444-4444-4444-8444-444444444444",
  key: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  roleTwo: "cccccccc-cccc-4ccc-8ccc-cccccccccccd",
  suggestion: "11111111-1111-4111-8111-111111111111",
  suggestionTwo: "22222222-2222-4222-8222-222222222222",
  user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  version: "55555555-5555-4555-8555-555555555555",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

const approvalRow = {
  decidedAt: "2026-11-20T10:00:00.123456+00:00",
  decision: "approved",
  decisionId: ids.decision,
  judgeVerdict: "no",
  note: null,
  quickPicks: [],
  rejectSample: true,
  superseded: false,
};
const rejectionRow = {
  decidedAt: "2026-11-20T09:00:00+00:00",
  decision: "rejected",
  decisionId: ids.decisionTwo,
  judgeVerdict: "strong",
  note: "Moved jobs every year",
  quickPicks: ["job_hopper"],
  rejectSample: false,
  superseded: true,
};
const mustHaveSuggestion = {
  currentEvidenceCount: 5,
  decisions: [approvalRow],
  evidenceCount: 6,
  kind: "approved_missing_must_have",
  lockVersion: 0,
  mustHave: { stableKey: "must_have:1", text: "Five years running payments" },
  outOfDate: false,
  quickPick: null,
  raisedAt: "2026-11-20T12:00:00+00:00",
  resolvedAt: null,
  resolvedByName: null,
  roleBrainVersionNumber: 2,
  status: "open",
  suggestionId: ids.suggestion,
};
const pickSuggestion = {
  ...mustHaveSuggestion,
  currentEvidenceCount: 0,
  decisions: [rejectionRow],
  evidenceCount: 5,
  kind: "rejected_meeting_all",
  mustHave: null,
  quickPick: "job_hopper",
  status: "dismissed",
  outOfDate: false,
  resolvedAt: "2026-11-21T08:00:00+00:00",
  resolvedByName: "Active Member",
  lockVersion: 1,
  suggestionId: ids.suggestionTwo,
};
const view = {
  open: [mustHaveSuggestion],
  recent: [pickSuggestion],
  roleBrain: {
    approvedVersionId: ids.version,
    approvedVersionNumber: 2,
    editPending: false,
  },
  threshold: 5,
};
const loaded = { outcome: "loaded", suggestionsJson: view };

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingRoleBrainSuggestionQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingRoleBrainSuggestionsRepository(
      execute,
      error,
    ),
  };
}
const read = (port: ReturnType<typeof repository>["port"]) =>
  port.loadAutonomousSourcingRoleBrainSuggestions(actor, ids.role);

describe("autonomous sourcing Role Brain suggestions read", () => {
  it("reads an open suggestion and a closed one with their counts, text and cited decisions", async () => {
    const { execute, port } = repository([loaded]);

    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        open: [
          {
            currentEvidenceCount: 5,
            decisions: [
              {
                decidedAt: new Date("2026-11-20T10:00:00.123Z"),
                decision: "approved",
                decisionId: ids.decision,
                judgeVerdict: "no",
                note: null,
                quickPicks: [],
                rejectSample: true,
                superseded: false,
              },
            ],
            evidenceCount: 6,
            kind: "approved_missing_must_have",
            lockVersion: 0n,
            mustHave: {
              stableKey: "must_have:1",
              text: "Five years running payments",
            },
            outOfDate: false,
            quickPick: null,
            raisedAt: new Date("2026-11-20T12:00:00Z"),
            resolvedAt: null,
            resolvedByName: null,
            roleBrainVersionNumber: 2,
            status: "open",
            suggestionId: ids.suggestion,
          },
        ],
        recent: [
          {
            currentEvidenceCount: 0,
            decisions: [
              {
                decidedAt: new Date("2026-11-20T09:00:00Z"),
                decision: "rejected",
                decisionId: ids.decisionTwo,
                judgeVerdict: "strong",
                note: "Moved jobs every year",
                quickPicks: ["job_hopper"],
                rejectSample: false,
                superseded: true,
              },
            ],
            evidenceCount: 5,
            kind: "rejected_meeting_all",
            lockVersion: 1n,
            mustHave: null,
            outOfDate: false,
            quickPick: "job_hopper",
            raisedAt: new Date("2026-11-20T12:00:00Z"),
            resolvedAt: new Date("2026-11-21T08:00:00Z"),
            resolvedByName: "Active Member",
            roleBrainVersionNumber: 2,
            status: "dismissed",
            suggestionId: ids.suggestionTwo,
          },
        ],
        roleBrain: {
          approvedVersionId: ids.version,
          approvedVersionNumber: 2,
          editPending: false,
        },
        threshold: 5,
      },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("calls the read door with the pair and the Role, and nothing else", async () => {
    const { execute, port } = repository([loaded]);
    await read(port);
    const [strings, ...values] = execute.mock.calls[0]!;
    const sql = strings.join("?");
    expect(sql).toContain(
      "private.load_autonomous_sourcing_role_brain_suggestions_v2(",
    );
    expect(sql).not.toMatch(/\bapp\./u);
    expect(values).toEqual([ids.member, ids.user, ids.role]);
  });

  it("normalizes the identifiers it sends", async () => {
    const { execute, port } = repository([loaded]);
    await port.loadAutonomousSourcingRoleBrainSuggestions(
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

  it("reads a Role with no approved Role Brain and nothing raised", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        suggestionsJson: {
          open: [],
          recent: [],
          roleBrain: {
            approvedVersionId: null,
            approvedVersionNumber: null,
            editPending: false,
          },
          threshold: 5,
        },
      },
    ]);
    expect(await read(port)).toEqual({
      outcome: "loaded",
      view: {
        open: [],
        recent: [],
        roleBrain: {
          approvedVersionId: null,
          approvedVersionNumber: null,
          editPending: false,
        },
        threshold: 5,
      },
    });
  });

  it("reads an open suggestion the approved version has left behind as out of date", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        suggestionsJson: {
          ...view,
          open: [{ ...mustHaveSuggestion, outOfDate: true }],
          roleBrain: { ...view.roleBrain, editPending: true },
        },
      },
    ]);
    expect(await read(port)).toMatchObject({
      view: {
        open: [{ outOfDate: true, status: "open" }],
        roleBrain: { editPending: true },
      },
    });
  });

  it("reads one the sweep closed as out of date, with nobody named", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        suggestionsJson: {
          ...view,
          recent: [
            {
              ...mustHaveSuggestion,
              outOfDate: true,
              resolvedAt: "2026-11-21T08:00:00+00:00",
              status: "out_of_date",
              suggestionId: ids.suggestionTwo,
            },
          ],
        },
      },
    ]);
    expect(await read(port)).toMatchObject({
      view: {
        recent: [
          { outOfDate: true, resolvedByName: null, status: "out_of_date" },
        ],
      },
    });
  });

  it("returns a refusal that carries nothing", async () => {
    for (const outcome of ["actor_forbidden", "role_not_found"] as const) {
      const { port } = repository([{ outcome, suggestionsJson: null }]);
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
      port.loadAutonomousSourcingRoleBrainSuggestions(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadAutonomousSourcingRoleBrainSuggestions(
        { actorAuthUserId: "x", actorMemberId: ids.member },
        ids.role,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  const withView = (patch: Record<string, unknown>) => ({
    outcome: "loaded",
    suggestionsJson: { ...view, ...patch },
  });
  const withOpen = (patch: Record<string, unknown>) =>
    withView({ open: [{ ...mustHaveSuggestion, ...patch }] });
  const withRecent = (patch: Record<string, unknown>) =>
    withView({ recent: [{ ...pickSuggestion, ...patch }] });
  const withDecision = (patch: Record<string, unknown>) =>
    withOpen({ decisions: [{ ...approvalRow, ...patch }] });

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["a missing key", { suggestionsJson: undefined }],
    ["an extra key", { extra: 1 }],
    ["a view with an extra key", withView({ extra: 1 })],
    ["a view with a missing key", withView({ threshold: undefined })],
    ["a threshold of one", withView({ threshold: 1 })],
    ["a threshold of 101", withView({ threshold: 101 })],
    [
      "a Role Brain part with an extra key",
      withView({ roleBrain: { ...view.roleBrain, extra: 1 } }),
    ],
    [
      "an approved version with no number",
      withView({
        roleBrain: { ...view.roleBrain, approvedVersionNumber: null },
      }),
    ],
    [
      "a number with no approved version",
      withView({ roleBrain: { ...view.roleBrain, approvedVersionId: null } }),
    ],
    [
      "an approved version of zero",
      withView({ roleBrain: { ...view.roleBrain, approvedVersionNumber: 0 } }),
    ],
    [
      "a pending flag that is not a boolean",
      withView({ roleBrain: { ...view.roleBrain, editPending: "yes" } }),
    ],
    ["an open list that is not a list", withView({ open: {} })],
    [
      "a closed suggestion among the open",
      withView({ open: [pickSuggestion] }),
    ],
    [
      "an open suggestion among the closed",
      withView({ recent: [mustHaveSuggestion] }),
    ],
    [
      "more than ten closed",
      withView({
        recent: Array.from({ length: 11 }, (_unused, index) => ({
          ...pickSuggestion,
          suggestionId: `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`,
        })),
      }),
    ],
    [
      "a suggestion listed twice",
      withView({
        recent: [{ ...pickSuggestion, suggestionId: ids.suggestion }],
      }),
    ],
    ["a suggestion with an extra key", withOpen({ extra: 1 })],
    ["a suggestion with a missing key", withOpen({ mustHave: undefined })],
    ["a kind it does not know", withOpen({ kind: "other" })],
    ["a status it does not know", withOpen({ status: "closed" })],
    [
      "an out of date suggestion that does not say so",
      withRecent({ status: "out_of_date", resolvedByName: null }),
    ],
    [
      "a dismissed suggestion that reads as out of date",
      withRecent({ outOfDate: true }),
    ],
    ["a negative lock version", withOpen({ lockVersion: -1 })],
    ["a suggestion id that is not a UUID", withOpen({ suggestionId: "x" })],
    [
      "a Role Brain version number of zero",
      withOpen({ roleBrainVersionNumber: 0 }),
    ],
    ["a must-have kind with no must-have", withOpen({ mustHave: null })],
    [
      "a must-have kind that also names a pick",
      withOpen({ quickPick: "job_hopper" }),
    ],
    ["a pick kind that names no pick", withRecent({ quickPick: null })],
    [
      "a pick kind that names a must-have",
      withRecent({ mustHave: { stableKey: "must_have:1", text: "x" } }),
    ],
    ["a pick that is not one of the five", withRecent({ quickPick: "other" })],
    [
      "a must-have with an extra key",
      withOpen({
        mustHave: { stableKey: "must_have:1", text: "x", extra: 1 },
      }),
    ],
    [
      "a must-have with no text",
      withOpen({ mustHave: { stableKey: "must_have:1", text: "" } }),
    ],
    [
      "more current evidence than evidence",
      withOpen({ currentEvidenceCount: 7 }),
    ],
    ["a negative evidence count", withOpen({ evidenceCount: -1 })],
    [
      "more decisions than the evidence",
      withOpen({
        decisions: [
          approvalRow,
          { ...approvalRow, decisionId: ids.decisionTwo },
        ],
        evidenceCount: 1,
        currentEvidenceCount: 1,
      }),
    ],
    [
      "twenty-one decisions",
      withOpen({
        evidenceCount: 21,
        currentEvidenceCount: 21,
        decisions: Array.from({ length: 21 }, (_unused, index) => ({
          ...approvalRow,
          decisionId: `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`,
        })),
      }),
    ],
    [
      "a decision listed twice",
      withOpen({ decisions: [approvalRow, approvalRow] }),
    ],
    [
      "an open suggestion that has a closing time",
      withOpen({ resolvedAt: "2026-11-21T08:00:00+00:00" }),
    ],
    [
      "a closed suggestion with no closing time",
      withRecent({ resolvedAt: null }),
    ],
    [
      "a name on an open suggestion",
      withOpen({ resolvedByName: "Active Member" }),
    ],
    [
      "a dismissed suggestion with nobody named",
      withRecent({ resolvedByName: null }),
    ],
    ["a blank name", withRecent({ resolvedByName: "" })],
    ["a decision with an extra key", withDecision({ extra: 1 })],
    [
      "a decision with a missing key",
      withDecision({ rejectSample: undefined }),
    ],
    ["a decision it does not know", withDecision({ decision: "skipped" })],
    ["a quick pick it does not know", withDecision({ quickPicks: ["bad"] })],
    [
      "a repeated quick pick",
      withDecision({ quickPicks: ["great_fit", "great_fit"] }),
    ],
    ["a verdict it does not know", withDecision({ judgeVerdict: "great" })],
    ["a blank note", withDecision({ note: "" })],
    ["a note over 2000 characters", withDecision({ note: "x".repeat(2001) })],
    [
      "a rejection with neither a pick nor a note",
      withDecision({ decision: "rejected", note: null, quickPicks: [] }),
    ],
    [
      "a reject sample that is not a boolean",
      withDecision({ rejectSample: 1 }),
    ],
    [
      "a superseded flag that is not a boolean",
      withDecision({ superseded: "no" }),
    ],
    [
      "a decision time that is not a timestamp",
      withDecision({ decidedAt: "soon" }),
    ],
    ["a decision id that is not a UUID", withDecision({ decisionId: "x" })],
  ])("refuses %s", async (_label, patch) => {
    const rows =
      "outcome" in patch || "suggestionsJson" in patch || "extra" in patch
        ? [{ ...loaded, ...patch }]
        : [patch];
    const { port } = repository(rows);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("refuses more than one row", async () => {
    const { port } = repository([loaded, loaded]);
    await expect(read(port)).rejects.toThrow("database unavailable");
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingRoleBrainSuggestionQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingRoleBrainSuggestionsRepository(
      execute,
      error,
    );
    await expect(read(port)).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing Role Brain suggestion resolve", () => {
  const command = {
    ...actor,
    correlationId: ids.correlation,
    expectedLockVersion: 0n,
    idempotencyKey: ids.key,
    resolution: "dismissed" as const,
    roleId: ids.role,
    suggestionId: ids.suggestion,
  };
  const resolvedRow = {
    lockVersion: 1,
    outcome: "resolved",
    status: "dismissed",
    wasReplayed: false,
  };
  const resolve = (
    port: ReturnType<typeof repository>["port"],
    patch: Record<string, unknown> = {},
  ) =>
    port.resolveAutonomousSourcingRoleBrainSuggestion({
      ...command,
      ...patch,
    } as typeof command);

  it("calls the door with the pair, the Role, the suggestion, the resolution and the lock", async () => {
    const { execute, port } = repository([resolvedRow]);
    expect(await resolve(port)).toEqual({
      lockVersion: 1n,
      outcome: "resolved",
      status: "dismissed",
      wasReplayed: false,
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "private.resolve_autonomous_sourcing_role_brain_suggestion(",
    );
    expect(strings.join("?")).not.toMatch(/\bapp\./u);
    expect(values).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.suggestion,
      "dismissed",
      0n,
      ids.key,
      ids.correlation,
    ]);
  });

  it("normalizes the identifiers it sends", async () => {
    const { execute, port } = repository([resolvedRow]);
    await resolve(port, {
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
      correlationId: ids.correlation.toUpperCase(),
      idempotencyKey: ids.key.toUpperCase(),
      roleId: ids.role.toUpperCase(),
      suggestionId: ids.suggestion.toUpperCase(),
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.suggestion,
      "dismissed",
      0n,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads Mark done and a replay of it", async () => {
    const { port } = repository([
      {
        lockVersion: 4,
        outcome: "replayed",
        status: "done",
        wasReplayed: true,
      },
    ]);
    expect(await resolve(port, { resolution: "done" })).toEqual({
      lockVersion: 4n,
      outcome: "replayed",
      status: "done",
      wasReplayed: true,
    });
  });

  it.each([
    ["already_resolved", "done", 3],
    ["already_resolved", "out_of_date", 2],
    ["stale", "open", 0],
    ["stale", "open", 7],
    ["out_of_date", "out_of_date", 1],
  ] as const)(
    "reads %s with the status %s it found",
    async (outcome, status, lockVersion) => {
      const { port } = repository([
        { lockVersion, outcome, status, wasReplayed: false },
      ]);
      expect(await resolve(port)).toEqual({
        lockVersion: BigInt(lockVersion),
        outcome,
        status,
        wasReplayed: false,
      });
    },
  );

  it.each([
    "not_found",
    "role_not_found",
    "idempotency_conflict",
    "actor_forbidden",
    "invalid_request",
  ] as const)("reads %s as a refusal with no state", async (outcome) => {
    const { port } = repository([
      { lockVersion: null, outcome, status: null, wasReplayed: false },
    ]);
    expect(await resolve(port)).toEqual({
      lockVersion: null,
      outcome,
      status: null,
      wasReplayed: false,
    });
  });

  it.each([
    ["an outcome it does not know", { outcome: "other" }],
    ["an extra key", { extra: 1 }],
    ["a missing key", { wasReplayed: undefined }],
    ["a resolved row that was replayed", { wasReplayed: true }],
    ["a replayed row that was not", { outcome: "replayed" }],
    ["a resolved row with another status than asked", { status: "done" }],
    ["a resolved row that is open", { status: "open" }],
    ["a resolved row with no lock version", { lockVersion: null }],
    ["a resolved row at lock version zero", { lockVersion: 0 }],
    [
      "an already resolved row that is open",
      { outcome: "already_resolved", status: "open" },
    ],
    [
      "an already resolved row with no status",
      { outcome: "already_resolved", status: null },
    ],
    ["a stale row that is closed", { outcome: "stale", status: "done" }],
    [
      "a stale row with no lock version",
      { outcome: "stale", status: "open", lockVersion: null },
    ],
    [
      "an out of date row with another status",
      { outcome: "out_of_date", status: "done" },
    ],
    [
      "a not found row that carries a status",
      { outcome: "not_found", lockVersion: null },
    ],
    [
      "a refusal that carries a lock version",
      { outcome: "actor_forbidden", status: null },
    ],
    ["a status it does not know", { status: "closed" }],
    ["a lock version that is not an integer", { lockVersion: 1.5 }],
  ])("refuses %s", async (_label, patch) => {
    const { port } = repository([{ ...resolvedRow, ...patch }]);
    await expect(resolve(port)).rejects.toThrow("database unavailable");
  });

  it("refuses no row and two rows", async () => {
    await expect(resolve(repository([]).port)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      resolve(repository([resolvedRow, resolvedRow]).port),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a Member id that is not a UUID", { actorMemberId: "x" }],
    ["an auth user id that is not a UUID", { actorAuthUserId: "x" }],
    ["a Role id that is not a UUID", { roleId: "x" }],
    ["a suggestion id that is not a UUID", { suggestionId: "x" }],
    ["an idempotency key that is not a UUID", { idempotencyKey: "x" }],
    ["a correlation id that is not a UUID", { correlationId: "x" }],
    ["a resolution of open", { resolution: "open" }],
    ["a resolution of out of date", { resolution: "out_of_date" }],
    ["a lock version that is not a bigint", { expectedLockVersion: 0 }],
    ["a negative lock version", { expectedLockVersion: -1n }],
  ])("refuses %s before any query", async (_label, patch) => {
    const { execute, port } = repository([resolvedRow]);
    await expect(resolve(port, patch)).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingRoleBrainSuggestionQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingRoleBrainSuggestionsRepository(
      execute,
      error,
    );
    await expect(resolve(port)).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing Role Brain suggestion sweep", () => {
  const sweepRow = {
    evidenceAddedCount: 2,
    outOfDateCount: 1,
    raisedCount: 3,
    roleId: ids.role,
  };
  const command = { batchSize: 25, correlationId: ids.correlation };
  function worker(rows: unknown) {
    const execute = vi
      .fn<AutonomousSourcingRoleBrainSuggestionQueryExecutor>()
      .mockResolvedValue(rows);
    return {
      execute,
      port: createAutonomousSourcingRoleBrainSuggestionsWorkerRepository(
        execute,
        error,
      ),
    };
  }

  it("calls the sweep door with the batch size and the correlation id and reads each Role's counts", async () => {
    const { execute, port } = worker([
      sweepRow,
      { ...sweepRow, raisedCount: 0, roleId: ids.roleTwo },
    ]);
    expect(
      await port.raiseAutonomousSourcingRoleBrainSuggestions(command),
    ).toEqual([
      {
        evidenceAddedCount: 2,
        outOfDateCount: 1,
        raisedCount: 3,
        roleId: ids.role,
      },
      {
        evidenceAddedCount: 2,
        outOfDateCount: 1,
        raisedCount: 0,
        roleId: ids.roleTwo,
      },
    ]);
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "private.raise_autonomous_sourcing_role_brain_suggestions(",
    );
    expect(strings.join("?")).not.toMatch(/\bapp\./u);
    expect(values).toEqual([25, ids.correlation]);
  });

  it("normalizes the correlation id and reads no Role as an empty list", async () => {
    const { execute, port } = worker([]);
    expect(
      await port.raiseAutonomousSourcingRoleBrainSuggestions({
        batchSize: 1,
        correlationId: ids.correlation.toUpperCase(),
      }),
    ).toEqual([]);
    expect(execute.mock.calls[0]!.slice(1)).toEqual([1, ids.correlation]);
  });

  it.each([
    ["an extra key", [{ ...sweepRow, extra: 1 }]],
    ["a missing key", [{ ...sweepRow, raisedCount: undefined }]],
    ["a negative count", [{ ...sweepRow, raisedCount: -1 }]],
    ["a count that is not an integer", [{ ...sweepRow, outOfDateCount: 0.5 }]],
    ["a Role id that is not a UUID", [{ ...sweepRow, roleId: "x" }]],
    ["a Role answered twice", [sweepRow, sweepRow]],
    ["Roles out of order", [{ ...sweepRow, roleId: ids.roleTwo }, sweepRow]],
    ["a result that is not a list", {}],
  ])("refuses %s", async (_label, rows) => {
    const { port } = worker(rows);
    await expect(
      port.raiseAutonomousSourcingRoleBrainSuggestions(command),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses more rows than the batch", async () => {
    const { port } = worker([sweepRow, { ...sweepRow, roleId: ids.roleTwo }]);
    await expect(
      port.raiseAutonomousSourcingRoleBrainSuggestions({
        ...command,
        batchSize: 1,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a batch of none", { batchSize: 0 }],
    ["a batch of 101", { batchSize: 101 }],
    ["a batch that is not an integer", { batchSize: 1.5 }],
    ["a correlation id that is not a UUID", { correlationId: "x" }],
  ])("refuses %s before any query", async (_label, patch) => {
    const { execute, port } = worker([]);
    await expect(
      port.raiseAutonomousSourcingRoleBrainSuggestions({
        ...command,
        ...patch,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a database error", async () => {
    const execute = vi
      .fn<AutonomousSourcingRoleBrainSuggestionQueryExecutor>()
      .mockRejectedValue(new Error("boom"));
    const port = createAutonomousSourcingRoleBrainSuggestionsWorkerRepository(
      execute,
      error,
    );
    await expect(
      port.raiseAutonomousSourcingRoleBrainSuggestions(command),
    ).rejects.toThrow("database unavailable");
  });
});

describe("autonomous sourcing Role Brain suggestions runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const command = {
    ...actor,
    correlationId: ids.correlation,
    expectedLockVersion: 0n,
    idempotencyKey: ids.key,
    resolution: "dismissed" as const,
    roleId: ids.role,
    suggestionId: ids.suggestion,
  };

  it("keeps the read and the resolve to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.loadAutonomousSourcingRoleBrainSuggestions(actor, ids.role),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.resolveAutonomousSourcingRoleBrainSuggestion(command),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps the sweep to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.raiseAutonomousSourcingRoleBrainSuggestions({
          batchSize: 25,
          correlationId: ids.correlation,
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses all three on a closed handle", async () => {
    const web = createDatabase(url, { runtime: "web" });
    await web.close();
    await expect(
      web.loadAutonomousSourcingRoleBrainSuggestions(actor, ids.role),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.resolveAutonomousSourcingRoleBrainSuggestion(command),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await expect(
      worker.raiseAutonomousSourcingRoleBrainSuggestions({
        batchSize: 25,
        correlationId: ids.correlation,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
