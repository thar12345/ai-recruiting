// @vitest-environment node
import { describe, expect, it } from "vitest";

import type {
  SourcingChatTurnSnapshot,
  SourcingWorkspaceSnapshot,
} from "@provena/application";
import {
  sourcingSearchSpecSchema,
  type SourcingStrategyAnalysisRecord,
  type SourcingStrategyAnalysisRecordSuggestion,
} from "@provena/contracts";

import {
  toSourcingChecklistDefinitionsView,
  toSourcingChecklistView,
  toSourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";

const roleId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const strategyId = "33333333-3333-4333-8333-333333333333";
const otherStrategyId = "44444444-4444-4444-8444-444444444444";

function threadSnapshot(
  id: string,
  threadNumber: number,
  overrides: Partial<SourcingWorkspaceSnapshot["threads"][number]> = {},
): SourcingWorkspaceSnapshot["threads"][number] {
  return Object.freeze({
    approved: false,
    archivedAt: null,
    archivedByName: null,
    createdAt: new Date("2026-10-01T00:00:00.000Z"),
    hasActiveTurn: false,
    id,
    lastActivityAt: new Date("2026-10-02T00:00:00.000Z"),
    lockVersion: BigInt(threadNumber),
    threadNumber,
    title: null,
    ...overrides,
  });
}

function activeRunIn(
  owner: string,
): NonNullable<SourcingWorkspaceSnapshot["activeRun"]> {
  return Object.freeze({
    runId: "55555555-5555-4555-8555-555555555555",
    runNumber: 4,
    status: "running" as const,
    strategyId: owner,
    threadNumber: owner === strategyId ? 1 : 2,
    threadTitle: owner === strategyId ? "Fintech SDRs" : "NYC sellers",
  });
}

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
    activeRun: null,
    approval: null,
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
    latestEstimate: null,
    latestRun: null,
    lockVersion: BigInt(2),
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    threads: [] as const,
    turns: [] as const,
    ...overrides,
  });
}

