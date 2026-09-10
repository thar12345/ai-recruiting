import { describe, expect, it, vi } from "vitest";

import {
  confirmStrategyCompatibilityReview,
  planStrategyCompatibilityReview,
  type StrategyCompatibilityReviewStore,
} from "../src/index.js";

const ids = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000101",
  actorMemberId: "00000000-0000-4000-8000-000000000102",
  companyBrainVersionId: "00000000-0000-4000-8000-000000000103",
  correlationId: "00000000-0000-4000-8000-000000000104",
  feedbackEventId: "00000000-0000-4000-8000-000000000105",
  idempotencyKey: "00000000-0000-4000-8000-000000000106",
  roleBrainVersionId: "00000000-0000-4000-8000-000000000107",
  roleId: "00000000-0000-4000-8000-000000000108",
  strategyId: "00000000-0000-4000-8000-000000000109",
  strategyVersionId: "00000000-0000-4000-8000-000000000110",
});
const contentChecksum = "a".repeat(64);

const legacyContent = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
    ],
    schemaVersion: 1,
  },
  filters: {
    hardConstraints: [],
    root: {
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
      id: "root",
      kind: "all",
    },
    schemaVersion: 1,
  },
} as const;

async function proposal() {
  return planStrategyCompatibilityReview({
    asOfDateUtc: "2026-09-08",
    baseContent: legacyContent,
    baseContentChecksum: contentChecksum,
    baseFiltersSchemaVersion: 1,
    baseMappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
    baseStrategyVersionId: ids.strategyVersionId,
  });
}

function store(): StrategyCompatibilityReviewStore {
  return {
    confirmCompatibilityReview: vi.fn().mockResolvedValue({
      contentChecksum: "b".repeat(64),
      feedbackEventId: ids.feedbackEventId,
      groundingChecksum: "c".repeat(64),
      outcome: "created",
      replayed: false,
      strategyId: ids.strategyId,
      strategyRootLockVersion: 8,
      strategyVersionId: "00000000-0000-4000-8000-000000000111",
      strategyVersionNumber: 4,
    }),
    loadCompatibilityReviewBase: vi.fn().mockResolvedValue({
      base: {
        companyBrainVersionId: ids.companyBrainVersionId,
        content: legacyContent,
        contentChecksum,
        filtersSchemaVersion: 1,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
        roleBrainVersionId: ids.roleBrainVersionId,
        rootLockVersion: 7,
        strategyId: ids.strategyId,
        strategyVersionId: ids.strategyVersionId,
      },
      outcome: "loaded",
    }),
  };
}

describe("Strategy compatibility review", () => {
  it("groups concurrent current title and description without changing leaf values", async () => {
    const result = await proposal();
    expect(result).toMatchObject({
      afterState: {
        filters: {
          root: {
            children: [
              {
                kind: "same_employment",
                predicate: {
                  children: [
                    { field: "current_title", value: "VP Engineering" },
                    {
                      field: "current_role_description",
                      value: "developer platform",
                    },
                  ],
                  kind: "all",
                },
                scope: "current",
              },
            ],
          },
          schemaVersion: 2,
        },
      },
      diffs: [{ block: "filters" }],
      outcome: "proposed",
      warnings: [
        {
          code: "current_role_description_correlation_changed",
          filterIds: ["title", "description"],
        },
      ],
    });
    if (result.outcome !== "proposed") return;
    expect(result.proposalChecksum).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("does not convert ambiguous OR semantics", async () => {
    const result = await planStrategyCompatibilityReview({
      asOfDateUtc: "2026-09-08",
      baseContent: {
        ...legacyContent,
        filters: {
          ...legacyContent.filters,
          root: { ...legacyContent.filters.root, kind: "any" },
        },
      },
      baseContentChecksum: contentChecksum,
      baseFiltersSchemaVersion: 1,
      baseMappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1",
      baseStrategyVersionId: ids.strategyVersionId,
    });
    expect(result).toEqual({
      blockers: [
        {
          code: "manual_correlation_repair_required",
          path: "filters.root.children.1",
        },
      ],
      outcome: "manual_repair_required",
    });
  });

  it("moves a supported historical V1 tree to the current pair without inventing a warning", async () => {
    const result = await planStrategyCompatibilityReview({
      asOfDateUtc: "2026-09-08",
      baseContent: {
        ...legacyContent,
        filters: {
          ...legacyContent.filters,
          root: {
            ...legacyContent.filters.root,
            children: [legacyContent.filters.root.children[0]],
          },
        },
      },
      baseContentChecksum: contentChecksum,
      baseFiltersSchemaVersion: 1,
      baseMappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1",
      baseStrategyVersionId: ids.strategyVersionId,
    });
    expect(result).toMatchObject({
      afterState: { filters: { schemaVersion: 2 } },
      outcome: "proposed",
      warnings: [],
    });
  });

  it("reloads and recomputes the proposal before persistence", async () => {
    const planned = await proposal();
    expect(planned.outcome).toBe("proposed");
    if (planned.outcome !== "proposed") return;
    const repository = store();
    const result = await confirmStrategyCompatibilityReview(repository, {
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      asOfDateUtc: "2026-09-08",
      correlationId: ids.correlationId,
      expectedContentChecksum: contentChecksum,
      expectedCurrentVersionId: ids.strategyVersionId,
      expectedFiltersSchemaVersion: 1,
      expectedMappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1",
      expectedRootLockVersion: 7,
      idempotencyKey: ids.idempotencyKey,
      proposalChecksum: planned.proposalChecksum,
      reason: "  Preserve current-job correlation  ",
      roleId: ids.roleId,
      warningAcknowledged: true,
    });
    expect(result).toMatchObject({
      ok: true,
      outcome: "created",
      version: { feedbackEventId: ids.feedbackEventId, number: 4 },
    });
    expect(repository.confirmCompatibilityReview).toHaveBeenCalledWith(
      expect.objectContaining({
        afterState: planned.afterState,
        reason: "Preserve current-job correlation",
        targetFiltersSchemaVersion: 2,
        targetMappingContractId:
          "crust-person-search-2025-11-01.strategy-filters-v2",
      }),
    );
  });

  it("requires warning acknowledgement and exact proposal/base identity", async () => {
    const planned = await proposal();
    if (planned.outcome !== "proposed") throw new Error("expected proposal");
    const repository = store();
    const command = {
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      asOfDateUtc: "2026-09-08",
      correlationId: ids.correlationId,
      expectedContentChecksum: contentChecksum,
      expectedCurrentVersionId: ids.strategyVersionId,
      expectedFiltersSchemaVersion: 1,
      expectedMappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1",
      expectedRootLockVersion: 7,
      idempotencyKey: ids.idempotencyKey,
      proposalChecksum: planned.proposalChecksum,
      reason: "Preserve current-job correlation",
      roleId: ids.roleId,
      warningAcknowledged: false,
    } as const;
    await expect(
      confirmStrategyCompatibilityReview(repository, command),
    ).resolves.toMatchObject({
      error: {
        code: "strategy_compatibility_warning_acknowledgement_required",
      },
      ok: false,
    });
    await expect(
      confirmStrategyCompatibilityReview(repository, {
        ...command,
        proposalChecksum: "f".repeat(64),
        warningAcknowledged: true,
      }),
    ).resolves.toMatchObject({
      error: { code: "strategy_compatibility_conflict" },
      ok: false,
    });
    expect(repository.confirmCompatibilityReview).not.toHaveBeenCalled();
  });
});
