import { describe, expect, it, vi } from "vitest";

import {
  archiveSourcingChatThread,
  createSourcingChatThread,
  describeRemovedChip,
  describeSourcingSearchChips,
  editSourcingChecklistDefinition,
  loadSourcingWorkspace,
  removeSourcingSearchChip,
  removeSourcingStrategyFilter,
  renameSourcingChatThread,
  renderSourcingChecklistV2Text,
  renderSourcingStrategyText,
  replaceSourcingChecklistDefinition,
  restoreSourcingChatThread,
  saveSourcingChecklistTuning,
  setSourcingChecklistAllowance,
  setSourcingPreferenceWeight,
  setSourcingStrategyApproval,
  type LoadSourcingWorkspacePortResult,
  type SaveSourcingChecklistTuningPortResult,
  type SaveSourcingStrategyEditPortResult,
  type SourcingChecklistTuningEdit,
  type SetSourcingStrategyApprovalPortResult,
  type SourcingWorkspacePort,
} from "../src/index.ts";
import {
  sourcingChecklistSpecV2Schema,
  isSourcingChecklistSpec,
  sourcingCrustSearchSpecSchema,
  sourcingSearchSpecSchema,
  type SourcingCrustSearchSpec,
  type SourcingSearchSpec,
} from "@provena/contracts";

function parseChecklistFixture(value: unknown) {
  const parsed = sourcingCrustSearchSpecSchema.parse(value);
  if (!isSourcingChecklistSpec(parsed)) {
    throw new Error("Test fixture must parse as a checklist spec.");
  }
  return parsed;
}

function checklistV2Spec(): SourcingSearchSpec {
  return sourcingSearchSpecSchema.parse({
    kind: "checklist",
    schemaVersion: 2,
    queryPlan: {
      schemaVersion: 1,
      variants: [{ query: "SDRs in New York", numResults: 10 }],
    },
    ranking: [],
    requirements: [
      {
        id: "role-tenure",
        label: "12-24 months in current role",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
        allowance: { min: null, max: null },
        origin: "agent",
      },
    ],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  });
}

const actor = Object.freeze({
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
});

const roleId = "33333333-3333-4333-8333-333333333333";
const strategyId = "44444444-4444-4444-8444-444444444444";
const versionId = "55555555-5555-4555-8555-555555555555";
const nextVersionId = "66666666-6666-4666-8666-666666666666";

const specWithTwoTitles: SourcingCrustSearchSpec =
  sourcingCrustSearchSpecSchema.parse({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze([
          "Founding Account Executive",
          "Account Executive",
        ]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });

const specWithOneCompany: SourcingCrustSearchSpec =
  sourcingCrustSearchSpecSchema.parse({
    filters: Object.freeze([
      Object.freeze({
        companyIds: Object.freeze([101]),
        field: "past_company",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(["Ramp"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });

const specWithRange: SourcingCrustSearchSpec =
  sourcingCrustSearchSpecSchema.parse({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "years_of_experience",
        max: 10,
        min: 3,
        mode: "include",
        radiusKm: null,
        values: null,
      }),
    ]),
    ranking: Object.freeze([
      Object.freeze({
        kind: "signal",
        signal: "tenure_stability",
        text: null,
        weight: "high",
      }),
    ]),
    sort: "stable",
  });

function loadedResult(
  spec: SourcingSearchSpec | null,
  overrides: Partial<
    Extract<LoadSourcingWorkspacePortResult, { outcome: "loaded" }>
  > = {},
): LoadSourcingWorkspacePortResult {
  return Object.freeze({
    activeRun: null,
    approval: null,
    currentVersion:
      spec === null
        ? null
        : Object.freeze({
            changeReason: "Removed a filter",
            createdAt: new Date("2026-09-17T00:00:00.000Z"),
            createdByName: "Test CPL",
            criteriaDisplayText: "No ranking criteria yet.",
            filtersDisplayText: "current title includes X",
            id: versionId,
            promptText: null,
            queryPlan: null,
            source: "human_edit",
            spec,
            versionNumber: 1,
          }),
    currentVersionId: spec === null ? null : versionId,
    latestApprovedVersionId: null,
    latestEstimate: null,
    latestRun: null,
    lockVersion: spec === null ? null : BigInt(1),
    outcome: "loaded",
    roleBrainApproved: true,
    runActive: false,
    strategyId: spec === null ? null : strategyId,
    threads: Object.freeze([]),
    turns: Object.freeze([]),
    ...overrides,
  });
}

function port(
  overrides: Partial<SourcingWorkspacePort> = {},
): SourcingWorkspacePort {
  return Object.freeze({
    archiveSourcingChatThread: vi
      .fn<SourcingWorkspacePort["archiveSourcingChatThread"]>()
      .mockResolvedValue(
        Object.freeze({
          archivedAt: new Date("2026-10-08T00:00:00.000Z"),
          lockVersion: BigInt(3),
          outcome: "archived",
          strategyId,
        }),
      ),
    createSourcingChatThread: vi
      .fn<SourcingWorkspacePort["createSourcingChatThread"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(0),
          outcome: "created",
          strategyId,
          threadNumber: 2,
        }),
      ),
    loadSourcingWorkspace: vi
      .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
      .mockResolvedValue(loadedResult(null)),
    renameSourcingChatThread: vi
      .fn<SourcingWorkspacePort["renameSourcingChatThread"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "renamed",
          strategyId,
          title: "Fintech SDRs",
        }),
      ),
    restoreSourcingChatThread: vi
      .fn<SourcingWorkspacePort["restoreSourcingChatThread"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(4),
          outcome: "restored",
          strategyId,
        }),
      ),
    saveSourcingChecklistTuning: vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }) satisfies SaveSourcingChecklistTuningPortResult,
      ),
    saveSourcingStrategyEdit: vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }) satisfies SaveSourcingStrategyEditPortResult,
      ),
    setSourcingStrategyApproval: vi
      .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
      .mockResolvedValue(
        Object.freeze({
          latestApprovedVersionId: versionId,
          lockVersion: BigInt(2),
          outcome: "approved",
          strategyId,
        }) satisfies SetSourcingStrategyApprovalPortResult,
      ),
    ...overrides,
  });
}

describe("loading a succeeded analysis turn (PRO-467)", () => {
  const analysisTurn = (analysis: unknown, kind = "analysis") =>
    Object.freeze({
      agentReply: "The search is broad.",
      analysis,
      answers: null,
      assumptions: Object.freeze([]),
      baseVersionId: versionId,
      baseVersionNumber: 1,
      completedAt: new Date("2026-10-20T00:01:00.000Z"),
      components: null,
      costMicroUsd: 0,
      createdAt: new Date("2026-10-20T00:00:00.000Z"),
      envelopeVersion: null,
      errorCode: null,
      estimate: null,
      id: "77777777-7777-4777-8777-777777777777",
      kind,
      memberMessage: "Analyze the current sourcing strategy.",
      preview: null,
      progressDetail: null,
      progressLabel: "drafting_filters",
      questions: null,
      resultVersionId: null,
      status: "succeeded",
      turnIntent: null,
      webSources: [],
    });
  const record = {
    facts: {
      droppedSuggestionCount: 0,
      poolSize: 18000,
      quantified: true,
      requirementCount: 0,
      sampleSize: 100,
      samplePassCount: 100,
      totalCountRelation: "exact",
    },
    suggestions: [
      {
        appliedVersionId: null,
        appliedVersionNumber: null,
        change: {
          addValues: null,
          definition: null,
          filterField: null,
          filterMode: null,
          preference: null,
          removePreferenceSignal: null,
          removePreferenceText: null,
          removeRequirementId: "old-one",
          removeValues: null,
          requirement: null,
        },
        grounded: [],
        id: "88888888-8888-4888-8888-888888888888",
        impact: "widens",
        kind: "remove_requirement",
        ordinal: 1,
        status: "pending",
        title: "Drop an over-narrow requirement",
        why: "It costs more people than it should.",
      },
    ],
    summary: "The search is broad.",
    verdict: "too_broad",
  };

  async function load(turn: ReturnType<typeof analysisTurn>) {
    return loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(specWithTwoTitles, { turns: Object.freeze([turn]) }),
          ),
      }),
      actor,
      roleId,
      null,
    );
  }

  it("parses a succeeded analysis into the turn snapshot", async () => {
    const result = await load(analysisTurn(record));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const turn = result.snapshot.turns[0]!;
    expect(turn.kind).toBe("analysis");
    expect(turn.analysis?.verdict).toBe("too_broad");
    expect(turn.analysis?.suggestions[0]).toMatchObject({
      kind: "remove_requirement",
      ordinal: 1,
      status: "pending",
    });
  });

  it("gives a message turn and an unfinished analysis no analysis", async () => {
    const message = await load(analysisTurn(null, "message"));
    expect(message.ok && message.snapshot.turns[0]?.analysis).toBeNull();
    const unfinished = await load(analysisTurn(null));
    expect(unfinished.ok && unfinished.snapshot.turns[0]?.analysis).toBeNull();
  });

  it("refuses a stored analysis it can no longer describe", async () => {
    await expect(
      load(analysisTurn({ ...record, verdict: "unsure" })),
    ).rejects.toThrow();
    await expect(
      load(
        analysisTurn({
          ...record,
          suggestions: [{ ...record.suggestions[0], kind: "rewrite" }],
        }),
      ),
    ).rejects.toThrow();
  });
});

