import { describe, expect, it, vi } from "vitest";

import {
  createSourcingExaRunRepository,
  type SourcingExaRunQueryExecutor,
} from "../src/sourcing-exa-run-repository.js";

const ids = {
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  connection: "12121212-1212-4212-8212-121212121212",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  outbox: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  page: "99999999-9999-4999-8999-999999999999",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
} as const;

const safeError = "The runtime database is unavailable.";

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    store: createSourcingExaRunRepository(
      execute as unknown as SourcingExaRunQueryExecutor,
      () => new Error(safeError),
    ),
  };
}

describe("persisting and settling an Exa page", () => {
  it("binds the connection and maps the suppression count", async () => {
    const { execute, store } = repository([
      {
        identityConflictCount: 0,
        outcome: "persisted",
        persistedCount: 2,
        runDuplicateCount: 1,
        suppressedBeforeStorageCount: 3,
      },
    ]);
    const result = await store.persistExaSourcingRunChunk({
      claimToken: ids.claim,
      jobId: ids.job,
      providerConnectionId: ids.connection,
      rows: [{ providerRank: 1 }],
    });
    expect(result).toEqual({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 2,
      runDuplicateCount: 1,
      suppressedBeforeStorageCount: 3,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.job,
      ids.claim,
      JSON.stringify([{ providerRank: 1 }]),
      ids.connection,
    ]);
  });

  it("maps connection_unavailable with no counts and refuses counts on a refusal", async () => {
    const refused = repository([
      {
        identityConflictCount: null,
        outcome: "connection_unavailable",
        persistedCount: null,
        runDuplicateCount: null,
        suppressedBeforeStorageCount: null,
      },
    ]);
    expect(
      await refused.store.persistExaSourcingRunChunk({
        claimToken: ids.claim,
        jobId: ids.job,
        providerConnectionId: ids.connection,
        rows: [{}],
      }),
    ).toMatchObject({
      outcome: "connection_unavailable",
      suppressedBeforeStorageCount: null,
    });
    const bad = repository([
      {
        identityConflictCount: 0,
        outcome: "stale",
        persistedCount: 0,
        runDuplicateCount: 0,
        suppressedBeforeStorageCount: 0,
      },
    ]);
    await expect(
      bad.store.persistExaSourcingRunChunk({
        claimToken: ids.claim,
        jobId: ids.job,
        providerConnectionId: ids.connection,
        rows: [{}],
      }),
    ).rejects.toThrow(safeError);
  });

  it("refuses an empty or over-long chunk before sending anything", async () => {
    const { execute, store } = repository([]);
    for (const rows of [[], Array.from({ length: 101 }, () => ({}))]) {
      expect(
        await store.persistExaSourcingRunChunk({
          claimToken: ids.claim,
          jobId: ids.job,
          providerConnectionId: ids.connection,
          rows,
        }),
      ).toMatchObject({ outcome: "stale" });
    }
    expect(execute).not.toHaveBeenCalled();
  });

  const settleCommand = {
    claimToken: ids.claim,
    costMicroUsd: 97_000,
    cursorOut: null,
    cursorState: "more_available" as const,
    failureCode: null,
    jobId: ids.job,
    outcome: "persisted" as const,
    pageId: ids.page,
    poolTotalCount: null,
    requirementPassCounts: [{ id: "r1", passedCount: 2 }],
    returnedCount: 100,
    suppressedBeforeStorageCount: 4,
  };

  it("settles with the dollar cost and suppression count as the last two arguments", async () => {
    const { execute, store } = repository([
      {
        hiddenCount: 1,
        matchCount: 2,
        nearMissCount: 0,
        outcome: "persisted",
        scannedCount: 100,
      },
    ]);
    expect(await store.settleExaSourcingRunPage(settleCommand)).toEqual({
      hiddenCount: 1,
      matchCount: 2,
      nearMissCount: 0,
      outcome: "persisted",
      scannedCount: 100,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toHaveLength(12);
    expect(values.slice(-2)).toEqual([97_000, 4]);
  });

  it.each([
    ["a negative cost", { costMicroUsd: -1 }],
    ["a negative suppression count", { suppressedBeforeStorageCount: -1 }],
    ["a bad page id", { pageId: "nope" }],
  ])("refuses %s before sending anything", async (_label, override) => {
    const { execute, store } = repository([]);
    expect(
      await store.settleExaSourcingRunPage({ ...settleCommand, ...override }),
    ).toMatchObject({ outcome: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("the Exa gate and the connection door", () => {
  it("maps admission answers and refuses a malformed one", async () => {
    const admitted = repository([
      {
        admission: {
          admittedAt: "x",
          nextEligibleAt: "2026-10-30T12:00:00.200Z",
          outcome: "admitted",
        },
      },
    ]);
    expect(
      await admitted.store.admitExaRequest({
        admissionId: ids.page,
        consume: true,
        endpoint: "search",
        queriesPerSecond: 5,
      }),
    ).toEqual({
      nextEligibleAt: new Date("2026-10-30T12:00:00.200Z"),
      outcome: "admitted",
    });
    const locked = repository([{ admission: { outcome: "locked" } }]);
    expect(
      await locked.store.admitExaRequest({
        admissionId: ids.page,
        consume: false,
        endpoint: "company_search",
        queriesPerSecond: 5,
      }),
    ).toEqual({ outcome: "locked" });
    const bad = repository([{ admission: { outcome: "waiting" } }]);
    await expect(
      bad.store.admitExaRequest({
        admissionId: ids.page,
        consume: true,
        endpoint: "search",
        queriesPerSecond: 5,
      }),
    ).rejects.toThrow(safeError);
  });

  it("answers unavailable without a query for a rate the door would refuse", async () => {
    const { execute, store } = repository([]);
    expect(
      await store.admitExaRequest({
        admissionId: ids.page,
        consume: true,
        endpoint: "search",
        queriesPerSecond: 0,
      }),
    ).toEqual({ outcome: "unavailable" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("records a cooldown, holding a Retry-After longer than the door allows for the longest it does", async () => {
    const { execute, store } = repository([{}]);
    await store.recordExaRateCooldown({
      admissionId: ids.page,
      retryAfterMs: 1500,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.page, 1500]);
    // The adapter reads up to a day; the gate holds for an hour at most.
    await store.recordExaRateCooldown({
      admissionId: ids.page,
      retryAfterMs: 86_400_000,
    });
    expect(execute.mock.calls[1]!.slice(1)).toEqual([ids.page, 3_600_000]);
    await store.recordExaRateCooldown({
      admissionId: ids.page,
      retryAfterMs: 3_600_001,
    });
    expect(execute.mock.calls[2]!.slice(1)).toEqual([ids.page, 3_600_000]);
  });

  it("records no cooldown for a negative or fractional Retry-After or a bad id", async () => {
    const { execute, store } = repository([{}]);
    for (const retryAfterMs of [-1, 1.5, Number.NaN]) {
      await store.recordExaRateCooldown({
        admissionId: ids.page,
        retryAfterMs,
      });
    }
    await store.recordExaRateCooldown({
      admissionId: "not-a-uuid",
      retryAfterMs: 1000,
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads a provider connection id, or null", async () => {
    const found = repository([{ connectionId: ids.connection }]);
    expect(await found.store.ensureGlobalProviderConnectionId("exa")).toBe(
      ids.connection,
    );
    const missing = repository([{ connectionId: null }]);
    expect(
      await missing.store.ensureGlobalProviderConnectionId("crust"),
    ).toBeNull();
    const bad = repository([{ connectionId: "nope" }]);
    await expect(
      bad.store.ensureGlobalProviderConnectionId("exa"),
    ).rejects.toThrow(safeError);
  });
});
