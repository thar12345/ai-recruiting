import { describe, expect, it, vi } from "vitest";

import {
  loadRoleCandidateStages,
  recordCandidateStage,
  type CandidateStagePort,
  type LoadRoleCandidateStagesCommand,
  type RecordCandidateStageCommand,
} from "../src/candidate-stage.ts";

const actor = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
});

const record: RecordCandidateStageCommand = Object.freeze({
  ...actor,
  candidacyId: "00000000-0000-4000-8000-000000000003",
  correlationId: "00000000-0000-4000-8000-000000000004",
  expectedLockVersion: "0",
  idempotencyKey: "00000000-0000-4000-8000-000000000005",
  occurredAt: new Date("2026-10-01T10:00:00Z"),
  reason: null,
  toState: "scheduled",
});

const load: LoadRoleCandidateStagesCommand = Object.freeze({
  ...actor,
  roleId: "00000000-0000-4000-8000-000000000006",
});

function portWith(overrides: Partial<CandidateStagePort> = {}) {
  const recordMock = vi
    .fn<CandidateStagePort["recordCandidateStage"]>()
    .mockResolvedValue({ outcome: "state_conflict" });
  const loadMock = vi
    .fn<CandidateStagePort["loadRoleCandidateStages"]>()
    .mockResolvedValue({ candidacies: [], outcome: "loaded" });
  const port: CandidateStagePort = {
    loadRoleCandidateStages: loadMock,
    recordCandidateStage: recordMock,
    ...overrides,
  };
  return { loadMock, port, recordMock };
}

describe("recordCandidateStage", () => {
  it("passes the exact command to the port and returns its outcome unchanged", async () => {
    const { port, recordMock } = portWith();

    await expect(recordCandidateStage(port, record)).resolves.toEqual({
      outcome: "state_conflict",
    });
    expect(recordMock).toHaveBeenCalledExactlyOnceWith(record);
  });

  it("returns a receipt for a recorded stage", async () => {
    const receipt = Object.freeze({
      candidacyId: record.candidacyId,
      fromState: "introduced",
      occurredAt: record.occurredAt,
      resultingLockVersion: "1",
      stateEventId: "00000000-0000-4000-8000-000000000007",
      toState: "scheduled",
    } as const);
    const { port } = portWith({
      recordCandidateStage: vi
        .fn<CandidateStagePort["recordCandidateStage"]>()
        .mockResolvedValue({ outcome: "recorded", receipt }),
    });

    await expect(recordCandidateStage(port, record)).resolves.toEqual({
      outcome: "recorded",
      receipt,
    });
  });

  it("passes a final outcome through the port like any other target", async () => {
    const outcomeCommand: RecordCandidateStageCommand = {
      ...record,
      toState: "rejected_by_client",
    };
    const { port, recordMock } = portWith();

    await recordCandidateStage(port, outcomeCommand);

    expect(recordMock).toHaveBeenCalledExactlyOnceWith(outcomeCommand);
  });

  it("lets a port failure reach the caller", async () => {
    const { port } = portWith({
      recordCandidateStage: vi
        .fn<CandidateStagePort["recordCandidateStage"]>()
        .mockRejectedValue(new Error("synthetic")),
    });

    await expect(recordCandidateStage(port, record)).rejects.toThrow(
      "synthetic",
    );
  });
});

describe("loadRoleCandidateStages", () => {
  it("passes the exact command to the port and returns its outcome unchanged", async () => {
    const { loadMock, port } = portWith();

    await expect(loadRoleCandidateStages(port, load)).resolves.toEqual({
      candidacies: [],
      outcome: "loaded",
    });
    expect(loadMock).toHaveBeenCalledExactlyOnceWith(load);
  });
});
