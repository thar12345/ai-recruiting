import { describe, expect, it, vi } from "vitest";

import {
  findPersonalDataMatches,
  findUnsafeEventValues,
  outcomeEventSourceKinds,
  outcomeProjectionScanLimit,
  outcomeRestampKinds,
  outcomeRestampScanLimit,
} from "@provena/domain";

import {
  projectOutcomeSourceWindow,
  restampOutcomeEventWindow,
  type OutcomeProjectionWorkerPort,
  type ProjectOutcomeEventsPortResult,
  type RestampOutcomeEventsPortResult,
} from "../../src/index.ts";

const projected: ProjectOutcomeEventsPortResult = Object.freeze({
  droppedCodeCount: 1,
  lapDone: false,
  outcome: "projected",
  projectedCount: 7,
  scannedCount: 10,
  supersededCount: 2,
});
const restamped: RestampOutcomeEventsPortResult = Object.freeze({
  lapDone: true,
  outcome: "restamped",
  restampedCount: 3,
  scannedCount: 9,
  skippedCount: 1,
});

describe("outcome record windows", () => {
  it("asks for the default window of the source it was given", async () => {
    const projectOutcomeEvents = vi.fn<
      OutcomeProjectionWorkerPort["projectOutcomeEvents"]
    >(async () => projected);
    for (const sourceKind of outcomeEventSourceKinds) {
      await projectOutcomeSourceWindow(
        { doors: { projectOutcomeEvents } },
        { sourceKind },
      );
    }
    expect(projectOutcomeEvents.mock.calls.map(([command]) => command)).toEqual(
      outcomeEventSourceKinds.map((sourceKind) => ({
        scanLimit: outcomeProjectionScanLimit,
        sourceKind,
      })),
    );
  });

  it("asks for the default window of the restamp it was given", async () => {
    const restampOutcomeEvents = vi.fn<
      OutcomeProjectionWorkerPort["restampOutcomeEvents"]
    >(async () => restamped);
    for (const kind of outcomeRestampKinds) {
      await restampOutcomeEventWindow(
        { doors: { restampOutcomeEvents } },
        { kind },
      );
    }
    expect(restampOutcomeEvents.mock.calls.map(([command]) => command)).toEqual(
      outcomeRestampKinds.map((kind) => ({
        kind,
        scanLimit: outcomeRestampScanLimit,
      })),
    );
  });

  it("answers every outcome of a door as it is", async () => {
    for (const answer of [
      projected,
      { outcome: "busy" },
      { outcome: "invalid_request" },
    ] as const) {
      await expect(
        projectOutcomeSourceWindow(
          { doors: { projectOutcomeEvents: async () => answer } },
          { sourceKind: "reply_label_event" },
        ),
      ).resolves.toEqual(answer);
    }
    for (const answer of [
      restamped,
      { outcome: "busy" },
      { outcome: "invalid_request" },
    ] as const) {
      await expect(
        restampOutcomeEventWindow(
          { doors: { restampOutcomeEvents: async () => answer } },
          { kind: "employer_restamp" },
        ),
      ).resolves.toEqual(answer);
    }
  });

  it("lets a failing door fail the step so it is retried", async () => {
    await expect(
      projectOutcomeSourceWindow(
        {
          doors: {
            projectOutcomeEvents: async () => {
              throw new Error("database unavailable");
            },
          },
        },
        { sourceKind: "chat_review_action" },
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("returns counts and flags only", async () => {
    const result = await projectOutcomeSourceWindow(
      { doors: { projectOutcomeEvents: async () => projected } },
      { sourceKind: "submission_decision" },
    );
    const serialized = JSON.stringify(result);
    expect(Object.keys(result).sort()).toEqual([
      "droppedCodeCount",
      "lapDone",
      "outcome",
      "projectedCount",
      "scannedCount",
      "supersededCount",
    ]);
    expect(findPersonalDataMatches(serialized)).toEqual([]);
    expect(findUnsafeEventValues(JSON.parse(serialized))).toEqual([]);
  });
});
