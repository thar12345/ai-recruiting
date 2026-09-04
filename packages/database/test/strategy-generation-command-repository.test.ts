import { describe, expect, it, vi } from "vitest";

import {
  createStrategyGenerationCommandRepository,
  type StrategyGenerationCommandQueryExecutor,
} from "../src/strategy-generation-command-repository.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  company: "00000000-0000-4000-8000-000000000401",
  companyBrainVersion: "00000000-0000-4000-8000-000000000402",
  correlation: "00000000-0000-4000-8000-000000000801",
  idempotency: "00000000-0000-4000-8000-000000000802",
  job: "00000000-0000-4000-8000-000000000803",
  outbox: "00000000-0000-4000-8000-000000000804",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrainVersion: "00000000-0000-4000-8000-000000000302",
  strategy: "00000000-0000-4000-8000-000000000701",
});

const command = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  correlationId: ids.correlation,
  expectedCompanyBrainVersionId: ids.companyBrainVersion,
  expectedRoleBrainVersionId: ids.roleBrainVersion,
  expectedStrategyLockVersion: 0,
  expectedStrategyVersionId: null,
  idempotencyKey: ids.idempotency,
  roleId: ids.role,
});

const created = Object.freeze({
  attemptNumber: 1,
  companyId: ids.company,
  correlationId: ids.correlation,
  jobId: ids.job,
  outcome: "created",
  outboxEventId: ids.outbox,
  replayed: false,
  roleId: ids.role,
  strategyId: ids.strategy,
});

describe("Strategy generation command repository", () => {
  it("maps one exact durable request result", async () => {
    const execute = vi
      .fn<StrategyGenerationCommandQueryExecutor>()
      .mockResolvedValue([created]);
    await expect(
      createStrategyGenerationCommandRepository(
        execute,
      ).requestStrategyGeneration(command),
    ).resolves.toEqual(created);
    const sql = execute.mock.calls[0]?.[0].join("?");
    expect(sql).toContain("private.request_strategy_generation");
    expect(sql).toContain("?::pg_catalog.int8");
  });

  it("maps a controlled prerequisite outcome only when every ID is null", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        attemptNumber: null,
        companyId: null,
        correlationId: null,
        jobId: null,
        outcome: "role_brain_not_approved",
        outboxEventId: null,
        replayed: false,
        roleId: null,
        strategyId: null,
      },
    ]);
    await expect(
      createStrategyGenerationCommandRepository(
        execute,
      ).requestStrategyGeneration(command),
    ).resolves.toMatchObject({ outcome: "role_brain_not_approved" });
  });

  it("passes the exact terminal predecessor to the retry function", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { ...created, attemptNumber: 2, outcome: "replayed", replayed: true },
      ]);
    await createStrategyGenerationCommandRepository(
      execute,
    ).retryStrategyGeneration({
      ...command,
      expectedStrategySnapshotChecksum: null,
      terminalJobId: ids.job,
    });
    const sql = execute.mock.calls[0]?.[0].join("?");
    const values = execute.mock.calls[0]?.slice(1);
    expect(sql).toContain("private.retry_strategy_generation");
    expect(values).toContain(ids.job);
    expect(values).toContain(null);
  });

  it("returns the original completed correlation on an exact replay", async () => {
    const originalCorrelation = "00000000-0000-4000-8000-000000000899";
    const replayed = {
      ...created,
      correlationId: originalCorrelation,
      outcome: "replayed",
      replayed: true,
    } as const;
    await expect(
      createStrategyGenerationCommandRepository(
        vi.fn().mockResolvedValue([replayed]),
      ).requestStrategyGeneration(command),
    ).resolves.toEqual(replayed);
  });

  it.each([
    [{ ...created, extra: "unsafe" }],
    [{ ...created, replayed: true }],
    [{ ...created, roleId: null }],
    [{ ...created, roleId: "00000000-0000-4000-8000-000000000399" }],
    [
      {
        ...created,
        correlationId: "00000000-0000-4000-8000-000000000899",
      },
    ],
  ])("rejects malformed protected output %#", async (row) => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationCommandRepository(
        vi.fn().mockResolvedValue([row]),
        () => error,
      ).requestStrategyGeneration(command),
    ).rejects.toBe(error);
  });

  it("rejects invalid input before querying", async () => {
    const execute = vi.fn();
    await expect(
      createStrategyGenerationCommandRepository(
        execute,
      ).requestStrategyGeneration({
        ...command,
        expectedStrategyLockVersion: -1,
      }),
    ).rejects.toThrow("Strategy generation database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects an invalid retry snapshot checksum before querying", async () => {
    const execute = vi.fn();
    await expect(
      createStrategyGenerationCommandRepository(
        execute,
      ).retryStrategyGeneration({
        ...command,
        expectedStrategySnapshotChecksum: "A".repeat(64),
        terminalJobId: ids.job,
      }),
    ).rejects.toThrow("Strategy generation database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });
});
