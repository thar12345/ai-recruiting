import { describe, expect, it, vi } from "vitest";

import {
  approveStrategy,
  editStrategy,
  type ApproveStrategyPortResult,
  type EditStrategyPortResult,
  type StrategyReviewCommandStore,
} from "../src/index.js";

const ids = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000101",
  actorMemberId: "00000000-0000-4000-8000-000000000102",
  approvalId: "00000000-0000-4000-8000-000000000103",
  correlationId: "00000000-0000-4000-8000-000000000104",
  feedbackEventId: "00000000-0000-4000-8000-000000000105",
  idempotencyKey: "00000000-0000-4000-8000-000000000106",
  roleId: "00000000-0000-4000-8000-000000000107",
  strategyId: "00000000-0000-4000-8000-000000000108",
  strategyVersionId: "00000000-0000-4000-8000-000000000109",
});
const checksum = "a".repeat(64);

const filters = {
  hardConstraints: [],
  root: {
    children: [
      {
        field: "person_country",
        id: "country",
        kind: "set",
        polarity: "include",
        values: ["Canada"],
      },
    ],
    id: "root",
    kind: "all",
  },
  schemaVersion: 1,
} as const;

const filtersV2 = {
  hardConstraints: [],
  root: {
    children: [
      {
        id: "current_job",
        kind: "same_employment",
        predicate: {
          children: [
            {
              field: "current_title",
              id: "title",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "VP Engineering",
            },
            {
              field: "current_role_description",
              id: "description",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "developer platform",
            },
          ],
          id: "current_job_predicate",
          kind: "all",
        },
        scope: "current",
      },
    ],
    id: "root",
    kind: "all",
  },
  schemaVersion: 2,
} as const;

function store(): StrategyReviewCommandStore {
  return {
    approve: vi.fn().mockResolvedValue({
      approvalId: ids.approvalId,
      approvedAt: new Date("2026-09-03T12:00:00.000Z"),
      outcome: "created",
      replayed: false,
      strategyId: ids.strategyId,
      strategyRootLockVersion: 3,
      strategyVersionId: ids.strategyVersionId,
      strategyVersionNumber: 2,
    }),
    edit: vi.fn().mockResolvedValue({
      contentChecksum: checksum,
      feedbackEventId: ids.feedbackEventId,
      groundingChecksum: checksum,
      outcome: "created",
      replayed: false,
      strategyId: ids.strategyId,
      strategyRootLockVersion: 2,
      strategyVersionId: ids.strategyVersionId,
      strategyVersionNumber: 2,
    }),
  };
}

function exactBase() {
  return {
    actorAuthUserId: ids.actorAuthUserId,
    actorMemberId: ids.actorMemberId,
    correlationId: ids.correlationId,
    expectedContentChecksum: checksum,
    expectedCurrentVersionId: ids.strategyVersionId,
    expectedRootLockVersion: 1,
    idempotencyKey: ids.idempotencyKey,
    roleId: ids.roleId,
  };
}