describe("loadSourcingWorkspace", () => {
  it("returns an empty strategy for a Role with no root", async () => {
    const result = await loadSourcingWorkspace(port(), actor, roleId, null);
    expect(result).toEqual(
      Object.freeze({
        ok: true,
        snapshot: Object.freeze({
          activeRun: null,
          approval: null,
          currentVersion: null,
          currentVersionId: null,
          latestApprovedVersionId: null,
          latestEstimate: null,
          latestRun: null,
          lockVersion: null,
          roleBrainApproved: true,
          runActive: false,
          strategyId: null,
          threads: Object.freeze([]),
          turns: Object.freeze([]),
        }),
      }),
    );
  });

  it("parses the stored spec on an existing version", async () => {
    const result = await loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
      }),
      actor,
      roleId,
      null,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.snapshot.currentVersion?.spec).toEqual(specWithTwoTitles);
  });

  it("loads a failed run whose persisted scoring is incomplete", async () => {
    const latestRun = Object.freeze({
      batchSize: 100,
      companyCreditsUsedMilli: 0,
      completedAt: new Date("2026-09-23T09:10:00.000Z"),
      costCapMicroUsd: null,
      costMicroUsd: 0,
      createdAt: new Date("2026-09-23T09:05:00.000Z"),
      creditCapMilli: null,
      creditsKnown: false,
      creditsUsedMilli: null,
      findMore: Object.freeze({ available: false, reason: "not_completed" }),
      hiddenCount: null,
      pendingJudgementCount: 0,
      lineageKind: null,
      lineageScanPoolAsOfDate: null,
      lineageScanVersionId: "66666666-6666-4666-8666-666666666666",
      matchCount: null,
      nearMissCount: null,
      notRecheckedCount: null,
      pageCount: 0,
      parentRunId: null,
      poolTotalCount: null,
      recheckedCount: null,
      queryVariantCap: null,
      requestedMatchCount: null,
      requirementPassCounts: [],
      resultMatchCount: 0,
      resultNearMissCount: 0,
      scannedCount: null,
      source: "crust_search",
      stopReason: null,
      strategyVersionId: "66666666-6666-4666-8666-666666666666",
      failureCode: "sourcing_scoring_incomplete",
      id: "77777777-7777-4777-8777-777777777777",
      netNewCount: 2,
      returnedCount: 2,
      runNumber: 1,
      status: "failed",
    });
    const result = await loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles, { latestRun })),
      }),
      actor,
      roleId,
      null,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.snapshot.latestRun).toMatchObject({
      failureCode: "sourcing_scoring_incomplete",
      id: latestRun.id,
      status: "failed",
    });
  });

  it("rejects an unknown stored run failure code", async () => {
    await expect(
      loadSourcingWorkspace(
        port({
          loadSourcingWorkspace: vi
            .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
            .mockResolvedValue(
              loadedResult(specWithTwoTitles, {
                latestRun: Object.freeze({
                  batchSize: 100,
                  companyCreditsUsedMilli: 0,
                  completedAt: new Date("2026-09-23T09:10:00.000Z"),
                  costCapMicroUsd: null,
                  costMicroUsd: 0,
                  createdAt: new Date("2026-09-23T09:05:00.000Z"),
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
                  nearMissCount: null,
                  notRecheckedCount: null,
                  pageCount: 0,
                  parentRunId: null,
                  poolTotalCount: null,
                  recheckedCount: null,
                  queryVariantCap: null,
                  requestedMatchCount: null,
                  requirementPassCounts: [],
                  resultMatchCount: 0,
                  resultNearMissCount: 0,
                  scannedCount: null,
                  source: "crust_search",
                  stopReason: null,
                  strategyVersionId: "66666666-6666-4666-8666-666666666666",
                  failureCode: "unknown_code",
                  id: "77777777-7777-4777-8777-777777777777",
                  netNewCount: 2,
                  returnedCount: 2,
                  runNumber: 1,
                  status: "failed",
                }),
              }),
            ),
        }),
        actor,
        roleId,
        null,
      ),
    ).rejects.toThrow("Unknown sourcing run failure code: unknown_code");
  });

  it("throws on a stored spec the schema refuses", async () => {
    await expect(
      loadSourcingWorkspace(
        port({
          loadSourcingWorkspace: vi
            .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
            .mockResolvedValue(
              loadedResult({ filters: "not-an-array" } as never),
            ),
        }),
        actor,
        roleId,
        null,
      ),
    ).rejects.toThrow();
  });

  it("maps actor_forbidden", async () => {
    const result = await loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(Object.freeze({ outcome: "actor_forbidden" })),
      }),
      actor,
      roleId,
      null,
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_forbidden",
          kind: "forbidden",
        }),
        ok: false,
      }),
    );
  });

  it("maps role_not_found", async () => {
    const result = await loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(Object.freeze({ outcome: "role_not_found" })),
      }),
      actor,
      roleId,
      null,
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_role_not_found",
          kind: "not_found",
        }),
        ok: false,
      }),
    );
  });
});

describe("removeSourcingSearchChip", () => {
  it("finds no chip, requirement or preference to remove in a checklist v2 spec", () => {
    for (const chipKey of [
      "requirement|role-tenure",
      "preference|signal|title_match",
      "current_title|include|SDR",
    ]) {
      expect(removeSourcingSearchChip(checklistV2Spec(), chipKey)).toEqual(
        Object.freeze({
          error: Object.freeze({
            code: "filter_not_found",
            kind: "not_found",
          }),
          ok: false,
        }),
      );
    }
  });

  it("drops one value from a multi-value filter, keeping the rest", () => {
    // Chips sort by value, so the first chip is "Account Executive".
    const [chip] = describeSourcingSearchChips(specWithTwoTitles);
    const result = removeSourcingSearchChip(specWithTwoTitles, chip!.key);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.spec.filters).toHaveLength(1);
    expect(result.spec.filters[0]?.values).toEqual([
      "Founding Account Executive",
    ]);
  });

  it("drops the whole filter when its last value is removed", () => {
    const singleValueSpec: SourcingCrustSearchSpec =
      sourcingCrustSearchSpecSchema.parse({
        ...specWithTwoTitles,
        filters: Object.freeze([
          Object.freeze({
            ...specWithTwoTitles.filters[0]!,
            values: Object.freeze(["Founding Account Executive"]),
          }),
        ]),
      });
    const [chip] = describeSourcingSearchChips(singleValueSpec);
    const result = removeSourcingSearchChip(singleValueSpec, chip!.key);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.spec.filters).toEqual([]);
  });

  it("removes the matching company id alongside its value", () => {
    const [chip] = describeSourcingSearchChips(specWithOneCompany);
    const result = removeSourcingSearchChip(specWithOneCompany, chip!.key);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.spec.filters).toEqual([]);
  });

  it("drops a single-chip filter format (range) outright", () => {
    const [chip] = describeSourcingSearchChips(specWithRange);
    const result = removeSourcingSearchChip(specWithRange, chip!.key);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.spec.filters).toEqual([]);
    // Ranking is untouched by a filter removal.
    expect(result.spec.ranking).toEqual(specWithRange.ranking);
  });

  it("refuses an unknown chip key", () => {
    const result = removeSourcingSearchChip(
      specWithTwoTitles,
      "unknown|include|x",
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({ code: "filter_not_found", kind: "not_found" }),
        ok: false,
      }),
    );
  });

  it("removes a checklist requirement by requirement|<id>, leaving it still valid with none left", () => {
    const checklist: SourcingCrustSearchSpec =
      sourcingCrustSearchSpecSchema.parse({
        kind: "checklist",
        schemaVersion: 1,
        filters: specWithTwoTitles.filters,
        ranking: [],
        sort: "stable",
        requirements: [
          {
            id: "worked-at-ramp",
            label: "Worked at Ramp",
            rule: {
              kind: "employer",
              quantifier: "any",
              companyIds: [4242],
              values: ["Ramp"],
            },
            allowance: { min: null, max: null },
            origin: "agent",
          },
        ],
        definitions: [],
        notes: { assumptions: [], answers: [] },
      });

    const result = removeSourcingSearchChip(
      checklist,
      "requirement|worked-at-ramp",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("requirement");
    if (result.kind !== "requirement") throw new Error("unreachable");
    expect(result.removedRequirement).toEqual({
      id: "worked-at-ramp",
      label: "Worked at Ramp",
    });
    // Still a valid checklist spec with zero requirements left.
    const reparsed = sourcingCrustSearchSpecSchema.safeParse(result.spec);
    expect(reparsed.success).toBe(true);
  });

  it("removes a checklist preference by preference|<criterionKey>", () => {
    const checklist: SourcingCrustSearchSpec =
      sourcingCrustSearchSpecSchema.parse({
        kind: "checklist",
        schemaVersion: 1,
        filters: specWithTwoTitles.filters,
        ranking: [
          {
            companyIds: null,
            kind: "signal",
            max: null,
            min: null,
            signal: "tenure_stability",
            text: null,
            values: null,
            weight: "high",
          },
        ],
        sort: "stable",
        requirements: [],
        definitions: [],
        notes: { assumptions: [], answers: [] },
      });

    const result = removeSourcingSearchChip(
      checklist,
      "preference|signal|tenure_stability",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.kind).toBe("preference");
    if (result.kind !== "preference") throw new Error("unreachable");
    expect(result.spec.ranking).toEqual([]);
  });

  it("refuses requirement|<id> and preference|<key> chip keys against a legacy spec", () => {
    expect(
      removeSourcingSearchChip(specWithTwoTitles, "requirement|anything").ok,
    ).toBe(false);
    expect(
      removeSourcingSearchChip(
        specWithTwoTitles,
        "preference|signal|company_set",
      ).ok,
    ).toBe(false);
  });
});

describe("renderSourcingStrategyText", () => {
  it("names an empty strategy by name", () => {
    const text = renderSourcingStrategyText(
      sourcingCrustSearchSpecSchema.parse({
        filters: Object.freeze([]),
        ranking: Object.freeze([]),
        sort: "stable",
      }),
    );
    expect(text).toEqual(
      Object.freeze({
        criteriaDisplayText: "No ranking criteria yet.",
        filtersDisplayText: "No filters selected.",
      }),
    );
  });

  it("renders a value filter and a signal criterion", () => {
    const text = renderSourcingStrategyText(specWithRange);
    expect(text.filtersDisplayText).toBe(
      "years of experience between 3 and 10",
    );
    expect(text.criteriaDisplayText).toBe("tenure stability (high)");
  });
});

