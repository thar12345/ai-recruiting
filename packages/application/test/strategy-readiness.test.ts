import { describe, expect, it, vi } from "vitest";

import {
  loadApprovedStrategyForSourcing,
  type ApprovedStrategyForSourcingStore,
} from "../src/index.js";
import {
  strategyCrustdataMappingContractId,
  strategyNotReadyReasons,
  type StrategyReadinessDto,
} from "@provena/contracts";

const ids = Object.freeze({
  approvalId: "00000000-0000-4000-8000-000000000101",
  companyBrainVersionId: "00000000-0000-4000-8000-000000000102",
  companyId: "00000000-0000-4000-8000-000000000103",
  roleBrainVersionId: "00000000-0000-4000-8000-000000000104",
  roleId: "00000000-0000-4000-8000-000000000105",
  strategyId: "00000000-0000-4000-8000-000000000106",
  strategyVersionId: "00000000-0000-4000-8000-000000000107",
});
const checksum = "a".repeat(64);

function readyProjection(): Extract<
  StrategyReadinessDto,
  Readonly<{ outcome: "ready" }>
> {
  return {
    approvalId: ids.approvalId,
    approvedAt: "2026-09-03T12:00:00.000Z",
    companyBrainVersionId: ids.companyBrainVersionId,
    companyId: ids.companyId,
    content: {
      criteria: {
        items: [
          {
            description: "Has built repeatable outbound motions.",
            effect: "positive",
            hardConstraintFilterIds: [],
            id: "outbound_skill",
            label: "Outbound experience",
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
      },
    },
    contentChecksum: checksum,
    criteriaSchemaVersion: 1,
    filtersSchemaVersion: 1,
    grounding: {
      entries: [
        {
          block: "filters",
          itemKey: "country",
          sources: [
            {
              contentChecksum: checksum,
              sourceKey: "role_brain.must_have.1",
              sourceKind: "role_brain_item",
            },
          ],
        },
        {
          block: "criteria",
          itemKey: "outbound_skill",
          sources: [
            {
              contentChecksum: checksum,
              sourceKey: "role_brain.must_have.1",
              sourceKind: "role_brain_item",
            },
          ],
        },
      ],
      schemaVersion: 1,
    },
    groundingChecksum: checksum,
    mappingContractId: strategyCrustdataMappingContractId,
    outcome: "ready",
    roleBrainVersionId: ids.roleBrainVersionId,
    roleId: ids.roleId,
    strategyId: ids.strategyId,
    strategyRootLockVersion: 4,
    strategyVersionId: ids.strategyVersionId,
  };
}

function store(result: StrategyReadinessDto): ApprovedStrategyForSourcingStore {
  return { loadApprovedForSourcing: vi.fn().mockResolvedValue(result) };
}

describe("Approved Strategy for Sourcing seam", () => {
  it("returns the exact supported immutable handoff", async () => {
    const projection = readyProjection();
    const result = await loadApprovedStrategyForSourcing(store(projection), {
      roleId: ids.roleId,
    });
    expect(result).toMatchObject({
      ok: true,
      outcome: "ready",
      strategy: {
        approvalId: ids.approvalId,
        content: projection.content,
        mappingContractId: strategyCrustdataMappingContractId,
        strategyVersionId: ids.strategyVersionId,
      },
    });
    if (!result.ok || result.outcome !== "ready") return;
    expect(result.strategy).not.toHaveProperty("outcome");
    expect(Object.keys(result.strategy)).toHaveLength(16);
  });

  it.each(strategyNotReadyReasons)(
    "returns content-free not-ready reason %s",
    async (reason) => {
      await expect(
        loadApprovedStrategyForSourcing(store({ outcome: reason }), {
          roleId: ids.roleId,
        }),
      ).resolves.toEqual({ ok: true, outcome: "not_ready", reason });
    },
  );

  it("rejects a malformed Role ID before the worker store", async () => {
    const repository = store(readyProjection());
    await expect(
      loadApprovedStrategyForSourcing(repository, { roleId: "invalid" }),
    ).resolves.toMatchObject({
      error: { code: "strategy_readiness_invalid_request" },
      ok: false,
    });
    expect(repository.loadApprovedForSourcing).not.toHaveBeenCalled();
  });

  it("fails closed when a not-ready adapter projection leaks content", async () => {
    const repository: ApprovedStrategyForSourcingStore = {
      loadApprovedForSourcing: vi.fn().mockResolvedValue({
        content: readyProjection().content,
        outcome: "strategy_unapproved",
      }),
    };
    await expect(
      loadApprovedStrategyForSourcing(repository, { roleId: ids.roleId }),
    ).resolves.toEqual({
      error: {
        code: "strategy_readiness_invalid_projection",
        kind: "unavailable",
      },
      ok: false,
    });
  });
});