describe("Strategy review use cases", () => {
  it("validates and normalizes a direct edit before the transaction port", async () => {
    const repository = store();
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        edit: { changeKind: "filters", filters, schemaVersion: 1 },
        reason: "  Correct\n geography  ",
      }),
    ).resolves.toEqual({
      ok: true,
      outcome: "created",
      version: {
        contentChecksum: checksum,
        feedbackEventId: ids.feedbackEventId,
        groundingChecksum: checksum,
        id: ids.strategyVersionId,
        replayed: false,
        rootLockVersion: 2,
        strategyId: ids.strategyId,
        versionNumber: 2,
      },
    });
    expect(repository.edit).toHaveBeenCalledWith({
      ...exactBase(),
      changeKind: "filters",
      reason: "Correct geography",
      replacementCriteria: null,
      replacementFilters: filters,
    });
  });

  it("accepts the executable Filters V2 direct-edit envelope without rewriting it", async () => {
    const repository = store();
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        edit: { changeKind: "filters", filters: filtersV2, schemaVersion: 1 },
        reason: "Bind the description to the exact current job",
      }),
    ).resolves.toMatchObject({ ok: true, outcome: "created" });
    expect(repository.edit).toHaveBeenCalledWith(
      expect.objectContaining({
        changeKind: "filters",
        replacementFilters: filtersV2,
      }),
    );
  });

  it("accepts a Filters V3 direct edit and refuses V3 vocabulary under V2", async () => {
    const filtersV3 = {
      hardConstraints: [],
      root: {
        children: [
          {
            id: "current_job",
            kind: "same_employment",
            predicate: {
              children: [
                {
                  field: "current_title",
                  id: "title",
                  kind: "text",
                  match: "phrase",
                  polarity: "include",
                  value: "Software Engineer",
                },
                {
                  field: "current_seniority",
                  id: "seniority",
                  kind: "enum_set",
                  values: ["Senior"],
                },
              ],
              id: "current_job_predicate",
              kind: "all",
            },
            scope: "current",
          },
        ],
        id: "root",
        kind: "all",
      },
      schemaVersion: 3,
    } as const;
    const repository = store();
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        edit: { changeKind: "filters", filters: filtersV3, schemaVersion: 1 },
        reason: "Add the grounded senior level",
      }),
    ).resolves.toMatchObject({ ok: true, outcome: "created" });
    expect(repository.edit).toHaveBeenCalledWith(
      expect.objectContaining({
        changeKind: "filters",
        replacementFilters: expect.objectContaining({ schemaVersion: 3 }),
      }),
    );

    const refused = store();
    await expect(
      editStrategy(refused, {
        ...exactBase(),
        edit: {
          changeKind: "filters",
          filters: { ...filtersV3, schemaVersion: 2 },
          schemaVersion: 1,
        } as never,
        reason: "Add the grounded senior level",
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(refused.edit).not.toHaveBeenCalled();
  });

  it("returns a no-change replay as a successful controlled result", async () => {
    const repository = store();
    vi.mocked(repository.edit).mockResolvedValueOnce({
      outcome: "no_change",
      replayed: true,
    });
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        edit: { changeKind: "filters", filters, schemaVersion: 1 },
        reason: "Reviewed exact targeting",
      }),
    ).resolves.toEqual({
      noChange: { replayed: true },
      ok: true,
      outcome: "no_change",
    });
  });

  it.each([
    ["forbidden", "strategy_edit_forbidden", "forbidden"],
    ["idempotency_conflict", "strategy_edit_conflict", "conflict"],
    ["inactive", "strategy_edit_inactive", "unavailable"],
    ["invalid_content", "strategy_edit_invalid_content", "validation"],
    ["invalid_reason", "strategy_edit_invalid_reason", "validation"],
    ["not_found", "strategy_edit_not_found", "not_found"],
    ["stale", "strategy_edit_conflict", "conflict"],
    ["unsupported_schema", "strategy_edit_unsupported_schema", "unavailable"],
    ["upstream_stale", "strategy_edit_upstream_stale", "conflict"],
  ] as const)("maps edit outcome %s", async (outcome, code, kind) => {
    const repository = store();
    vi.mocked(repository.edit).mockResolvedValueOnce({
      outcome,
    } satisfies EditStrategyPortResult);
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        edit: { changeKind: "filters", filters, schemaVersion: 1 },
        reason: "Correct targeting",
      }),
    ).resolves.toEqual({ error: { code, kind }, ok: false });
  });

  it("rejects malformed identity or reason before persistence", async () => {
    const repository = store();
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        roleId: "not-a-role-id",
        edit: { changeKind: "filters", filters, schemaVersion: 1 },
        reason: "Correct targeting",
      }),
    ).resolves.toMatchObject({
      error: { code: "strategy_edit_invalid_request" },
      ok: false,
    });
    await expect(
      editStrategy(repository, {
        ...exactBase(),
        edit: { changeKind: "filters", filters, schemaVersion: 1 },
        reason: " \n ",
      }),
    ).resolves.toMatchObject({
      error: { code: "strategy_edit_invalid_reason" },
      ok: false,
    });
    expect(repository.edit).not.toHaveBeenCalled();
  });

  it("requires explicit review confirmation and returns exact approval", async () => {
    const repository = store();
    await expect(
      approveStrategy(repository, {
        ...exactBase(),
        reviewConfirmed: false,
      }),
    ).resolves.toMatchObject({
      error: { code: "strategy_approval_invalid_request" },
      ok: false,
    });
    expect(repository.approve).not.toHaveBeenCalled();

    await expect(
      approveStrategy(repository, {
        ...exactBase(),
        reviewConfirmed: true,
      }),
    ).resolves.toEqual({
      approval: {
        approvalId: ids.approvalId,
        approvedAt: new Date("2026-09-03T12:00:00.000Z"),
        replayed: false,
        rootLockVersion: 3,
        strategyId: ids.strategyId,
        versionId: ids.strategyVersionId,
        versionNumber: 2,
      },
      ok: true,
      outcome: "created",
    });
  });

  it.each([
    ["forbidden", "strategy_approval_forbidden", "forbidden"],
    ["idempotency_conflict", "strategy_approval_conflict", "conflict"],
    ["inactive", "strategy_approval_inactive", "unavailable"],
    ["not_found", "strategy_approval_not_found", "not_found"],
    ["stale", "strategy_approval_conflict", "conflict"],
    [
      "unsupported_schema",
      "strategy_approval_unsupported_schema",
      "unavailable",
    ],
    ["upstream_stale", "strategy_approval_upstream_stale", "conflict"],
  ] as const)("maps approval outcome %s", async (outcome, code, kind) => {
    const repository = store();
    vi.mocked(repository.approve).mockResolvedValueOnce({
      outcome,
    } satisfies ApproveStrategyPortResult);
    await expect(
      approveStrategy(repository, {
        ...exactBase(),
        reviewConfirmed: true,
      }),
    ).resolves.toEqual({ error: { code, kind }, ok: false });
  });
});