describe("renderSourcingChecklistV2Text", () => {
  const specV2 = (overrides: Record<string, unknown> = {}) =>
    sourcingChecklistSpecV2Schema.parse({
      definitions: [],
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      queryPlan: {
        schemaVersion: 1,
        variants: [
          {
            numResults: 100,
            query: "sales development reps in Synthetic City",
          },
          { numResults: 40, query: "SDRs at a Series B startup" },
        ],
      },
      ranking: [],
      requirements: [],
      schemaVersion: 2,
      ...overrides,
    });

  it("describes the search plan and an empty checklist", () => {
    const text = renderSourcingChecklistV2Text(specV2());
    expect(text.filtersDisplayText).toBe(
      "2 search variants, up to 100 results each",
    );
    expect(text.criteriaDisplayText).toBe(
      "Requirements: No requirements yet.; Preferences: No ranking criteria yet.",
    );
  });

  it("describes a person_country requirement by its country codes", () => {
    const text = renderSourcingChecklistV2Text(
      specV2({
        requirements: [
          {
            allowance: { max: null, min: null },
            id: "in-country",
            label: "Located in the US or Canada",
            origin: "member",
            rule: { countryCodes: ["US", "CA"], kind: "person_country" },
          },
        ],
      }),
    );
    expect(text.criteriaDisplayText).toContain("located in US or CA");
  });

  it("writes the one variant singular", () => {
    expect(
      renderSourcingChecklistV2Text(
        specV2({
          queryPlan: {
            schemaVersion: 1,
            variants: [{ numResults: 10, query: "SDRs" }],
          },
        }),
      ).filtersDisplayText,
    ).toBe("1 search variant, up to 10 results each");
  });

  it("names requirements, a definition and a preference, and stays inside the stored bound", () => {
    const text = renderSourcingChecklistV2Text(
      specV2({
        definitions: [
          {
            id: "growth",
            kind: "company_class",
            name: "Funded startup",
            predicate: {
              foundedAfter: 2015,
              fundingStages: ["series_b"],
              maxHeadcount: 500,
              minHeadcount: 50,
              minTotalRaisedUsd: 20_000_000,
              raisedWithinMonths: 24,
            },
          },
        ],
        ranking: [
          {
            companyIds: ["synthetic-company-1"],
            kind: "signal",
            max: null,
            min: null,
            signal: "company_set",
            text: null,
            values: ["Northwind Synthetic"],
            weight: "high",
          },
        ],
        requirements: [
          {
            allowance: { max: null, min: null },
            id: "worked-at",
            label: "Worked at Northwind",
            origin: "agent",
            rule: {
              companyIds: ["synthetic-company-1"],
              kind: "employer",
              quantifier: "past",
              values: ["Northwind Synthetic"],
            },
          },
          {
            allowance: { max: null, min: null },
            id: "estimated-age",
            label: "Estimated age under 28",
            origin: "member",
            rule: { kind: "estimated_age", max: 27, min: null },
          },
        ],
      }),
    );
    expect(text.criteriaDisplayText).toContain(
      "Worked at Northwind: worked previously at Northwind Synthetic",
    );
    expect(text.criteriaDisplayText).toContain(
      "at most 27 years of estimated age",
    );
    expect(text.criteriaDisplayText).toContain(
      "company set: Northwind Synthetic (high)",
    );
    expect(text.criteriaDisplayText).toContain(
      "Funded startup: founded after 2015, raised >= $20M, raised a round at (series_b) in the last 24 months, headcount >= 50, headcount <= 500",
    );
    expect(text.criteriaDisplayText.length).toBeGreaterThan(0);
    expect(text.criteriaDisplayText.length).toBeLessThanOrEqual(20_000);
  });
});

describe("loading a search-provider question bundle", () => {
  const turnWith = (questions: unknown, answers: unknown = null) =>
    Object.freeze({
      agentReply: "Which locations count?",
      analysis: null,
      answers,
      assumptions: Object.freeze([]),
      baseVersionId: null,
      baseVersionNumber: null,
      completedAt: new Date("2026-10-31T00:01:00.000Z"),
      components: Object.freeze([]),
      costMicroUsd: 0,
      createdAt: new Date("2026-10-31T00:00:00.000Z"),
      envelopeVersion: null,
      errorCode: null,
      estimate: null,
      id: "77777777-7777-4777-8777-777777777777",
      kind: "message",
      memberMessage: "Find SDRs",
      preview: null,
      progressDetail: null,
      progressLabel: "drafting_proposal",
      questions,
      resultVersionId: null,
      status: "succeeded",
      turnIntent: null,
      webSources: [],
    });

  async function load(turn: ReturnType<typeof turnWith>) {
    const result = await loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(specWithTwoTitles, { turns: Object.freeze([turn]) }),
          ),
      }),
      actor,
      roleId,
      null,
    );
    if (!result.ok) throw new Error("expected the workspace to load");
    return result.snapshot.turns[0]!;
  }

  const options = [
    { id: "metro", label: "The metro area" },
    { id: "city", label: "The city only" },
  ];

  it("reads a bundle with no default and free text, defaulting to the first option", async () => {
    const turn = await load(
      turnWith([
        {
          allowFreeText: true,
          defaultOptionId: null,
          id: "location-scope",
          options,
          prompt: "Which locations count?",
        },
      ]),
    );
    expect(turn.questions).toEqual([
      {
        defaultOptionId: "metro",
        id: "location-scope",
        options,
        prompt: "Which locations count?",
      },
    ]);
  });

  it("keeps the default a search-provider question names", async () => {
    const turn = await load(
      turnWith([
        {
          allowFreeText: false,
          defaultOptionId: "city",
          id: "location-scope",
          options,
          prompt: "Which locations count?",
        },
      ]),
    );
    expect(turn.questions?.[0]?.defaultOptionId).toBe("city");
  });

  it("still reads a bundle written before free text existed", async () => {
    const turn = await load(
      turnWith([
        {
          defaultOptionId: "metro",
          id: "location-scope",
          options,
          prompt: "Which locations count?",
        },
      ]),
    );
    expect(turn.questions?.[0]?.defaultOptionId).toBe("metro");
  });

  it("reads a free-text answer beside an option answer", async () => {
    const turn = await load(
      turnWith(null, [
        {
          label: "The metro area",
          optionId: "metro",
          prompt: "Which locations count?",
          questionId: "location-scope",
          text: null,
        },
        {
          label: null,
          optionId: null,
          prompt: "Anything else?",
          questionId: "anything-else",
          text: "No finance companies",
        },
      ]),
    );
    expect(turn.answers).toEqual([
      {
        label: "The metro area",
        optionId: "metro",
        prompt: "Which locations count?",
        questionId: "location-scope",
        text: null,
      },
      {
        label: null,
        optionId: null,
        prompt: "Anything else?",
        questionId: "anything-else",
        text: "No finance companies",
      },
    ]);
  });
});

describe("describeRemovedChip", () => {
  it("names the value chip it removed", () => {
    const [chip] = describeSourcingSearchChips(specWithTwoTitles);
    expect(describeRemovedChip(chip!)).toBe(
      "Removed current title: Account Executive",
    );
  });

  it("names a range chip without a value", () => {
    const [chip] = describeSourcingSearchChips(specWithRange);
    expect(describeRemovedChip(chip!)).toBe(
      "Removed the years of experience range",
    );
  });
});

