import { describe, expect, it, vi } from "vitest";

import {
  createStrategyCompatibilityRepository,
  type StrategyCompatibilityQueryExecutor,
} from "../src/strategy-compatibility-repository.js";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000101",
  companyBrain: "00000000-0000-4000-8000-000000000102",
  correlation: "00000000-0000-4000-8000-000000000103",
  feedback: "00000000-0000-4000-8000-000000000104",
  idempotency: "00000000-0000-4000-8000-000000000105",
  member: "00000000-0000-4000-8000-000000000106",
  role: "00000000-0000-4000-8000-000000000107",
  roleBrain: "00000000-0000-4000-8000-000000000108",
  strategy: "00000000-0000-4000-8000-000000000109",
  version: "00000000-0000-4000-8000-000000000110",
});

const filters = Object.freeze({
  hardConstraints: Object.freeze([]),
  root: Object.freeze({
    children: Object.freeze([
      Object.freeze({
        field: "current_title",
        id: "title",
        kind: "text",
        match: "phrase",
        polarity: "include",
        value: "Engineer",
      }),
    ]),
    id: "root",
    kind: "all",
  }),
  schemaVersion: 1,
});
const criteria = Object.freeze({
  items: Object.freeze([
    Object.freeze({
      description: "Strong engineering experience.",
      effect: "positive",
      hardConstraintFilterIds: Object.freeze([]),
      id: "engineering_fit",
      label: "Engineering fit",
      magnitude: 3,
      ordinal: 0,
      weightLabel: "high",
    }),
  ]),
  schemaVersion: 1,
});

describe("Strategy compatibility repository", () => {
  it("maps only an exact active V1 base", async () => {
    const execute = vi
      .fn<StrategyCompatibilityQueryExecutor>()
      .mockResolvedValue([
        {
          result: {
            companyBrainVersionId: ids.companyBrain,
            content: { criteria, filters },
            contentChecksum: "a".repeat(64),
            filtersSchemaVersion: 1,
            mappingContractId:
              "crust-person-search-2025-11-01.strategy-filters-v1",
            outcome: "loaded",
            roleBrainVersionId: ids.roleBrain,
            strategyId: ids.strategy,
            strategyRootLockVersion: 5,
            strategyVersionId: ids.version,
          },
        },
      ]);
    await expect(
      createStrategyCompatibilityRepository(
        execute,
      ).loadCompatibilityReviewBase({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      base: {
        content: { criteria, filters },
        rootLockVersion: 5,
        strategyVersionId: ids.version,
      },
      outcome: "loaded",
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_strategy_compatibility_review_base",
    );
  });

  it("uses the identifier-and-server-planned confirmation ABI", async () => {
    const execute = vi
      .fn<StrategyCompatibilityQueryExecutor>()
      .mockResolvedValue([
        {
          contentChecksum: "b".repeat(64),
          feedbackEventId: ids.feedback,
          groundingChecksum: "c".repeat(64),
          outcome: "created",
          replayed: false,
          strategyId: ids.strategy,
          strategyRootLockVersion: 6,
          strategyVersionId: ids.version,
          strategyVersionNumber: 2,
        },
      ]);
    const afterState = {
      criteria,
      filters: { ...filters, schemaVersion: 2 as const },
    };
    await expect(
      createStrategyCompatibilityRepository(execute).confirmCompatibilityReview(
        {
          actorAuthUserId: ids.auth,
          actorMemberId: ids.member,
          afterState,
          baseCompanyBrainVersionId: ids.companyBrain,
          baseRoleBrainVersionId: ids.roleBrain,
          correlationId: ids.correlation,
          expectedContentChecksum: "a".repeat(64),
          expectedCurrentVersionId: ids.version,
          expectedFiltersSchemaVersion: 1,
          expectedMappingContractId:
            "crust-person-search-2025-11-01.strategy-filters-v1",
          expectedRootLockVersion: 5,
          idempotencyKey: ids.idempotency,
          proposalChecksum: "d".repeat(64),
          reason: "Make this Strategy executable.",
          roleId: ids.role,
          targetFiltersSchemaVersion: 2,
          targetMappingContractId:
            "crust-person-search-2025-11-01.strategy-filters-v2",
          warningAcknowledged: true,
          warnings: [],
        },
      ),
    ).resolves.toMatchObject({ outcome: "created", replayed: false });
    const sql = execute.mock.calls[0]?.[0].join("?") ?? "";
    expect(sql).toContain("private.confirm_strategy_compatibility_review");
    expect(execute.mock.calls[0]).toHaveLength(20);
    expect(execute.mock.calls[0]?.[11]).toBe(JSON.stringify(afterState));
    expect(execute.mock.calls[0]?.[14]).toBe("[]");
  });
});