describe("toSourcingWorkspaceView", () => {
  it("shows a checklist v2 strategy as a strategy without Crust-era filters, chips or a sort", () => {
    const checklistV2 = sourcingSearchSpecSchema.parse({
      kind: "checklist",
      schemaVersion: 2,
      queryPlan: {
        schemaVersion: 1,
        variants: [{ query: "SDRs in New York", numResults: 10 }],
      },
      ranking: [],
      requirements: [],
      definitions: [],
      notes: { assumptions: [], answers: [] },
    });
    const base = snapshot();
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: Object.freeze({
          ...base.currentVersion!,
          spec: checklistV2,
        }),
      }),
      roleId,
    );
    expect(view.hasStrategy).toBe(true);
    expect(view.filterGroups).toEqual([]);
    expect(view.isChecklist).toBe(false);
    expect(view.ranking).toEqual([]);
    expect(view.sort).toBe("stable");
    expect(view.approveBlockedReason).toBeNull();
  });

  it("groups chips by the catalog's display order and skips empty groups", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.filterGroups.map((group) => group.group)).toEqual([
      "currentTitle",
      "experience",
    ]);
    expect(view.filterGroups[0]?.chips).toHaveLength(2);
    expect(view.filterGroups[1]?.chips).toHaveLength(1);
  });

  it("groups a derived company chip under anyCompany with the derived flag (PRO-460)", () => {
    const companySpec = sourcingSearchSpecSchema.parse({
      definitions: [],
      filters: [
        {
          companyIds: null,
          field: "any_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Business Development Representative"],
        },
        {
          companyIds: [689494, 31337],
          derived: { fromRequirementIds: ["ramp-or-rippling"] },
          field: "any_company",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Ramp", "Rippling"],
        },
      ],
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      ranking: [],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "ramp-or-rippling",
          label: "Ramp or Rippling",
          origin: "agent",
          rule: {
            kind: "group",
            op: "or",
            rules: [
              {
                companyIds: [689494],
                kind: "employer",
                quantifier: "any",
                values: ["Ramp"],
              },
              {
                companyIds: [31337],
                kind: "employer",
                quantifier: "any",
                values: ["Rippling"],
              },
            ],
          },
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    });
    const base = snapshot();
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: Object.freeze({
          ...base.currentVersion!,
          spec: companySpec,
        }),
      }),
      roleId,
    );
    expect(view.filterGroups.map((group) => group.group)).toEqual([
      "anyTitle",
      "anyCompany",
    ]);
    const company = view.filterGroups[1]!;
    expect(company.chips.map((chip) => [chip.key, chip.derived])).toEqual([
      ["any_company|include|Ramp", true],
      ["any_company|include|Rippling", true],
    ]);
  });

  it("carries the ranking, sort and version meta through", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.ranking).toHaveLength(2);
    expect(view.ranking[0]).toMatchObject({
      kind: "signal",
      needsDetails: false,
      signal: "tenure_stability",
      weight: "high",
    });
    expect(view.ranking[1]).toMatchObject({
      kind: "judgement",
      needsDetails: false,
      text: "Sold to finance teams",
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

  it("F7: flags a parameterized signal with no params as needing details, and carries values/bounds when present", () => {
    const parameterizedSpec = sourcingSearchSpecSchema.parse({
      filters: [],
      ranking: [
        { kind: "signal", signal: "company_set", text: null, weight: "high" },
        {
          kind: "signal",
          signal: "title_match",
          text: null,
          values: ["Staff Engineer"],
          weight: "medium",
        },
        {
          kind: "signal",
          signal: "experience_fit",
          text: null,
          min: 3,
          weight: "low",
        },
      ],
      sort: "stable",
    });
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: Object.freeze({
          ...snapshot().currentVersion!,
          spec: parameterizedSpec,
        }),
      }),
      roleId,
    );
    expect(view.ranking).toEqual([
      expect.objectContaining({ needsDetails: true, signal: "company_set" }),
      expect.objectContaining({
        needsDetails: false,
        signal: "title_match",
        values: ["Staff Engineer"],
      }),
      expect.objectContaining({
        max: null,
        min: 3,
        needsDetails: false,
        signal: "experience_fit",
      }),
    ]);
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

describe("toSourcingWorkspaceView approval", () => {
  it("reads unavailable when there is no strategy to approve", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ currentVersion: null, currentVersionId: null }),
      roleId,
    );
    expect(view.approval).toEqual({ kind: "unavailable" });
  });

  it("reads not_approved when the pointer has never been set", () => {
    const view = toSourcingWorkspaceView(snapshot({ approval: null }), roleId);
    expect(view.approval).toEqual({ kind: "not_approved" });
  });

  it("reads approved when the pointer names the current version", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        approval: Object.freeze({
          approvedAt: new Date("2026-09-18T09:00:00.000Z"),
          approvedByName: "Sam Whitfield",
          versionId,
          versionNumber: 3,
        }),
      }),
      roleId,
    );
    expect(view.approval).toEqual({
      at: "2026-09-18T09:00:00.000Z",
      byName: "Sam Whitfield",
      kind: "approved",
    });
  });

  it("reads approved with no name rather than inventing one", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        approval: Object.freeze({
          approvedAt: new Date("2026-09-18T09:00:00.000Z"),
          approvedByName: null,
          versionId,
          versionNumber: 3,
        }),
      }),
      roleId,
    );
    expect(view.approval).toEqual({
      at: "2026-09-18T09:00:00.000Z",
      byName: null,
      kind: "approved",
    });
  });

  it("reads stale when the pointer names an older version", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        approval: Object.freeze({
          approvedAt: new Date("2026-09-18T09:00:00.000Z"),
          approvedByName: "Sam Whitfield",
          versionId: "44444444-4444-4444-8444-444444444444",
          versionNumber: 2,
        }),
      }),
      roleId,
    );
    expect(view.approval).toEqual({ approvedVersionNumber: 2, kind: "stale" });
  });

  it("blocks approve when the Role Brain is not approved", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ roleBrainApproved: false }),
      roleId,
    );
    expect(view.approveBlockedReason).toBe("brain_not_approved");
  });

  it("blocks approve when the current version has no filters", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: Object.freeze({
          ...snapshot().currentVersion!,
          spec: sourcingSearchSpecSchema.parse({
            filters: [],
            ranking: [],
            sort: "stable",
          }),
        }),
      }),
      roleId,
    );
    expect(view.approveBlockedReason).toBe("empty_strategy");
  });

  it("allows approve when the Role Brain is approved and filters exist", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.approveBlockedReason).toBeNull();
  });

  it("blocks undo while this chat's own search is active", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ activeRun: activeRunIn(strategyId), runActive: true }),
      roleId,
    );
    expect(view.undoBlockedReason).toBe("run_active");
    expect(view.runBlockedReason).toBe("run_active");
    expect(view.runActive).toBe(true);
    expect(view.activeRun?.ownedByViewedThread).toBe(true);
  });

  it("lets undo through while another chat's search is active, but not Run", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ activeRun: activeRunIn(otherStrategyId), runActive: true }),
      roleId,
    );
    expect(view.undoBlockedReason).toBeNull();
    expect(view.runBlockedReason).toBe("other_thread_run_active");
    expect(view.runActive).toBe(true);
    expect(view.activeRun).toMatchObject({
      ownedByViewedThread: false,
      strategyId: otherStrategyId,
      threadTitle: "NYC sellers",
    });
  });

  it("allows undo when no search is active", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.undoBlockedReason).toBeNull();
  });
});

const approvedSnapshot = () =>
  snapshot({
    approval: Object.freeze({
      approvedAt: new Date("2026-09-18T09:00:00.000Z"),
      approvedByName: "Sam Whitfield",
      versionId,
      versionNumber: 3,
    }),
  });

