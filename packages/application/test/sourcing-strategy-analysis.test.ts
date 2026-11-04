import { describe, expect, it, vi } from "vitest";

import {
  isSourcingChecklistSpec,
  sourcingSearchSpecSchema,
  type SourcingChecklistSpec,
  type SourcingStrategyAnalysisChange,
  type SourcingStrategyAnalysisRawSuggestion,
  type SourcingStrategyAnalysisRecordSuggestion,
} from "@provena/contracts";

import {
  applySourcingAnalysisChange,
  applySourcingAnalysisSuggestion,
  buildSourcingAnalysisFacts,
  checkSourcingAnalysisChange,
  checkSourcingAnalysisSuggestions,
  setSourcingAnalysisSuggestionStatus,
  storeSourcingAnalysisSuggestions,
  type ApplySourcingAnalysisSuggestionPortResult,
  type LoadSourcingWorkspacePortResult,
  type SetSourcingAnalysisSuggestionStatusPortResult,
  type SourcingAnalysisPort,
} from "../src/index.ts";

function checklist(
  overrides: Record<string, unknown> = {},
): SourcingChecklistSpec {
  const parsed = sourcingSearchSpecSchema.parse({
    definitions: [],
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Growth"],
      },
    ],
    kind: "checklist",
    notes: { answers: [], assumptions: [] },
    ranking: [
      {
        companyIds: null,
        kind: "signal",
        max: null,
        min: null,
        signal: "title_match",
        text: null,
        values: null,
        weight: "high",
      },
      {
        companyIds: null,
        kind: "judgement",
        max: null,
        min: null,
        signal: null,
        text: "Has run growth experiments",
        values: null,
        weight: "medium",
      },
    ],
    requirements: [
      {
        allowance: { max: null, min: null },
        id: "senior-tenure",
        label: "At least two years in role",
        origin: "agent",
        rule: { kind: "role_tenure_months", max: null, min: 24 },
      },
      {
        allowance: { max: null, min: null },
        id: "b2b-sales",
        label: "Has sold to B2B buyers",
        origin: "chosen",
        rule: { kind: "judgement", text: "Has sold to B2B software buyers" },
      },
    ],
    schemaVersion: 1,
    sort: "stable",
    ...overrides,
  });
  if (!isSourcingChecklistSpec(parsed)) throw new Error("not a checklist");
  return parsed;
}

const none: SourcingStrategyAnalysisChange = Object.freeze({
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
});

const sellsRequirement = Object.freeze({
  allowance: Object.freeze({ max: null, min: null }),
  id: "sells-for-a-living",
  label: "Current work is selling",
  origin: "agent" as const,
  rule: Object.freeze({
    kind: "judgement" as const,
    text: "Is their current job selling?",
  }),
});

const clock = Object.freeze({
  now: () => new Date("2026-10-20T00:00:00.000Z"),
});
const noGrounding = new Map<number, string>();
const context = Object.freeze({ clock, grounded: noGrounding });

function apply(
  spec: SourcingChecklistSpec,
  kind: Parameters<typeof applySourcingAnalysisChange>[1]["kind"],
  change: Partial<SourcingStrategyAnalysisChange>,
) {
  return applySourcingAnalysisChange(spec, {
    change: { ...none, ...change },
    kind,
  });
}

function applied(
  spec: SourcingChecklistSpec,
  kind: Parameters<typeof applySourcingAnalysisChange>[1]["kind"],
  change: Partial<SourcingStrategyAnalysisChange>,
): SourcingChecklistSpec {
  const result = apply(spec, kind, change);
  if (!result.ok) throw new Error(result.reason);
  return result.spec;
}

