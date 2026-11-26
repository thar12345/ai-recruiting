import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type {
  PersistAutonomousSourcingResultsCommand,
  SettleAutonomousSourcingSearchCommand,
} from "@provena/application";
import {
  createAutonomousSourcingSearchWorkerRepository,
  type AutonomousSourcingSearchQueryExecutor,
} from "../src/autonomous-sourcing-search-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  claimToken: "22222222-2222-4222-8222-222222222222",
  connection: "33333333-3333-4333-8333-333333333333",
  cycle: "11111111-1111-4111-8111-111111111111",
  persona: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  search: "44444444-4444-4444-8444-444444444444",
  secondSearch: "45454545-4545-4545-8545-454545454545",
  secondTarget: "88888888-8888-4888-8888-888888888888",
  target: "55555555-5555-4555-8555-555555555555",
};
const error = () => new Error("database unavailable");

const storedPersona = {
  company: { providerCompanyId: "exa-1", targetCompanyId: ids.target },
  education: null,
  employment: "current",
  experienceYears: { max: null, min: 5 },
  locations: [],
  minTenureMonths: 12,
  rationale: "Senior engineers who run payment systems.",
  schemaVersion: 1,
  sourceGroup: "mentioned",
  titles: ["Staff Engineer", "Engineering Manager"],
};
const pendingJson = {
  companyDomain: "stripe.example",
  companyName: "Stripe",
  numResults: 50,
  persona: storedPersona,
  personaVersionId: ids.persona,
  providerCompanyId: "exa-1",
  searchId: ids.search,
  targetCompanyId: ids.target,
};
const claimedStage = {
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-20T10:11:00.000Z"),
  outcome: "claimed",
  pendingJson: [pendingJson],
};

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingSearchQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingSearchWorkerRepository(execute, error),
  };
}

const sha = "a".repeat(64);
const normalizedRow = {
  contentChecksum: sha,
  currentCompanyName: "Stripe",
  currentTitle: "Staff Engineer",
  firstName: "Synthetic",
  fullName: "Synthetic Person",
  headline: null,
  lastName: "Person",
  linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
  photoUrl: null,
  profileJson: { fullName: "Synthetic Person", schemaVersion: 5 },
  providerPersonId: "exa-person-1",
  providerRank: 1,
};
const zeroFilters = {
  employer: 0,
  experience: 0,
  location: 0,
  quarantined: 0,
  tenure: 0,
  title: 0,
};
const persistCommand: PersistAutonomousSourcingResultsCommand = {
  claimToken: ids.claimToken,
  costMicroUsd: 47_000,
  costReported: true,
  cycleId: ids.cycle,
  filterCounts: zeroFilters,
  providerConnectionId: ids.connection,
  returnedCount: 3,
  rows: [normalizedRow],
  searchId: ids.search,
};
const persistedRow = {
  duplicateCount: 0,
  identityConflictCount: 0,
  outcome: "persisted",
  persistedCount: 1,
  pipelineCount: 1,
  redactedProfileCount: 0,
  suppressedCount: 1,
};