describe("toSourcingWorkspaceView run", () => {
  it("reads latestRun null when no run has ever been requested", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.latestRun).toBeNull();
  });

  it("maps a run summary's dates to ISO strings", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: Object.freeze({
          batchSize: 300,
          completedAt: new Date("2026-09-18T09:12:00.000Z"),
          createdAt: new Date("2026-09-18T09:10:00.000Z"),
          failureCode: null,
          id: "55555555-5555-4555-8555-555555555555",
          companyCreditsUsedMilli: 0,
          creditCapMilli: null,
          creditsKnown: false,
          creditsUsedMilli: null,
          findMore: Object.freeze({
            available: false,
            reason: "not_completed",
          }),
          hiddenCount: null,
          pendingJudgementCount: 0,
          lineageKind: null,
          lineageScanPoolAsOfDate: null,
          lineageScanVersionId: "66666666-6666-4666-8666-666666666666",
          matchCount: null,
          parentRunId: null,
          nearMissCount: null,
          pageCount: 0,
          notRecheckedCount: null,
          poolTotalCount: null,
          recheckedCount: null,
          requestedMatchCount: null,
          requirementPassCounts: [],
          resultMatchCount: 0,
          resultNearMissCount: 0,
          scannedCount: null,
          stopReason: null,
          strategyVersionId: "66666666-6666-4666-8666-666666666666",
          netNewCount: 5,
          returnedCount: 30,
          runNumber: 2,
          status: "completed",
        }),
      }),
      roleId,
    );
    expect(view.latestRun).toEqual({
      batchSize: 300,
      completedAt: "2026-09-18T09:12:00.000Z",
      createdAt: "2026-09-18T09:10:00.000Z",
      failureCode: null,
      findMore: { available: false, reason: "not_completed" },
      id: "55555555-5555-4555-8555-555555555555",
      companyCreditsUsedMilli: 0,
      creditCapMilli: null,
      creditsKnown: false,
      creditsUsedMilli: null,
      hiddenCount: null,
      lineageKind: null,
      lineageScanPoolAsOfDate: null,
      lineageScanVersionId: "66666666-6666-4666-8666-666666666666",
      matchCount: null,
      nearMissCount: null,
      notRecheckedCount: null,
      pageCount: 0,
      parentRunId: null,
      pendingJudgementCount: 0,
      poolTotalCount: null,
      recheckedCount: null,
      requestedMatchCount: null,
      requirementPassCounts: [],
      resultMatchCount: 0,
      resultNearMissCount: 0,
      scannedCount: null,
      stopReason: null,
      strategyVersionId: "66666666-6666-4666-8666-666666666666",
      netNewCount: 5,
      returnedCount: 30,
      runNumber: 2,
      status: "completed",
    });
  });

  it("carries a null completedAt for a run still in flight", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        latestRun: Object.freeze({
          batchSize: 300,
          completedAt: null,
          createdAt: new Date("2026-09-18T09:10:00.000Z"),
          failureCode: null,
          id: "55555555-5555-4555-8555-555555555555",
          companyCreditsUsedMilli: 0,
          creditCapMilli: null,
          creditsKnown: false,
          creditsUsedMilli: null,
          findMore: Object.freeze({
            available: false,
            reason: "not_completed",
          }),
          hiddenCount: null,
          pendingJudgementCount: 0,
          lineageKind: null,
          lineageScanPoolAsOfDate: null,
          lineageScanVersionId: "66666666-6666-4666-8666-666666666666",
          matchCount: null,
          parentRunId: null,
          nearMissCount: null,
          pageCount: 0,
          notRecheckedCount: null,
          poolTotalCount: null,
          recheckedCount: null,
          requestedMatchCount: null,
          requirementPassCounts: [],
          resultMatchCount: 0,
          resultNearMissCount: 0,
          scannedCount: null,
          stopReason: null,
          strategyVersionId: "66666666-6666-4666-8666-666666666666",
          netNewCount: 0,
          returnedCount: 0,
          runNumber: 2,
          status: "running",
        }),
      }),
      roleId,
    );
    expect(view.latestRun?.completedAt).toBeNull();
  });

  it("blocks Run as not_approved when the current version is not approved", () => {
    const view = toSourcingWorkspaceView(snapshot({ approval: null }), roleId);
    expect(view.runBlockedReason).toBe("not_approved");
  });

  it("blocks Run as not_approved when the approval pointer is stale", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        approval: Object.freeze({
          approvedAt: new Date("2026-09-18T09:00:00.000Z"),
          approvedByName: "Sam Whitfield",
          versionId: "44444444-4444-4444-8444-444444444444",
          versionNumber: 2,
        }),
      }),
      roleId,
    );
    expect(view.runBlockedReason).toBe("not_approved");
  });

  it("blocks Run as run_active while a search is running, even when approved", () => {
    const view = toSourcingWorkspaceView(
      { ...approvedSnapshot(), runActive: true },
      roleId,
    );
    expect(view.runBlockedReason).toBe("run_active");
  });

  it("allows Run when the current version is approved and nothing is active", () => {
    const view = toSourcingWorkspaceView(approvedSnapshot(), roleId);
    expect(view.runBlockedReason).toBeNull();
  });
});

