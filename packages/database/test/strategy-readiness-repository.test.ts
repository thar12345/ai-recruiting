import { describe, expect, it, vi } from "vitest";

import {
  createStrategyReadinessRepository,
  type StrategyReadinessQueryExecutor,
} from "../src/strategy-readiness-repository.js";

const ids = Object.freeze({
  approval: "00000000-0000-4000-8000-000000000201",
  company: "00000000-0000-4000-8000-000000000202",
  companyBrain: "00000000-0000-4000-8000-000000000203",
  role: "00000000-0000-4000-8000-000000000204",
  roleBrain: "00000000-0000-4000-8000-000000000205",
  strategy: "00000000-0000-4000-8000-000000000206",
  version: "00000000-0000-4000-8000-000000000207",
});

const filtersJson = Object.freeze({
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
const criteriaJson = Object.freeze({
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
const groundingJson = Object.freeze({
  entries: Object.freeze([
    Object.freeze({
      block: "filters",
      itemKey: "title",
      sources: Object.freeze([
        Object.freeze({
          contentChecksum: "a".repeat(64),
          sourceKey: "strategy_direct_edit_reason",
          sourceKind: "human_reason",
        }),
      ]),
    }),
    Object.freeze({
      block: "criteria",
      itemKey: "engineering_fit",
      sources: Object.freeze([
        Object.freeze({
          contentChecksum: "b".repeat(64),
          sourceKey: "strategy_direct_edit_reason",
          sourceKind: "human_reason",
        }),
      ]),
    }),
  ]),
  schemaVersion: 1,
});

const readyRow = Object.freeze({
  approvalId: ids.approval,
  approvedAt: new Date("2026-09-03T12:00:00.000Z"),
  companyBrainVersionId: ids.companyBrain,
  companyId: ids.company,
  contentChecksum: "c".repeat(64),
  criteriaJson,
  criteriaSchemaVersion: 1,
  filtersJson,
  filtersSchemaVersion: 1,
  groundingChecksum: "d".repeat(64),
  groundingJson,
  mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
  outcome: "ready",
  roleBrainVersionId: ids.roleBrain,
  roleId: ids.role,
  strategyId: ids.strategy,
  strategyRootLockVersion: 4n,
  strategyVersionId: ids.version,
});

const notReadyRow = Object.freeze(
  Object.fromEntries(
    Object.keys(readyRow).map((key) => [
      key,
      key === "outcome" ? "strategy_unapproved" : null,
    ]),
  ),
);

describe("Strategy readiness repository", () => {
  it("maps the exact worker-only ready snapshot", async () => {
    const execute = vi
      .fn<StrategyReadinessQueryExecutor>()
      .mockResolvedValue([readyRow]);
    await expect(
      createStrategyReadinessRepository(execute).loadApprovedForSourcing({
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      approvedAt: "2026-09-03T12:00:00.000Z",
      content: { criteria: criteriaJson, filters: filtersJson },
      grounding: groundingJson,
      outcome: "ready",
      strategyRootLockVersion: 4,
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_approved_strategy_for_sourcing",
    );
  });

  it("maps the exact Filters V2 worker snapshot without relabelling V1", async () => {
    const execute = vi.fn<StrategyReadinessQueryExecutor>().mockResolvedValue([
      {
        ...readyRow,
        filtersJson: { ...filtersJson, schemaVersion: 2 },
        filtersSchemaVersion: 2,
        mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
      },
    ]);
    await expect(
      createStrategyReadinessRepository(execute).loadApprovedForSourcing({
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      content: { filters: { schemaVersion: 2 } },
      filtersSchemaVersion: 2,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v2",
      outcome: "ready",
    });
  });

  it("accepts only a content-free frozen non-ready reason", async () => {
    await expect(
      createStrategyReadinessRepository(
        vi.fn().mockResolvedValue([notReadyRow]),
      ).loadApprovedForSourcing({ roleId: ids.role }),
    ).resolves.toEqual({ outcome: "strategy_unapproved" });

    await expect(
      createStrategyReadinessRepository(
        vi
          .fn()
          .mockResolvedValue([
            { ...notReadyRow, contentChecksum: "a".repeat(64) },
          ]),
      ).loadApprovedForSourcing({ roleId: ids.role }),
    ).rejects.toThrow("Strategy readiness database unavailable.");
  });

  it("rejects malformed rows and invalid Role IDs before query", async () => {
    await expect(
      createStrategyReadinessRepository(
        vi.fn().mockResolvedValue([{ ...readyRow, extra: "unsafe" }]),
      ).loadApprovedForSourcing({ roleId: ids.role }),
    ).rejects.toThrow("Strategy readiness database unavailable.");
    const execute = vi.fn();
    await expect(
      createStrategyReadinessRepository(execute).loadApprovedForSourcing({
        roleId: "not-a-role",
      }),
    ).rejects.toThrow("Strategy readiness database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });
});