describe("applying a suggested change to a spec", () => {
  it("adds a requirement as the Member's own choice and leaves the rest alone", () => {
    const spec = checklist();
    const next = applied(spec, "add_requirement", {
      requirement: { ...sellsRequirement },
    });
    expect(next.requirements.map((requirement) => requirement.id)).toEqual([
      "senior-tenure",
      "b2b-sales",
      "sells-for-a-living",
    ]);
    expect(next.requirements[2]?.origin).toBe("member");
    expect(next.filters).toEqual(spec.filters);
    expect(next.ranking).toEqual(spec.ranking);
    expect(spec.requirements).toHaveLength(2);
  });

  it("adds the definition a requirement names, once", () => {
    const definition = {
      id: "high-growth",
      kind: "company_class" as const,
      name: "High-growth",
      predicate: {
        fundingStages: null,
        foundedAfter: null,
        maxHeadcount: null,
        measured: "while_there" as const,
        minHeadcount: null,
        minHeadcountGrowthPctPerYear: 100,
        minTotalRaisedUsd: 0,
        notAcquired: true,
        notPublic: true,
        raisedWithinMonths: null,
      },
    };
    const requirement = {
      allowance: { max: null, min: null },
      id: "worked-high-growth",
      label: "Worked at a high-growth company",
      origin: "agent" as const,
      rule: {
        definitionId: "high-growth",
        kind: "employer_definition" as const,
        minMonths: null,
        quantifier: "any" as const,
      },
    };
    const next = applied(checklist(), "add_requirement", {
      definition,
      requirement,
    });
    expect(next.definitions.map((entry) => entry.id)).toEqual(["high-growth"]);

    const again = apply(next, "add_requirement", {
      definition,
      requirement: { ...requirement, id: "worked-high-growth-2" },
    });
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.spec.definitions).toHaveLength(1);

    const clash = apply(next, "add_requirement", {
      definition: { ...definition, name: "Another" },
      requirement: { ...requirement, id: "worked-high-growth-3" },
    });
    expect(clash).toMatchObject({ ok: false, reason: "definition_exists" });
  });

  it.each([
    [
      "a requirement id already used",
      { requirement: { ...sellsRequirement, id: "b2b-sales" } },
      "requirement_exists",
    ],
    [
      "a judgement text already used",
      {
        requirement: {
          ...sellsRequirement,
          rule: {
            kind: "judgement" as const,
            text: "Has sold to B2B software buyers",
          },
        },
      },
      "judgement_exists",
    ],
    ["no requirement", {}, "invalid_change"],
  ])("refuses to add a requirement with %s", (_name, change, reason) => {
    expect(apply(checklist(), "add_requirement", change)).toMatchObject({
      ok: false,
      reason,
    });
  });

  it("removes a requirement and the definition only it used", () => {
    const withDefinition = checklist({
      definitions: [
        {
          id: "high-growth",
          kind: "company_class",
          name: "High-growth",
          predicate: {
            fundingStages: null,
            foundedAfter: null,
            maxHeadcount: null,
            measured: "while_there",
            minHeadcount: null,
            minHeadcountGrowthPctPerYear: 100,
            minTotalRaisedUsd: 0,
            notAcquired: true,
            notPublic: true,
            raisedWithinMonths: null,
          },
        },
      ],
      requirements: [
        {
          allowance: { max: null, min: null },
          id: "worked-high-growth",
          label: "Worked at a high-growth company",
          origin: "agent",
          rule: {
            definitionId: "high-growth",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "any",
          },
        },
      ],
    });
    const next = applied(withDefinition, "remove_requirement", {
      removeRequirementId: "worked-high-growth",
    });
    expect(next.requirements).toEqual([]);
    expect(next.definitions).toEqual([]);
  });

  it("refuses to remove a requirement that is gone", () => {
    expect(
      apply(checklist(), "remove_requirement", { removeRequirementId: "nope" }),
    ).toMatchObject({ ok: false, reason: "requirement_missing" });
  });

  it("adds values to an existing pool row as the Member's choice", () => {
    const next = applied(checklist(), "change_pool_filter", {
      addValues: ["Account Executive", "Head of Sales"],
      filterField: "current_title",
      filterMode: "include",
    });
    const row = next.filters.find(
      (filter) => filter.field === "current_title" && filter.mode === "include",
    );
    expect(row?.values).toEqual([
      "Growth",
      "Account Executive",
      "Head of Sales",
    ]);
    expect(row?.origin).toBe("member");
  });

  it("creates the row when the pool has none for that field and mode", () => {
    const next = applied(checklist(), "change_pool_filter", {
      addValues: ["Growth Marketing"],
      filterField: "current_title",
      filterMode: "exclude",
    });
    expect(
      next.filters.find((filter) => filter.mode === "exclude"),
    ).toMatchObject({
      companyIds: null,
      field: "current_title",
      origin: "member",
      values: ["Growth Marketing"],
    });
  });

  it("removes values from a row, normalizing the comparison", () => {
    const spec = checklist({
      filters: [
        {
          companyIds: null,
          field: "current_title",
          max: null,
          min: null,
          mode: "include",
          radiusKm: null,
          values: ["Growth", "Account Executive"],
        },
      ],
    });
    const next = applied(spec, "change_pool_filter", {
      filterField: "current_title",
      filterMode: "include",
      removeValues: ["Growth"],
    });
    expect(next.filters[0]?.values).toEqual(["Account Executive"]);
  });

  it.each([
    [
      "a value the row already has",
      {
        addValues: ["Growth"],
        filterField: "current_title",
        filterMode: "include",
      },
      "filter_value_exists",
    ],
    [
      "a value the row lacks",
      {
        filterField: "current_title",
        filterMode: "include",
        removeValues: ["Ops"],
      },
      "filter_value_missing",
    ],
    [
      "values to remove from a row that does not exist",
      {
        filterField: "current_title",
        filterMode: "exclude",
        removeValues: ["Ops"],
      },
      "filter_value_missing",
    ],
    [
      "every value of the row",
      {
        filterField: "current_title",
        filterMode: "include",
        removeValues: ["Growth"],
      },
      "filter_would_be_empty",
    ],
    ["no field", { addValues: ["Ops"] }, "invalid_change"],
  ])("refuses a pool change with %s", (_name, change, reason) => {
    expect(
      apply(checklist(), "change_pool_filter", change as never),
    ).toMatchObject({ ok: false, reason });
  });

  it("adds a preference once and removes one by signal or by text", () => {
    const preference = {
      companyIds: null,
      kind: "signal" as const,
      max: null,
      min: null,
      signal: "job_change_recency" as const,
      text: null,
      values: null,
      weight: "low" as const,
    };
    const spec = checklist();
    const added = applied(spec, "add_preference", { preference });
    expect(added.ranking).toHaveLength(3);
    expect(apply(added, "add_preference", { preference })).toMatchObject({
      ok: false,
      reason: "preference_exists",
    });

    expect(
      applied(spec, "remove_preference", {
        removePreferenceSignal: "title_match",
      }).ranking,
    ).toHaveLength(1);
    expect(
      applied(spec, "remove_preference", {
        removePreferenceText: "Has run growth experiments",
      }).ranking,
    ).toHaveLength(1);
    expect(
      apply(spec, "remove_preference", {
        removePreferenceSignal: "school_set",
      }),
    ).toMatchObject({ ok: false, reason: "preference_missing" });
    expect(apply(spec, "remove_preference", {})).toMatchObject({
      ok: false,
      reason: "invalid_change",
    });
  });

  it("refuses any change to a legacy spec", () => {
    const legacy = sourcingSearchSpecSchema.parse({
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
    });
    expect(
      applySourcingAnalysisChange(legacy, {
        change: { ...none, removeRequirementId: "x" },
        kind: "remove_requirement",
      }),
    ).toMatchObject({ ok: false, reason: "not_checklist" });
  });
});

