// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import type { CandidateSignalsStore } from "@provena/application";
import { candidateSignalPolicyV1 } from "@provena/contracts";
import { testUuid } from "@provena/testkit";

import {
  computePersistedCandidateSignals,
  type CandidateSignalsWorkflowSteps,
} from "./compute-candidate-signals";

const command = Object.freeze({
  correlationId: testUuid(2),
  expectedGeneration: 1,
  sourcingRunId: testUuid(4),
});

function loaded(nextAfterResultId: string | null) {
  return {
    asOfDateUtc: "2026-09-11",
    companyEvents: "unavailable" as const,
    employerFacts: "loaded" as const,
    generation: 1,
    items: [],
    nextAfterResultId,
    outcome: "ready" as const,
    policy: {
      checksum: candidateSignalPolicyV1.checksum,
      content: candidateSignalPolicyV1.content,
      id: candidateSignalPolicyV1.id,
      versionNumber: 1,
    },
    retrievalFlags: "not_requested" as const,
    roleTitle: "Senior Software Engineer",
    schemaVersion: 1 as const,
    sourcingRunId: command.sourcingRunId,
  };
}

function steps() {
  const ids: string[] = [];
  const tools: CandidateSignalsWorkflowSteps = {
    run: async (id, operation) => {
      ids.push(id);
      return JSON.parse(JSON.stringify(await operation())) as unknown;
    },
  };
  return { ids, tools };
}

function store(): CandidateSignalsStore {
  return {
    loadCandidateSignalInputs: vi.fn(),
    settleCandidateSignalEvaluations: vi.fn(),
  };
}

describe("computePersistedCandidateSignals", () => {
  it("walks the durable cursor in named chunk steps", async () => {
    const signalStore = store();
    vi.mocked(signalStore.loadCandidateSignalInputs)
      .mockResolvedValueOnce(loaded(testUuid(250)))
      .mockResolvedValueOnce(loaded(null));
    const { ids, tools } = steps();
    await expect(
      computePersistedCandidateSignals(signalStore, tools, command, {
        includeEmployerFacts: true,
      }),
    ).resolves.toEqual({
      computedCount: 0,
      insertedCount: 0,
      outcome: "completed",
      replayedCount: 0,
      skippedCount: 0,
    });
    expect(ids).toEqual([
      "compute-candidate-signals-0",
      "compute-candidate-signals-1",
    ]);
    expect(
      vi
        .mocked(signalStore.loadCandidateSignalInputs)
        .mock.calls.map(([input]) => [
          input.afterResultId,
          input.includeEmployerFacts,
        ]),
    ).toEqual([
      [null, true],
      [testUuid(250), true],
    ]);
  });

  it("returns closed refusals and retries only unavailable reads", async () => {
    const refused = store();
    vi.mocked(refused.loadCandidateSignalInputs).mockResolvedValue({
      outcome: "inactive",
      schemaVersion: 1,
    });
    await expect(
      computePersistedCandidateSignals(refused, steps().tools, command, {
        includeEmployerFacts: false,
      }),
    ).resolves.toMatchObject({ outcome: "inactive" });

    const pending = store();
    vi.mocked(pending.loadCandidateSignalInputs).mockResolvedValue({
      outcome: "employer_facts_pending",
      schemaVersion: 1,
    });
    const pendingSteps = steps();
    await expect(
      computePersistedCandidateSignals(pending, pendingSteps.tools, command, {
        includeEmployerFacts: true,
      }),
    ).resolves.toEqual({
      computedCount: 0,
      insertedCount: 0,
      outcome: "employer_facts_pending",
      replayedCount: 0,
      skippedCount: 0,
    });
    expect(pendingSteps.ids).toEqual(["compute-candidate-signals-0"]);
    expect(pending.settleCandidateSignalEvaluations).not.toHaveBeenCalled();

    const unavailable = store();
    vi.mocked(unavailable.loadCandidateSignalInputs).mockRejectedValue(
      new Error("database unavailable"),
    );
    await expect(
      computePersistedCandidateSignals(unavailable, steps().tools, command, {
        includeEmployerFacts: false,
      }),
    ).rejects.toThrow("candidate_signals_unavailable");
  });

  it("refuses a cursor that does not advance", async () => {
    const stuck = store();
    vi.mocked(stuck.loadCandidateSignalInputs).mockResolvedValue(
      loaded(testUuid(250)),
    );
    const tools: CandidateSignalsWorkflowSteps = {
      run: async () => ({
        computedCount: 0,
        insertedCount: 0,
        nextAfterResultId: null,
        outcome: "advanced",
        replayedCount: 0,
        skippedCount: 0,
      }),
    };
    await expect(
      computePersistedCandidateSignals(stuck, tools, command, {
        includeEmployerFacts: false,
      }),
    ).rejects.toThrow("candidate_signals_cursor_invalid");
  });
});
