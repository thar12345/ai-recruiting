import { describe, expect, it, vi } from "vitest";

import {
  createStrategyReviewRepository,
  type StrategyReviewQueryExecutor,
} from "../src/strategy-review-repository.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000101",
  actorMember: "00000000-0000-4000-8000-000000000102",
  approval: "00000000-0000-4000-8000-000000000103",
  correlation: "00000000-0000-4000-8000-000000000104",
  feedback: "00000000-0000-4000-8000-000000000105",
  idempotency: "00000000-0000-4000-8000-000000000106",
  role: "00000000-0000-4000-8000-000000000107",
  strategy: "00000000-0000-4000-8000-000000000108",
  version: "00000000-0000-4000-8000-000000000109",
});

const checksum = "a".repeat(64);
const filters = Object.freeze({
  hardConstraints: Object.freeze([]),
  root: Object.freeze({
    children: Object.freeze([
      Object.freeze({
        field: "current_title" as const,
        id: "title",
        kind: "text" as const,
        match: "phrase" as const,
        polarity: "include" as const,
        value: "Engineer",
      }),
    ]),
    id: "root",
    kind: "all" as const,
  }),
  schemaVersion: 1 as const,
});

const command = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  changeKind: "filters" as const,
  correlationId: ids.correlation,
  expectedContentChecksum: checksum,
  expectedCurrentVersionId: ids.version,
  expectedRootLockVersion: 1,
  idempotencyKey: ids.idempotency,
  reason: "Refine the title filter.",
  replacementCriteria: null,
  replacementFilters: filters,
  roleId: ids.role,
});

const createdEdit = Object.freeze({
  contentChecksum: "b".repeat(64),
  feedbackEventId: ids.feedback,
  groundingChecksum: "c".repeat(64),
  outcome: "created",
  replayed: false,
  strategyId: ids.strategy,
  strategyRootLockVersion: 2n,
  strategyVersionId: ids.version,
  strategyVersionNumber: 2,
});

const nullEdit = Object.freeze({
  contentChecksum: null,
  feedbackEventId: null,
  groundingChecksum: null,
  outcome: "stale",
  replayed: false,
  strategyId: null,
  strategyRootLockVersion: null,
  strategyVersionId: null,
  strategyVersionNumber: null,
});

describe("Strategy review repository", () => {
  it("calls the exact edit function and maps one created aggregate", async () => {
    const execute = vi
      .fn<StrategyReviewQueryExecutor>()
      .mockResolvedValue([createdEdit]);
    await expect(
      createStrategyReviewRepository(execute).edit(command),
    ).resolves.toEqual({ ...createdEdit, strategyRootLockVersion: 2 });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.edit_strategy",
    );
    expect(execute.mock.calls[0]?.slice(1)).toContain(filters);
  });

  it("maps a replayable no-op only when every aggregate field is null", async () => {
    await expect(
      createStrategyReviewRepository(
        vi
          .fn()
          .mockResolvedValue([
            { ...nullEdit, outcome: "no_change", replayed: true },
          ]),
      ).edit(command),
    ).resolves.toEqual({ outcome: "no_change", replayed: true });
  });

  it("maps a controlled edit failure without leaking fields", async () => {
    await expect(
      createStrategyReviewRepository(
        vi.fn().mockResolvedValue([nullEdit]),
      ).edit(command),
    ).resolves.toEqual({ outcome: "stale" });
  });

  it("rejects malformed edit results and noncanonical input", async () => {
    const error = new Error("sanitized");
    await expect(
      createStrategyReviewRepository(
        vi.fn().mockResolvedValue([{ ...createdEdit, extra: "unsafe" }]),
        () => error,
      ).edit(command),
    ).rejects.toBe(error);
    const execute = vi.fn();
    await expect(
      createStrategyReviewRepository(execute).edit({
        ...command,
        reason: "  not canonical  ",
      }),
    ).rejects.toThrow("Strategy review database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });

  it("calls the exact approval function and maps its timestamp", async () => {
    const approvedAt = new Date("2026-09-03T12:00:00.000Z");
    const execute = vi.fn().mockResolvedValue([
      {
        approvalId: ids.approval,
        approvedAt,
        outcome: "created",
        replayed: false,
        strategyId: ids.strategy,
        strategyRootLockVersion: 3n,
        strategyVersionId: ids.version,
        strategyVersionNumber: 2,
      },
    ]);
    await expect(
      createStrategyReviewRepository(execute).approve(command),
    ).resolves.toEqual({
      approvalId: ids.approval,
      approvedAt,
      outcome: "created",
      replayed: false,
      strategyId: ids.strategy,
      strategyRootLockVersion: 3,
      strategyVersionId: ids.version,
      strategyVersionNumber: 2,
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.approve_strategy",
    );
  });

  it("rejects approval output whose replay discriminator is inconsistent", async () => {
    await expect(
      createStrategyReviewRepository(
        vi.fn().mockResolvedValue([
          {
            approvalId: ids.approval,
            approvedAt: new Date(),
            outcome: "replayed",
            replayed: false,
            strategyId: ids.strategy,
            strategyRootLockVersion: 3,
            strategyVersionId: ids.version,
            strategyVersionNumber: 2,
          },
        ]),
      ).approve(command),
    ).rejects.toThrow("Strategy review database unavailable.");
  });
});
