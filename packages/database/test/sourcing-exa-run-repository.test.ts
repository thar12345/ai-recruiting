import { describe, expect, it, vi } from "vitest";

import {
  createSourcingExaRunRepository,
  type RequestExaSourcingRunCommand,
  type SourcingExaRunQueryExecutor,
} from "../src/sourcing-exa-run-repository.js";

const ids = {
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  connection: "12121212-1212-4212-8212-121212121212",
  correlation: "88888888-8888-4888-8888-888888888888",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  member: "22222222-2222-4222-8222-222222222222",
  outbox: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  page: "99999999-9999-4999-8999-999999999999",
  role: "33333333-3333-4333-8333-333333333333",
  run: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  strategy: "44444444-4444-4444-8444-444444444444",
  user: "11111111-1111-4111-8111-111111111111",
  version: "55555555-5555-4555-8555-555555555555",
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

const requestCommand: RequestExaSourcingRunCommand = Object.freeze({
  actorAuthUserId: ids.user,
  actorMemberId: ids.member,
  batchSize: 100,
  correlationId: ids.correlation,
  idempotencyKey: "exa-run-1",
  poolAsOfDateUtc: "2026-10-30",
  requestedMatchCount: 50,
  roleId: ids.role,
  strategyId: ids.strategy,
  versionId: ids.version,
  versionLockVersion: 2,
});

const requestRow = {
  blockingStrategyId: null,
  companyId: ids.company,
  jobId: ids.job,
  outboxEventId: ids.outbox,
  outcome: "created",
  roleId: ids.role,
  runId: ids.run,
  runNumber: 3,
  wasReplayed: false,
};

describe("requesting an Exa sourcing run", () => {
  it("sends exa_search with the default budget and maps a created run", async () => {
    const { execute, store } = repository([requestRow]);
    const result = await store.requestExaSourcingRun(requestCommand);
    expect(result).toMatchObject({
      outcome: "created",
      runId: ids.run,
      runNumber: 3,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toHaveLength(17 - 4);
    expect(values.at(-2)).toBeNull();
    expect(values.at(-1)).toBeNull();
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "'exa_search'::pg_catalog.text",
    );
  });

  it("sends an explicit dollar cap and variant cap", async () => {
    const { execute, store } = repository([requestRow]);
    await store.requestExaSourcingRun({
      ...requestCommand,
      costCapMicroUsd: 5_000_000,
      queryVariantCap: 12,
    });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values.at(-2)).toBe(5_000_000);
    expect(values.at(-1)).toBe(12);
  });

  it("maps a refusal, including the plan and the active-run refusals", async () => {
    for (const outcome of ["plan_missing", "run_active"] as const) {
      const { store } = repository([
        {
          ...requestRow,
          blockingStrategyId: outcome === "run_active" ? ids.strategy : null,
          companyId: null,
          jobId: null,
          outboxEventId: null,
          outcome,
          roleId: null,
          runId: null,
          runNumber: null,
        },
      ]);
      expect(await store.requestExaSourcingRun(requestCommand)).toEqual({
        blockingStrategyId: outcome === "run_active" ? ids.strategy : null,
        outcome,
      });
    }
  });

  it.each([
    ["a cap under the minimum", { costCapMicroUsd: 99_999 }],
    ["a cap over the maximum", { costCapMicroUsd: 10_000_001 }],
    ["a fractional cap", { costCapMicroUsd: 200_000.5 }],
    ["a variant cap of zero", { queryVariantCap: 0 }],
    ["a variant cap of 26", { queryVariantCap: 26 }],
    ["a blank key", { idempotencyKey: " " }],
    ["a bad date", { poolAsOfDateUtc: "yesterday" }],
    ["a bad identifier", { roleId: "nope" }],
  ])("refuses %s before sending anything", async (_label, override) => {
    const { execute, store } = repository([]);
    expect(
      await store.requestExaSourcingRun({ ...requestCommand, ...override }),
    ).toEqual({ blockingStrategyId: null, outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a created row without its run, and an unknown outcome", async () => {
    for (const row of [
      { ...requestRow, runId: null },
      { ...requestRow, outcome: "shrugged" },
      { ...requestRow, wasReplayed: true },
    ]) {
      const { store } = repository([row]);
      await expect(store.requestExaSourcingRun(requestCommand)).rejects.toThrow(
        safeError,
      );
    }
  });
});

describe("claiming an Exa page", () => {
  const nulls = {
    claimToken: null,
    companyId: null,
    jobId: null,
    leaseExpiresAt: null,
    nextEligibleAt: null,
    pageId: null,
    pageOrdinal: null,
    queryVariant: null,
    remainingCostMicroUsd: null,
    remainingCreditMilli: null,
    roleId: null,
    runId: null,
    specJson: null,
    stopReason: null,
    variantIndex: null,
  };
  const pageRow = {
    ...nulls,
    claimToken: ids.claim,
    companyId: ids.company,
    jobId: ids.job,
    leaseExpiresAt: new Date("2026-10-30T12:03:00.000Z"),
    outcome: "page",
    pageId: ids.page,
    pageOrdinal: 1,
    queryVariant: { numResults: 100, query: "q" },
    remainingCostMicroUsd: 2_500_000,
    roleId: ids.role,
    runId: ids.run,
    specJson: { kind: "checklist" },
    variantIndex: 0,
  };

  it("maps an Exa page with its variant and remaining dollars", async () => {
    const { execute, store } = repository([pageRow]);
    const result = await store.claimExaSourcingRunPage(ids.job, 1);
    expect(result).toMatchObject({
      outcome: "page",
      remainingCostMicroUsd: 2_500_000,
      remainingCreditMilli: null,
      variant: { index: 0, query: { numResults: 100, query: "q" } },
    });
    expect(execute.mock.calls[0]![0].join("?")).toContain(
      "private.claim_sourcing_run_page_v2(",
    );
  });

  it("maps a Crust page with credits and no variant", async () => {
    const { store } = repository([
      {
        ...pageRow,
        queryVariant: null,
        remainingCostMicroUsd: null,
        remainingCreditMilli: 30000,
        variantIndex: null,
      },
    ]);
    expect(await store.claimExaSourcingRunPage(ids.job, 1)).toMatchObject({
      remainingCostMicroUsd: null,
      remainingCreditMilli: 30000,
      variant: null,
    });
  });

  it("refuses a page that names a variant without a dollar budget", async () => {
    const { store } = repository([{ ...pageRow, remainingCostMicroUsd: null }]);
    await expect(store.claimExaSourcingRunPage(ids.job, 1)).rejects.toThrow(
      safeError,
    );
  });

  it("maps a credit-cap stop and a waiting answer", async () => {
    const stop = repository([
      {
        ...nulls,
        claimToken: ids.claim,
        jobId: ids.job,
        leaseExpiresAt: new Date(),
        outcome: "stop",
        runId: ids.run,
        stopReason: "credit_cap",
      },
    ]);
    expect(await stop.store.claimExaSourcingRunPage(ids.job, 3)).toMatchObject({
      outcome: "stop",
      stopReason: "credit_cap",
    });
    const waiting = repository([
      {
        ...nulls,
        nextEligibleAt: new Date("2026-10-30T12:00:02.000Z"),
        outcome: "waiting",
      },
    ]);
    expect(await waiting.store.claimExaSourcingRunPage(ids.job, 3)).toEqual({
      nextEligibleAt: new Date("2026-10-30T12:00:02.000Z"),
      outcome: "waiting",
    });
  });

  it("maps closed refusals and refuses an unknown stop reason", async () => {
    const closed = repository([{ ...nulls, outcome: "already_persisted" }]);
    expect(await closed.store.claimExaSourcingRunPage(ids.job, 1)).toEqual({
      outcome: "already_persisted",
    });
    const bad = repository([
      {
        ...nulls,
        claimToken: ids.claim,
        jobId: ids.job,
        leaseExpiresAt: new Date(),
        outcome: "stop",
        runId: ids.run,
        stopReason: "bored",
      },
    ]);
    await expect(bad.store.claimExaSourcingRunPage(ids.job, 1)).rejects.toThrow(
      safeError,
    );
  });

  it("answers not_found without a query for a bad job or ordinal", async () => {
    const { execute, store } = repository([]);
    expect(await store.claimExaSourcingRunPage("nope", 1)).toEqual({
      outcome: "not_found",
    });
    expect(await store.claimExaSourcingRunPage(ids.job, 0)).toEqual({
      outcome: "not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });
});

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

  it("records a cooldown only for a bounded Retry-After", async () => {
    const { execute, store } = repository([{}]);
    await store.recordExaRateCooldown({
      admissionId: ids.page,
      retryAfterMs: 1500,
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.page, 1500]);
    await store.recordExaRateCooldown({
      admissionId: ids.page,
      retryAfterMs: 3_600_001,
    });
    expect(execute).toHaveBeenCalledOnce();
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
