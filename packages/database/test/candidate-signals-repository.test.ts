import { describe, expect, it, vi } from "vitest";

import { createCandidateSignalsRepository } from "../src/candidate-signals-repository.ts";

function testUuid(seed: number): string {
  return `00000000-0000-4000-8000-${String(seed).padStart(12, "0")}`;
}

describe("candidate signals repository", () => {
  it("reads one bounded chunk through the worker-only function", async () => {
    const execute = vi.fn(async () => [
      { result: { outcome: "stale", schemaVersion: 1 } },
    ]);
    const repository = createCandidateSignalsRepository(execute);
    await expect(
      repository.loadCandidateSignalInputs({
        afterResultId: testUuid(9),
        correlationId: testUuid(2),
        expectedGeneration: 3,
        includeEmployerFacts: true,
        maximumRows: 50,
        sourcingRunId: testUuid(4),
      }),
    ).resolves.toEqual({ outcome: "stale", schemaVersion: 1 });
    const [strings, ...values] = execute.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join("?")).toContain(
      "private.load_candidate_signal_inputs(",
    );
    expect(values).toEqual([
      testUuid(4),
      3,
      testUuid(9),
      50,
      true,
      testUuid(2),
    ]);
  });

  it("settles a serialized chunk and parses the closed answer", async () => {
    const execute = vi.fn(async () => [
      {
        result: {
          insertedCount: 1,
          outcome: "settled",
          replayedCount: 0,
          schemaVersion: 1,
          skippedCount: 0,
        },
      },
    ]);
    const repository = createCandidateSignalsRepository(execute);
    const command = {
      correlationId: testUuid(2),
      evaluations: [],
      expectedGeneration: 1,
      policyChecksum: "a".repeat(64),
      policyId: "candidate-signals-2026-09-11-v1",
      schemaVersion: 1 as const,
      sourcingRunId: testUuid(4),
    };
    await expect(
      repository.settleCandidateSignalEvaluations(command),
    ).resolves.toMatchObject({ insertedCount: 1, outcome: "settled" });
    const values = (execute.mock.calls[0] as unknown as unknown[]).slice(1);
    expect(values).toEqual([JSON.stringify(command)]);
  });

  it("fails closed on an unexpected row shape or answer", async () => {
    await expect(
      createCandidateSignalsRepository(
        vi.fn(async () => []),
      ).settleCandidateSignalEvaluations({
        correlationId: testUuid(2),
        evaluations: [],
        expectedGeneration: 1,
        policyChecksum: "a".repeat(64),
        policyId: "candidate-signals-2026-09-11-v1",
        schemaVersion: 1,
        sourcingRunId: testUuid(4),
      }),
    ).rejects.toThrow("Invalid candidate signals response.");
    await expect(
      createCandidateSignalsRepository(
        vi.fn(async () => [
          { result: { outcome: "settled", schemaVersion: 1 } },
        ]),
      ).settleCandidateSignalEvaluations({
        correlationId: testUuid(2),
        evaluations: [],
        expectedGeneration: 1,
        policyChecksum: "a".repeat(64),
        policyId: "candidate-signals-2026-09-11-v1",
        schemaVersion: 1,
        sourcingRunId: testUuid(4),
      }),
    ).rejects.toThrow("Invalid candidate signal settlement response.");
  });
});
