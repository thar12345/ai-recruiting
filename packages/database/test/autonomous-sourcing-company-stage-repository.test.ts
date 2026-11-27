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
  RecordAutonomousSourcingStageLookupCommand,
  SetClientCompanyStageCommand,
} from "@provena/application";

import {
  createAutonomousSourcingCompanyStageWorkerRepository,
  createClientCompanyStageRepository,
  type AutonomousSourcingCompanyStageQueryExecutor,
} from "../src/autonomous-sourcing-company-stage-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  claimToken: "22222222-2222-4222-8222-222222222222",
  company: "44444444-4444-4444-8444-444444444444",
  correlation: "66666666-6666-4666-8666-666666666666",
  cycle: "99999999-9999-4999-8999-999999999999",
  idempotency: "55555555-5555-4555-8555-555555555555",
  job: "11111111-1111-4111-8111-111111111111",
  lookup: "77777777-7777-4777-8777-777777777777",
  member: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  user: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
};
const actor = { actorAuthUserId: ids.user, actorMemberId: ids.member };
const error = () => new Error("database unavailable");

function worker(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingCompanyStageQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingCompanyStageWorkerRepository(execute, error),
  };
}
function web(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingCompanyStageQueryExecutor>()
    .mockResolvedValue(rows);
  return { execute, port: createClientCompanyStageRepository(execute, error) };
}
const text = (
  execute: ReturnType<typeof worker>["execute"],
  call = 0,
): string => (execute.mock.calls[call]?.[0] as readonly string[]).join("?");

const claimRow = (change: Record<string, unknown> = {}) => ({
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-26T12:11:00.123Z"),
  outcome: "claimed",
  pendingJson: [
    {
      domain: "anthropic.com",
      kind: "exa_company",
      providerCompanyId: "exa-1",
      queryText: "Anthropic",
    },
    {
      domain: null,
      kind: "crust_growth",
      providerCompanyId: "exa-2",
      queryText: "Cursor",
    },
  ],
  ...change,
});
const emptyClaim = (outcome: string, change: Record<string, unknown> = {}) => ({
  claimToken: null,
  leaseExpiresAt: null,
  outcome,
  pendingJson: null,
  ...change,
});
const admittedRow = (change: Record<string, unknown> = {}) => ({
  creditPriceMicroUsd: null,
  domain: "anthropic.com",
  lookupId: ids.lookup,
  outcome: "admitted",
  queryText: "Anthropic",
  ...change,
});
const refusedRow = (outcome: string) => ({
  creditPriceMicroUsd: null,
  domain: null,
  lookupId: null,
  outcome,
  queryText: null,
});

