import { describe, expect, it, vi } from "vitest";

import { createSourcingSignalProbeRepository } from "../src/sourcing-signal-probe-repository.ts";

const runId = "77000000-0000-4000-8000-000000000040";
const correlationId = "77000000-0000-4000-8000-000000000050";

function executor(result: unknown) {
  return vi.fn(async () => [{ result }]);
}

function sql(execute: ReturnType<typeof executor>) {
  const [strings, ...values] = execute.mock.calls[0] as unknown as [
    TemplateStringsArray,
    ...unknown[],
  ];
  return { text: strings.join("?"), values };
}

describe("signal probe repository", () => {
  it("binds the exact worker admission and parses its closed answer", async () => {
    const execute = executor({
      outcome: "wait",
      retryAfterMs: 2000,
      schemaVersion: 1,
    });
    await expect(
      createSourcingSignalProbeRepository(execute).admitSourcingSignalProbeCall(
        { correlationId, expectedGeneration: 1, sourcingRunId: runId },
      ),
    ).resolves.toEqual({
      outcome: "wait",
      retryAfterMs: 2000,
      schemaVersion: 1,
    });
    expect(sql(execute)).toEqual({
      text: expect.stringContaining(
        "private.admit_sourcing_signal_probe_call(",
      ),
      values: [runId, 1, correlationId],
    });
  });

  it("refuses a database answer outside the contract", async () => {
    await expect(
      createSourcingSignalProbeRepository(
        executor({ outcome: "calling", schemaVersion: 1 }),
      ).admitSourcingSignalProbeCall({
        correlationId,
        expectedGeneration: 1,
        sourcingRunId: runId,
      }),
    ).rejects.toThrow("Invalid signal probe admission response.");
    await expect(
      createSourcingSignalProbeRepository(
        vi.fn(async () => []),
      ).registerSourcingSignalProbes({
        correlationId,
        expectedGeneration: 1,
        sourcingRunId: runId,
      }),
    ).rejects.toThrow("Invalid signal probe response.");
  });

  it("serializes settlement evidence as one JSON parameter", async () => {
    const execute = executor({ outcome: "already_settled", schemaVersion: 1 });
    const result = {
      creditsUsedMilli: null,
      dispatched: false,
      errorCode: "provider_not_configured" as const,
      matchedProviderPersonIds: [],
      outcome: "failed" as const,
      providerRequestId: null,
      responseChecksum: null,
      retryAfterMs: null,
    };
    await createSourcingSignalProbeRepository(
      execute,
    ).settleSourcingSignalProbeCall({
      attemptId: runId,
      claimToken: correlationId,
      result,
    });
    expect(sql(execute)).toEqual({
      text: expect.stringContaining(
        "private.settle_sourcing_signal_probe_call(",
      ),
      values: [runId, correlationId, JSON.stringify(result)],
    });
  });
});