describe("checking a change with the save ladder", () => {
  it("accepts a change that patches, parses, narrows and compiles", () => {
    const checked = checkSourcingAnalysisChange(
      checklist(),
      {
        change: { ...none, requirement: { ...sellsRequirement } },
        kind: "add_requirement",
      },
      context,
    );
    expect(checked.ok).toBe(true);
  });

  it("names a change that does not apply", () => {
    const checked = checkSourcingAnalysisChange(
      checklist(),
      {
        change: { ...none, removeRequirementId: "nope" },
        kind: "remove_requirement",
      },
      context,
    );
    expect(checked).toMatchObject({
      issues: [{ code: "requirement_missing", path: "change" }],
      ok: false,
    });
  });

  it("refuses a change whose result breaks the pool's own rules", () => {
    const checked = checkSourcingAnalysisChange(
      checklist(),
      {
        change: {
          ...none,
          addValues: ["Growth"],
          filterField: "current_title",
          filterMode: "exclude",
        },
        kind: "change_pool_filter",
      },
      context,
    );
    expect(checked).toMatchObject({
      issues: [{ message: expect.stringContaining("cannot both include") }],
      ok: false,
    });
  });

  it("refuses a company id no lookup grounded and accepts one that did", () => {
    const employer = {
      allowance: { max: null, min: null },
      id: "worked-at-ramp",
      label: "Worked at Ramp",
      origin: "agent" as const,
      rule: {
        companyIds: [101],
        kind: "employer" as const,
        quantifier: "any" as const,
        values: ["Ramp"],
      },
    };
    const ungrounded = checkSourcingAnalysisChange(
      checklist(),
      { change: { ...none, requirement: employer }, kind: "add_requirement" },
      context,
    );
    expect(ungrounded).toMatchObject({
      issues: [{ code: "company_ungrounded" }],
      ok: false,
    });
    const grounded = checkSourcingAnalysisChange(
      checklist(),
      { change: { ...none, requirement: employer }, kind: "add_requirement" },
      { clock, grounded: new Map([[101, "Ramp"]]) },
    );
    expect(grounded.ok).toBe(true);
  });
});

