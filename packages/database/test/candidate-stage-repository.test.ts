import { describe, expect, it, vi } from "vitest";

import type {
  LoadRoleCandidateStagesCommand,
  RecordCandidateStageCommand,
} from "@provena/application";

import {
  createCandidateStageRepository,
  type CandidateStageQueryExecutor,
} from "../src/candidate-stage-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  candidacyId: "33333333-3333-4333-8333-333333333333",
  correlationId: "44444444-4444-4444-8444-444444444444",
  idempotencyKey: "55555555-5555-4555-8555-555555555555",
  roleId: "66666666-6666-4666-8666-666666666666",
  stateEventId: "77777777-7777-4777-8777-777777777777",
};
const safeError = "The candidate stage is unavailable.";
const occurredAt = new Date("2026-10-01T10:00:00.000Z");

const record: RecordCandidateStageCommand = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  candidacyId: ids.candidacyId,
  correlationId: ids.correlationId,
  expectedLockVersion: "0",
  idempotencyKey: ids.idempotencyKey,
  occurredAt,
  reason: "  Phone screen booked  ",
  toState: "scheduled",
});
const load: LoadRoleCandidateStagesCommand = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  roleId: ids.roleId,
});

function repository(rows: unknown) {
  const execute = vi.fn<CandidateStageQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createCandidateStageRepository(execute, () => new Error(safeError)),
  };
}

const recordedRow = {
  candidacyId: ids.candidacyId,
  fromState: "introduced",
  lockVersion: "1",
  occurredAt,
  outcome: "recorded",
  stateEventId: ids.stateEventId,
  toState: "scheduled",
  wasReplayed: false,
};
const stageJson = {
  candidacyId: ids.candidacyId,
  currentState: "introduced",
  fullName: "Ada Stage",
  lockVersion: "3",
  stateEventId: ids.stateEventId,
  stateSince: "2026-10-01T09:00:00+00:00",
};

