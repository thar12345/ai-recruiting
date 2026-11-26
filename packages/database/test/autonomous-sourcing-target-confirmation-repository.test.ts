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

import type { SettleAutonomousSourcingTargetConfirmationCommand } from "@provena/application";

import {
  createAutonomousSourcingTargetConfirmationWorkerRepository,
  type AutonomousSourcingTargetConfirmationQueryExecutor,
} from "../src/autonomous-sourcing-target-confirmation-repository.ts";
import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";

const ids = {
  claimToken: "22222222-2222-4222-8222-222222222222",
  job: "11111111-1111-4111-8111-111111111111",
  lookup: "77777777-7777-4777-8777-777777777777",
  role: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  target: "55555555-5555-4555-8555-555555555555",
};
const error = () => new Error("database unavailable");

function repository(rows: unknown) {
  const execute = vi
    .fn<AutonomousSourcingTargetConfirmationQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createAutonomousSourcingTargetConfirmationWorkerRepository(
      execute,
      error,
    ),
  };
}

const claimRow = (change: Record<string, unknown> = {}) => ({
  claimToken: ids.claimToken,
  leaseExpiresAt: new Date("2026-11-21T12:11:00.123Z"),
  name: "Stripe",
  outcome: "claimed",
  queryText: "Stripe stripe.com",
  requestedDomain: "stripe.com",
  roleId: ids.role,
  targetCompanyId: ids.target,
  targetStatus: "pending_lookup",
  targetStatusReason: null,
  ...change,
});
const emptyClaim = (outcome: string, change: Record<string, unknown> = {}) => ({
  claimToken: null,
  leaseExpiresAt: null,
  name: null,
  outcome,
  queryText: null,
  requestedDomain: null,
  roleId: null,
  targetCompanyId: null,
  targetStatus: null,
  targetStatusReason: null,
  ...change,
});