function raw(
  kind: SourcingStrategyAnalysisRawSuggestion["kind"],
  change: Record<string, unknown>,
): SourcingStrategyAnalysisRawSuggestion {
  return {
    change: { ...none, ...change } as never,
    impact: "narrows",
    kind,
    title: "A suggestion",
    why: "It helps.",
  };
}

const flatJudgement = {
  allowance: { max: null, min: null },
  id: "sells-for-a-living",
  label: "Current work is selling",
  origin: "agent",
  rule: {
    companyIds: null,
    definitionId: null,
    kind: "judgement",
    max: null,
    min: null,
    minMonths: null,
    quantifier: null,
    scope: null,
    text: "Is their current job selling?",
    value: null,
    values: null,
  },
};

describe("checking the model's raw suggestions", () => {
  it("puts a flat requirement into its strict shape before judging it", () => {
    const [entry] = checkSourcingAnalysisSuggestions(
      [raw("add_requirement", { requirement: flatJudgement })],
      checklist(),
      context,
    );
    expect(entry?.ok).toBe(true);
    if (entry?.ok !== true) return;
    expect(entry.suggestion.change.requirement?.rule).toEqual({
      kind: "judgement",
      text: "Is their current job selling?",
    });
  });

  it("fills a grounded company's name into an employer rule that sent ids alone", () => {
    const [entry] = checkSourcingAnalysisSuggestions(
      [
        raw("add_requirement", {
          requirement: {
            ...flatJudgement,
            id: "worked-at-ramp",
            rule: {
              ...flatJudgement.rule,
              companyIds: [101],
              kind: "employer",
              quantifier: "any",
              text: null,
              values: null,
            },
          },
        }),
      ],
      checklist(),
      { clock, grounded: new Map([[101, "Ramp"]]) },
    );
    expect(entry?.ok).toBe(true);
    if (entry?.ok !== true) return;
    expect(entry.suggestion.change.requirement?.rule).toMatchObject({
      companyIds: [101],
      values: ["Ramp"],
    });
  });

  it("reports each failing suggestion by index and keeps the rest", () => {
    const entries = checkSourcingAnalysisSuggestions(
      [
        raw("add_requirement", { requirement: flatJudgement }),
        raw("remove_requirement", { removeRequirementId: "nope" }),
        raw("add_requirement", {
          requirement: { ...flatJudgement, id: "Not A Slug" },
        }),
      ],
      checklist(),
      context,
    );
    expect(entries.map((entry) => entry.ok)).toEqual([true, false, false]);
    expect(entries[1]).toMatchObject({
      issues: [{ code: "requirement_missing", path: "suggestions.1.change" }],
    });
    const schemaIssues = entries[2];
    expect(schemaIssues?.ok).toBe(false);
    if (schemaIssues?.ok !== false) return;
    expect(schemaIssues.issues[0]?.path.startsWith("suggestions.2.")).toBe(
      true,
    );
  });

  it("fails every suggestion when there is no strategy to change", () => {
    const [entry] = checkSourcingAnalysisSuggestions(
      [raw("add_requirement", { requirement: flatJudgement })],
      null,
      context,
    );
    expect(entry).toMatchObject({
      issues: [{ code: "no_strategy", path: "suggestions.0" }],
      ok: false,
    });
  });
});

