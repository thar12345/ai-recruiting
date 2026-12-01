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

import type {
  DecideAutonomousSourcingResultCommand,
  UndoAutonomousSourcingReviewDecisionCommand,
} from "@provena/application";
import {
  autonomousSourcingDecideOutcomes,
  autonomousSourcingUndoOutcomes,
} from "@provena/domain";

import {
  createAutonomousSourcingReviewDecisionRepository,
  type AutonomousSourcingReviewDecisionQueryExecutor,
} from "../src/autonomous-sourcing/review-decision-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  candidacy: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
  correlation: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  decision: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01",
  judgement: "dddddddd-dddd-4ddd-8ddd-dddddddddd01",
  key: "11111111-1111-4111-8111-111111111111",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  read: "dddddddd-dddd-4ddd-8ddd-dddddddddd02",
  result: "22222222-2222-4222-8222-222222222222",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  undo: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02",
  user: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const decide: DecideAutonomousSourcingResultCommand = {
  ...actor,
  correlationId: ids.correlation,
  decision: "approved",
  dwellMs: 4200,
  idempotencyKey: ids.key,
  judgementId: ids.judgement,
  willingnessReadId: ids.read,
  note: null,
  queueSort: "fit",
  quickPicks: [],
  resultId: ids.result,
  roleId: ids.role,
};
const undo: UndoAutonomousSourcingReviewDecisionCommand = {
  ...actor,
  correlationId: ids.correlation,
  decisionId: ids.decision,
  idempotencyKey: ids.key,
  roleId: ids.role,
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingReviewDecisionQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingReviewDecisionRepository(
      execute,
      () => new Error("database unavailable"),
    ),
  };
}

const decideRow = (overrides: Record<string, unknown> = {}) => ({
  candidacyId: ids.candidacy,
  decisionId: ids.decision,
  outcome: "approved",
  wasReplayed: false,
  ...overrides,
});
const undoRow = (overrides: Record<string, unknown> = {}) => ({
  outcome: "undone",
  undoDecisionId: ids.undo,
  wasReplayed: false,
  ...overrides,
});
const decideRefused = (rows: unknown, given = decide) =>
  expect(
    repository(rows).port.decideAutonomousSourcingResult(given),
  ).rejects.toThrow("database unavailable");
const undoRefused = (rows: unknown, given = undo) =>
  expect(
    repository(rows).port.undoAutonomousSourcingReviewDecision(given),
  ).rejects.toThrow("database unavailable");