// T5 (PRO-312): a checklist with one title, an optional second pool filter
// and an "under 26" age ceiling, derived as the save paths would store it.
function ageCeilingFixture(
  poolFilters: readonly unknown[] = specWithTwoTitles.filters,
  ceiling: number | null = 13,
) {
  return parseChecklistFixture({
    definitions: [],
    filters: [
      ...poolFilters,
      ...(ceiling === null
        ? []
        : [
            {
              companyIds: null,
              derived: { fromRequirementIds: ["under-26"] },
              field: "years_of_experience",
              max: ceiling,
              min: null,
              mode: "include",
              radiusKm: null,
              values: null,
            },
          ]),
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "under-26",
        label: "Under 26",
        origin: "agent",
        rule: { kind: "estimated_age", max: 25, min: null },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
  });
}

// PRO-460: a checklist with a Ramp employer requirement and, optionally, the
// company filter `deriveSafeNarrowing` stores for it.
function rampCompanyFixture(withDerivedCompany: boolean) {
  return parseChecklistFixture({
    definitions: [],
    filters: [
      ...specWithTwoTitles.filters,
      ...(withDerivedCompany
        ? [
            {
              companyIds: [689494],
              derived: { fromRequirementIds: ["worked-at-ramp"] },
              field: "any_company",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: ["Ramp"],
            },
          ]
        : []),
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "worked-at-ramp",
        label: "Worked at Ramp",
        origin: "agent",
        rule: {
          companyIds: [689494],
          kind: "employer",
          quantifier: "any",
          values: ["Ramp"],
        },
      },
      {
        allowance: { max: null, min: null },
        id: "under-26",
        label: "Under 26",
        origin: "agent",
        rule: { kind: "estimated_age", max: 25, min: null },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
  });
}

describe("removeSourcingStrategyFilter", () => {
  const [firstChip] = describeSourcingSearchChips(specWithTwoTitles);

  function command(
    overrides: Partial<Parameters<typeof removeSourcingStrategyFilter>[1]> = {},
  ) {
    return {
      actorAuthUserId: actor.actorAuthUserId,
      actorMemberId: actor.actorMemberId,
      chipKey: firstChip!.key,
      correlationId: "77777777-7777-4777-8777-777777777777",
      expectedCurrentVersionId: versionId,
      expectedLockVersion: BigInt(1),
      idempotencyKey: "88888888-8888-4888-8888-888888888888",
      roleId,
      strategyId,
      ...overrides,
    };
  }

  it("saves the removal and returns the new version", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }),
      );
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        saveSourcingStrategyEdit: save,
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        lockVersion: BigInt(2),
        ok: true,
        strategyId,
        versionId: nextVersionId,
        versionNumber: 2,
      }),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        changeReason: "Removed current title: Account Executive",
        filtersDisplayText: "current title includes Founding Account Executive",
      }),
    );
  });

  it("removes a checklist requirement chip and appends a version with an audited change reason", async () => {
    const checklist: SourcingCrustSearchSpec =
      sourcingCrustSearchSpecSchema.parse({
        kind: "checklist",
        schemaVersion: 1,
        filters: specWithTwoTitles.filters,
        ranking: [],
        sort: "stable",
        requirements: [
          {
            id: "worked-at-ramp",
            label: "Worked at Ramp",
            rule: {
              kind: "employer",
              quantifier: "any",
              companyIds: [4242],
              values: ["Ramp"],
            },
            allowance: { min: null, max: null },
            origin: "agent",
          },
        ],
        definitions: [],
        notes: { assumptions: [], answers: [] },
      });
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }),
      );
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(checklist)),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "requirement|worked-at-ramp" }),
    );
    expect(result.ok).toBe(true);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        changeReason: "Removed requirement: Worked at Ramp",
      }),
    );
    const savedSpec = save.mock.calls[0]?.[0].spec;
    expect(savedSpec).toBeDefined();
    if (savedSpec !== undefined && "kind" in savedSpec) {
      expect(savedSpec.kind).toBe("checklist");
      if (savedSpec.kind === "checklist") {
        expect(savedSpec.requirements).toEqual([]);
      }
    }
  });

  it("keeps the derived experience ceiling when a pool chip is removed (no pool guard)", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }),
      );
    const pool = [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Account Executive"],
      },
      {
        companyIds: null,
        field: "person_city",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: ["Austin"],
      },
    ];
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(ageCeilingFixture(pool))),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "current_title|include|Account Executive" }),
    );
    expect(result.ok).toBe(true);
    const saved = save.mock.calls[0]?.[0].spec;
    expect(saved !== undefined && isSourcingChecklistSpec(saved)).toBe(true);
    if (saved === undefined || !isSourcingChecklistSpec(saved)) return;
    expect(saved.filters.map((filter) => filter.field)).toEqual([
      "person_city",
      "years_of_experience",
    ]);
    expect(saved.filters[1]).toMatchObject({ max: 13 });
  });

  it("saves no derived experience filter once the age requirement is removed", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }),
      );
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(ageCeilingFixture())),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "requirement|under-26" }),
    );
    expect(result.ok).toBe(true);
    const saved = save.mock.calls[0]?.[0].spec;
    expect(saved !== undefined && isSourcingChecklistSpec(saved)).toBe(true);
    if (saved === undefined || !isSourcingChecklistSpec(saved)) return;
    expect(saved.requirements).toEqual([]);
    expect(
      saved.filters.some((filter) => filter.field === "years_of_experience"),
    ).toBe(false);
  });

  it("refuses to remove the derived company chip as filter_not_found", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>();
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(rampCompanyFixture(true))),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "any_company|include|Ramp" }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_filter_not_found",
          kind: "not_found",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("saves no derived company filter once the employer requirement is removed", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }),
      );
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(rampCompanyFixture(true))),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "requirement|worked-at-ramp" }),
    );
    expect(result.ok).toBe(true);
    const saved = save.mock.calls[0]?.[0].spec;
    expect(saved !== undefined && isSourcingChecklistSpec(saved)).toBe(true);
    if (saved === undefined || !isSourcingChecklistSpec(saved)) return;
    expect(saved.filters.some((filter) => filter.field === "any_company")).toBe(
      false,
    );
  });

  it("refuses to remove the derived experience chip as filter_not_found", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>();
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(ageCeilingFixture())),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "years_of_experience|include|" }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_filter_not_found",
          kind: "not_found",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses without saving when the version pointer is stale", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>();
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        saveSourcingStrategyEdit: save,
      }),
      command({ expectedCurrentVersionId: "not-the-current-version" }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_conflict",
          kind: "conflict",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses without saving when there is no current version to edit", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>();
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(null)),
        saveSourcingStrategyEdit: save,
      }),
      command({ expectedCurrentVersionId: null, expectedLockVersion: null }),
    );
    expect(result.ok).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses an unknown chip key without saving", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>();
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        saveSourcingStrategyEdit: save,
      }),
      command({ chipKey: "unknown|include|x" }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_filter_not_found",
          kind: "not_found",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "sourcing_workspace_forbidden", "forbidden"],
    ["role_not_found", "sourcing_workspace_role_not_found", "not_found"],
    ["role_locked", "sourcing_workspace_role_locked", "conflict"],
    [
      "role_brain_not_approved",
      "sourcing_workspace_role_brain_not_approved",
      "forbidden",
    ],
    ["conflict", "sourcing_workspace_conflict", "conflict"],
    ["invalid_request", "sourcing_workspace_invalid_spec", "validation"],
  ] as const)("maps the save outcome %s to %s", async (outcome, code, kind) => {
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        saveSourcingStrategyEdit: vi
          .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: null,
              outcome,
              strategyId: null,
              versionId: null,
              versionNumber: null,
            }),
          ),
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({ error: Object.freeze({ code, kind }), ok: false }),
    );
  });

  it("replays an idempotent retry", async () => {
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        saveSourcingStrategyEdit: vi
          .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: BigInt(2),
              outcome: "replayed",
              strategyId,
              versionId: nextVersionId,
              versionNumber: 2,
            }),
          ),
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        lockVersion: BigInt(2),
        ok: true,
        strategyId,
        versionId: nextVersionId,
        versionNumber: 2,
      }),
    );
  });
});

describe("setSourcingStrategyApproval", () => {
  function command(
    overrides: Partial<Parameters<typeof setSourcingStrategyApproval>[1]> = {},
  ) {
    return {
      actorAuthUserId: actor.actorAuthUserId,
      actorMemberId: actor.actorMemberId,
      approved: true,
      correlationId: "77777777-7777-4777-8777-777777777777",
      expectedCurrentVersionId: versionId,
      expectedLockVersion: BigInt(1),
      roleId,
      strategyId,
      ...overrides,
    };
  }

  it("approves the current version", async () => {
    const setApproval = vi
      .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
      .mockResolvedValue(
        Object.freeze({
          latestApprovedVersionId: versionId,
          lockVersion: BigInt(2),
          outcome: "approved",
          strategyId,
        }),
      );
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        setSourcingStrategyApproval: setApproval,
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        latestApprovedVersionId: versionId,
        lockVersion: BigInt(2),
        ok: true,
        outcome: "approved",
        strategyId,
      }),
    );
    expect(setApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approved: true, roleId }),
    );
  });

  it("withdraws approval", async () => {
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        setSourcingStrategyApproval: vi
          .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
          .mockResolvedValue(
            Object.freeze({
              latestApprovedVersionId: null,
              lockVersion: BigInt(2),
              outcome: "withdrawn",
              strategyId,
            }),
          ),
      }),
      command({ approved: false }),
    );
    expect(result).toEqual(
      Object.freeze({
        latestApprovedVersionId: null,
        lockVersion: BigInt(2),
        ok: true,
        outcome: "withdrawn",
        strategyId,
      }),
    );
  });

  it("refuses without calling the door when the version pointer is stale", async () => {
    const setApproval =
      vi.fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>();
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        setSourcingStrategyApproval: setApproval,
      }),
      command({ expectedCurrentVersionId: "not-the-current-version" }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_conflict",
          kind: "conflict",
        }),
        ok: false,
      }),
    );
    expect(setApproval).not.toHaveBeenCalled();
  });

  it("refuses without calling the door when there is no current version", async () => {
    const setApproval =
      vi.fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>();
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(null)),
        setSourcingStrategyApproval: setApproval,
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_conflict",
          kind: "conflict",
        }),
        ok: false,
      }),
    );
    expect(setApproval).not.toHaveBeenCalled();
  });

  it("refuses approving an empty spec without calling the door", async () => {
    const emptySpec = sourcingCrustSearchSpecSchema.parse({
      filters: Object.freeze([]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const setApproval =
      vi.fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>();
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(emptySpec)),
        setSourcingStrategyApproval: setApproval,
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_strategy_empty",
          kind: "validation",
        }),
        ok: false,
      }),
    );
    expect(setApproval).not.toHaveBeenCalled();
  });

  it("approves a checklist v2 spec, whose query plan always has a variant", async () => {
    const setApproval = vi
      .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
      .mockResolvedValue(
        Object.freeze({
          latestApprovedVersionId: versionId,
          lockVersion: BigInt(2),
          outcome: "approved",
          strategyId,
        }),
      );
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(checklistV2Spec())),
        setSourcingStrategyApproval: setApproval,
      }),
      command(),
    );
    expect(result.ok).toBe(true);
    expect(setApproval).toHaveBeenCalled();
  });

  it("allows withdrawing an empty spec's approval without the empty check", async () => {
    const setApproval = vi
      .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
      .mockResolvedValue(
        Object.freeze({
          latestApprovedVersionId: null,
          lockVersion: BigInt(2),
          outcome: "withdrawn",
          strategyId,
        }),
      );
    const emptySpec = sourcingCrustSearchSpecSchema.parse({
      filters: Object.freeze([]),
      ranking: Object.freeze([]),
      sort: "stable",
    });
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(emptySpec)),
        setSourcingStrategyApproval: setApproval,
      }),
      command({ approved: false }),
    );
    expect(result.ok).toBe(true);
    expect(setApproval).toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "sourcing_workspace_forbidden", "forbidden"],
    ["role_not_found", "sourcing_workspace_role_not_found", "not_found"],
    ["role_locked", "sourcing_workspace_role_locked", "conflict"],
    [
      "role_brain_not_approved",
      "sourcing_workspace_role_brain_not_approved",
      "forbidden",
    ],
    ["conflict", "sourcing_workspace_conflict", "conflict"],
    ["strategy_empty", "sourcing_workspace_strategy_empty", "validation"],
    ["run_active", "sourcing_workspace_run_active", "conflict"],
    ["invalid_request", "sourcing_workspace_invalid_spec", "validation"],
  ] as const)("maps the door outcome %s to %s", async (outcome, code, kind) => {
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        setSourcingStrategyApproval: vi
          .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
          .mockResolvedValue(
            Object.freeze({
              latestApprovedVersionId: null,
              lockVersion: null,
              outcome,
              strategyId: null,
            } satisfies SetSourcingStrategyApprovalPortResult),
          ),
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({ error: Object.freeze({ code, kind }), ok: false }),
    );
  });
});