describe("the facts beside a verdict and the stored suggestions", () => {
  const estimate = Object.freeze({
    companyCreditsMilli: 0,
    companyFacts: { cached: 0, fetched: 0, needed: 0, unfetched: 0 },
    matchCount: 4,
    nearMissCount: 9,
    peopleCreditsMilli: 3000,
    projection: null,
    requirementPassCounts: [],
    sampleSize: 100,
    scannedCount: 100,
    totalCount: 18000,
    totalCountRelation: "exact",
  });

  it("measures the pool and the sample from the estimate and counts the requirements", () => {
    expect(buildSourcingAnalysisFacts(checklist(), estimate, 2)).toEqual({
      droppedSuggestionCount: 2,
      poolSize: 18000,
      quantified: true,
      requirementCount: 2,
      sampleSize: 100,
      samplePassCount: 4,
      totalCountRelation: "exact",
    });
  });

  it("states nothing about the pool when there is no estimate", () => {
    expect(buildSourcingAnalysisFacts(checklist(), null, 0)).toEqual({
      droppedSuggestionCount: 0,
      poolSize: null,
      quantified: false,
      requirementCount: 2,
      sampleSize: null,
      samplePassCount: null,
      totalCountRelation: null,
    });
    expect(buildSourcingAnalysisFacts(null, null, 0).requirementCount).toBe(0);
  });

  it("numbers the kept suggestions from one and keeps the grounded companies", () => {
    const [first] = checkSourcingAnalysisSuggestions(
      [raw("add_requirement", { requirement: flatJudgement })],
      checklist(),
      context,
    );
    if (first?.ok !== true) throw new Error("fixture");
    const stored = storeSourcingAnalysisSuggestions(
      [first.suggestion, first.suggestion],
      new Map([[101, "Ramp"]]),
    );
    expect(stored.map((suggestion) => suggestion.ordinal)).toEqual([1, 2]);
    expect(stored[0]?.grounded).toEqual([{ companyId: 101, name: "Ramp" }]);
  });
});

const actor = Object.freeze({
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
});
const roleId = "33333333-3333-4333-8333-333333333333";
const strategyId = "44444444-4444-4444-8444-444444444444";
const versionOne = "55555555-5555-4555-8555-555555555555";
const versionTwo = "66666666-6666-4666-8666-666666666666";
const suggestionOne = "77777777-7777-4777-8777-777777777777";
const suggestionTwo = "88888888-8888-4888-8888-888888888888";
const correlationId = "99999999-9999-4999-8999-999999999999";

function recordSuggestion(
  overrides: Partial<SourcingStrategyAnalysisRecordSuggestion> = {},
): SourcingStrategyAnalysisRecordSuggestion {
  return {
    appliedVersionId: null,
    appliedVersionNumber: null,
    change: { ...none, requirement: { ...sellsRequirement } },
    grounded: [],
    id: suggestionOne,
    impact: "narrows",
    kind: "add_requirement",
    ordinal: 1,
    status: "pending",
    title: "Check that their current work is selling",
    why: "A title word does not show the work.",
    ...overrides,
  };
}

