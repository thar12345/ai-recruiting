// @vitest-environment node
import { describe, expect, it } from "vitest";

import type { SourcingWorkspaceSnapshot } from "@provena/application";
import { sourcingSearchSpecSchema } from "@provena/contracts";

import { toSourcingWorkspaceView } from "@/features/roles/sourcing-view-model";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const strategyId = "33333333-3333-4333-8333-333333333333";

const spec = sourcingSearchSpecSchema.parse({
  filters: [
    {
      companyIds: null,
      field: "current_title",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Founding Account Executive", "Account Executive"],
    },
    {
      companyIds: null,
      field: "years_of_experience",
      max: 10,
      min: 3,
      mode: "include",
      radiusKm: null,
      values: null,
    },
  ],
  ranking: [
    {
      kind: "signal",
      signal: "tenure_stability",
      text: null,
      weight: "high",
    },
    {
      kind: "judgement",
      signal: null,
      text: "Sold to finance teams",
      weight: "medium",
    },
  ],
  sort: "recently_updated",
});

function snapshot(
  overrides: Partial<SourcingWorkspaceSnapshot> = {},
): SourcingWorkspaceSnapshot {
  return Object.freeze({
    currentVersion: Object.freeze({
      changeReason: null,
      createdAt: new Date("2026-09-17T12:00:00.000Z"),
      createdByName: "Sam Whitfield",
      criteriaDisplayText:
        "tenure stability (high); Sold to finance teams (medium)",
      filtersDisplayText: "current title includes X",
      id: versionId,
      source: "human_edit",
      spec,
      versionNumber: 3,
    }),
    currentVersionId: versionId,
    latestApprovedVersionId: null,
    latestRun: null,
    lockVersion: BigInt(2),
    roleBrainApproved: true,
    strategyId,
    turns: [] as const,
    ...overrides,
  });
}

describe("toSourcingWorkspaceView", () => {
  it("groups chips by the catalog's display order and skips empty groups", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.filterGroups.map((group) => group.group)).toEqual([
      "currentTitle",
      "experience",
    ]);
    expect(view.filterGroups[0]?.chips).toHaveLength(2);
    expect(view.filterGroups[1]?.chips).toHaveLength(1);
  });

  it("carries the ranking, sort and version meta through", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.ranking).toHaveLength(2);
    expect(view.ranking[0]).toMatchObject({
      kind: "signal",
      signal: "tenure_stability",
      weight: "high",
    });
    expect(view.sort).toBe("recently_updated");
    expect(view.versionMeta).toEqual({
      createdAt: "2026-09-17T12:00:00.000Z",
      createdByName: "Sam Whitfield",
      source: "human_edit",
      versionNumber: 3,
    });
    expect(view.hasStrategy).toBe(true);
    expect(view.brainApproved).toBe(true);
    expect(view.currentVersionId).toBe(versionId);
    expect(view.lockVersion).toBe("2");
    expect(view.roleId).toBe(roleId);
  });

  it("reads a Role with no strategy as an honest empty state", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: null,
        currentVersionId: null,
        lockVersion: null,
        strategyId: null,
      }),
      roleId,
    );
    expect(view.hasStrategy).toBe(false);
    expect(view.filterGroups).toEqual([]);
    expect(view.ranking).toEqual([]);
    expect(view.sort).toBe("stable");
    expect(view.versionMeta).toBeNull();
    expect(view.lockVersion).toBeNull();
  });

  it("says a version has no named author without inventing one", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: Object.freeze({
          ...snapshot().currentVersion!,
          createdByName: null,
        }),
      }),
      roleId,
    );
    expect(view.versionMeta?.createdByName).toBeNull();
  });
});
