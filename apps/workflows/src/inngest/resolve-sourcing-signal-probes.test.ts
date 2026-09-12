// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import {
  unavailableSourcingSignalProbe,
  type SourcingSignalProbePort,
  type SourcingSignalProbeStore,
} from "@provena/application";
import { testUuid } from "@provena/testkit";

import {
  resolvePersistedSourcingSignalProbes,
  type SourcingSignalProbeWorkflowSteps,
} from "./resolve-sourcing-signal-probes";

const command = Object.freeze({
  correlationId: testUuid(2),
  expectedGeneration: 1,
  sourcingRunId: testUuid(4),
});
const counts = Object.freeze({
  failedCount: 0,
  loadedCount: 2,
  matchedIdCount: 1,
  pendingCount: 0,
  probeCount: 2,
  requestedIdCount: 4,
  skippedBudgetCount: 0,
});
const clock = Object.freeze({
  now: () => new Date("2026-09-11T12:00:00.000Z"),
});

function steps() {
  const ids: string[] = [];
  const sleeps: [string, string][] = [];
  const tools: SourcingSignalProbeWorkflowSteps = {
    run: async (id, operation) => {
      ids.push(id);
      return JSON.parse(JSON.stringify(await operation())) as unknown;
    },
    sleep: async (id, duration) => {
      sleeps.push([id, duration]);
    },
  };
  return { ids, sleeps, tools };
}

function calling(
  flag: "open_to_work" | "recently_changed_jobs",
  ids: number[],
  attempt: number,
) {
  return {
    attemptId: testUuid(100 + attempt),
    claimToken: testUuid(200 + attempt),
    flag,
    leaseExpiresAt: "2026-09-11T12:02:00.000Z",
    maxCreditsMilli: ids.length * 30,
    outcome: "calling" as const,
    providerPersonIds: ids,
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
  };
}

function store(
  admissions: Awaited<
    ReturnType<SourcingSignalProbeStore["admitSourcingSignalProbeCall"]>
  >[],
): SourcingSignalProbeStore {
  const admit =
    vi.fn<SourcingSignalProbeStore["admitSourcingSignalProbeCall"]>();
  for (const admission of admissions) admit.mockResolvedValueOnce(admission);
  return {
    admitSourcingSignalProbeCall: admit,
    registerSourcingSignalProbes: vi.fn(async () => ({
      counts,
      outcome: "registered" as const,
      schemaVersion: 1 as const,
    })),
    settleSourcingSignalProbeCall: vi.fn(async (input) => ({
      attemptState: "succeeded" as const,
      matchedCount: input.result.matchedProviderPersonIds.length,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
    })),
  };
}

const provider: SourcingSignalProbePort = {
  probe: vi.fn(async (request) => ({
    dispatched: true as const,
    metadata: {
      creditsUsedMilli: 30,
      privateRequestId: "synthetic-request",
      rateRemaining: null,
      retryAfterMs: null,
    },
    outcome: "accepted" as const,
    value: {
      matchedProviderPersonIds: request.providerPersonIds.slice(0, 1),
      responseBytes: 64,
      responseChecksum: "b".repeat(64),
    },
  })),
  provider: "crust",
};

describe("signal probe workflow steps", () => {
  it("registers, performs one fenced probe per step and stops when complete", async () => {
    const fake = store([
      calling("open_to_work", [11, 12], 1),
      calling("recently_changed_jobs", [11, 12], 2),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedSourcingSignalProbes(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result).toEqual({ callCount: 2, counts, outcome: "complete" });
    expect(tools.ids).toEqual([
      "register-sourcing-signal-probes",
      "resolve-sourcing-signal-probes-0",
      "resolve-sourcing-signal-probes-1",
      "resolve-sourcing-signal-probes-2",
    ]);
    expect(JSON.stringify(tools)).not.toContain("synthetic-request");
    expect(fake.settleSourcingSignalProbeCall).toHaveBeenNthCalledWith(1, {
      attemptId: testUuid(101),
      claimToken: testUuid(201),
      result: expect.objectContaining({
        creditsUsedMilli: 30,
        dispatched: true,
        errorCode: null,
        matchedProviderPersonIds: [11],
        outcome: "accepted",
      }),
    });
  });

  it("waits between steps rather than inside the paid-call window", async () => {
    const fake = store([
      { outcome: "wait", retryAfterMs: 4500, schemaVersion: 1 },
      { counts, outcome: "budget_exhausted", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedSourcingSignalProbes(
      { provider: unavailableSourcingSignalProbe, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result.outcome).toBe("budget_exhausted");
    expect(tools.sleeps).toEqual([["wait-sourcing-signal-probes-0", "5s"]]);
    expect(fake.settleSourcingSignalProbeCall).not.toHaveBeenCalled();
  });

  it("backs off repeated short token hints until a one-minute cooldown passes", async () => {
    const fake = store([
      ...Array.from({ length: 5 }, () => ({
        outcome: "wait" as const,
        retryAfterMs: 2_000,
        schemaVersion: 1 as const,
      })),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const tools = steps();
    const result = await resolvePersistedSourcingSignalProbes(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result.outcome).toBe("complete");
    expect(tools.sleeps.map(([, duration]) => duration)).toEqual([
      "2s",
      "5s",
      "15s",
      "30s",
      "65s",
    ]);
  });

  it("does nothing further for a stale Run generation", async () => {
    const fake = store([]);
    vi.mocked(fake.registerSourcingSignalProbes).mockResolvedValueOnce({
      outcome: "stale",
      schemaVersion: 1,
    });
    await expect(
      resolvePersistedSourcingSignalProbes(
        { provider, store: fake },
        steps().tools,
        command,
        clock,
      ),
    ).resolves.toEqual({ callCount: 0, counts: null, outcome: "stale" });
    expect(fake.admitSourcingSignalProbeCall).not.toHaveBeenCalled();
  });

  it("defers after the bounded number of waits", async () => {
    const fake = store(
      Array.from({ length: 13 }, () => ({
        outcome: "wait" as const,
        retryAfterMs: 125_000,
        schemaVersion: 1 as const,
      })),
    );
    const tools = steps();
    const result = await resolvePersistedSourcingSignalProbes(
      { provider, store: fake },
      tools.tools,
      command,
      clock,
    );
    expect(result).toEqual({ callCount: 0, counts: null, outcome: "deferred" });
    expect(tools.sleeps).toHaveLength(12);
  });

  it("surfaces an unavailable database so the step is retried", async () => {
    const fake = store([]);
    vi.mocked(fake.admitSourcingSignalProbeCall).mockRejectedValueOnce(
      new Error("synthetic database outage"),
    );
    await expect(
      resolvePersistedSourcingSignalProbes(
        { provider, store: fake },
        steps().tools,
        command,
        clock,
      ),
    ).rejects.toThrow("synthetic database outage");
  });
});