function turnSnapshot(
  overrides: Partial<SourcingChatTurnSnapshot> = {},
): SourcingChatTurnSnapshot {
  return Object.freeze({
    agentReply: "I set up a search for founding AEs.",
    analysis: null,
    answers: null,
    assumptions: [],
    baseVersionId: null,
    baseVersionNumber: null,
    completedAt: new Date("2026-09-18T00:05:00.000Z"),
    createdAt: new Date("2026-09-18T00:00:00.000Z"),
    estimate: null,
    errorCode: null,
    id: "55555555-5555-4555-8555-555555555555",
    kind: "message",
    memberMessage: "Find founding AEs",
    preview: null,
    progressDetail: null,
    progressLabel: "drafting_filters",
    questions: null,
    resultVersionId: versionId,
    status: "succeeded",
    webSources: [],
    ...overrides,
  });
}

describe("toSourcingWorkspaceView turns (F9, PRO-259)", () => {
  it("passes through a kept preview's match count and samples", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        turns: [
          turnSnapshot({
            preview: {
              matchCount: 1_240,
              matchCountRelation: null,
              samples: [
                {
                  currentCompanyName: "Fake Fintech Co",
                  currentTitle: "Founding Account Executive",
                  fullName: "Fake Preview Person",
                  linkedinUrl:
                    "https://www.linkedin.com/in/fake-preview-person",
                },
              ],
            },
          }),
        ],
      }),
      roleId,
    );
    expect(view.turns[0]?.preview).toEqual({
      matchCount: 1_240,
      matchCountRelation: null,
      samples: [
        {
          currentCompanyName: "Fake Fintech Co",
          currentTitle: "Founding Account Executive",
          fullName: "Fake Preview Person",
          linkedinUrl: "https://www.linkedin.com/in/fake-preview-person",
        },
      ],
    });
  });

  it("maps a turn with no kept preview to a null preview", () => {
    const view = toSourcingWorkspaceView(
      snapshot({ turns: [turnSnapshot({ preview: null })] }),
      roleId,
    );
    expect(view.turns[0]?.preview).toBeNull();
  });
});

