import { describe, expect, it, vi } from "vitest";
import {
  labelSourcingSample,
  loadSourcingLabelQueue,
  type LabelSourcingSampleCommand,
  type LabelSourcingSampleOutcome,
  type SourcingLabelCalibrationPort,
  type SourcingLabelQueueCommand,
  type SourcingLabelQueueOutcome,
} from "../src/sourcing-label-calibration.ts";

const queueCommand: SourcingLabelQueueCommand = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  limit: 5,
  roleId: "00000000-0000-4000-8000-000000000003",
  runId: null,
});

const labelCommand: LabelSourcingSampleCommand = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  correlationId: "00000000-0000-4000-8000-000000000008",
  criterionVerdicts: Object.freeze([
    Object.freeze({
      strategyCriterionId: "00000000-0000-4000-8000-000000000006",
      verdict: "met" as const,
    }),
  ]),
  idempotencyKey: "00000000-0000-4000-8000-000000000007",
  note: null,
  overallWouldApprove: true,
  roleId: "00000000-0000-4000-8000-000000000003",
  sampleId: "00000000-0000-4000-8000-000000000004",
  strategyVersionId: "00000000-0000-4000-8000-000000000005",
});

function port() {
  const loadSourcingLabelQueueMock =
    vi.fn<SourcingLabelCalibrationPort["loadSourcingLabelQueue"]>();
  const labelSourcingSampleMock =
    vi.fn<SourcingLabelCalibrationPort["labelSourcingSample"]>();
  return {
    labelSourcingSampleMock,
    loadSourcingLabelQueueMock,
    port: {
      labelSourcingSample: labelSourcingSampleMock,
      loadSourcingLabelQueue: loadSourcingLabelQueueMock,
    } satisfies SourcingLabelCalibrationPort,
  };
}

describe("loadSourcingLabelQueue", () => {
  it("passes the exact command to the port and returns the outcome unchanged", async () => {
    const loaded: SourcingLabelQueueOutcome = Object.freeze({
      outcome: "loaded",
      queue: Object.freeze({
        expiredCount: 0,
        labellable: true,
        labelledByYouCount: 0,
        remainingCount: 0,
        roleActive: true,
        roleBrainApproved: true,
        roleId: queueCommand.roleId,
        runId: null,
        sampleCount: 0,
        suppressedCount: 0,
      }),
      samples: Object.freeze([]),
    });
    const { loadSourcingLabelQueueMock, port: queuePort } = port();
    loadSourcingLabelQueueMock.mockResolvedValue(loaded);

    await expect(loadSourcingLabelQueue(queuePort, queueCommand)).resolves.toBe(
      loaded,
    );
    expect(loadSourcingLabelQueueMock).toHaveBeenCalledExactlyOnceWith(
      queueCommand,
    );
  });

  it("returns a refusal without inventing a queue", async () => {
    const { loadSourcingLabelQueueMock, port: queuePort } = port();
    loadSourcingLabelQueueMock.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(
      loadSourcingLabelQueue(queuePort, queueCommand),
    ).resolves.toEqual({ outcome: "role_not_found" });
  });

  it("propagates a port failure", async () => {
    const { loadSourcingLabelQueueMock, port: queuePort } = port();
    loadSourcingLabelQueueMock.mockRejectedValue(new Error("unavailable"));

    await expect(
      loadSourcingLabelQueue(queuePort, queueCommand),
    ).rejects.toThrow("unavailable");
  });
});

describe("labelSourcingSample", () => {
  it("passes the exact command to the port and returns the receipt unchanged", async () => {
    const labelled: LabelSourcingSampleOutcome = Object.freeze({
      outcome: "labelled",
      receipt: Object.freeze({
        labelCount: 2,
        labelledAt: new Date("2026-10-12T10:00:00.000Z"),
        wasReplayed: false,
      }),
    });
    const { labelSourcingSampleMock, port: labelPort } = port();
    labelSourcingSampleMock.mockResolvedValue(labelled);

    await expect(labelSourcingSample(labelPort, labelCommand)).resolves.toBe(
      labelled,
    );
    expect(labelSourcingSampleMock).toHaveBeenCalledExactlyOnceWith(
      labelCommand,
    );
  });

  it.each([
    "suppressed",
    "profile_redacted",
    "already_labelled",
    "criteria_mismatch",
  ] as const)("returns the %s refusal", async (outcome) => {
    const { labelSourcingSampleMock, port: labelPort } = port();
    labelSourcingSampleMock.mockResolvedValue({ outcome });

    await expect(labelSourcingSample(labelPort, labelCommand)).resolves.toEqual(
      { outcome },
    );
  });
});