function loaded(
  suggestions: readonly SourcingStrategyAnalysisRecordSuggestion[],
  spec: SourcingChecklistSpec | null = checklist(),
  version = { id: versionOne, number: 1, lock: 1n },
): LoadSourcingWorkspacePortResult {
  return Object.freeze({
    activeRun: null,
    approval: null,
    currentVersion:
      spec === null
        ? null
        : Object.freeze({
            changeReason: null,
            createdAt: new Date("2026-10-20T00:00:00.000Z"),
            createdByName: null,
            criteriaDisplayText: "Criteria",
            filtersDisplayText: "Filters",
            id: version.id,
            promptText: null,
            queryPlan: null,
            source: "prompt_generated",
            spec,
            versionNumber: version.number,
          }),
    currentVersionId: spec === null ? null : version.id,
    latestApprovedVersionId: null,
    latestEstimate: null,
    latestRun: null,
    lockVersion: spec === null ? null : version.lock,
    outcome: "loaded",
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    threads: Object.freeze([]),
    turns: Object.freeze([
      Object.freeze({
        agentReply: "The search is broad.",
        analysis: {
          facts: buildSourcingAnalysisFacts(spec, null, 0),
          suggestions,
          summary: "The search is broad.",
          verdict: "too_broad",
        },
        answers: null,
        assumptions: Object.freeze([]),
        baseVersionId: versionOne,
        baseVersionNumber: 1,
        completedAt: new Date("2026-10-20T00:01:00.000Z"),
        components: null,
        costMicroUsd: 0,
        createdAt: new Date("2026-10-20T00:00:00.000Z"),
        envelopeVersion: null,
        errorCode: null,
        estimate: null,
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        kind: "analysis",
        memberMessage: "Analyze the current sourcing strategy.",
        preview: null,
        progressDetail: null,
        progressLabel: "drafting_filters",
        questions: null,
        resultVersionId: null,
        status: "succeeded",
        turnIntent: null,
        webSources: [],
      }),
    ]),
  }) as unknown as LoadSourcingWorkspacePortResult;
}

function analysisPort(
  load: LoadSourcingWorkspacePortResult,
  apply: Partial<ApplySourcingAnalysisSuggestionPortResult> = {},
  status: Partial<SetSourcingAnalysisSuggestionStatusPortResult> = {},
) {
  return {
    applySourcingAnalysisSuggestion: vi
      .fn<SourcingAnalysisPort["applySourcingAnalysisSuggestion"]>()
      .mockResolvedValue({
        lockVersion: 2n,
        outcome: "saved",
        strategyId,
        versionId: versionTwo,
        versionNumber: 2,
        ...apply,
      }),
    loadSourcingWorkspace: vi
      .fn<SourcingAnalysisPort["loadSourcingWorkspace"]>()
      .mockResolvedValue(load),
    setSourcingAnalysisSuggestionStatus: vi
      .fn<SourcingAnalysisPort["setSourcingAnalysisSuggestionStatus"]>()
      .mockResolvedValue({
        outcome: "updated",
        status: "dismissed",
        suggestionId: suggestionOne,
        ...status,
      }),
  } as unknown as SourcingAnalysisPort & {
    applySourcingAnalysisSuggestion: ReturnType<typeof vi.fn>;
    setSourcingAnalysisSuggestionStatus: ReturnType<typeof vi.fn>;
  };
}

const applyCommand = Object.freeze({
  ...actor,
  correlationId,
  roleId,
  strategyId,
  suggestionId: suggestionOne,
});