describe("toSourcingWorkspaceView analysis (PRO-467)", () => {
  const firstTurnId = "66666666-6666-4666-8666-666666666661";
  const secondTurnId = "66666666-6666-4666-8666-666666666662";
  const earlierVersionId = "77777777-7777-4777-8777-777777777771";
  const appliedVersionId = "77777777-7777-4777-8777-777777777772";
  const checklistSpec = sourcingSearchSpecSchema.parse({
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Growth"],
      },
    ],
    ranking: [],
    sort: "stable",
    requirements: [],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  });

  /** A chat whose strategy is a checklist, the only kind that can be analyzed. */
  function analysisSnapshot(
    overrides: Partial<SourcingWorkspaceSnapshot> = {},
  ): SourcingWorkspaceSnapshot {
    const base = snapshot();
    return snapshot({
      currentVersion:
        base.currentVersion === null
          ? null
          : Object.freeze({ ...base.currentVersion, spec: checklistSpec }),
      ...overrides,
    });
  }

  const emptyChange = {
    addValues: null,
    definition: null,
    filterField: null,
    filterMode: null,
    preference: null,
    removePreferenceSignal: null,
    removePreferenceText: null,
    removeRequirementId: null,
    removeValues: null,
    requirement: null,
  } as const;

  function suggestion(
    overrides: Partial<SourcingStrategyAnalysisRecordSuggestion> = {},
  ): SourcingStrategyAnalysisRecordSuggestion {
    return {
      appliedVersionId: null,
      appliedVersionNumber: null,
      change: {
        ...emptyChange,
        addValues: ["Growth Marketing"],
        filterField: "current_title",
        filterMode: "exclude",
      },
      grounded: [],
      id: "88888888-8888-4888-8888-888888888881",
      impact: "narrows",
      kind: "change_pool_filter",
      ordinal: 1,
      status: "pending",
      title: "Exclude growth marketers",
      why: "They are not sellers.",
      ...overrides,
    };
  }

  function record(
    suggestions: readonly SourcingStrategyAnalysisRecordSuggestion[] = [
      suggestion(),
    ],
  ): SourcingStrategyAnalysisRecord {
    return {
      facts: {
        droppedSuggestionCount: 0,
        poolSize: 1_000,
        quantified: true,
        requirementCount: 0,
        sampleSize: 100,
        samplePassCount: 90,
        totalCountRelation: null,
      },
      suggestions: [...suggestions],
      summary: "Too many people match.",
      verdict: "too_broad",
    };
  }

  function analysisTurn(
    id: string,
    overrides: Partial<SourcingChatTurnSnapshot> = {},
  ): SourcingChatTurnSnapshot {
    return turnSnapshot({
      analysis: record(),
      baseVersionId: versionId,
      baseVersionNumber: 2,
      id,
      kind: "analysis",
      resultVersionId: null,
      ...overrides,
    });
  }

  it("carries each turn's kind", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [turnSnapshot({ id: firstTurnId }), analysisTurn(secondTurnId)],
      }),
      roleId,
    );
    expect(view.turns.map((turn) => turn.kind)).toEqual([
      "message",
      "analysis",
    ]);
  });

  it("has no analysis until one exists", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({ turns: [turnSnapshot({ id: firstTurnId })] }),
      roleId,
    );
    expect(view.analysis).toBeNull();
    expect(view.analyzeBlockedReason).toBeNull();
  });

  it.each(["pending", "processing"] as const)(
    "reads running while the analysis is %s, and still allows Analyze to reopen it",
    (status) => {
      const view = toSourcingWorkspaceView(
        analysisSnapshot({
          turns: [
            analysisTurn(firstTurnId, {
              analysis: null,
              progressLabel: "estimating",
              status,
            }),
          ],
        }),
        roleId,
      );
      expect(view.analysis).toMatchObject({
        baseVersionNumber: 2,
        progressLabel: "estimating",
        status: "running",
        suggestions: [],
        verdict: null,
      });
      expect(view.analyzeBlockedReason).toBeNull();
    },
  );

  it("blocks Analyze while a message turn is running", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({ turns: [turnSnapshot({ status: "processing" })] }),
      roleId,
    );
    expect(view.analyzeBlockedReason).toBe("turn_active");
  });

  it("reads a finished analysis with its verdict, facts and suggestion cards", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({ turns: [analysisTurn(firstTurnId)] }),
      roleId,
    );
    expect(view.analysis).toMatchObject({
      appliedCount: 0,
      baseVersionNumber: 2,
      errorCode: null,
      isCurrent: true,
      status: "ready",
      summary: "Too many people match.",
      turnId: firstTurnId,
      verdict: "too_broad",
    });
    expect(view.analysis?.facts).toMatchObject({
      poolSize: 1_000,
      samplePassCount: 90,
    });
    expect(view.analysis?.suggestions).toEqual([
      {
        appliedVersionNumber: null,
        changeLines: [
          {
            field: "current_title",
            judged: false,
            label: "exclude",
            mode: "exclude",
            signal: null,
            subject: "pool",
            text: "Growth Marketing",
          },
        ],
        id: "88888888-8888-4888-8888-888888888881",
        impact: "narrows",
        kind: "change_pool_filter",
        ordinal: 1,
        status: "pending",
        title: "Exclude growth marketers",
        why: "They are not sellers.",
      },
    ]);
    expect(view.analyzeBlockedReason).toBeNull();
  });

  it("is current when it assessed the current version, and outdated when a later version replaced it", () => {
    const current = toSourcingWorkspaceView(
      analysisSnapshot({ turns: [analysisTurn(firstTurnId)] }),
      roleId,
    );
    const outdated = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [analysisTurn(firstTurnId, { baseVersionId: earlierVersionId })],
      }),
      roleId,
    );
    expect(current.analysis?.isCurrent).toBe(true);
    expect(outdated.analysis?.isCurrent).toBe(false);
  });

  it("stays current when the current version is one of its own applied suggestions", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [
          analysisTurn(firstTurnId, {
            analysis: record([
              suggestion({
                appliedVersionId: versionId,
                appliedVersionNumber: 2,
                status: "applied",
              }),
            ]),
            baseVersionId: earlierVersionId,
            baseVersionNumber: 1,
          }),
        ],
      }),
      roleId,
    );
    expect(view.analysis).toMatchObject({
      appliedCount: 1,
      baseVersionNumber: 1,
      isCurrent: true,
    });
    expect(view.analysis?.suggestions[0]).toMatchObject({
      appliedVersionNumber: 2,
      status: "applied",
    });
  });

  it("is outdated when the current version came from somewhere other than its suggestions", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [
          analysisTurn(firstTurnId, {
            analysis: record([
              suggestion({
                appliedVersionId,
                appliedVersionNumber: 2,
                status: "applied",
              }),
            ]),
            baseVersionId: earlierVersionId,
          }),
        ],
      }),
      roleId,
    );
    expect(view.analysis?.isCurrent).toBe(false);
  });

  it("counts only applied suggestions, not dismissed ones", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [
          analysisTurn(firstTurnId, {
            analysis: record([
              suggestion({ status: "dismissed" }),
              suggestion({
                appliedVersionId: versionId,
                appliedVersionNumber: 2,
                id: "88888888-8888-4888-8888-888888888882",
                ordinal: 2,
                status: "applied",
              }),
            ]),
          }),
        ],
      }),
      roleId,
    );
    expect(view.analysis?.appliedCount).toBe(1);
    expect(view.analysis?.suggestions.map((entry) => entry.status)).toEqual([
      "dismissed",
      "applied",
    ]);
  });

  it("reads the analysis however many messages came after it", () => {
    const messages = Array.from({ length: 20 }, (_, index) =>
      turnSnapshot({
        id: `66666666-6666-4666-8666-66666666${String(index + 10).padStart(4, "0")}`,
      }),
    );
    const view = toSourcingWorkspaceView(
      analysisSnapshot({ turns: [analysisTurn(firstTurnId), ...messages] }),
      roleId,
    );
    expect(view.analysis?.turnId).toBe(firstTurnId);
    expect(view.analysis?.status).toBe("ready");
    expect(view.turns.filter((turn) => turn.kind === "message")).toHaveLength(
      20,
    );
  });

  it("judges the newest analysis, not an older one", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [
          analysisTurn(firstTurnId, { baseVersionId: earlierVersionId }),
          analysisTurn(secondTurnId),
        ],
      }),
      roleId,
    );
    expect(view.analysis?.turnId).toBe(secondTurnId);
    expect(view.analysis?.isCurrent).toBe(true);
  });

  it.each(["failed", "dead_lettered"] as const)(
    "reads failed with its error code when the analysis ended %s",
    (status) => {
      const view = toSourcingWorkspaceView(
        analysisSnapshot({
          turns: [
            analysisTurn(firstTurnId, {
              agentReply: null,
              analysis: null,
              errorCode: "provider_timeout",
              status,
            }),
          ],
        }),
        roleId,
      );
      expect(view.analysis).toMatchObject({
        errorCode: "provider_timeout",
        status: "failed",
      });
      expect(view.analyzeBlockedReason).toBeNull();
    },
  );

  it("describes each kind of change by what it adds, excludes or removes", () => {
    const requirement = {
      allowance: { max: null, min: null },
      id: "req_fit",
      label: "Current work is outbound selling",
      origin: "member" as const,
      rule: {
        kind: "judgement" as const,
        text: "Currently sells software",
      },
    };
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        turns: [
          analysisTurn(firstTurnId, {
            analysis: record([
              suggestion({
                change: { ...emptyChange, requirement },
                id: "88888888-8888-4888-8888-888888888883",
                kind: "add_requirement",
                ordinal: 1,
              }),
              suggestion({
                change: { ...emptyChange, removeRequirementId: "req_gone" },
                id: "88888888-8888-4888-8888-888888888884",
                kind: "remove_requirement",
                ordinal: 2,
              }),
              suggestion({
                change: {
                  ...emptyChange,
                  filterField: "current_title",
                  filterMode: "include",
                  removeValues: ["Growth"],
                },
                id: "88888888-8888-4888-8888-888888888885",
                impact: "widens",
                ordinal: 3,
              }),
              suggestion({
                change: {
                  ...emptyChange,
                  removePreferenceSignal: "promoted_into_current_role",
                },
                id: "88888888-8888-4888-8888-888888888886",
                impact: "order_only",
                kind: "remove_preference",
                ordinal: 4,
              }),
            ]),
          }),
        ],
      }),
      roleId,
    );
    const lines = view.analysis?.suggestions.map((entry) => entry.changeLines);
    expect(lines?.[0]).toEqual([
      expect.objectContaining({
        judged: true,
        label: "add",
        subject: "requirement",
        text: "Current work is outbound selling",
      }),
    ]);
    expect(lines?.[1]).toEqual([
      expect.objectContaining({
        label: "remove",
        subject: "requirement",
        text: "req_gone",
      }),
    ]);
    expect(lines?.[2]).toEqual([
      expect.objectContaining({
        field: "current_title",
        label: "remove",
        mode: "include",
        subject: "pool",
        text: "Growth",
      }),
    ]);
    expect(lines?.[3]).toEqual([
      expect.objectContaining({
        label: "remove",
        signal: "promoted_into_current_role",
        subject: "preference",
      }),
    ]);
  });

  it("blocks Analyze for a strategy from before checklists, ahead of a running turn", () => {
    const legacy = toSourcingWorkspaceView(snapshot(), roleId);
    const withTurn = toSourcingWorkspaceView(
      snapshot({ turns: [turnSnapshot({ status: "processing" })] }),
      roleId,
    );
    expect(legacy.analyzeBlockedReason).toBe("not_checklist");
    expect(withTurn.analyzeBlockedReason).toBe("not_checklist");
  });

  it("blocks Analyze for a chat with no saved strategy", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({ currentVersion: null, currentVersionId: null }),
      roleId,
    );
    expect(view.analyzeBlockedReason).toBe("empty_strategy");
  });

  it("blocks Analyze until the Role Brain is approved, ahead of the other reasons", () => {
    const view = toSourcingWorkspaceView(
      analysisSnapshot({
        currentVersion: null,
        currentVersionId: null,
        roleBrainApproved: false,
      }),
      roleId,
    );
    expect(view.analyzeBlockedReason).toBe("brain_not_approved");
  });
});