const checklistSpecWithAllowanceAndPreference = parseChecklistFixture({
  definitions: [],
  filters: specWithTwoTitles.filters,
  kind: "checklist",
  notes: { answers: [], assumptions: [] },
  ranking: [
    {
      companyIds: null,
      kind: "signal",
      max: null,
      min: null,
      signal: "tenure_stability",
      text: null,
      values: null,
      weight: "high",
    },
  ],
  requirements: [
    {
      allowance: { max: 12, min: 3 },
      id: "role-tenure",
      label: "At least a year in role",
      origin: "member",
      rule: {
        kind: "role_tenure_months",
        max: null,
        min: 12,
      },
    },
  ],
  schemaVersion: 1,
  sort: "stable",
});

describe("setSourcingChecklistAllowance", () => {
  it("sets the named requirement's allowance, leaving its rule and every other requirement untouched", () => {
    const result = setSourcingChecklistAllowance(
      checklistSpecWithAllowanceAndPreference,
      "role-tenure",
      { max: 24, min: 6 },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.spec.requirements[0]!.allowance).toEqual({
      max: 24,
      min: 6,
    });
    expect(result.spec.requirements[0]!.rule).toEqual(
      checklistSpecWithAllowanceAndPreference.requirements[0]!.rule,
    );
  });

  it("refuses an unknown requirement id", () => {
    const result = setSourcingChecklistAllowance(
      checklistSpecWithAllowanceAndPreference,
      "unknown-requirement",
      { max: 24, min: 6 },
    );
    expect(result).toEqual(Object.freeze({ ok: false, reason: "not_found" }));
  });

  // S6 (PRO-305): a judgement requirement's allowance is fixed at
  // {min:null,max:null} by the schema itself, so an edit against one is
  // refused rather than writing a value the next save would fail on.
  it("refuses a judgement requirement", () => {
    const spec = {
      ...checklistSpecWithAllowanceAndPreference,
      requirements: [
        ...checklistSpecWithAllowanceAndPreference.requirements,
        {
          id: "payments-judgement",
          label: "Worked on payments infrastructure",
          rule: {
            kind: "judgement" as const,
            text: "has worked on payments infrastructure",
          },
          allowance: { min: null, max: null },
          origin: "agent" as const,
        },
      ],
    };
    const result = setSourcingChecklistAllowance(spec, "payments-judgement", {
      max: 24,
      min: 6,
    });
    expect(result).toEqual(Object.freeze({ ok: false, reason: "not_allowed" }));
  });
});

describe("setSourcingPreferenceWeight", () => {
  it("sets the named criterion's weight, leaving every other field untouched", () => {
    const result = setSourcingPreferenceWeight(
      checklistSpecWithAllowanceAndPreference,
      "signal|tenure_stability",
      "low",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.spec.ranking[0]!.weight).toBe("low");
    expect(result.spec.ranking[0]!.signal).toBe("tenure_stability");
  });

  it("refuses an unknown criterion key", () => {
    const result = setSourcingPreferenceWeight(
      checklistSpecWithAllowanceAndPreference,
      "signal|company_set",
      "low",
    );
    expect(result).toEqual(Object.freeze({ ok: false }));
  });
});

describe("saveSourcingChecklistTuning", () => {
  function command(
    overrides: Partial<Parameters<typeof saveSourcingChecklistTuning>[1]> = {},
  ) {
    return {
      actorAuthUserId: actor.actorAuthUserId,
      actorMemberId: actor.actorMemberId,
      correlationId: "88888888-8888-4888-8888-888888888888",
      edit: Object.freeze({
        kind: "allowance" as const,
        max: 24,
        min: 6,
        requirementId: "role-tenure",
      }),
      expectedCurrentVersionId: versionId,
      expectedLockVersion: BigInt(1),
      idempotencyKey: "tuning-idem-key",
      roleId,
      strategyId,
      ...overrides,
    };
  }

  it("saves an allowance edit and returns the rescore identifiers the door supplies", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: "99999999-9999-4999-8999-999999999999",
          rescoreRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(checklistSpecWithAllowanceAndPreference),
          ),
        saveSourcingChecklistTuning: save,
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        lockVersion: BigInt(2),
        ok: true,
        rescoreJobId: "99999999-9999-4999-8999-999999999999",
        rescoreRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        strategyId,
        versionId: nextVersionId,
        versionNumber: 2,
      }),
    );
    expect(save).toHaveBeenCalledTimes(1);
    const call = save.mock.calls[0]![0];
    expect(call.changeReason).toContain("Adjusted allowance");
  });

  it("saves a preference weight edit", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(checklistSpecWithAllowanceAndPreference),
          ),
        saveSourcingChecklistTuning: save,
      }),
      command({
        edit: Object.freeze({
          criterionKey: "signal|tenure_stability",
          kind: "preference_weight" as const,
          weight: "low" as const,
        }),
      }),
    );
    expect(result.ok).toBe(true);
    const call = save.mock.calls[0]![0];
    expect(call.changeReason).toContain("Set weight");
  });

  it("moves the derived experience ceiling when an age allowance is raised", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(ageCeilingFixture())),
        saveSourcingChecklistTuning: save,
      }),
      command({
        edit: Object.freeze({
          kind: "allowance" as const,
          max: 5,
          min: null,
          requirementId: "under-26",
        }),
      }),
    );
    expect(result.ok).toBe(true);
    const saved = save.mock.calls[0]![0].spec;
    expect(isSourcingChecklistSpec(saved)).toBe(true);
    if (!isSourcingChecklistSpec(saved)) return;
    const experience = saved.filters.find(
      (filter) => filter.field === "years_of_experience",
    );
    // 25 - 16 + 5 + 2: the ceiling moved from 13 to 16.
    expect(experience?.max).toBe(16);
  });

  it("derives the company filter for a version saved before company filters existed (no backfill, next save)", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(rampCompanyFixture(false))),
        saveSourcingChecklistTuning: save,
      }),
      command({
        edit: Object.freeze({
          kind: "allowance" as const,
          max: 5,
          min: null,
          requirementId: "under-26",
        }),
      }),
    );
    expect(result.ok).toBe(true);
    const saved = save.mock.calls[0]![0].spec;
    expect(isSourcingChecklistSpec(saved)).toBe(true);
    if (!isSourcingChecklistSpec(saved)) return;
    const company = saved.filters.find(
      (filter) => filter.field === "any_company",
    );
    expect(company).toMatchObject({
      companyIds: [689494],
      derived: { fromRequirementIds: ["worked-at-ramp"] },
      values: ["Ramp"],
    });
  });

  it("refuses run_active without writing a version", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: null,
          outcome: "run_active",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId: null,
          versionId: null,
          versionNumber: null,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(checklistSpecWithAllowanceAndPreference),
          ),
        saveSourcingChecklistTuning: save,
      }),
      command(),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_run_active",
          kind: "conflict",
        }),
        ok: false,
      }),
    );
  });

  it("refuses an allowance edit naming an unknown requirement without calling the door", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>();
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(checklistSpecWithAllowanceAndPreference),
          ),
        saveSourcingChecklistTuning: save,
      }),
      command({
        edit: Object.freeze({
          kind: "allowance" as const,
          max: 24,
          min: 6,
          requirementId: "unknown-requirement",
        }),
      }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_requirement_not_found",
          kind: "not_found",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses a conflicting lock version without calling the door", async () => {
    const save = vi.fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>();
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(
            loadedResult(checklistSpecWithAllowanceAndPreference),
          ),
        saveSourcingChecklistTuning: save,
      }),
      command({ expectedLockVersion: BigInt(99) }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_conflict",
          kind: "conflict",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });
});

describe("editSourcingChecklistDefinition (rerouted through saveSourcingChecklistTuning)", () => {
  const checklistWithDefinition: SourcingCrustSearchSpec =
    sourcingCrustSearchSpecSchema.parse({
      definitions: [
        {
          id: "hg",
          kind: "company_class",
          name: "High growth",
          predicate: {
            foundedAfter: null,
            measured: "today",
            minHeadcountGrowthPctPerYear: 10,
            minTotalRaisedUsd: 0,
            notAcquired: false,
            notPublic: false,
          },
        },
      ],
      filters: specWithTwoTitles.filters,
      kind: "checklist",
      notes: { answers: [], assumptions: [] },
      ranking: [],
      requirements: [
        {
          allowance: { max: null, min: 10 },
          id: "high-growth",
          label: "Worked at a high-growth company",
          origin: "member",
          rule: {
            definitionId: "hg",
            kind: "employer_definition",
            quantifier: "any",
          },
        },
      ],
      schemaVersion: 1,
      sort: "stable",
    });

  it("still edits a definition and returns the narrower result shape", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: "99999999-9999-4999-8999-999999999999",
          rescoreRunId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await editSourcingChecklistDefinition(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(checklistWithDefinition)),
        saveSourcingChecklistTuning: save,
      }),
      {
        actorAuthUserId: actor.actorAuthUserId,
        actorMemberId: actor.actorMemberId,
        correlationId: "88888888-8888-4888-8888-888888888888",
        definitionId: "hg",
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        idempotencyKey: "definition-idem-key",
        name: "Very high growth",
        predicate: {
          foundedAfter: null,
          fundingStages: null,
          maxHeadcount: null,
          measured: "today",
          minHeadcount: null,
          minHeadcountGrowthPctPerYear: 25,
          minTotalRaisedUsd: 0,
          notAcquired: false,
          notPublic: false,
          raisedWithinMonths: null,
        },
        roleId,
        strategyId,
      },
    );
    // The narrower result carries no rescore identifiers, even though the
    // door supplied them -- no caller of this specific action surfaces them.
    expect(result).toEqual(
      Object.freeze({
        lockVersion: BigInt(2),
        ok: true,
        strategyId,
        versionId: nextVersionId,
        versionNumber: 2,
      }),
    );
  });

  it("is now refused run_active exactly like an allowance or weight edit", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: null,
          outcome: "run_active",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId: null,
          versionId: null,
          versionNumber: null,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await editSourcingChecklistDefinition(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(checklistWithDefinition)),
        saveSourcingChecklistTuning: save,
      }),
      {
        actorAuthUserId: actor.actorAuthUserId,
        actorMemberId: actor.actorMemberId,
        correlationId: "88888888-8888-4888-8888-888888888888",
        definitionId: "hg",
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        idempotencyKey: "definition-idem-key",
        name: "Very high growth",
        predicate: {
          foundedAfter: null,
          fundingStages: null,
          maxHeadcount: null,
          measured: "today",
          minHeadcount: null,
          minHeadcountGrowthPctPerYear: 25,
          minTotalRaisedUsd: 0,
          notAcquired: false,
          notPublic: false,
          raisedWithinMonths: null,
        },
        roleId,
        strategyId,
      },
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_run_active",
          kind: "conflict",
        }),
        ok: false,
      }),
    );
  });
});