describe("applying a suggestion", () => {
  it("re-derives the spec onto the current version and saves it through the door", async () => {
    const port = analysisPort(loaded([recordSuggestion()]));
    const result = await applySourcingAnalysisSuggestion(
      port,
      clock,
      applyCommand,
    );

    expect(result).toEqual({
      alreadyApplied: false,
      lockVersion: 2n,
      ok: true,
      strategyId,
      versionId: versionTwo,
      versionNumber: 2,
    });
    const sent = port.applySourcingAnalysisSuggestion.mock.calls[0]![0];
    expect(sent).toMatchObject({
      changeReason:
        "Applied analysis suggestion 1: Check that their current work is selling",
      expectedCurrentVersionId: versionOne,
      expectedLockVersion: 1n,
      roleId,
      strategyId,
      suggestionId: suggestionOne,
    });
    expect(
      sent.spec.requirements.map(
        (requirement: { id: string }) => requirement.id,
      ),
    ).toEqual(["senior-tenure", "b2b-sales", "sells-for-a-living"]);
    expect(sent.filtersDisplayText).toContain("Growth");
    expect(sent.criteriaDisplayText).toContain("Current work is selling");
  });

  it("applies a second suggestion onto the version the first one saved", async () => {
    const afterFirst = applied(checklist(), "add_requirement", {
      requirement: { ...sellsRequirement },
    });
    const second = recordSuggestion({
      change: {
        ...none,
        addValues: ["Account Executive"],
        filterField: "current_title",
        filterMode: "include",
      },
      id: suggestionTwo,
      kind: "change_pool_filter",
      ordinal: 2,
      title: "Add sales titles",
    });
    const port = analysisPort(
      loaded(
        [
          recordSuggestion({
            appliedVersionId: versionTwo,
            appliedVersionNumber: 2,
            status: "applied",
          }),
          second,
        ],
        afterFirst,
        { id: versionTwo, lock: 2n, number: 2 },
      ),
      { versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", versionNumber: 3 },
    );
    const result = await applySourcingAnalysisSuggestion(port, clock, {
      ...applyCommand,
      suggestionId: suggestionTwo,
    });
    expect(result).toMatchObject({ ok: true, versionNumber: 3 });
    const sent = port.applySourcingAnalysisSuggestion.mock.calls[0]![0];
    expect(sent.expectedCurrentVersionId).toBe(versionTwo);
    expect(sent.spec.requirements).toHaveLength(3);
    expect(sent.spec.filters[0].values).toEqual([
      "Growth",
      "Account Executive",
    ]);
  });

  it("refuses as stale, writing nothing, when the current version no longer fits", async () => {
    // The requirement the suggestion adds was meanwhile added by hand.
    const edited = applied(checklist(), "add_requirement", {
      requirement: { ...sellsRequirement },
    });
    const port = analysisPort(
      loaded([recordSuggestion()], edited, {
        id: versionTwo,
        lock: 2n,
        number: 2,
      }),
    );
    const result = await applySourcingAnalysisSuggestion(
      port,
      clock,
      applyCommand,
    );
    expect(result).toEqual({
      error: {
        code: "sourcing_analysis_suggestion_stale",
        kind: "conflict",
      },
      ok: false,
    });
    expect(port.applySourcingAnalysisSuggestion).not.toHaveBeenCalled();
  });

  it("refuses as stale when there is no current version", async () => {
    const port = analysisPort(loaded([recordSuggestion()], null));
    const result = await applySourcingAnalysisSuggestion(
      port,
      clock,
      applyCommand,
    );
    expect(result).toMatchObject({
      error: { code: "sourcing_analysis_suggestion_stale" },
      ok: false,
    });
  });

  it("answers an already applied suggestion with the version it saved, without calling the door", async () => {
    const port = analysisPort(
      loaded([
        recordSuggestion({
          appliedVersionId: versionTwo,
          appliedVersionNumber: 2,
          status: "applied",
        }),
      ]),
    );
    const result = await applySourcingAnalysisSuggestion(
      port,
      clock,
      applyCommand,
    );
    expect(result).toMatchObject({
      alreadyApplied: true,
      ok: true,
      versionId: versionTwo,
      versionNumber: 2,
    });
    expect(port.applySourcingAnalysisSuggestion).not.toHaveBeenCalled();
  });

  it("refuses a dismissed suggestion and one it cannot find", async () => {
    const dismissed = analysisPort(
      loaded([recordSuggestion({ status: "dismissed" })]),
    );
    expect(
      await applySourcingAnalysisSuggestion(dismissed, clock, applyCommand),
    ).toMatchObject({
      error: { code: "sourcing_analysis_suggestion_dismissed" },
      ok: false,
    });
    const missing = analysisPort(loaded([recordSuggestion()]));
    expect(
      await applySourcingAnalysisSuggestion(missing, clock, {
        ...applyCommand,
        suggestionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      }),
    ).toMatchObject({
      error: { code: "sourcing_analysis_suggestion_not_found" },
      ok: false,
    });
    expect(missing.applySourcingAnalysisSuggestion).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "sourcing_workspace_forbidden"],
    ["role_not_found", "sourcing_workspace_role_not_found"],
    ["thread_not_found", "sourcing_workspace_thread_not_found"],
  ])("passes through the workspace read's %s", async (outcome, code) => {
    const port = analysisPort({ outcome } as LoadSourcingWorkspacePortResult);
    expect(
      await applySourcingAnalysisSuggestion(port, clock, applyCommand),
    ).toMatchObject({ error: { code }, ok: false });
  });

  it.each([
    ["actor_forbidden", "sourcing_workspace_forbidden"],
    ["role_not_found", "sourcing_workspace_role_not_found"],
    ["role_locked", "sourcing_workspace_role_locked"],
    ["role_brain_not_approved", "sourcing_workspace_role_brain_not_approved"],
    ["thread_archived", "sourcing_workspace_thread_archived"],
    ["thread_not_found", "sourcing_workspace_thread_not_found"],
    ["suggestion_not_found", "sourcing_analysis_suggestion_not_found"],
    ["suggestion_dismissed", "sourcing_analysis_suggestion_dismissed"],
    ["conflict", "sourcing_workspace_conflict"],
    ["invalid_request", "sourcing_workspace_invalid_spec"],
    ["replayed", "sourcing_workspace_invalid_spec"],
  ] as const)("maps the door's %s refusal", async (outcome, code) => {
    const port = analysisPort(loaded([recordSuggestion()]), {
      lockVersion: null,
      outcome,
      strategyId: null,
      versionId: null,
      versionNumber: null,
    });
    expect(
      await applySourcingAnalysisSuggestion(port, clock, applyCommand),
    ).toMatchObject({ error: { code }, ok: false });
  });

  it("maps a door that lost the race on already_applied to success", async () => {
    const port = analysisPort(loaded([recordSuggestion()]), {
      outcome: "already_applied",
    });
    expect(
      await applySourcingAnalysisSuggestion(port, clock, applyCommand),
    ).toMatchObject({ alreadyApplied: true, ok: true });
  });

  it("treats a saved answer with no version as an invalid result", async () => {
    const port = analysisPort(loaded([recordSuggestion()]), {
      versionId: null,
    });
    expect(
      await applySourcingAnalysisSuggestion(port, clock, applyCommand),
    ).toMatchObject({
      error: { code: "sourcing_workspace_invalid_spec" },
      ok: false,
    });
  });
});