describe("claim", () => {
  it("claims a cycle's lookups and reads the companies it must look up", async () => {
    const { execute, port } = worker([claimRow()]);
    expect(
      await port.claimAutonomousSourcingStageLookups(
        ids.cycle.toUpperCase(),
        "targets",
      ),
    ).toEqual({
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-26T12:11:00.123Z",
      outcome: "claimed",
      pending: [
        {
          domain: "anthropic.com",
          kind: "exa_company",
          providerCompanyId: "exa-1",
          queryText: "Anthropic",
        },
        {
          domain: null,
          kind: "crust_growth",
          providerCompanyId: "exa-2",
          queryText: "Cursor",
        },
      ],
    });
    expect(text(execute)).toContain(
      "from private.claim_autonomous_sourcing_stage_lookups(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([ids.cycle, "targets"]);
  });

  it("reads a claim with nothing to look up", async () => {
    const { port } = worker([claimRow({ pendingJson: [] })]);
    expect(
      await port.claimAutonomousSourcingStageLookups(ids.cycle, "employers"),
    ).toMatchObject({ outcome: "claimed", pending: [] });
  });

  it("reads a busy claim with its retry time and the other two outcomes", async () => {
    const busy = worker([
      emptyClaim("busy", {
        leaseExpiresAt: new Date("2026-11-26T12:11:00.000Z"),
      }),
    ]);
    expect(
      await busy.port.claimAutonomousSourcingStageLookups(ids.cycle, "targets"),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-26T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found"] as const) {
      const { port } = worker([emptyClaim(outcome)]);
      expect(
        await port.claimAutonomousSourcingStageLookups(ids.cycle, "targets"),
      ).toEqual({ outcome });
    }
  });

  it.each([
    ["a claim without a pending list", claimRow({ pendingJson: null })],
    ["a pending list that is not a list", claimRow({ pendingJson: {} })],
    [
      "a pending lookup with an extra key",
      claimRow({
        pendingJson: [
          {
            domain: null,
            extra: 1,
            kind: "exa_company",
            providerCompanyId: "a",
            queryText: "A",
          },
        ],
      }),
    ],
    [
      "a pending lookup of an unknown kind",
      claimRow({
        pendingJson: [
          {
            domain: null,
            kind: "web",
            providerCompanyId: "a",
            queryText: "A",
          },
        ],
      }),
    ],
    [
      "a pending lookup with a query over 200 characters",
      claimRow({
        pendingJson: [
          {
            domain: null,
            kind: "exa_company",
            providerCompanyId: "a",
            queryText: "x".repeat(201),
          },
        ],
      }),
    ],
    [
      "the same lookup listed twice",
      claimRow({
        pendingJson: [
          {
            domain: null,
            kind: "exa_company",
            providerCompanyId: "a",
            queryText: "A",
          },
          {
            domain: "a.example.test",
            kind: "exa_company",
            providerCompanyId: "a",
            queryText: "A",
          },
        ],
      }),
    ],
    [
      "a stale claim that carries a token",
      emptyClaim("stale", { claimToken: ids.claimToken }),
    ],
    [
      "a stale claim that carries a lease",
      emptyClaim("stale", { leaseExpiresAt: new Date() }),
    ],
    ["an unknown outcome", emptyClaim("released")],
    ["a busy claim without its lease", emptyClaim("busy")],
    ["no row", []],
    ["a claim with an extra key", { ...claimRow(), extra: 1 }],
  ])("refuses %s", async (_name, row) => {
    const { port } = worker(Array.isArray(row) ? row : [row]);
    await expect(
      port.claimAutonomousSourcingStageLookups(ids.cycle, "targets"),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an unknown scope and an identifier that is not a UUID before any query", async () => {
    const { execute, port } = worker([claimRow()]);
    await expect(
      port.claimAutonomousSourcingStageLookups(
        ids.cycle,
        "everything" as "targets",
      ),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.claimAutonomousSourcingStageLookups("not-a-uuid", "targets"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("answers a database failure with the runtime error", async () => {
    const execute = vi
      .fn<AutonomousSourcingCompanyStageQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    const port = createAutonomousSourcingCompanyStageWorkerRepository(
      execute,
      error,
    );
    await expect(
      port.claimAutonomousSourcingStageLookups(ids.cycle, "targets"),
    ).rejects.toThrow("database unavailable");
  });
});

describe("begin a cycle lookup", () => {
  const command = {
    claimToken: ids.claimToken,
    cycleId: ids.cycle,
    kind: "exa_company" as const,
    providerCompanyId: "exa-1",
  };

  it("admits an Exa lookup and passes the claim, kind and company", async () => {
    const { execute, port } = worker([admittedRow()]);
    expect(await port.beginAutonomousSourcingStageLookup(command)).toEqual({
      creditPriceMicroUsd: null,
      domain: "anthropic.com",
      lookupId: ids.lookup,
      outcome: "admitted",
      queryText: "Anthropic",
    });
    expect(text(execute)).toContain(
      "from private.begin_autonomous_sourcing_stage_lookup(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.cycle,
      ids.claimToken,
      "exa_company",
      "exa-1",
    ]);
  });

  it("admits a growth read with the policy's credit price", async () => {
    const { port } = worker([admittedRow({ creditPriceMicroUsd: 300n })]);
    expect(
      await port.beginAutonomousSourcingStageLookup({
        ...command,
        kind: "crust_growth",
      }),
    ).toMatchObject({ creditPriceMicroUsd: 300, outcome: "admitted" });
  });

  it.each([
    "already_resolved",
    "stale",
    "not_found",
    "invalid_request",
    "not_enabled",
    "role_inactive",
    "cycle_cap_reached",
    "monthly_cap_reached",
  ])("reads %s as an outcome with no lookup", async (outcome) => {
    const { port } = worker([refusedRow(outcome)]);
    expect(await port.beginAutonomousSourcingStageLookup(command)).toEqual({
      outcome,
    });
  });

  it.each([
    [
      "a growth read without a price",
      { kind: "crust_growth" as const },
      admittedRow(),
    ],
    [
      "an Exa lookup with a price",
      {},
      admittedRow({ creditPriceMicroUsd: 300 }),
    ],
    [
      "a price of zero",
      { kind: "crust_growth" as const },
      admittedRow({ creditPriceMicroUsd: 0 }),
    ],
    ["an admission without a lookup", {}, admittedRow({ lookupId: null })],
    ["an admission with an empty query", {}, admittedRow({ queryText: "" })],
    [
      "an admission with a long query",
      {},
      admittedRow({ queryText: "x".repeat(201) }),
    ],
    [
      "a refusal that carries a lookup",
      {},
      { ...refusedRow("stale"), lookupId: ids.lookup },
    ],
    [
      "a refusal that carries a price",
      {},
      { ...refusedRow("stale"), creditPriceMicroUsd: 3 },
    ],
    ["an outcome of the other door", {}, refusedRow("member_entered")],
  ])("refuses %s", async (_name, change, row) => {
    const { port } = worker([row]);
    await expect(
      port.beginAutonomousSourcingStageLookup({ ...command, ...change }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an empty company id and an unknown kind before any query", async () => {
    const { execute, port } = worker([admittedRow()]);
    await expect(
      port.beginAutonomousSourcingStageLookup({
        ...command,
        providerCompanyId: " ",
      }),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.beginAutonomousSourcingStageLookup({
        ...command,
        kind: "web" as "exa_company",
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("begin the client's lookup", () => {
  it("admits an Exa capture and a growth read", async () => {
    const exa = worker([admittedRow()]);
    expect(
      await exa.port.beginClientCompanyStageLookup({
        jobRunId: ids.job,
        kind: "exa_company",
      }),
    ).toMatchObject({ outcome: "admitted", lookupId: ids.lookup });
    expect(text(exa.execute)).toContain(
      "from private.begin_client_company_stage_lookup(",
    );
    expect(exa.execute.mock.calls[0]?.slice(1)).toEqual([
      ids.job,
      "exa_company",
    ]);
    const growth = worker([admittedRow({ creditPriceMicroUsd: 300 })]);
    expect(
      await growth.port.beginClientCompanyStageLookup({
        jobRunId: ids.job,
        kind: "crust_growth",
      }),
    ).toMatchObject({ creditPriceMicroUsd: 300 });
  });

  it.each([
    "already_dispatched",
    "member_entered",
    "not_needed",
    "company_inactive",
    "not_found",
    "invalid_request",
  ])("reads %s as an outcome with no lookup", async (outcome) => {
    const { port } = worker([refusedRow(outcome)]);
    expect(
      await port.beginClientCompanyStageLookup({
        jobRunId: ids.job,
        kind: "exa_company",
      }),
    ).toEqual({ outcome });
  });

  it("refuses an outcome of the cycle door", async () => {
    const { port } = worker([refusedRow("monthly_cap_reached")]);
    await expect(
      port.beginClientCompanyStageLookup({
        jobRunId: ids.job,
        kind: "exa_company",
      }),
    ).rejects.toThrow("database unavailable");
  });
});

describe("admit a Crustdata call", () => {
  it("admits a call and reads the wait of a call that must wait", async () => {
    const admitted = worker([{ nextEligibleAt: null, outcome: "admitted" }]);
    expect(
      await admitted.port.admitAutonomousSourcingStageCrustCall({
        endpoint: "company_search",
        lookupId: ids.lookup,
      }),
    ).toEqual({ outcome: "admitted" });
    expect(text(admitted.execute)).toContain(
      "from private.admit_autonomous_sourcing_stage_crust_call(",
    );
    expect(admitted.execute.mock.calls[0]?.slice(1)).toEqual([
      ids.lookup,
      "company_search",
    ]);
    const waiting = worker([
      {
        nextEligibleAt: new Date("2026-11-26T12:00:04.000Z"),
        outcome: "waiting",
      },
    ]);
    expect(
      await waiting.port.admitAutonomousSourcingStageCrustCall({
        endpoint: "identify",
        lookupId: ids.lookup,
      }),
    ).toEqual({
      nextEligibleAt: "2026-11-26T12:00:04.000Z",
      outcome: "waiting",
    });
  });

  it.each(["not_dispatching", "not_found", "invalid_request"])(
    "reads %s",
    async (outcome) => {
      const { port } = worker([{ nextEligibleAt: null, outcome }]);
      expect(
        await port.admitAutonomousSourcingStageCrustCall({
          endpoint: "identify",
          lookupId: ids.lookup,
        }),
      ).toEqual({ outcome });
    },
  );

  it.each([
    ["a wait without its time", { nextEligibleAt: null, outcome: "waiting" }],
    [
      "an admission with a time",
      { nextEligibleAt: new Date(), outcome: "admitted" },
    ],
    ["an unknown outcome", { nextEligibleAt: null, outcome: "later" }],
  ])("refuses %s", async (_name, row) => {
    const { port } = worker([row]);
    await expect(
      port.admitAutonomousSourcingStageCrustCall({
        endpoint: "identify",
        lookupId: ids.lookup,
      }),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an unknown endpoint before any query", async () => {
    const { execute, port } = worker([]);
    await expect(
      port.admitAutonomousSourcingStageCrustCall({
        endpoint: "enrich" as "identify",
        lookupId: ids.lookup,
      }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("record facts", () => {
  const facts = {
    fundingTotalUsd: 1_500_000_000,
    headcount: 900,
    latestRound: "series_f",
    latestRoundOn: "2026-02-03",
    providerCompanyId: "exa-1",
  };

  it("records the figures of one company", async () => {
    const { execute, port } = worker([{ outcome: "recorded" }]);
    expect(await port.recordAutonomousSourcingStageFacts(facts)).toEqual({
      outcome: "recorded",
    });
    expect(text(execute)).toContain(
      "from private.record_autonomous_sourcing_stage_facts(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      "exa-1",
      900,
      1_500_000_000,
      "series_f",
      "2026-02-03",
    ]);
  });

  it("records a company with no figure as nulls", async () => {
    const { execute, port } = worker([{ outcome: "not_found" }]);
    expect(
      await port.recordAutonomousSourcingStageFacts({
        fundingTotalUsd: null,
        headcount: null,
        latestRound: null,
        latestRoundOn: null,
        providerCompanyId: "exa-1",
      }),
    ).toEqual({ outcome: "not_found" });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      "exa-1",
      null,
      null,
      null,
      null,
    ]);
  });

  it.each([
    ["a negative headcount", { headcount: -1 }],
    ["a headcount above the bound", { headcount: 10_000_001 }],
    ["a fractional headcount", { headcount: 1.5 }],
    ["negative funding", { fundingTotalUsd: -1 }],
    ["a round that is not a token", { latestRound: "Series F" }],
    ["a round date that is not a date", { latestRoundOn: "2026-13-45" }],
    ["a round date with a time", { latestRoundOn: "2026-02-03T00:00:00Z" }],
    ["an empty company id", { providerCompanyId: " " }],
    ["a company id over 64 characters", { providerCompanyId: "x".repeat(65) }],
  ])("refuses %s before any query", async (_name, change) => {
    const { execute, port } = worker([{ outcome: "recorded" }]);
    await expect(
      port.recordAutonomousSourcingStageFacts({ ...facts, ...change }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an outcome it does not know", async () => {
    const { port } = worker([{ outcome: "merged" }]);
    await expect(
      port.recordAutonomousSourcingStageFacts(facts),
    ).rejects.toThrow("database unavailable");
  });
});

describe("record a lookup", () => {
  const found: RecordAutonomousSourcingStageLookupCommand = {
    costMicroUsd: 7_000,
    costReported: true,
    crustCompanyId: null,
    errorCode: null,
    facts: {
      fundingTotalUsd: 5_000_000,
      headcount: 40,
      latestRound: "series_a",
      latestRoundOn: "2026-01-02",
    },
    growthBasisPoints: null,
    lookupId: ids.lookup,
    outcome: "found",
    providerCompanyId: "exa-1",
  };

  it("settles a found Exa lookup with its figures and cost", async () => {
    const { execute, port } = worker([{ outcome: "recorded" }]);
    expect(
      await port.recordAutonomousSourcingStageLookup({
        ...found,
        lookupId: ids.lookup.toUpperCase(),
      }),
    ).toEqual({ outcome: "recorded" });
    expect(text(execute)).toContain(
      "from private.record_autonomous_sourcing_stage_lookup(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.lookup,
      "found",
      "exa-1",
      40,
      5_000_000,
      "series_a",
      "2026-01-02",
      null,
      null,
      7_000,
      true,
      null,
    ]);
  });

  it("settles a found growth read with the growth and the Crustdata id", async () => {
    const { execute, port } = worker([{ outcome: "recorded" }]);
    await port.recordAutonomousSourcingStageLookup({
      ...found,
      crustCompanyId: 628_895,
      facts: null,
      growthBasisPoints: 18_000,
      providerCompanyId: null,
    });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.lookup,
      "found",
      null,
      null,
      null,
      null,
      null,
      18_000,
      628_895,
      7_000,
      true,
      null,
    ]);
  });

  it("settles a failed lookup with its error code and an unreported reserve", async () => {
    const { execute, port } = worker([{ outcome: "late_cost_recorded" }]);
    expect(
      await port.recordAutonomousSourcingStageLookup({
        ...found,
        costReported: false,
        errorCode: "provider_timeout",
        facts: null,
        outcome: "failed",
        providerCompanyId: null,
      }),
    ).toEqual({ outcome: "late_cost_recorded" });
    expect(execute.mock.calls[0]?.slice(-3)).toEqual([
      7_000,
      false,
      "provider_timeout",
    ]);
  });

  it.each(["unchanged", "invalid_request", "not_found"])(
    "reads %s",
    async (outcome) => {
      const { port } = worker([{ outcome }]);
      expect(await port.recordAutonomousSourcingStageLookup(found)).toEqual({
        outcome,
      });
    },
  );

  it.each([
    ["an unknown outcome", { outcome: "resolved" as "found" }],
    ["an unknown error code", { errorCode: "boom" as "provider_timeout" }],
    ["a negative cost", { costMicroUsd: -1 }],
    ["a cost above the bound", { costMicroUsd: 1_000_000_001 }],
    ["a fractional cost", { costMicroUsd: 0.5 }],
    [
      "a cost reported as a string",
      { costReported: "yes" as unknown as boolean },
    ],
    ["growth below the range", { growthBasisPoints: -10_001 }],
    ["a Crustdata id of zero", { crustCompanyId: 0 }],
    [
      "a headcount that is a string",
      { facts: { ...found.facts!, headcount: "40" as unknown as number } },
    ],
    [
      "a round that is not a token",
      { facts: { ...found.facts!, latestRound: "A" } },
    ],
    ["an identifier that is not a UUID", { lookupId: "nope" }],
  ])("refuses %s before any query", async (_name, change) => {
    const { execute, port } = worker([{ outcome: "recorded" }]);
    await expect(
      port.recordAutonomousSourcingStageLookup({ ...found, ...change }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

const stageView = (change: Record<string, unknown> = {}) => ({
  capture: { settledAt: "2026-11-26T10:00:00.123456+00:00", status: "found" },
  lockVersion: 2,
  stage: {
    fundingTotalUsd: 12_000_000,
    growthBasisPoints: 18_000,
    headcount: 20,
    latestRound: "series_a",
    latestRoundOn: "2026-01-02",
    observedAt: "2026-11-26T10:00:00.5+00:00",
    source: "provider",
  },
  ...change,
});

describe("load the client's stage", () => {
  it("reads the figures, the lock version and the newest capture", async () => {
    const { execute, port } = web([
      { outcome: "loaded", stageJson: stageView() },
    ]);
    expect(
      await port.loadClientCompanyStage(actor, ids.company.toUpperCase()),
    ).toEqual({
      outcome: "loaded",
      view: {
        capture: {
          settledAt: new Date("2026-11-26T10:00:00.123Z"),
          status: "found",
        },
        lockVersion: 2,
        stage: {
          fundingTotalUsd: 12_000_000,
          growthBasisPoints: 18_000,
          headcount: 20,
          latestRound: "series_a",
          latestRoundOn: "2026-01-02",
          observedAt: new Date("2026-11-26T10:00:00.500Z"),
          source: "provider",
        },
      },
    });
    expect(text(execute)).toContain("from private.load_client_company_stage(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.company,
    ]);
  });

  it("reads a Company with no stage and no capture at lock version 0", async () => {
    const { port } = web([
      {
        outcome: "loaded",
        stageJson: { capture: null, lockVersion: 0, stage: null },
      },
    ]);
    expect(await port.loadClientCompanyStage(actor, ids.company)).toEqual({
      outcome: "loaded",
      view: { capture: null, lockVersion: 0, stage: null },
    });
  });

  it("reads a capture still in flight without a settle time", async () => {
    const { port } = web([
      {
        outcome: "loaded",
        stageJson: stageView({
          capture: { settledAt: null, status: "dispatching" },
        }),
      },
    ]);
    expect(await port.loadClientCompanyStage(actor, ids.company)).toMatchObject(
      {
        view: { capture: { settledAt: null, status: "dispatching" } },
      },
    );
  });

  it.each(["actor_forbidden", "company_not_found"])(
    "reads %s with no view",
    async (outcome) => {
      const { port } = web([{ outcome, stageJson: null }]);
      expect(await port.loadClientCompanyStage(actor, ids.company)).toEqual({
        outcome,
      });
    },
  );

  it.each([
    [
      "a refusal that carries a view",
      { outcome: "actor_forbidden", stageJson: stageView() },
    ],
    ["a missing view", { outcome: "loaded", stageJson: null }],
    [
      "a stage at lock version 0",
      { outcome: "loaded", stageJson: stageView({ lockVersion: 0 }) },
    ],
    [
      "no stage at a lock version above 0",
      { outcome: "loaded", stageJson: stageView({ stage: null }) },
    ],
    [
      "a view with an extra key",
      { outcome: "loaded", stageJson: stageView({ extra: 1 }) },
    ],
    [
      "a stage from an unknown source",
      {
        outcome: "loaded",
        stageJson: stageView({ stage: { ...stageView().stage, source: "ai" } }),
      },
    ],
    [
      "a stage with an extra key",
      {
        outcome: "loaded",
        stageJson: stageView({ stage: { ...stageView().stage, extra: 1 } }),
      },
    ],
    [
      "a round that is not a token",
      {
        outcome: "loaded",
        stageJson: stageView({
          stage: { ...stageView().stage, latestRound: "Series A" },
        }),
      },
    ],
    [
      "a round date that is not a date",
      {
        outcome: "loaded",
        stageJson: stageView({
          stage: { ...stageView().stage, latestRoundOn: "soon" },
        }),
      },
    ],
    [
      "a negative headcount",
      {
        outcome: "loaded",
        stageJson: stageView({
          stage: { ...stageView().stage, headcount: -1 },
        }),
      },
    ],
    [
      "growth beyond the range",
      {
        outcome: "loaded",
        stageJson: stageView({
          stage: { ...stageView().stage, growthBasisPoints: 100_000_001 },
        }),
      },
    ],
    [
      "a capture that is unknown",
      {
        outcome: "loaded",
        stageJson: stageView({ capture: { settledAt: null, status: "lost" } }),
      },
    ],
    [
      "a settled capture without a time",
      {
        outcome: "loaded",
        stageJson: stageView({ capture: { settledAt: null, status: "found" } }),
      },
    ],
    [
      "a capture in flight with a time",
      {
        outcome: "loaded",
        stageJson: stageView({
          capture: {
            settledAt: "2026-11-26T10:00:00+00:00",
            status: "dispatching",
          },
        }),
      },
    ],
  ])("refuses %s", async (_name, row) => {
    const { port } = web([row]);
    await expect(
      port.loadClientCompanyStage(actor, ids.company),
    ).rejects.toThrow("database unavailable");
  });

  it("refuses an identifier that is not a UUID before any query", async () => {
    const { execute, port } = web([]);
    await expect(
      port.loadClientCompanyStage(actor, "not-a-uuid"),
    ).rejects.toThrow("database unavailable");
    await expect(
      port.loadClientCompanyStage(
        { actorAuthUserId: "x", actorMemberId: ids.member },
        ids.company,
      ),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("set the client's stage", () => {
  const command: SetClientCompanyStageCommand = {
    ...actor,
    companyId: ids.company,
    correlationId: ids.correlation,
    expectedLockVersion: 1,
    fundingTotalUsd: 12_000_000,
    growthBasisPoints: 18_000,
    headcount: 20,
    idempotencyKey: ids.idempotency,
    latestRound: "series_a",
  };
  const row = (change: Record<string, unknown> = {}) => ({
    lockVersion: 2n,
    outcome: "saved",
    wasReplayed: false,
    ...change,
  });

  it("saves the figures and reads the new lock version", async () => {
    const { execute, port } = web([row()]);
    expect(await port.setClientCompanyStage(command)).toEqual({
      lockVersion: 2,
      outcome: "saved",
      wasReplayed: false,
    });
    expect(text(execute)).toContain("from private.set_client_company_stage(");
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.member,
      ids.user,
      ids.company,
      1,
      ids.idempotency,
      ids.correlation,
      20,
      18_000,
      "series_a",
      12_000_000,
    ]);
  });

  it("saves a stage known by its round alone", async () => {
    const { execute, port } = web([row({ lockVersion: 1 })]);
    await port.setClientCompanyStage({
      ...command,
      expectedLockVersion: 0,
      fundingTotalUsd: null,
      growthBasisPoints: null,
      headcount: null,
    });
    expect(execute.mock.calls[0]?.slice(7, 11)).toEqual([
      null,
      null,
      "series_a",
      null,
    ]);
  });

  it("reads a replay, the two conflicts and the refusals", async () => {
    for (const [outcome, lockVersion, wasReplayed] of [
      ["replayed", 2, true],
      ["state_conflict", 5, false],
      ["idempotency_conflict", 1, false],
      ["actor_forbidden", null, false],
      ["invalid_request", null, false],
      ["company_not_found", null, false],
    ] as const) {
      const { port } = web([row({ lockVersion, outcome, wasReplayed })]);
      expect(await port.setClientCompanyStage(command)).toEqual({
        lockVersion,
        outcome,
        wasReplayed,
      });
    }
  });

  it.each([
    ["a save that does not move the lock by one", row({ lockVersion: 3 })],
    ["a save without a lock version", row({ lockVersion: null })],
    ["a replay that is not flagged", row({ outcome: "replayed" })],
    ["a flag on a save", row({ wasReplayed: true })],
    [
      "a refusal that carries a lock version",
      row({ outcome: "actor_forbidden", lockVersion: 2 }),
    ],
    [
      "a conflict at the lock the edit was made against",
      row({ outcome: "state_conflict", lockVersion: 1 }),
    ],
    ["an unknown outcome", row({ outcome: "merged" })],
    [
      "a negative lock version",
      row({ outcome: "replayed", lockVersion: -1, wasReplayed: true }),
    ],
  ])("refuses %s", async (_name, changed) => {
    const { port } = web([changed]);
    await expect(port.setClientCompanyStage(command)).rejects.toThrow(
      "database unavailable",
    );
  });

  it.each([
    ["a negative lock version", { expectedLockVersion: -1 }],
    ["a fractional lock version", { expectedLockVersion: 0.5 }],
    ["a negative headcount", { headcount: -1 }],
    ["a headcount above the bound", { headcount: 10_000_001 }],
    ["growth below the range", { growthBasisPoints: -10_001 }],
    ["a round that is not a token", { latestRound: "Series A" }],
    ["negative funding", { fundingTotalUsd: -1 }],
    ["an idempotency key that is not a UUID", { idempotencyKey: "1" }],
  ])("refuses %s before any query", async (_name, change) => {
    const { execute, port } = web([row()]);
    await expect(
      port.setClientCompanyStage({ ...command, ...change }),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const record: RecordAutonomousSourcingStageLookupCommand = {
    costMicroUsd: 0,
    costReported: false,
    crustCompanyId: null,
    errorCode: "provider_timeout",
    facts: null,
    growthBasisPoints: null,
    lookupId: ids.lookup,
    outcome: "failed",
    providerCompanyId: null,
  };
  const setCommand: SetClientCompanyStageCommand = {
    ...actor,
    companyId: ids.company,
    correlationId: ids.correlation,
    expectedLockVersion: 0,
    fundingTotalUsd: null,
    growthBasisPoints: null,
    headcount: 20,
    idempotencyKey: ids.idempotency,
    latestRound: null,
  };
  const workerDoors = (database: ReturnType<typeof createDatabase>) => [
    database.claimAutonomousSourcingStageLookups(ids.cycle, "targets"),
    database.beginAutonomousSourcingStageLookup({
      claimToken: ids.claimToken,
      cycleId: ids.cycle,
      kind: "exa_company",
      providerCompanyId: "exa-1",
    }),
    database.beginClientCompanyStageLookup({
      jobRunId: ids.job,
      kind: "exa_company",
    }),
    database.admitAutonomousSourcingStageCrustCall({
      endpoint: "identify",
      lookupId: ids.lookup,
    }),
    database.recordAutonomousSourcingStageFacts({
      fundingTotalUsd: null,
      headcount: 3,
      latestRound: null,
      latestRoundOn: null,
      providerCompanyId: "exa-1",
    }),
    database.recordAutonomousSourcingStageLookup(record),
  ];
  const webDoors = (database: ReturnType<typeof createDatabase>) => [
    database.loadClientCompanyStage(actor, ids.company),
    database.setClientCompanyStage(setCommand),
  ];

  it("keeps the six worker doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of workerDoors(database)) {
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      }
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps the two Company page doors to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of webDoors(database)) {
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      }
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses every door on a closed handle", async () => {
    const closedWorker = createDatabase(url, { runtime: "worker" });
    await closedWorker.close();
    for (const door of workerDoors(closedWorker)) {
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    const closedWeb = createDatabase(url, { runtime: "web" });
    await closedWeb.close();
    for (const door of webDoors(closedWeb)) {
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