describe("checklist views (S1, PRO-300)", () => {
  const checklistSpec = sourcingSearchSpecSchema.parse({
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Account Executive"],
      },
    ],
    ranking: [
      {
        kind: "signal",
        signal: "promoted_into_current_role",
        text: null,
        weight: "medium",
        values: null,
        companyIds: null,
        min: null,
        max: null,
      },
    ],
    sort: "stable",
    requirements: [
      {
        id: "worked-at-ramp",
        label: "Worked at Ramp",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
        allowance: { min: null, max: null },
        origin: "agent",
      },
      {
        id: "tenure-in-role",
        label: "12-24 months in current role",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
        allowance: { min: 6, max: null },
        origin: "assumed",
      },
    ],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  }) as Extract<
    ReturnType<typeof sourcingSearchSpecSchema.parse>,
    { kind: "checklist"; schemaVersion: 1 }
  >;

  it("toSourcingChecklistView resolves each requirement's allowance defaults", () => {
    const requirements = toSourcingChecklistView(checklistSpec);
    expect(requirements).toEqual([
      {
        id: "worked-at-ramp",
        label: "Worked at Ramp",
        origin: "agent",
        rule: checklistSpec.requirements[0]!.rule,
        allowanceMinMonths: null,
        allowanceMaxMonths: null,
        allowanceUnit: "months",
      },
      {
        id: "tenure-in-role",
        label: "12-24 months in current role",
        origin: "assumed",
        rule: checklistSpec.requirements[1]!.rule,
        // The stored `min: 6` is kept as-is; `max: null` falls back to the
        // rule's own default ceiling of 12 months.
        allowanceMinMonths: 6,
        allowanceMaxMonths: 12,
        allowanceUnit: "months",
      },
    ]);
  });

  it("resolves the years unit and defaults for the PRO-308 numeric kinds, and none for gender", () => {
    const requirements = toSourcingChecklistView({
      ...checklistSpec,
      requirements: [
        {
          id: "yoe",
          label: "Experienced",
          origin: "agent",
          rule: { kind: "years_of_experience", min: 5, max: 10 },
          allowance: { min: null, max: null },
        },
        {
          id: "age",
          label: "Aged",
          origin: "agent",
          rule: { kind: "estimated_age", min: 25, max: 35 },
          allowance: { min: null, max: null },
        },
        {
          id: "gender",
          label: "Woman",
          origin: "agent",
          rule: { kind: "inferred_gender", value: "female" },
          allowance: { min: null, max: null },
        },
      ],
    });
    expect(
      requirements.map((requirement) => [
        requirement.allowanceUnit,
        requirement.allowanceMinMonths,
        requirement.allowanceMaxMonths,
      ]),
    ).toEqual([
      ["years", 1, 2],
      ["years", 2, 2],
      ["none", null, null],
    ]);
  });

  it("passes a definition's stage and headcount range through unchanged (PRO-313)", () => {
    const definitions = toSourcingChecklistDefinitionsView({
      ...checklistSpec,
      definitions: [
        {
          id: "series-c",
          kind: "company_class",
          name: "Series C company",
          predicate: {
            foundedAfter: null,
            fundingStages: ["series_c", "series_d"],
            maxHeadcount: 200,
            measured: "while_there",
            minHeadcount: 50,
            minHeadcountGrowthPctPerYear: 0,
            minTotalRaisedUsd: 0,
            notAcquired: false,
            notPublic: false,
            raisedWithinMonths: null,
          },
        },
      ],
    });
    expect(definitions[0]!.predicate).toMatchObject({
      fundingStages: ["series_c", "series_d"],
      maxHeadcount: 200,
      minHeadcount: 50,
    });
  });

  it("passes a definition's raised-within window through unchanged (PRO-318)", () => {
    const definitions = toSourcingChecklistDefinitionsView({
      ...checklistSpec,
      definitions: [
        {
          id: "series-c",
          kind: "company_class",
          name: "Series C company",
          predicate: {
            foundedAfter: null,
            fundingStages: ["series_c"],
            maxHeadcount: null,
            measured: "while_there",
            minHeadcount: null,
            minHeadcountGrowthPctPerYear: 0,
            minTotalRaisedUsd: 0,
            notAcquired: false,
            notPublic: false,
            raisedWithinMonths: 12,
          },
        },
      ],
    });
    expect(definitions[0]!.predicate).toMatchObject({
      raisedWithinMonths: 12,
    });
  });

  it("passes an employer_definition minimum stint through with the points unit (PRO-313)", () => {
    const requirements = toSourcingChecklistView({
      ...checklistSpec,
      definitions: [
        {
          id: "series-c",
          kind: "company_class",
          name: "Series C company",
          predicate: {
            foundedAfter: null,
            fundingStages: ["series_c"],
            maxHeadcount: null,
            measured: "while_there",
            minHeadcount: null,
            minHeadcountGrowthPctPerYear: 0,
            minTotalRaisedUsd: 0,
            notAcquired: false,
            notPublic: false,
            raisedWithinMonths: null,
          },
        },
      ],
      requirements: [
        {
          id: "series-c-employer",
          label: "Series C company",
          origin: "agent",
          rule: {
            definitionId: "series-c",
            kind: "employer_definition",
            minMonths: 36,
            quantifier: "any",
          },
          allowance: { min: null, max: null },
        },
      ],
    });
    expect(requirements[0]!.allowanceUnit).toBe("points");
    expect(requirements[0]!.rule).toMatchObject({
      kind: "employer_definition",
      minMonths: 36,
    });
  });

  it("toSourcingWorkspaceView flags a checklist version and carries its requirements", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: { ...snapshot().currentVersion!, spec: checklistSpec },
      }),
      roleId,
    );
    expect(view.isChecklist).toBe(true);
    expect(view.checklistRequirements).toHaveLength(2);
    expect(view.checklistRequirements[0]?.id).toBe("worked-at-ramp");
    // The pool (`filters`) and ranking (`preferences`) still read the same
    // way a legacy spec's do -- the checklist card reuses `filterGroups` and
    // `ranking` rather than a second copy of either.
    expect(view.filterGroups.map((group) => group.group)).toEqual([
      "currentTitle",
    ]);
    expect(view.ranking).toHaveLength(1);
    expect(view.ranking[0]?.signal).toBe("promoted_into_current_role");
  });

  it("toSourcingWorkspaceView reads a legacy version as non-checklist with no requirements", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId);
    expect(view.isChecklist).toBe(false);
    expect(view.checklistRequirements).toEqual([]);
  });
});