describe("decideAutonomousSourcingResult", () => {
  it("sends the command in lowercase as the door's thirteen arguments", async () => {
    const { execute, port } = repository([decideRow()]);
    const result = await port.decideAutonomousSourcingResult({
      ...decide,
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
      correlationId: ids.correlation.toUpperCase(),
      decision: "rejected",
      idempotencyKey: ids.key.toUpperCase(),
      judgementId: ids.judgement.toUpperCase(),
      willingnessReadId: ids.read.toUpperCase(),
      note: "Moved to a rival",
      queueSort: "willingness",
      quickPicks: ["other"],
      resultId: ids.result.toUpperCase(),
      roleId: ids.role.toUpperCase(),
    });
    expect(result).toEqual({
      candidacyId: ids.candidacy,
      decisionId: ids.decision,
      outcome: "approved",
      wasReplayed: false,
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.result,
      "rejected",
      ids.judgement,
      ids.read,
      "willingness",
      ["other"],
      "Moved to a rival",
      4200,
      ids.key,
      ids.correlation,
    ]);
  });

  it("sends the optional parts as null", async () => {
    const { execute, port } = repository([decideRow()]);
    await port.decideAutonomousSourcingResult({
      ...decide,
      dwellMs: null,
      willingnessReadId: null,
      queueSort: null,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values[6]).toBeNull();
    expect(values[7]).toBeNull();
    expect(values[10]).toBeNull();
  });

  it("reads every outcome the domain names, each with the identifiers it must carry", async () => {
    const carried: Record<string, Record<string, unknown>> = {
      actor_forbidden: { candidacyId: null, decisionId: null },
      already_decided: { candidacyId: null },
      already_in_pipeline: { candidacyId: null, decisionId: null },
      approved: {},
      employer_excluded: { candidacyId: null, decisionId: null },
      idempotency_conflict: { candidacyId: null, decisionId: null },
      invalid_request: { candidacyId: null, decisionId: null },
      mode_mismatch: { candidacyId: null, decisionId: null },
      not_found: { candidacyId: null, decisionId: null },
      not_reviewable: { candidacyId: null, decisionId: null },
      note_too_long: { candidacyId: null, decisionId: null },
      reason_invalid: { candidacyId: null, decisionId: null },
      reason_required: { candidacyId: null, decisionId: null },
      rejected: { candidacyId: null },
      role_inactive: { candidacyId: null, decisionId: null },
      stale_card: { candidacyId: null, decisionId: null },
      state_conflict: { candidacyId: null, decisionId: null },
      suppressed: { candidacyId: null, decisionId: null },
    };
    expect(Object.keys(carried).sort()).toEqual(
      [...autonomousSourcingDecideOutcomes].sort(),
    );
    for (const outcome of autonomousSourcingDecideOutcomes) {
      const result = await repository([
        decideRow({ ...carried[outcome], outcome }),
      ]).port.decideAutonomousSourcingResult(decide);
      expect(result.outcome).toBe(outcome);
    }
  });

  it("reads a replay of any outcome the door stores and of no other", async () => {
    for (const [outcome, overrides] of [
      ["approved", {}],
      ["rejected", { candidacyId: null }],
      ["already_decided", { candidacyId: null }],
      ["not_reviewable", { candidacyId: null, decisionId: null }],
      ["stale_card", { candidacyId: null, decisionId: null }],
      ["employer_excluded", { candidacyId: null, decisionId: null }],
      ["suppressed", { candidacyId: null, decisionId: null }],
      ["already_in_pipeline", { candidacyId: null, decisionId: null }],
    ] as const) {
      expect(
        await repository([
          decideRow({ ...overrides, outcome, wasReplayed: true }),
        ]).port.decideAutonomousSourcingResult(decide),
      ).toMatchObject({ outcome, wasReplayed: true });
    }
    for (const outcome of [
      "idempotency_conflict",
      "actor_forbidden",
      "mode_mismatch",
      "reason_required",
    ]) {
      await decideRefused([
        decideRow({
          candidacyId: null,
          decisionId: null,
          outcome,
          wasReplayed: true,
        }),
      ]);
    }
  });

  it("refuses an outcome outside the list and a result that is not one row of four columns", async () => {
    await decideRefused([decideRow({ outcome: "replayed" })]);
    await decideRefused([decideRow({ outcome: "done" })]);
    await decideRefused([]);
    await decideRefused([decideRow(), decideRow()]);
    await decideRefused([{ ...decideRow(), extra: 1 }]);
    await decideRefused([{ outcome: "approved" }]);
    await decideRefused(null);
  });

  it("refuses identifiers that do not fit the outcome", async () => {
    await decideRefused([decideRow({ candidacyId: null })]);
    await decideRefused([decideRow({ decisionId: null })]);
    await decideRefused([decideRow({ outcome: "rejected" })]);
    await decideRefused([
      decideRow({ candidacyId: null, decisionId: null, outcome: "rejected" }),
    ]);
    await decideRefused([
      decideRow({
        candidacyId: null,
        decisionId: null,
        outcome: "already_decided",
      }),
    ]);
    await decideRefused([decideRow({ outcome: "suppressed" })]);
    await decideRefused([
      decideRow({ candidacyId: null, outcome: "stale_card" }),
    ]);
    await decideRefused([decideRow({ decisionId: "not-a-uuid" })]);
    await decideRefused([decideRow({ wasReplayed: "no" })]);
  });

  it("refuses a malformed command before any query", async () => {
    const { execute, port } = repository([decideRow()]);
    for (const bad of [
      { ...decide, roleId: "not-a-uuid" },
      { ...decide, resultId: "" },
      { ...decide, judgementId: "x" },
      { ...decide, willingnessReadId: "x" },
      { ...decide, actorMemberId: "x" },
      { ...decide, actorAuthUserId: "" },
      { ...decide, idempotencyKey: "x" },
      { ...decide, correlationId: "x" },
      { ...decide, decision: "approval_undone" },
      { ...decide, decision: "approve" },
      { ...decide, queueSort: "newest" },
      { ...decide, quickPicks: ["salary"] },
      { ...decide, quickPicks: "wrong_level" },
      { ...decide, note: "x".repeat(2001) },
      { ...decide, dwellMs: 3_600_001 },
      { ...decide, dwellMs: -1 },
      { ...decide, dwellMs: 1.5 },
    ]) {
      await expect(
        port.decideAutonomousSourcingResult(
          bad as unknown as DecideAutonomousSourcingResultCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("turns a driver failure into the caller's error", async () => {
    const execute = vi
      .fn<AutonomousSourcingReviewDecisionQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    const port = createAutonomousSourcingReviewDecisionRepository(
      execute,
      () => new Error("database unavailable"),
    );
    await expect(port.decideAutonomousSourcingResult(decide)).rejects.toThrow(
      "database unavailable",
    );
    await expect(
      port.undoAutonomousSourcingReviewDecision(undo),
    ).rejects.toThrow("database unavailable");
  });
});

describe("undoAutonomousSourcingReviewDecision", () => {
  it("sends the command in lowercase as the door's six arguments and reads an undo", async () => {
    const { execute, port } = repository([undoRow()]);
    const result = await port.undoAutonomousSourcingReviewDecision({
      ...undo,
      actorAuthUserId: ids.user.toUpperCase(),
      actorMemberId: ids.member.toUpperCase(),
      correlationId: ids.correlation.toUpperCase(),
      decisionId: ids.decision.toUpperCase(),
      idempotencyKey: ids.key.toUpperCase(),
      roleId: ids.role.toUpperCase(),
    });
    expect(result).toEqual({
      outcome: "undone",
      undoDecisionId: ids.undo,
      wasReplayed: false,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.role,
      ids.decision,
      ids.key,
      ids.correlation,
    ]);
  });

  it("reads every outcome the domain names, an undo carrying the id and nothing else", async () => {
    for (const outcome of autonomousSourcingUndoOutcomes) {
      const result = await repository([
        undoRow({
          outcome,
          undoDecisionId: outcome === "undone" ? ids.undo : null,
        }),
      ]).port.undoAutonomousSourcingReviewDecision(undo);
      expect(result.outcome).toBe(outcome);
    }
  });

  it("reads a replay of an undo or of a stored refusal and of no other answer", async () => {
    expect(
      await repository([
        undoRow({ wasReplayed: true }),
      ]).port.undoAutonomousSourcingReviewDecision(undo),
    ).toMatchObject({ outcome: "undone", wasReplayed: true });
    expect(
      await repository([
        undoRow({
          outcome: "not_decider",
          undoDecisionId: null,
          wasReplayed: true,
        }),
      ]).port.undoAutonomousSourcingReviewDecision(undo),
    ).toMatchObject({ outcome: "not_decider", wasReplayed: true });
    await undoRefused([
      undoRow({
        outcome: "idempotency_conflict",
        undoDecisionId: null,
        wasReplayed: true,
      }),
    ]);
  });

  it("refuses an outcome outside the list, a wrong shape and an id that does not fit", async () => {
    await undoRefused([undoRow({ outcome: "replayed" })]);
    await undoRefused([]);
    await undoRefused([undoRow(), undoRow()]);
    await undoRefused([{ ...undoRow(), extra: 1 }]);
    await undoRefused([{ outcome: "undone" }]);
    await undoRefused(null);
    await undoRefused([undoRow({ undoDecisionId: null })]);
    await undoRefused([undoRow({ outcome: "superseded" })]);
    await undoRefused([undoRow({ undoDecisionId: "x" })]);
  });

  it("refuses a malformed command before any query", async () => {
    const { execute, port } = repository([undoRow()]);
    for (const bad of [
      { ...undo, roleId: "x" },
      { ...undo, decisionId: "" },
      { ...undo, actorMemberId: "x" },
      { ...undo, actorAuthUserId: "x" },
      { ...undo, idempotencyKey: "x" },
      { ...undo, correlationId: "x" },
    ]) {
      await expect(
        port.undoAutonomousSourcingReviewDecision(bad),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("review decision runtime guard", () => {
  beforeEach(() => {
    prisma.disconnect.mockClear();
    prisma.query.mockReset();
  });

  it("serves the web runtime only and not a closed database", async () => {
    prisma.query.mockResolvedValue([decideRow()]);
    const web = createDatabase("postgresql://web.invalid/db", {
      runtime: "web",
    });
    await expect(
      web.decideAutonomousSourcingResult(decide),
    ).resolves.toMatchObject({ outcome: "approved" });
    prisma.query.mockResolvedValue([undoRow()]);
    await expect(
      web.undoAutonomousSourcingReviewDecision(undo),
    ).resolves.toMatchObject({ outcome: "undone" });
    await web.close();
    await expect(
      web.decideAutonomousSourcingResult(decide),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      web.undoAutonomousSourcingReviewDecision(undo),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);

    const worker = createDatabase("postgresql://worker.invalid/db", {
      runtime: "worker",
    });
    prisma.query.mockClear();
    await expect(
      worker.decideAutonomousSourcingResult(decide),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.undoAutonomousSourcingReviewDecision(undo),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
    await worker.close();
  });
});
