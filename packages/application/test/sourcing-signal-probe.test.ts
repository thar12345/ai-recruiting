import { describe, expect, it, vi } from "vitest";

import {
  executeSourcingSignalProbeCall,
  parseAdmitSourcingSignalProbeCallResult,
  registerSourcingSignalProbes,
  unavailableSourcingSignalProbe,
  type SourcingSignalProbePort,
  type SourcingSignalProbeStore,
} from "../src/index.ts";

const runId = "77000000-0000-4000-8000-000000000040";
const correlationId = "77000000-0000-4000-8000-000000000050";
const command = Object.freeze({
  correlationId,
  expectedGeneration: 1,
  sourcingRunId: runId,
});
const now = new Date("2026-09-11T12:00:00.000Z");
const clock = Object.freeze({ now: () => now });

function calling(
  providerPersonIds: number[],
  leaseExpiresAt = "2026-09-11T12:02:00.000Z",
) {
  return {
    attemptId: "77000000-0000-4000-8000-000000000101",
    claimToken: "77000000-0000-4000-8000-000000000102",
    flag: "open_to_work" as const,
    leaseExpiresAt,
    maxCreditsMilli: providerPersonIds.length * 30,
    outcome: "calling" as const,
    providerPersonIds,
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
  };
}

function store(
  admission: Awaited<
    ReturnType<SourcingSignalProbeStore["admitSourcingSignalProbeCall"]>
  >,
): SourcingSignalProbeStore {
  return {
    admitSourcingSignalProbeCall: vi.fn(async () => admission),
    registerSourcingSignalProbes: vi.fn(),
    settleSourcingSignalProbeCall: vi.fn(async (input) => ({
      attemptState:
        input.result.outcome === "accepted"
          ? ("succeeded" as const)
          : input.result.outcome === "ambiguous"
            ? ("unknown" as const)
            : input.result.dispatched
              ? ("refused" as const)
              : ("failed_before_dispatch" as const),
      matchedCount: input.result.matchedProviderPersonIds.length,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
    })),
  };
}

function provider(matched: readonly unknown[]): SourcingSignalProbePort {
  return {
    probe: vi.fn(async () => ({
      dispatched: true as const,
      metadata: {
        creditsUsedMilli: 30 * matched.length,
        privateRequestId: "synthetic-request-1",
        rateRemaining: 29,
        retryAfterMs: null,
      },
      outcome: "accepted" as const,
      value: {
        matchedProviderPersonIds: matched as number[],
        responseBytes: 90,
        responseChecksum: "b".repeat(64),
      },
    })),
    provider: "crust",
  };
}

describe("signal probe paid-call window", () => {
  it("dispatches one probe and settles only sorted requested identities", async () => {
    const fake = store(calling([11, 12, 13]));
    const port = provider([13, 11]);
    const result = await executeSourcingSignalProbeCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(result).toEqual({
      attemptState: "succeeded",
      flag: "open_to_work",
      matchedCount: 2,
      outcome: "settled",
    });
    expect(port.probe).toHaveBeenCalledExactlyOnceWith(
      { flag: "open_to_work", providerPersonIds: [11, 12, 13] },
      { correlationId, deadline: new Date("2026-09-11T12:00:30.000Z") },
    );
    expect(fake.settleSourcingSignalProbeCall).toHaveBeenCalledExactlyOnceWith({
      attemptId: "77000000-0000-4000-8000-000000000101",
      claimToken: "77000000-0000-4000-8000-000000000102",
      result: {
        creditsUsedMilli: 60,
        dispatched: true,
        errorCode: null,
        matchedProviderPersonIds: [11, 13],
        outcome: "accepted",
        providerRequestId: "synthetic-request-1",
        responseChecksum: "b".repeat(64),
        retryAfterMs: null,
      },
    });
  });

  it.each([[[99]], [[11, 11]], [["11"]], [[1.5]]])(
    "refuses an adapter answer outside the request: %j",
    async (matched) => {
      const fake = store(calling([11, 12]));
      await executeSourcingSignalProbeCall(
        { provider: provider(matched), store: fake },
        command,
        clock,
      );
      expect(fake.settleSourcingSignalProbeCall).toHaveBeenCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({
            errorCode: "provider_response_malformed",
            matchedProviderPersonIds: [],
            outcome: "failed",
          }),
        }),
      );
    },
  );

  it("settles a lease too short for the deadline as not dispatched", async () => {
    const fake = store(calling([11], "2026-09-11T12:00:20.000Z"));
    const port = provider([11]);
    await executeSourcingSignalProbeCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(port.probe).not.toHaveBeenCalled();
    expect(fake.settleSourcingSignalProbeCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          creditsUsedMilli: null,
          dispatched: false,
          errorCode: "provider_timeout",
          outcome: "failed",
        }),
      }),
    );
  });

  it("records a thrown transport as an ambiguous possible dispatch", async () => {
    const fake = store(calling([11]));
    const port: SourcingSignalProbePort = {
      probe: vi.fn(async () => {
        throw new Error("socket closed");
      }),
      provider: "crust",
    };
    const result = await executeSourcingSignalProbeCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(result).toMatchObject({ attemptState: "unknown" });
    expect(fake.settleSourcingSignalProbeCall).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          dispatched: true,
          errorCode: "provider_unavailable",
          outcome: "ambiguous",
        }),
      }),
    );
  });

  it("passes non-calling admissions through without a provider call", async () => {
    const port = provider([]);
    for (const admission of [
      { outcome: "wait", retryAfterMs: 2000, schemaVersion: 1 },
      { outcome: "capability_unavailable", schemaVersion: 1 },
    ] as const) {
      const fake = store(admission);
      const result = await executeSourcingSignalProbeCall(
        { provider: port, store: fake },
        command,
        clock,
      );
      expect(result.outcome).toBe(admission.outcome);
      expect(fake.settleSourcingSignalProbeCall).not.toHaveBeenCalled();
    }
    expect(port.probe).not.toHaveBeenCalled();
  });

  it("rejects malformed commands before touching the store", async () => {
    const fake = store(calling([11]));
    await expect(
      executeSourcingSignalProbeCall(
        { provider: unavailableSourcingSignalProbe, store: fake },
        { ...command, correlationId: "not-a-uuid" },
        clock,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      registerSourcingSignalProbes(fake, { ...command, expectedGeneration: 0 }),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(fake.admitSourcingSignalProbeCall).not.toHaveBeenCalled();
  });
});

describe("signal probe contracts", () => {
  it("rejects an admission whose reservation or identities disagree with the policy", () => {
    expect(() =>
      parseAdmitSourcingSignalProbeCallResult({
        ...calling([11, 12]),
        maxCreditsMilli: 30,
      }),
    ).toThrow();
    expect(() =>
      parseAdmitSourcingSignalProbeCallResult(calling([12, 11])),
    ).toThrow();
    expect(() =>
      parseAdmitSourcingSignalProbeCallResult(
        calling(Array.from({ length: 101 }, (_, index) => index + 1)),
      ),
    ).toThrow();
    expect(
      parseAdmitSourcingSignalProbeCallResult(calling([11, 12])).outcome,
    ).toBe("calling");
  });
});