describe("autonomous sourcing search stage claim", () => {
  it("reads the planned searches with their persona in order", async () => {
    const { execute, port } = repository([claimedStage]);
    expect(await port.claimAutonomousSourcingSearchStage(ids.cycle)).toEqual({
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-20T10:11:00.000Z",
      outcome: "claimed",
      pending: [pendingJson],
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle]);
  });

  it("reads busy and the other refusals with nothing else set", async () => {
    const empty = { claimToken: null, leaseExpiresAt: null, pendingJson: null };
    const busy = repository([
      {
        ...empty,
        leaseExpiresAt: new Date("2026-11-20T10:11:00.000Z"),
        outcome: "busy",
      },
    ]);
    expect(
      await busy.port.claimAutonomousSourcingSearchStage(ids.cycle),
    ).toEqual({
      outcome: "busy",
      retryAt: "2026-11-20T10:11:00.000Z",
    });
    for (const outcome of ["stale", "not_found", "invalid_state"] as const) {
      const { port } = repository([{ ...empty, outcome }]);
      expect(await port.claimAutonomousSourcingSearchStage(ids.cycle)).toEqual({
        outcome,
      });
    }
  });

  it("refuses a row that is not exactly what the door returns", async () => {
    const empty = { claimToken: null, leaseExpiresAt: null, pendingJson: null };
    const bad = (pending: unknown) => ({
      ...claimedStage,
      pendingJson: pending,
    });
    for (const row of [
      { ...empty, outcome: "maybe" },
      { ...empty, claimToken: ids.claimToken, outcome: "stale" },
      { ...empty, outcome: "stale", extra: 1 },
      bad("[]"),
      bad([{ ...pendingJson, extra: 1 }]),
      bad([{ ...pendingJson, numResults: 101 }]),
      bad([{ ...pendingJson, numResults: 0 }]),
      bad([{ ...pendingJson, searchId: "not-a-uuid" }]),
      bad([{ ...pendingJson, companyDomain: "" }]),
      bad([{ ...pendingJson, providerCompanyId: "exa-2" }]),
      bad([{ ...pendingJson, targetCompanyId: ids.secondTarget }]),
      bad([{ ...pendingJson, persona: { ...storedPersona, age: 30 } }]),
      bad([{ ...pendingJson, persona: { ...storedPersona, titles: [] } }]),
      bad([pendingJson, pendingJson]),
      bad(Array.from({ length: 201 }, () => pendingJson)),
      { ...claimedStage, claimToken: null },
    ]) {
      const { port } = repository([row]);
      await expect(
        port.claimAutonomousSourcingSearchStage(ids.cycle),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for a cycle id that is not a UUID", async () => {
    const { execute, port } = repository([claimedStage]);
    await expect(
      port.claimAutonomousSourcingSearchStage("not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing search claim and dispatch", () => {
  const command = {
    claimToken: ids.claimToken,
    cycleId: ids.cycle,
    searchId: ids.search,
    skipReason: null,
  };

  it("reads a claimed search with its result count and reserve", async () => {
    const { execute, port } = repository([
      { numResults: 50, outcome: "claimed", reserveMicroUsd: 47_000 },
    ]);
    expect(await port.claimAutonomousSourcingSearch(command)).toEqual({
      numResults: 50,
      outcome: "claimed",
      reserveMicroUsd: 47_000,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.cycle,
      ids.claimToken,
      ids.search,
      null,
    ]);
  });

  it("sends a refused query's reason and reads every refusal", async () => {
    for (const outcome of [
      "skipped",
      "waiting",
      "already_settled",
      "stale",
      "not_found",
      "invalid_request",
      "not_enabled",
      "role_inactive",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ] as const) {
      const { execute, port } = repository([
        { numResults: null, outcome, reserveMicroUsd: null },
      ]);
      expect(
        await port.claimAutonomousSourcingSearch({
          ...command,
          skipReason: "query_refused",
        }),
      ).toEqual({ outcome });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.cycle,
        ids.claimToken,
        ids.search,
        "query_refused",
      ]);
    }
  });

  it("refuses an unknown outcome, a refusal carrying a count and a claim with none", async () => {
    for (const row of [
      { numResults: null, outcome: "maybe", reserveMicroUsd: null },
      { numResults: 50, outcome: "waiting", reserveMicroUsd: null },
      { numResults: null, outcome: "claimed", reserveMicroUsd: 1 },
      { numResults: 101, outcome: "claimed", reserveMicroUsd: 1 },
    ]) {
      const { port } = repository([row]);
      await expect(port.claimAutonomousSourcingSearch(command)).rejects.toThrow(
        "database unavailable",
      );
    }
  });

  it("sends no query for a bad token or an unknown skip reason", async () => {
    const { execute, port } = repository([
      { numResults: null, outcome: "skipped", reserveMicroUsd: null },
    ]);
    await expect(
      port.claimAutonomousSourcingSearch({ ...command, claimToken: "x" }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.claimAutonomousSourcingSearch({
        ...command,
        skipReason: "made_up" as "query_refused",
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("marks a search dispatched with its query and reads each outcome", async () => {
    for (const outcome of [
      "dispatched",
      "waiting",
      "already_settled",
      "stale",
      "not_found",
      "invalid_request",
      "not_enabled",
      "role_inactive",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ] as const) {
      const { execute, port } = repository([{ outcome }]);
      expect(
        await port.markAutonomousSourcingSearchDispatched({
          claimToken: ids.claimToken,
          cycleId: ids.cycle,
          numResults: 50,
          queryText: "Staff Engineer currently at Stripe",
          searchId: ids.search,
        }),
      ).toEqual({ outcome });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.cycle,
        ids.claimToken,
        ids.search,
        "Staff Engineer currently at Stripe",
        50,
      ]);
    }
    const { port } = repository([{ outcome: "maybe" }]);
    await expect(
      port.markAutonomousSourcingSearchDispatched({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        numResults: 50,
        queryText: "q",
        searchId: ids.search,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("sends no query for an empty, long or multi-line query, or a result count out of range", async () => {
    const base = {
      claimToken: ids.claimToken,
      cycleId: ids.cycle,
      numResults: 50,
      queryText: "q",
      searchId: ids.search,
    };
    const { execute, port } = repository([{ outcome: "dispatched" }]);
    for (const bad of [
      { ...base, queryText: "" },
      { ...base, queryText: "a".repeat(501) },
      { ...base, queryText: "a\nb" },
      { ...base, numResults: 0 },
      { ...base, numResults: 101 },
      { ...base, searchId: "x" },
    ]) {
      await expect(
        port.markAutonomousSourcingSearchDispatched(bad),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing search persist", () => {
  it("sends the rows and the counts and reads what was stored", async () => {
    const { execute, port } = repository([persistedRow]);
    expect(await port.persistAutonomousSourcingResults(persistCommand)).toEqual(
      persistedRow,
    );
    const values = execute.mock.calls[0]?.slice(1);
    expect(values?.slice(0, 4)).toEqual([
      ids.cycle,
      ids.claimToken,
      ids.search,
      ids.connection,
    ]);
    expect(JSON.parse(values?.[4] as string)).toEqual([normalizedRow]);
    expect(values?.slice(5, 8)).toEqual([47_000, true, 3]);
    expect(JSON.parse(values?.[8] as string)).toEqual(zeroFilters);
  });

  it("reads a replay and every refusal", async () => {
    const replay = repository([{ ...persistedRow, outcome: "replayed" }]);
    expect(
      (await replay.port.persistAutonomousSourcingResults(persistCommand))
        .outcome,
    ).toBe("replayed");
    for (const outcome of [
      "stale",
      "lease_expired",
      "connection_unavailable",
      "invalid_request",
      "not_found",
    ] as const) {
      const { port } = repository([
        {
          duplicateCount: null,
          identityConflictCount: null,
          outcome,
          persistedCount: null,
          pipelineCount: null,
          redactedProfileCount: null,
          suppressedCount: null,
        },
      ]);
      expect(
        await port.persistAutonomousSourcingResults(persistCommand),
      ).toEqual({ outcome });
    }
  });

  it("refuses an unknown outcome, a refusal with counts and a persisted row without them", async () => {
    for (const row of [
      { ...persistedRow, outcome: "maybe" },
      { ...persistedRow, outcome: "stale" },
      { ...persistedRow, persistedCount: null },
      { ...persistedRow, extra: 1 },
      { ...persistedRow, suppressedCount: -1 },
    ]) {
      const { port } = repository([row]);
      await expect(
        port.persistAutonomousSourcingResults(persistCommand),
      ).rejects.toThrow("database unavailable");
    }
  });

  it("sends no query for a row, a cost or a count the door would refuse", async () => {
    const { execute, port } = repository([persistedRow]);
    const without = (key: string) =>
      Object.fromEntries(
        Object.entries(normalizedRow).filter(([name]) => name !== key),
      );
    for (const bad of [
      { ...persistCommand, rows: [{ ...normalizedRow, extra: 1 }] },
      { ...persistCommand, rows: [without("headline")] },
      { ...persistCommand, rows: [{ ...normalizedRow, contentChecksum: "x" }] },
      {
        ...persistCommand,
        rows: [{ ...normalizedRow, profileJson: { schemaVersion: 4 } }],
      },
      { ...persistCommand, rows: [{ ...normalizedRow, providerRank: 0 }] },
      { ...persistCommand, rows: [{ ...normalizedRow, linkedinUrl: null }] },
      {
        ...persistCommand,
        rows: Array.from({ length: 101 }, () => normalizedRow),
      },
      { ...persistCommand, costMicroUsd: -1 },
      { ...persistCommand, costMicroUsd: 1_000_000_001 },
      { ...persistCommand, costMicroUsd: null, costReported: true },
      { ...persistCommand, returnedCount: 0 },
      { ...persistCommand, returnedCount: 1_001 },
      { ...persistCommand, filterCounts: { ...zeroFilters, tenure: -1 } },
      {
        ...persistCommand,
        filterCounts: { ...zeroFilters, suppressed: 1 },
      },
      { ...persistCommand, providerConnectionId: "x" },
    ]) {
      await expect(
        port.persistAutonomousSourcingResults(
          bad as PersistAutonomousSourcingResultsCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends an unreported cost as null", async () => {
    const { execute, port } = repository([persistedRow]);
    await port.persistAutonomousSourcingResults({
      ...persistCommand,
      costMicroUsd: null,
      costReported: false,
    });
    expect(execute.mock.calls[0]?.slice(6, 8)).toEqual([null, false]);
  });
});

describe("autonomous sourcing search settle", () => {
  const settle: SettleAutonomousSourcingSearchCommand = {
    costMicroUsd: 5_000,
    costReported: true,
    failureReason: "provider_unavailable",
    outcome: "failed",
    searchId: ids.search,
  };

  it("sends the outcome and reads each result", async () => {
    for (const outcome of [
      "settled",
      "late_cost_recorded",
      "unchanged",
      "invalid_request",
      "not_found",
    ] as const) {
      const { execute, port } = repository([{ outcome }]);
      expect(await port.settleAutonomousSourcingSearch(settle)).toEqual({
        outcome,
      });
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        ids.search,
        "failed",
        5_000,
        true,
        "provider_unavailable",
      ]);
    }
    const { port } = repository([{ outcome: "maybe" }]);
    await expect(port.settleAutonomousSourcingSearch(settle)).rejects.toThrow(
      "database unavailable",
    );
  });

  it("sends no query for an outcome, reason or cost the door would refuse", async () => {
    const { execute, port } = repository([{ outcome: "settled" }]);
    for (const bad of [
      { ...settle, outcome: "persisted" },
      { ...settle, failureReason: "made_up" },
      { ...settle, costMicroUsd: -1 },
      { ...settle, costMicroUsd: null, costReported: true },
      { ...settle, searchId: "x" },
    ]) {
      await expect(
        port.settleAutonomousSourcingSearch(
          bad as unknown as SettleAutonomousSourcingSearchCommand,
        ),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("autonomous sourcing search runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });

  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const calls = (database: ReturnType<typeof createDatabase>) => [
    () => database.claimAutonomousSourcingSearchStage(ids.cycle),
    () =>
      database.claimAutonomousSourcingSearch({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        searchId: ids.search,
        skipReason: null,
      }),
    () =>
      database.markAutonomousSourcingSearchDispatched({
        claimToken: ids.claimToken,
        cycleId: ids.cycle,
        numResults: 50,
        queryText: "q",
        searchId: ids.search,
      }),
    () => database.persistAutonomousSourcingResults(persistCommand),
    () =>
      database.settleAutonomousSourcingSearch({
        costMicroUsd: null,
        costReported: false,
        failureReason: "provider_unavailable",
        outcome: "failed",
        searchId: ids.search,
      }),
  ];

  it("keeps the search doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "web-readiness",
      "worker-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const call of calls(database)) {
        await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
      }
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps every door unavailable on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    for (const call of calls(worker)) {
      await expect(call()).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