describe("dismissing and restoring a suggestion", () => {
  const command = Object.freeze({
    ...actor,
    correlationId,
    roleId,
    status: "dismissed" as const,
    strategyId,
    suggestionId: suggestionOne,
  });

  it("returns the status the door set", async () => {
    const port = analysisPort(loaded([]));
    expect(await setSourcingAnalysisSuggestionStatus(port, command)).toEqual({
      ok: true,
      status: "dismissed",
      suggestionId: suggestionOne,
    });
    expect(port.setSourcingAnalysisSuggestionStatus).toHaveBeenCalledWith(
      command,
    );
  });

  it("treats setting the status it already has as success", async () => {
    const port = analysisPort(loaded([]), {}, { outcome: "unchanged" });
    expect(
      await setSourcingAnalysisSuggestionStatus(port, command),
    ).toMatchObject({ ok: true });
  });

  it.each([
    ["suggestion_applied", "sourcing_analysis_suggestion_applied"],
    ["suggestion_not_found", "sourcing_analysis_suggestion_not_found"],
    ["actor_forbidden", "sourcing_workspace_forbidden"],
    ["role_not_found", "sourcing_workspace_role_not_found"],
    ["role_locked", "sourcing_workspace_role_locked"],
    ["thread_archived", "sourcing_workspace_thread_archived"],
    ["thread_not_found", "sourcing_workspace_thread_not_found"],
    ["invalid_request", "sourcing_workspace_invalid_spec"],
    ["role_brain_not_approved", "sourcing_workspace_role_brain_not_approved"],
  ] as const)("maps the %s refusal", async (outcome, code) => {
    const port = analysisPort(
      loaded([]),
      {},
      { outcome, status: null, suggestionId: null },
    );
    expect(
      await setSourcingAnalysisSuggestionStatus(port, command),
    ).toMatchObject({ error: { code }, ok: false });
  });

  it("treats an update that names no suggestion as an invalid result", async () => {
    const port = analysisPort(loaded([]), {}, { suggestionId: null });
    expect(
      await setSourcingAnalysisSuggestionStatus(port, command),
    ).toMatchObject({
      error: { code: "sourcing_workspace_invalid_spec" },
      ok: false,
    });
  });
});