describe("recordCandidateStage", () => {
  it("passes the normalized command to the door and returns the receipt", async () => {
    const { execute, port } = repository([recordedRow]);

    await expect(port.recordCandidateStage(record)).resolves.toEqual({
      outcome: "recorded",
      receipt: {
        candidacyId: ids.candidacyId,
        fromState: "introduced",
        occurredAt,
        resultingLockVersion: "1",
        stateEventId: ids.stateEventId,
        toState: "scheduled",
      },
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.candidacyId,
      "scheduled",
      "0",
      "2026-10-01T10:00:00.000Z",
      "Phone screen booked",
      ids.idempotencyKey,
      ids.correlationId,
    ]);
  });

  it.each(["hired", "offer_declined", "rejected_by_client"] as const)(
    "reads the receipt of the %s outcome",
    async (toState) => {
      const { port } = repository([
        { ...recordedRow, fromState: "offer", toState },
      ]);

      await expect(
        port.recordCandidateStage({ ...record, toState }),
      ).resolves.toMatchObject({
        outcome: "recorded",
        receipt: { fromState: "offer", toState },
      });
    },
  );

  it("reads a replay when the door says it replayed", async () => {
    const { port } = repository([
      { ...recordedRow, outcome: "replayed", wasReplayed: true },
    ]);

    await expect(port.recordCandidateStage(record)).resolves.toMatchObject({
      outcome: "replayed",
    });
  });

  it("accepts a timestamp the driver returns as text", async () => {
    const { port } = repository([
      { ...recordedRow, occurredAt: "2026-10-01T10:00:00+00:00" },
    ]);

    await expect(port.recordCandidateStage(record)).resolves.toMatchObject({
      receipt: { occurredAt },
    });
  });

  it.each([
    "actor_forbidden",
    "idempotency_conflict",
    "illegal_transition",
    "invalid_request",
    "not_found",
    "role_inactive",
    "state_conflict",
  ])("returns the refusal %s without a receipt", async (outcome) => {
    const { port } = repository([
      {
        candidacyId: null,
        fromState: null,
        lockVersion: null,
        occurredAt: null,
        outcome,
        stateEventId: null,
        toState: null,
        wasReplayed: false,
      },
    ]);

    await expect(port.recordCandidateStage(record)).resolves.toEqual({
      outcome,
    });
  });

  it.each([
    ["a bad actor id", { actorMemberId: "nope" }],
    ["a bad candidacy id", { candidacyId: "nope" }],
    ["a bad key", { idempotencyKey: "nope" }],
    ["a non-recorded target", { toState: "archived" as never }],
    ["a padded version", { expectedLockVersion: "01" }],
    ["a version beyond bigint", { expectedLockVersion: "9223372036854775808" }],
    ["an invalid time", { occurredAt: new Date("nope") }],
    ["a note over 1000 characters", { reason: "x".repeat(1001) }],
  ])("refuses %s without calling the database", async (_name, overrides) => {
    const { execute, port } = repository([recordedRow]);

    await expect(
      port.recordCandidateStage({ ...record, ...overrides }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["two rows", [recordedRow, recordedRow]],
    ["an unknown outcome", [{ ...recordedRow, outcome: "maybe" }]],
    ["an extra key", [{ ...recordedRow, extra: 1 }]],
    ["a replay flag that disagrees", [{ ...recordedRow, wasReplayed: true }]],
    ["another candidacy", [{ ...recordedRow, candidacyId: ids.roleId }]],
    ["another target", [{ ...recordedRow, toState: "offer" }]],
    ["an unknown from state", [{ ...recordedRow, fromState: "archived" }]],
    ["a malformed version", [{ ...recordedRow, lockVersion: "x" }]],
    ["a malformed time", [{ ...recordedRow, occurredAt: "nope" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.recordCandidateStage(record)).rejects.toThrow(safeError);
  });

  it("hides a driver failure behind the safe error", async () => {
    const execute = vi
      .fn<CandidateStageQueryExecutor>()
      .mockRejectedValue(new Error("synthetic secret"));
    const port = createCandidateStageRepository(
      execute,
      () => new Error(safeError),
    );

    await expect(port.recordCandidateStage(record)).rejects.toThrow(safeError);
  });
});

describe("loadRoleCandidateStages", () => {
  it("reads each candidacy of the Role", async () => {
    const { execute, port } = repository([
      { outcome: "loaded", rowJson: stageJson },
      {
        outcome: "loaded",
        rowJson: { ...stageJson, currentState: "offer", fullName: "Bea" },
      },
    ]);

    await expect(port.loadRoleCandidateStages(load)).resolves.toEqual({
      candidacies: [
        {
          candidacyId: ids.candidacyId,
          currentState: "introduced",
          fullName: "Ada Stage",
          lockVersion: "3",
          stateEventId: ids.stateEventId,
          stateSince: new Date("2026-10-01T09:00:00Z"),
        },
        expect.objectContaining({ currentState: "offer", fullName: "Bea" }),
      ],
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
    ]);
  });

  it.each(["hired", "offer_declined", "rejected_by_client"] as const)(
    "reads a candidacy at the final outcome %s",
    async (currentState) => {
      const { port } = repository([
        { outcome: "loaded", rowJson: { ...stageJson, currentState } },
      ]);

      await expect(port.loadRoleCandidateStages(load)).resolves.toMatchObject({
        candidacies: [expect.objectContaining({ currentState })],
        outcome: "loaded",
      });
    },
  );

  it("reads the single empty row as no candidacies", async () => {
    const { port } = repository([{ outcome: "loaded", rowJson: null }]);

    await expect(port.loadRoleCandidateStages(load)).resolves.toEqual({
      candidacies: [],
      outcome: "loaded",
    });
  });

  it.each(["actor_forbidden", "role_not_found"])(
    "returns the refusal %s",
    async (outcome) => {
      const { port } = repository([{ outcome, rowJson: null }]);

      await expect(port.loadRoleCandidateStages(load)).resolves.toEqual({
        outcome,
      });
    },
  );

  it("refuses a bad request without calling the database", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.loadRoleCandidateStages({ ...load, roleId: "nope" }),
    ).rejects.toThrow(safeError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["an unknown outcome", [{ outcome: "maybe", rowJson: null }]],
    [
      "a refusal that carries a row",
      [{ outcome: "actor_forbidden", rowJson: stageJson }],
    ],
    ["an extra column", [{ outcome: "loaded", rowJson: stageJson, extra: 1 }]],
    [
      "an extra json key",
      [{ outcome: "loaded", rowJson: { ...stageJson, extra: 1 } }],
    ],
    [
      "a missing json key",
      [{ outcome: "loaded", rowJson: { candidacyId: ids.candidacyId } }],
    ],
    [
      "a state that is not a stage",
      [
        {
          outcome: "loaded",
          rowJson: { ...stageJson, currentState: "client_approved" },
        },
      ],
    ],
    [
      "an empty name",
      [{ outcome: "loaded", rowJson: { ...stageJson, fullName: "" } }],
    ],
    [
      "an empty marker mixed with a row",
      [
        { outcome: "loaded", rowJson: stageJson },
        { outcome: "loaded", rowJson: null },
      ],
    ],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.loadRoleCandidateStages(load)).rejects.toThrow(safeError);
  });
});
