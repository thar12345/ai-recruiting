import { describe, expect, it, vi } from "vitest";

import {
  createStrategyExecutionRepository,
  type StrategyExecutionQueryExecutor,
} from "../src/strategy-execution-repository.js";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000201",
  member: "00000000-0000-4000-8000-000000000202",
  role: "00000000-0000-4000-8000-000000000203",
  version: "00000000-0000-4000-8000-000000000204",
});
const content = Object.freeze({
  criteria: Object.freeze({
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
  }),
  filters: Object.freeze({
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
  }),
});

function readinessResult(overrides: Record<string, unknown> = {}) {
  return {
    accountContext: null,
    approved: true,
    asOfDateUtc: "2026-09-08",
    content,
    exactVersionId: ids.version,
    filtersSchemaVersion: 1,
    indexedValueChecks: [],
    mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
    outcome: "repair_required",
    roleActive: true,
    upstreamCurrent: true,
    ...overrides,
  };
}

describe("Strategy execution repository", () => {
  it("normalizes every exact V1/V1 Strategy to repair-required", async () => {
    const execute = vi
      .fn<StrategyExecutionQueryExecutor>()
      .mockResolvedValue([{ result: readinessResult() }]);
    await expect(
      createStrategyExecutionRepository(execute).loadStrategyExecutionReadiness(
        {
          actorAuthUserId: ids.auth,
          actorMemberId: ids.member,
          roleId: ids.role,
        },
      ),
    ).resolves.toMatchObject({
      blockers: [{ code: "strategy_requires_compatibility_review" }],
      exactVersionId: ids.version,
      outcome: "repair_required",
    });
  });

  it("reports Draft Roles as activation-required before pair repair", async () => {
    await expect(
      createStrategyExecutionRepository(
        vi
          .fn()
          .mockResolvedValue([
            { result: readinessResult({ roleActive: false }) },
          ]),
      ).loadStrategyExecutionReadiness({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        roleId: ids.role,
      }),
    ).resolves.toEqual({
      exactVersionId: ids.version,
      outcome: "activation_required",
    });
  });

  it.each([
    {
      filtersSchemaVersion: 1,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
    },
    {
      filtersSchemaVersion: 7,
      mappingContractId: "unsupported.strategy-filters-v7",
    },
  ])(
    "classifies unsupported contract pair %# as repair-required",
    async (pair) => {
      await expect(
        createStrategyExecutionRepository(
          vi.fn().mockResolvedValue([{ result: readinessResult(pair) }]),
        ).loadStrategyExecutionReadiness({
          actorAuthUserId: ids.auth,
          actorMemberId: ids.member,
          roleId: ids.role,
        }),
      ).resolves.toMatchObject({
        blockers: [{ code: "unsupported_strategy_contract_pair" }],
        exactVersionId: ids.version,
        outcome: "repair_required",
      });
    },
  );

  it("keeps protected membership failures content-free", async () => {
    await expect(
      createStrategyExecutionRepository(
        vi.fn().mockResolvedValue([{ result: { outcome: "forbidden" } }]),
      ).loadStrategyExecutionReadiness({
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        roleId: ids.role,
      }),
    ).resolves.toEqual({ outcome: "forbidden" });
  });
});