describe("toSourcingWorkspaceView chats", () => {
  it("lists every chat with its lock and says which one is viewed", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, { title: "Fintech SDRs" }),
          threadSnapshot(otherStrategyId, 2),
        ],
      }),
      roleId,
    );
    expect(view.threadId).toBe(strategyId);
    expect(view.threadTitle).toBe("Fintech SDRs");
    expect(view.threadNumber).toBe(1);
    expect(view.threadLockVersion).toBe("1");
    expect(view.threadArchived).toBe(false);
    expect(view.threads.map((thread) => thread.id)).toEqual([
      strategyId,
      otherStrategyId,
    ]);
    expect(view.threads[1]?.title).toBeNull();
    expect(view.threadNotFound).toBe(false);
  });

  it("reads an archived chat as read-only and keeps it out of the open count", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1, {
            archivedAt: new Date("2026-10-05T00:00:00.000Z"),
            archivedByName: "Sam Whitfield",
            title: "Fintech SDRs",
          }),
        ],
      }),
      roleId,
    );
    expect(view.threadArchived).toBe(true);
    expect(view.threads[0]?.archivedAt).toBe("2026-10-05T00:00:00.000Z");
    expect(view.threadsBlockedReason).toBeNull();
  });

  it("blocks another chat at ten open chats and not before", () => {
    const open = (count: number) =>
      toSourcingWorkspaceView(
        snapshot({
          threads: Array.from({ length: count }, (_, index) =>
            threadSnapshot(
              index === 0
                ? strategyId
                : `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
              index + 1,
            ),
          ),
        }),
        roleId,
      );
    expect(open(9).threadsBlockedReason).toBeNull();
    expect(open(10).threadsBlockedReason).toBe("limit_reached");
    expect(open(10).threadLimit).toBe(10);
  });

  it("offers an approved sibling when the viewed chat is not approved", () => {
    const threads = [
      threadSnapshot(strategyId, 1),
      threadSnapshot(otherStrategyId, 2, {
        approved: true,
        title: "NYC sellers",
      }),
    ];
    const notApproved = toSourcingWorkspaceView(snapshot({ threads }), roleId);
    expect(notApproved.otherApprovedThread).toEqual({
      id: otherStrategyId,
      threadNumber: 2,
      title: "NYC sellers",
    });
    const approved = toSourcingWorkspaceView(
      Object.freeze({
        ...approvedSnapshot(),
        threads,
      }),
      roleId,
    );
    expect(approved.otherApprovedThread).toBeNull();
  });

  it("never offers an archived sibling's approval", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        threads: [
          threadSnapshot(strategyId, 1),
          threadSnapshot(otherStrategyId, 2, {
            approved: true,
            archivedAt: new Date("2026-10-05T00:00:00.000Z"),
          }),
        ],
      }),
      roleId,
    );
    expect(view.otherApprovedThread).toBeNull();
  });

  it("carries a stale ?thread= notice", () => {
    const view = toSourcingWorkspaceView(snapshot(), roleId, {
      threadNotFound: true,
    });
    expect(view.threadNotFound).toBe(true);
  });

  it("has no chat at all for a Role that has never been chatted with", () => {
    const view = toSourcingWorkspaceView(
      snapshot({
        currentVersion: null,
        currentVersionId: null,
        lockVersion: null,
        strategyId: null,
        threads: [],
      }),
      roleId,
    );
    expect(view.threadId).toBeNull();
    expect(view.threadLockVersion).toBeNull();
    expect(view.threads).toEqual([]);
  });
});