describe("PRO-308 stored audit text and the definition-edit merge", () => {
  const spec = sourcingCrustSearchSpecSchema.parse({
    definitions: [
      {
        id: "stage",
        kind: "company_class",
        name: "Early stage",
        predicate: {
          foundedAfter: null,
          measured: "today",
          minHeadcountGrowthPctPerYear: 10,
          minTotalRaisedUsd: 0,
          notAcquired: false,
          notPublic: false,
          fundingStages: ["seed", "series_a"],
          minHeadcount: 10,
          maxHeadcount: 200,
        },
      },
    ],
    filters: specWithTwoTitles.filters,
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "yoe",
        label: "Experienced",
        origin: "member",
        rule: { kind: "years_of_experience", min: 5, max: 10 },
      },
      {
        allowance: { max: null, min: null },
        id: "age",
        label: "Aged",
        origin: "member",
        rule: { kind: "estimated_age", min: 25, max: 35 },
      },
      {
        allowance: { max: null, min: null },
        id: "grad",
        label: "Recent grad",
        origin: "member",
        rule: { kind: "years_since_graduation", min: null, max: 8 },
      },
      {
        allowance: { max: null, min: null },
        id: "gender",
        label: "Woman",
        origin: "member",
        rule: { kind: "inferred_gender", value: "female" },
      },
      {
        allowance: { max: null, min: 10 },
        id: "stage",
        label: "Early stage employer",
        origin: "member",
        rule: {
          definitionId: "stage",
          kind: "employer_definition",
          minMonths: 12,
          quantifier: "any",
        },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
  });

  it("renders the new rules, the years suffix and the stage and size text", () => {
    const text = renderSourcingStrategyText(spec);
    const all = `${text.filtersDisplayText} ${text.criteriaDisplayText}`;
    expect(all).toContain("5-10 years of experience (±-1yr/+2yr)");
    expect(all).toContain("25-35 years of estimated age (±-2yr/+2yr)");
    expect(all).toContain("at most 8 years since graduation (±+2yr)");
    expect(all).toContain("inferred gender female");
    expect(all).toContain(
      'meets definition "Early stage" for at least 12 months',
    );
    expect(all).toContain("funding stage in (seed, series_a)");
    expect(all).toContain("headcount >= 10");
    expect(all).toContain("headcount <= 200");
  });

  it("stores the stage and headcount fields an edit carries and clears them with null", () => {
    if (!isSourcingChecklistSpec(spec)) throw new Error("expected a checklist");
    const stored = replaceSourcingChecklistDefinition(spec, "stage", {
      name: "Early stage",
      predicate: {
        foundedAfter: null,
        fundingStages: ["series_c"],
        maxHeadcount: 400,
        measured: "today",
        minHeadcount: 50,
        minHeadcountGrowthPctPerYear: 30,
        minTotalRaisedUsd: 0,
        notAcquired: false,
        notPublic: false,
        raisedWithinMonths: null,
      },
    });
    expect(stored.ok).toBe(true);
    if (stored.ok) {
      expect(stored.spec.definitions[0]!.predicate).toMatchObject({
        fundingStages: ["series_c"],
        maxHeadcount: 400,
        minHeadcount: 50,
        minHeadcountGrowthPctPerYear: 30,
      });
    }

    const cleared = replaceSourcingChecklistDefinition(spec, "stage", {
      name: "Early stage",
      predicate: {
        foundedAfter: null,
        fundingStages: null,
        maxHeadcount: null,
        measured: "today",
        minHeadcount: null,
        minHeadcountGrowthPctPerYear: 30,
        minTotalRaisedUsd: 0,
        notAcquired: false,
        notPublic: false,
        raisedWithinMonths: null,
      },
    });
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.spec.definitions[0]!.predicate).toMatchObject({
        fundingStages: null,
        maxHeadcount: null,
        minHeadcount: null,
      });
    }
  });

  // PRO-318 (M3): the edit form posts the whole predicate, window included.
  const windowedSpec = (() => {
    if (!isSourcingChecklistSpec(spec)) throw new Error("expected a checklist");
    const definition = spec.definitions[0]!;
    return sourcingCrustSearchSpecSchema.parse({
      ...spec,
      definitions: [
        {
          ...definition,
          predicate: { ...definition.predicate, raisedWithinMonths: 12 },
        },
      ],
    });
  })();
  const editedPredicate = {
    foundedAfter: null,
    fundingStages: ["series_c" as const],
    maxHeadcount: 400,
    measured: "today" as const,
    minHeadcount: 50,
    minHeadcountGrowthPctPerYear: 30,
    minTotalRaisedUsd: 0,
    notAcquired: false,
    notPublic: false,
    raisedWithinMonths: null as number | null,
  };

  it("stores the raised-within window an edit carries and clears it with null", () => {
    if (!isSourcingChecklistSpec(spec)) throw new Error("expected a checklist");
    const stored = replaceSourcingChecklistDefinition(spec, "stage", {
      name: "Early stage",
      predicate: { ...editedPredicate, raisedWithinMonths: 12 },
    });
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;
    expect(stored.spec.definitions[0]!.predicate).toEqual({
      ...editedPredicate,
      raisedWithinMonths: 12,
    });

    const cleared = replaceSourcingChecklistDefinition(stored.spec, "stage", {
      name: "Early stage",
      predicate: editedPredicate,
    });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(cleared.spec.definitions[0]!.predicate).toEqual({
      ...editedPredicate,
      raisedWithinMonths: null,
    });
  });

  it("saves a raised-within edit through the tuning door", async () => {
    const { save, workspacePort } = savedPort();
    const result = await saveSourcingChecklistTuning(
      workspacePort,
      tuningCommand({
        definitionId: "stage",
        kind: "definition",
        name: "Early stage",
        predicate: { ...editedPredicate, raisedWithinMonths: 24 },
      }),
    );
    expect(result.ok).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    const savedSpec = save.mock.calls[0]![0].spec;
    if (!isSourcingChecklistSpec(savedSpec))
      throw new Error("expected a checklist");
    expect(savedSpec.definitions[0]!.predicate.raisedWithinMonths).toBe(24);
  });

  it("saves an edit that clears a stored window", async () => {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    const result = await saveSourcingChecklistTuning(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(windowedSpec)),
        saveSourcingChecklistTuning: save,
      }),
      tuningCommand({
        definitionId: "stage",
        kind: "definition",
        name: "Early stage",
        predicate: editedPredicate,
      }),
    );
    expect(result.ok).toBe(true);
    const savedSpec = save.mock.calls[0]![0].spec;
    if (!isSourcingChecklistSpec(savedSpec))
      throw new Error("expected a checklist");
    expect(savedSpec.definitions[0]!.predicate.raisedWithinMonths).toBeNull();
  });

  it.each([0, 121, 1.5])(
    "refuses a window of %s as an invalid spec and does not save",
    async (months) => {
      const { save, workspacePort } = savedPort();
      const result = await saveSourcingChecklistTuning(
        workspacePort,
        tuningCommand({
          definitionId: "stage",
          kind: "definition",
          name: "Early stage",
          predicate: { ...editedPredicate, raisedWithinMonths: months },
        }),
      );
      expect(result).toEqual(
        Object.freeze({
          error: Object.freeze({
            code: "sourcing_workspace_invalid_spec",
            kind: "validation",
          }),
          ok: false,
        }),
      );
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("names the raised-within condition in the stored audit text (PRO-317)", () => {
    const text = renderSourcingStrategyText(windowedSpec);
    const all = `${text.filtersDisplayText} ${text.criteriaDisplayText}`;
    // The stage list moves into the milestone; it is no longer a held stage.
    expect(all).toContain(
      "raised a round at (seed, series_a) in the last 12 months",
    );
    expect(all).not.toContain("funding stage in");

    if (!isSourcingChecklistSpec(windowedSpec))
      throw new Error("expected a checklist");
    const anyEquity = sourcingCrustSearchSpecSchema.parse({
      ...windowedSpec,
      definitions: [
        {
          ...windowedSpec.definitions[0]!,
          predicate: {
            ...windowedSpec.definitions[0]!.predicate,
            fundingStages: null,
          },
        },
      ],
    });
    const anyText = renderSourcingStrategyText(anyEquity);
    expect(
      `${anyText.filtersDisplayText} ${anyText.criteriaDisplayText}`,
    ).toContain("raised an equity round in the last 12 months");
  });

  it("keeps the held-stage text when the window is not set", () => {
    const text = renderSourcingStrategyText(spec);
    expect(`${text.filtersDisplayText} ${text.criteriaDisplayText}`).toContain(
      "funding stage in (seed, series_a)",
    );
  });

  function tuningCommand(edit: SourcingChecklistTuningEdit) {
    return {
      actorAuthUserId: actor.actorAuthUserId,
      actorMemberId: actor.actorMemberId,
      correlationId: "88888888-8888-4888-8888-888888888888",
      edit,
      expectedCurrentVersionId: versionId,
      expectedLockVersion: BigInt(1),
      idempotencyKey: "pro-313-idem-key",
      roleId,
      strategyId,
    };
  }

  function savedPort() {
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingChecklistTuning"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          rescoreJobId: null,
          rescoreRunId: null,
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        } satisfies SaveSourcingChecklistTuningPortResult),
      );
    return {
      save,
      workspacePort: port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(spec)),
        saveSourcingChecklistTuning: save,
      }),
    };
  }

  it("saves a stage and headcount definition edit through the tuning door", async () => {
    const { save, workspacePort } = savedPort();
    const result = await saveSourcingChecklistTuning(
      workspacePort,
      tuningCommand({
        definitionId: "stage",
        kind: "definition",
        name: "Early stage",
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
      }),
    );
    expect(result.ok).toBe(true);
    const savedSpec = save.mock.calls[0]![0].spec;
    if (!isSourcingChecklistSpec(savedSpec))
      throw new Error("expected a checklist");
    expect(savedSpec.definitions[0]!.predicate).toMatchObject({
      fundingStages: ["series_c", "series_d"],
      maxHeadcount: 200,
      minHeadcount: 50,
    });
  });

  it("refuses an inverted headcount range as an invalid spec and does not save", async () => {
    const { save, workspacePort } = savedPort();
    const result = await saveSourcingChecklistTuning(
      workspacePort,
      tuningCommand({
        definitionId: "stage",
        kind: "definition",
        name: "Early stage",
        predicate: {
          foundedAfter: null,
          fundingStages: null,
          maxHeadcount: 50,
          measured: "today",
          minHeadcount: 500,
          minHeadcountGrowthPctPerYear: 10,
          minTotalRaisedUsd: 0,
          notAcquired: false,
          notPublic: false,
          raisedWithinMonths: null,
        },
      }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_invalid_spec",
          kind: "validation",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("refuses an allowance on an inferred-gender requirement and does not save", async () => {
    const { save, workspacePort } = savedPort();
    const result = await saveSourcingChecklistTuning(
      workspacePort,
      tuningCommand({
        kind: "allowance",
        max: 3,
        min: null,
        requirementId: "gender",
      }),
    );
    expect(result).toEqual(
      Object.freeze({
        error: Object.freeze({
          code: "sourcing_workspace_invalid_spec",
          kind: "validation",
        }),
        ok: false,
      }),
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("saves a years allowance on an estimated-age requirement", async () => {
    const { save, workspacePort } = savedPort();
    const result = await saveSourcingChecklistTuning(
      workspacePort,
      tuningCommand({
        kind: "allowance",
        max: 3,
        min: null,
        requirementId: "age",
      }),
    );
    expect(result.ok).toBe(true);
    const call = save.mock.calls[0]![0];
    if (!isSourcingChecklistSpec(call.spec))
      throw new Error("expected a checklist");
    expect(
      call.spec.requirements.find((requirement) => requirement.id === "age")!
        .allowance,
    ).toEqual({ max: 3, min: null });
    expect(call.criteriaDisplayText).toContain(
      "25-35 years of estimated age (±-2yr/+3yr)",
    );
  });
});

describe("sourcing chat threads (PRO-326)", () => {
  const otherStrategyId = "99999999-9999-4999-8999-999999999999";
  const threadCommand = {
    ...actor,
    correlationId: "77777777-7777-4777-8777-777777777777",
    roleId,
    strategyId,
  };

  it("reads the named thread and lists every thread of the Role", async () => {
    const load = vi
      .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
      .mockResolvedValue(
        loadedResult(specWithTwoTitles, {
          activeRun: Object.freeze({
            runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            runNumber: 4,
            status: "running",
            strategyId: otherStrategyId,
            threadNumber: 2,
            threadTitle: null,
          }),
          runActive: true,
          threads: Object.freeze([
            Object.freeze({
              approved: true,
              archivedAt: null,
              archivedByName: null,
              createdAt: new Date("2026-10-08T00:00:00.000Z"),
              hasActiveTurn: false,
              id: strategyId,
              lastActivityAt: new Date("2026-10-08T01:00:00.000Z"),
              lockVersion: BigInt(3),
              newestRunSource: null,
              threadNumber: 1,
              title: "Fintech SDRs",
            }),
            Object.freeze({
              approved: false,
              archivedAt: new Date("2026-10-08T02:00:00.000Z"),
              archivedByName: "Test CPL",
              createdAt: new Date("2026-10-08T00:30:00.000Z"),
              hasActiveTurn: false,
              id: otherStrategyId,
              lastActivityAt: new Date("2026-10-08T01:30:00.000Z"),
              lockVersion: BigInt(5),
              newestRunSource: null,
              threadNumber: 2,
              title: null,
            }),
          ]),
        }),
      );
    const result = await loadSourcingWorkspace(
      port({ loadSourcingWorkspace: load }),
      actor,
      roleId,
      strategyId,
    );
    expect(load).toHaveBeenCalledWith(actor, roleId, strategyId);
    if (!result.ok) throw new Error("unreachable");
    expect(result.snapshot.threads.map((thread) => thread.title)).toEqual([
      "Fintech SDRs",
      null,
    ]);
    expect(result.snapshot.threads[1]?.archivedAt).toEqual(
      new Date("2026-10-08T02:00:00.000Z"),
    );
    expect(result.snapshot.activeRun).toEqual({
      runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      runNumber: 4,
      status: "running",
      strategyId: otherStrategyId,
      threadNumber: 2,
      threadTitle: null,
    });
    expect(result.snapshot.runActive).toBe(true);
  });

  it("maps an unknown thread to a not-found error", async () => {
    const result = await loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(Object.freeze({ outcome: "thread_not_found" })),
      }),
      actor,
      roleId,
      otherStrategyId,
    );
    expect(result).toEqual({
      error: {
        code: "sourcing_workspace_thread_not_found",
        kind: "not_found",
      },
      ok: false,
    });
  });

  it("refuses an unknown active-run status rather than guessing", async () => {
    await expect(
      loadSourcingWorkspace(
        port({
          loadSourcingWorkspace: vi
            .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
            .mockResolvedValue(
              loadedResult(null, {
                activeRun: Object.freeze({
                  runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                  runNumber: 1,
                  status: "paused",
                  strategyId,
                  threadNumber: 1,
                  threadTitle: null,
                }),
              }),
            ),
        }),
        actor,
        roleId,
        null,
      ),
    ).rejects.toThrow("Unknown sourcing run status: paused");
  });

  it("reads and saves a chip removal against the command's own thread", async () => {
    const load = vi
      .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
      .mockResolvedValue(loadedResult(specWithTwoTitles));
    const save = vi
      .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(2),
          outcome: "saved",
          strategyId,
          versionId: nextVersionId,
          versionNumber: 2,
        }),
      );
    await removeSourcingStrategyFilter(
      port({ loadSourcingWorkspace: load, saveSourcingStrategyEdit: save }),
      {
        ...actor,
        chipKey: "current_title|include|Account Executive",
        correlationId: threadCommand.correlationId,
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        idempotencyKey: "88888888-8888-4888-8888-888888888888",
        roleId,
        strategyId,
      },
    );
    expect(load).toHaveBeenCalledWith(actor, roleId, strategyId);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ roleId, strategyId }),
    );
  });

  it.each([
    ["thread_archived", "sourcing_workspace_thread_archived", "conflict"],
    ["thread_not_found", "sourcing_workspace_thread_not_found", "not_found"],
    ["thread_required", "sourcing_workspace_thread_not_found", "not_found"],
  ] as const)("maps an edit refused %s", async (outcome, code, kind) => {
    const result = await removeSourcingStrategyFilter(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        saveSourcingStrategyEdit: vi
          .fn<SourcingWorkspacePort["saveSourcingStrategyEdit"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: null,
              outcome,
              strategyId: null,
              versionId: null,
              versionNumber: null,
            }),
          ),
      }),
      {
        ...actor,
        chipKey: "current_title|include|Account Executive",
        correlationId: threadCommand.correlationId,
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        idempotencyKey: "88888888-8888-4888-8888-888888888888",
        roleId,
        strategyId,
      },
    );
    expect(result).toEqual({ error: { code, kind }, ok: false });
  });

  it("maps an approval refused on an archived thread", async () => {
    const result = await setSourcingStrategyApproval(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles)),
        setSourcingStrategyApproval: vi
          .fn<SourcingWorkspacePort["setSourcingStrategyApproval"]>()
          .mockResolvedValue(
            Object.freeze({
              latestApprovedVersionId: null,
              lockVersion: BigInt(1),
              outcome: "thread_archived",
              strategyId,
            }),
          ),
      }),
      {
        ...actor,
        approved: true,
        correlationId: threadCommand.correlationId,
        expectedCurrentVersionId: versionId,
        expectedLockVersion: BigInt(1),
        roleId,
        strategyId,
      },
    );
    expect(result).toEqual({
      error: { code: "sourcing_workspace_thread_archived", kind: "conflict" },
      ok: false,
    });
  });

  it("opens a blank thread and reports a replay as one", async () => {
    const create = vi
      .fn<SourcingWorkspacePort["createSourcingChatThread"]>()
      .mockResolvedValue(
        Object.freeze({
          lockVersion: BigInt(0),
          outcome: "replayed",
          strategyId,
          threadNumber: 3,
        }),
      );
    const result = await createSourcingChatThread(
      port({ createSourcingChatThread: create }),
      {
        ...actor,
        correlationId: threadCommand.correlationId,
        idempotencyKey: "create-1",
        roleId,
      },
    );
    expect(result).toEqual({
      lockVersion: BigInt(0),
      ok: true,
      replayed: true,
      strategyId,
      threadNumber: 3,
    });
  });

  it.each([
    ["thread_limit", "sourcing_workspace_thread_limit", "conflict"],
    ["role_locked", "sourcing_workspace_role_locked", "conflict"],
    ["role_not_found", "sourcing_workspace_role_not_found", "not_found"],
    ["actor_forbidden", "sourcing_workspace_forbidden", "forbidden"],
  ] as const)("maps a refused new thread %s", async (outcome, code, kind) => {
    const result = await createSourcingChatThread(
      port({
        createSourcingChatThread: vi
          .fn<SourcingWorkspacePort["createSourcingChatThread"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: null,
              outcome,
              strategyId: null,
              threadNumber: null,
            }),
          ),
      }),
      {
        ...actor,
        correlationId: threadCommand.correlationId,
        idempotencyKey: "create-1",
        roleId,
      },
    );
    expect(result).toEqual({ error: { code, kind }, ok: false });
  });

  it("treats a created thread the database did not name as a failure", async () => {
    const result = await createSourcingChatThread(
      port({
        createSourcingChatThread: vi
          .fn<SourcingWorkspacePort["createSourcingChatThread"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: null,
              outcome: "created",
              strategyId: null,
              threadNumber: null,
            }),
          ),
      }),
      {
        ...actor,
        correlationId: threadCommand.correlationId,
        idempotencyKey: "create-1",
        roleId,
      },
    );
    expect(result.ok).toBe(false);
  });

  it("renames on the lock the caller read and maps a stale one to a conflict", async () => {
    const rename = vi.fn<SourcingWorkspacePort["renameSourcingChatThread"]>();
    rename.mockResolvedValueOnce(
      Object.freeze({
        lockVersion: BigInt(4),
        outcome: "renamed",
        strategyId,
        title: "Fintech SDRs",
      }),
    );
    rename.mockResolvedValueOnce(
      Object.freeze({
        lockVersion: BigInt(4),
        outcome: "conflict",
        strategyId,
        title: "Fintech SDRs",
      }),
    );
    const workspacePort = port({ renameSourcingChatThread: rename });
    const command = {
      ...threadCommand,
      expectedLockVersion: BigInt(3),
      title: "Fintech SDRs",
    };
    expect(await renameSourcingChatThread(workspacePort, command)).toEqual({
      lockVersion: BigInt(4),
      ok: true,
      strategyId,
      title: "Fintech SDRs",
    });
    expect(await renameSourcingChatThread(workspacePort, command)).toEqual({
      error: { code: "sourcing_workspace_conflict", kind: "conflict" },
      ok: false,
    });
    expect(rename).toHaveBeenCalledWith(command);
  });

  it.each([
    ["turn_in_flight", "sourcing_workspace_turn_in_flight", "conflict"],
    ["run_active", "sourcing_workspace_run_active", "conflict"],
    ["thread_not_found", "sourcing_workspace_thread_not_found", "not_found"],
  ] as const)("maps an archive refused %s", async (outcome, code, kind) => {
    const result = await archiveSourcingChatThread(
      port({
        archiveSourcingChatThread: vi
          .fn<SourcingWorkspacePort["archiveSourcingChatThread"]>()
          .mockResolvedValue(
            Object.freeze({
              archivedAt: null,
              lockVersion: BigInt(1),
              outcome,
              strategyId,
            }),
          ),
      }),
      threadCommand,
    );
    expect(result).toEqual({ error: { code, kind }, ok: false });
  });

  it("archives and restores a thread", async () => {
    const workspacePort = port();
    expect(
      await archiveSourcingChatThread(workspacePort, threadCommand),
    ).toEqual({
      archivedAt: new Date("2026-10-08T00:00:00.000Z"),
      lockVersion: BigInt(3),
      ok: true,
      strategyId,
    });
    expect(
      await restoreSourcingChatThread(workspacePort, threadCommand),
    ).toEqual({ lockVersion: BigInt(4), ok: true, strategyId });
  });

  it("maps a restore refused above the open-thread limit", async () => {
    const result = await restoreSourcingChatThread(
      port({
        restoreSourcingChatThread: vi
          .fn<SourcingWorkspacePort["restoreSourcingChatThread"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: BigInt(1),
              outcome: "thread_limit",
              strategyId,
            }),
          ),
      }),
      threadCommand,
    );
    expect(result).toEqual({
      error: { code: "sourcing_workspace_thread_limit", kind: "conflict" },
      ok: false,
    });
  });

  it("maps a restore refused because the agent chat has a newer open thread to a conflict", async () => {
    const result = await restoreSourcingChatThread(
      port({
        restoreSourcingChatThread: vi
          .fn<SourcingWorkspacePort["restoreSourcingChatThread"]>()
          .mockResolvedValue(
            Object.freeze({
              lockVersion: BigInt(1),
              outcome: "conversation_thread_open",
              strategyId,
            }),
          ),
      }),
      threadCommand,
    );
    expect(result).toEqual({
      error: { code: "sourcing_workspace_conflict", kind: "conflict" },
      ok: false,
    });
  });
});