describe("claim", () => {
  it("claims a check and reads the company it is about", async () => {
    const { execute, port } = repository([claimRow()]);
    expect(
      await port.claimAutonomousSourcingTargetConfirmation(
        ids.job.toUpperCase(),
      ),
    ).toEqual({
      claimToken: ids.claimToken,
      leaseExpiresAt: "2026-11-21T12:11:00.123Z",
      name: "Stripe",
      outcome: "claimed",
      queryText: "Stripe stripe.com",
      requestedDomain: "stripe.com",
      roleId: ids.role,
      targetCompanyId: ids.target,
      targetStatus: "pending_lookup",
      targetStatusReason: null,
    });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.claim_autonomous_sourcing_target_confirmation(",
    );
    expect(values).toEqual([ids.job]);
  });

  it("reads a company a lapsed claim left interrupted, and one with no website", async () => {
    const { port } = repository([
      claimRow({
        requestedDomain: null,
        targetStatus: "not_found",
        targetStatusReason: "lookup_interrupted",
      }),
    ]);
    expect(
      await port.claimAutonomousSourcingTargetConfirmation(ids.job),
    ).toMatchObject({
      outcome: "claimed",
      requestedDomain: null,
      targetStatus: "not_found",
      targetStatusReason: "lookup_interrupted",
    });
  });

  it("reads busy with the lease end, stale and not found", async () => {
    expect(
      await repository([
        emptyClaim("busy", {
          leaseExpiresAt: new Date("2026-11-21T12:11:00Z"),
        }),
      ]).port.claimAutonomousSourcingTargetConfirmation(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
    for (const outcome of ["stale", "not_found"]) {
      expect(
        await repository([
          emptyClaim(outcome),
        ]).port.claimAutonomousSourcingTargetConfirmation(ids.job),
      ).toEqual({ outcome });
    }
  });

  it.each([
    ["an unknown outcome", [claimRow({ outcome: "made_up" })]],
    ["an unknown status", [claimRow({ targetStatus: "made_up" })]],
    ["an unknown reason", [claimRow({ targetStatusReason: "made_up" })]],
    [
      "a reason on a company that is not found or dropped",
      [claimRow({ targetStatusReason: "no_match" })],
    ],
    ["a blank name", [claimRow({ name: "  " })]],
    ["a query over 200 characters", [claimRow({ queryText: "a".repeat(201) })]],
    ["a blank query", [claimRow({ queryText: "" })]],
    ["a blank website", [claimRow({ requestedDomain: "" })]],
    ["a claimed row with no token", [claimRow({ claimToken: null })]],
    ["a claimed row with no lease", [claimRow({ leaseExpiresAt: null })]],
    ["a busy row with no lease", [emptyClaim("busy")]],
    [
      "a busy row that carries a company",
      [
        emptyClaim("busy", {
          leaseExpiresAt: new Date("2026-11-21T12:11:00Z"),
          name: "Stripe",
        }),
      ],
    ],
    [
      "a stale row that carries a lease",
      [
        emptyClaim("stale", {
          leaseExpiresAt: new Date("2026-11-21T12:11:00Z"),
        }),
      ],
    ],
    [
      "a not found row that carries a token",
      [emptyClaim("not_found", { claimToken: ids.claimToken })],
    ],
    ["a row with an extra key", [{ ...claimRow(), extra: 1 }]],
    ["no row", []],
    ["two rows", [claimRow(), claimRow()]],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      repository(rows).port.claimAutonomousSourcingTargetConfirmation(ids.job),
    ).rejects.toThrow("database unavailable");
  });

  it("sends no query for a malformed job id", async () => {
    const { execute, port } = repository([claimRow()]);
    await expect(
      port.claimAutonomousSourcingTargetConfirmation("x"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("begin", () => {
  const command = {
    claimToken: ids.claimToken,
    jobRunId: ids.job,
    skipReason: null,
  };

  it("begins a check and reads the lookup that fences it", async () => {
    const { execute, port } = repository([
      { lookupId: ids.lookup, outcome: "admitted" },
    ]);
    expect(
      await port.beginAutonomousSourcingTargetConfirmation(command),
    ).toEqual({ lookupId: ids.lookup, outcome: "admitted" });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.begin_autonomous_sourcing_target_confirmation(",
    );
    expect(values).toEqual([ids.job, ids.claimToken, null]);
  });

  it("sends the skip reason for a query that mentions a protected attribute", async () => {
    const { execute, port } = repository([
      { lookupId: null, outcome: "skipped" },
    ]);
    expect(
      await port.beginAutonomousSourcingTargetConfirmation({
        ...command,
        skipReason: "query_refused",
      }),
    ).toEqual({ outcome: "skipped" });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.job,
      ids.claimToken,
      "query_refused",
    ]);
  });

  it.each([
    "skipped",
    "already_dispatched",
    "stale",
    "invalid_request",
    "target_removed",
    "company_excluded",
    "role_inactive",
    "monthly_cap_reached",
  ])("reads %s", async (outcome) => {
    expect(
      await repository([
        { lookupId: null, outcome },
      ]).port.beginAutonomousSourcingTargetConfirmation(command),
    ).toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", [{ lookupId: null, outcome: "made_up" }]],
    ["an admission with no lookup", [{ lookupId: null, outcome: "admitted" }]],
    [
      "a refusal that carries a lookup",
      [{ lookupId: ids.lookup, outcome: "stale" }],
    ],
    [
      "an admission with a malformed lookup",
      [{ lookupId: "x", outcome: "admitted" }],
    ],
    ["an extra key", [{ extra: 1, lookupId: null, outcome: "stale" }]],
    ["no row", []],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      repository(rows).port.beginAutonomousSourcingTargetConfirmation(command),
    ).rejects.toThrow("database unavailable");
  });

  it("sends no query for a malformed id or a skip reason that is not query_refused", async () => {
    const { execute, port } = repository([
      { lookupId: ids.lookup, outcome: "admitted" },
    ]);
    for (const bad of [
      { ...command, jobRunId: "x" },
      { ...command, claimToken: "x" },
      { ...command, skipReason: "other" as never },
    ]) {
      await expect(
        port.beginAutonomousSourcingTargetConfirmation(bad),
      ).rejects.toThrow("database unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("settle", () => {
  const lookup = {
    costMicroUsd: 7_000,
    costReported: false,
    domain: "stripe.com",
    errorCode: null,
    lookupId: ids.lookup,
    name: "Stripe, Inc.",
    outcome: "resolved",
    providerCompanyId: "exa-stripe",
  } as const;
  const command: SettleAutonomousSourcingTargetConfirmationCommand = {
    claimToken: ids.claimToken,
    jobRunId: ids.job,
    lookup,
    release: false,
    resultCode: "confirmed",
  };

  it("settles the job with the paid lookup and its result", async () => {
    const { execute, port } = repository([{ outcome: "settled" }]);
    expect(
      await port.settleAutonomousSourcingTargetConfirmation(command),
    ).toEqual({ outcome: "settled" });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.settle_autonomous_sourcing_target_confirmation(",
    );
    expect(values).toEqual([
      ids.job,
      ids.claimToken,
      ids.lookup,
      "resolved",
      "exa-stripe",
      "Stripe, Inc.",
      "stripe.com",
      7_000,
      false,
      null,
      "confirmed",
      false,
    ]);
  });

  it("settles a job that sent nothing with every lookup operand null", async () => {
    const { execute, port } = repository([{ outcome: "settled" }]);
    await port.settleAutonomousSourcingTargetConfirmation({
      ...command,
      lookup: null,
      resultCode: "target_removed",
    });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.job,
      ids.claimToken,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      "target_removed",
      false,
    ]);
  });

  it("releases a job with a rate-limited lookup, with no result", async () => {
    const { execute, port } = repository([{ outcome: "released" }]);
    expect(
      await port.settleAutonomousSourcingTargetConfirmation({
        ...command,
        lookup: {
          costMicroUsd: 0,
          costReported: false,
          domain: null,
          errorCode: "provider_rate_limited",
          lookupId: ids.lookup,
          name: null,
          outcome: "not_sent",
          providerCompanyId: null,
        },
        release: true,
        resultCode: null,
      }),
    ).toEqual({ outcome: "released" });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values.at(-2)).toBeNull();
    expect(values.at(-1)).toBe(true);
  });

  it.each(["stale", "invalid_request", "not_found"])(
    "reads %s",
    async (outcome) => {
      expect(
        await repository([
          { outcome },
        ]).port.settleAutonomousSourcingTargetConfirmation(command),
      ).toEqual({ outcome });
    },
  );

  it.each([
    ["an unknown outcome", [{ outcome: "made_up" }], command],
    [
      "a release answered settled",
      [{ outcome: "settled" }],
      { ...command, lookup: null, release: true, resultCode: null },
    ],
    ["a settle answered released", [{ outcome: "released" }], command],
    ["an extra key", [{ extra: 1, outcome: "settled" }], command],
    ["no row", [], command],
  ])("refuses %s", async (_name, rows, given) => {
    await expect(
      repository(rows).port.settleAutonomousSourcingTargetConfirmation(
        given as never,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it.each([
    ["a result that is not one of the closed list", { resultCode: "other" }],
    ["a release that carries a result", { release: true }],
    ["a settle with no result", { resultCode: null }],
    ["a malformed job", { jobRunId: "x" }],
    ["a malformed claim", { claimToken: "x" }],
    ["a malformed lookup", { lookup: { ...lookup, lookupId: "x" } }],
    ["an unknown lookup outcome", { lookup: { ...lookup, outcome: "other" } }],
    ["an unknown error code", { lookup: { ...lookup, errorCode: "other" } }],
    ["a negative cost", { lookup: { ...lookup, costMicroUsd: -1 } }],
    ["a fractional cost", { lookup: { ...lookup, costMicroUsd: 1.5 } }],
    [
      "a cost over the limit",
      { lookup: { ...lookup, costMicroUsd: 1_000_000_001 } },
    ],
    [
      "a cost flag that is not a boolean",
      { lookup: { ...lookup, costReported: 1 } },
    ],
    ["a blank name", { lookup: { ...lookup, name: " " } }],
    [
      "a provider company id over 64 characters",
      { lookup: { ...lookup, providerCompanyId: "a".repeat(65) } },
    ],
    [
      "a website over 253 characters",
      { lookup: { ...lookup, domain: "a".repeat(254) } },
    ],
    ["a release that is not a boolean", { release: "no" }],
  ])("sends no query for %s", async (_name, change) => {
    const { execute, port } = repository([{ outcome: "settled" }]);
    await expect(
      port.settleAutonomousSourcingTargetConfirmation({
        ...command,
        ...change,
      } as never),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("dead letter", () => {
  it("dead-letters the job", async () => {
    const { execute, port } = repository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    expect(
      await port.deadLetterAutonomousSourcingTargetConfirmation(ids.job),
    ).toEqual({ outcome: "dead_lettered" });
    const [strings, ...values] = execute.mock.calls[0]!;
    expect(strings.join("?")).toContain(
      "from private.dead_letter_autonomous_sourcing_target_confirmation(",
    );
    expect(values).toEqual([ids.job]);
  });

  it("reads a replay, not found, and a busy lease with its end", async () => {
    for (const outcome of ["replayed", "not_found"]) {
      expect(
        await repository([
          { outcome, retryAt: null },
        ]).port.deadLetterAutonomousSourcingTargetConfirmation(ids.job),
      ).toEqual({ outcome });
    }
    expect(
      await repository([
        { outcome: "busy", retryAt: new Date("2026-11-21T12:11:00Z") },
      ]).port.deadLetterAutonomousSourcingTargetConfirmation(ids.job),
    ).toEqual({ outcome: "busy", retryAt: "2026-11-21T12:11:00.000Z" });
  });

  it.each([
    ["an unknown outcome", [{ outcome: "made_up", retryAt: null }]],
    ["a busy lease with no end", [{ outcome: "busy", retryAt: null }]],
    [
      "a finished job that carries an end",
      [{ outcome: "replayed", retryAt: new Date("2026-11-21T12:11:00Z") }],
    ],
    ["no row", []],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      repository(rows).port.deadLetterAutonomousSourcingTargetConfirmation(
        ids.job,
      ),
    ).rejects.toThrow("database unavailable");
  });

  it("sends no query for a malformed id", async () => {
    const { execute, port } = repository([
      { outcome: "dead_lettered", retryAt: null },
    ]);
    await expect(
      port.deadLetterAutonomousSourcingTargetConfirmation("x"),
    ).rejects.toThrow("database unavailable");
    expect(execute).not.toHaveBeenCalled();
  });

  it("answers an unavailable database with the caller's error, whatever it said", async () => {
    const execute = vi
      .fn<AutonomousSourcingTargetConfirmationQueryExecutor>()
      .mockRejectedValue(
        new Error("password authentication failed for synthetic"),
      );
    const port = createAutonomousSourcingTargetConfirmationWorkerRepository(
      execute,
      error,
    );
    await expect(
      port.deadLetterAutonomousSourcingTargetConfirmation(ids.job),
    ).rejects.toThrow("database unavailable");
  });
});

describe("runtime guards", () => {
  beforeEach(() => {
    prisma.query.mockReset();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const settleCommand: SettleAutonomousSourcingTargetConfirmationCommand = {
    claimToken: ids.claimToken,
    jobRunId: ids.job,
    lookup: null,
    release: false,
    resultCode: "uncertain",
  };

  it("keeps the four doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      await expect(
        database.claimAutonomousSourcingTargetConfirmation(ids.job),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.beginAutonomousSourcingTargetConfirmation({
          claimToken: ids.claimToken,
          jobRunId: ids.job,
          skipReason: null,
        }),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.settleAutonomousSourcingTargetConfirmation(settleCommand),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await expect(
        database.deadLetterAutonomousSourcingTargetConfirmation(ids.job),
      ).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses the four doors on a closed handle", async () => {
    const worker = createDatabase(url, { runtime: "worker" });
    await worker.close();
    await expect(
      worker.claimAutonomousSourcingTargetConfirmation(ids.job),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.beginAutonomousSourcingTargetConfirmation({
        claimToken: ids.claimToken,
        jobRunId: ids.job,
        skipReason: null,
      }),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.settleAutonomousSourcingTargetConfirmation(settleCommand),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    await expect(
      worker.deadLetterAutonomousSourcingTargetConfirmation(ids.job),
    ).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