describe("loading the Exa chat's keys (PRO-486)", () => {
  const systemTurn = (
    components:
      | readonly (Readonly<{ kind: string }> &
          Readonly<Record<string, unknown>>)[]
      | null,
  ) =>
    Object.freeze({
      agentReply: null,
      analysis: null,
      answers: null,
      assumptions: Object.freeze([]),
      baseVersionId: null,
      baseVersionNumber: null,
      completedAt: new Date("2026-10-30T00:01:00.000Z"),
      components,
      costMicroUsd: 1_250,
      createdAt: new Date("2026-10-30T00:00:00.000Z"),
      envelopeVersion: 6,
      errorCode: null,
      estimate: null,
      id: "77777777-7777-4777-8777-777777777777",
      kind: "message",
      memberMessage: null,
      preview: null,
      progressDetail: null,
      progressLabel: "queued",
      questions: null,
      resultVersionId: null,
      status: "succeeded",
      turnIntent: "system",
      webSources: [],
    });

  async function load(overrides: Parameters<typeof loadedResult>[1]) {
    return loadSourcingWorkspace(
      port({
        loadSourcingWorkspace: vi
          .fn<SourcingWorkspacePort["loadSourcingWorkspace"]>()
          .mockResolvedValue(loadedResult(specWithTwoTitles, overrides)),
      }),
      actor,
      roleId,
      null,
    );
  }

  it("keeps a system turn without a Member message, with its parsed components and cost", async () => {
    const result = await load({
      turns: Object.freeze([
        systemTurn([
          { kind: "text", paragraphs: ["Searching."] },
          { kind: "locked_notice", reason: "crust_era" },
        ]),
      ]),
    });
    if (!result.ok) throw new Error("unreachable");
    const turn = result.snapshot.turns[0]!;
    expect(turn.memberMessage).toBeNull();
    expect(turn.turnIntent).toBe("system");
    expect(turn.envelopeVersion).toBe(6);
    expect(turn.costMicroUsd).toBe(1_250);
    expect(turn.components).toEqual([
      { kind: "text", paragraphs: ["Searching."] },
      { kind: "locked_notice", reason: "crust_era" },
    ]);
  });

  it("keeps a component this build cannot describe as unsupported", async () => {
    const result = await load({
      turns: Object.freeze([
        systemTurn([
          { kind: "map_view", zoom: 3 },
          { kind: "text", paragraphs: [] },
          { kind: "text", paragraphs: ["Still readable."] },
        ]),
      ]),
    });
    if (!result.ok) throw new Error("unreachable");
    expect(result.snapshot.turns[0]!.components).toEqual([
      { kind: "unsupported" },
      { kind: "unsupported" },
      { kind: "text", paragraphs: ["Still readable."] },
    ]);
  });

  it("reads a turn written before the Exa chat as having no components or intent", async () => {
    const result = await load({
      turns: Object.freeze([
        Object.freeze({
          ...systemTurn(null),
          envelopeVersion: null,
          memberMessage: "Find AEs",
          turnIntent: null,
        }),
      ]),
    });
    if (!result.ok) throw new Error("unreachable");
    const turn = result.snapshot.turns[0]!;
    expect(turn.components).toEqual([]);
    expect(turn.turnIntent).toBeNull();
    expect(turn.envelopeVersion).toBeNull();
  });

  it("refuses an intent it does not know", async () => {
    await expect(
      load({
        turns: Object.freeze([
          Object.freeze({ ...systemTurn(null), turnIntent: "gossip" }),
        ]),
      }),
    ).rejects.toThrow("Unknown sourcing chat turn intent");
  });

  it("carries a thread's newest run source and refuses one it does not know", async () => {
    const thread = (newestRunSource: string | null) =>
      Object.freeze({
        approved: false,
        archivedAt: null,
        archivedByName: null,
        createdAt: new Date("2026-10-30T00:00:00.000Z"),
        hasActiveTurn: false,
        id: strategyId,
        lastActivityAt: new Date("2026-10-30T00:00:00.000Z"),
        lockVersion: BigInt(1),
        newestRunSource,
        threadNumber: 1,
        title: null,
      });
    const result = await load({
      threads: Object.freeze([thread("crust_search")]),
    });
    if (!result.ok) throw new Error("unreachable");
    expect(result.snapshot.threads[0]!.newestRunSource).toBe("crust_search");
    await expect(
      load({ threads: Object.freeze([thread("manual_import")]) }),
    ).rejects.toThrow("Unknown sourcing search run source");
  });

  it("carries the persona text and query plan of the current version", async () => {
    const base = loadedResult(specWithTwoTitles);
    if (base.outcome !== "loaded" || base.currentVersion === null) {
      throw new Error("unreachable");
    }
    const result = await load({
      currentVersion: Object.freeze({
        ...base.currentVersion,
        promptText: "Senior AEs in New York.",
        queryPlan: Object.freeze({ schemaVersion: 1 }),
      }),
    });
    if (!result.ok) throw new Error("unreachable");
    expect(result.snapshot.currentVersion).toMatchObject({
      promptText: "Senior AEs in New York.",
      queryPlan: { schemaVersion: 1 },
    });
  });
});
