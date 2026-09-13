import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  runStrategyGeneration,
  type CompleteStrategyGenerationCommand,
  type ExactStrategyGenerationInput,
  type StrategyGenerationPoolEvidenceV1,
  type StrategyGenerationStore,
  type StrategyGenerator,
} from "@provena/application";
import {
  classifyStrategyPoolSize,
  strategyCrustdataMappingContractIdV3,
  strategyPoolProbePolicyV1,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  classifyStrategyCriterionEvidence,
  strategyCriterionEvidenceClassifierVersionV3,
  type StrategyFiltersV3,
} from "@provena/domain";

import {
  analyzeStrategyGenerationCanaryFilters,
  diagnoseStrategyGenerationFilters,
  diagnoseStrategyGenerationHardLeafPartition,
  postgresJsonbText,
  sha256Text,
  type StrategyGenerationCanaryPin,
} from "./strategy-generation-v9-canary-core.ts";
import {
  analyzeStrategyGenerationCanaryRoutes,
  syntheticPoolEvidence,
} from "./strategy-generation-v10-canary-core.ts";
import {
  analyzeStrategyGenerationRankedRoutes,
  diagnoseHardConstraintPreservation,
  hardConstraintsUnchanged,
} from "./strategy-generation-v11-canary-core.ts";
import {
  analyzeStrategyGenerationCompanyCohortRoutes,
  buildStrategyGenerationV12CanaryInput,
  companyCohortRouteKept,
  reviewedStrategyGenerationV12Template,
} from "./strategy-generation-v12-canary-core.ts";

/**
 * The reviewed Search-resolvable generation prompt under test. Pins are the
 * immutable prompt-row constants; a canary never sends bytes that do not
 * reproduce them.
 */
export const strategyGenerationV13CanaryCase = Object.freeze({
  caseId: "strategy-generation-v13-nyc-senior-ic-search-resolvable-criteria",
  filtersSchemaVersion: 3,
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  promptId: "a4000000-0000-4000-8000-000000000017",
  promptVersion: 13,
  schemaHash:
    "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
  templateHash:
    "6ac42eba097dcaf9bf9d64f727a421ed8172037c381e21d74b51eacf505e96e1",
} as const);

const searchResolvablePromptFile =
  "20260912180000_seed_strategy_search_resolvable_prompts.sql";

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v13 bytes from v12 and the PRO-186 amendment. */
export function reviewedStrategyGenerationV13Template(): string {
  return (
    reviewedStrategyGenerationV12Template() +
    migrationPiece(
      searchResolvablePromptFile,
      "strategy_generation_prompt_v13_amendment",
    )
  );
}

export type StrategyGenerationV13CanaryPins = Readonly<{
  outputSchema: unknown;
  schemaHashMatched: boolean;
  template: string | null;
  templateHashMatched: boolean;
}>;

export function verifyStrategyGenerationV13CanaryPins(
  outputSchema: unknown,
): StrategyGenerationV13CanaryPins {
  let template: string | null;
  try {
    template = reviewedStrategyGenerationV13Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyGenerationV13CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyGenerationV13CanaryCase.templateHash,
  });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type StrategyCriteriaResolvabilityAnalysis = Readonly<{
  classifierVersion: string;
  weightedCount: number;
  resolvableCount: number;
  positiveResolvableCount: number;
  penaltyResolvableCount: number;
  proseOnlyCount: number;
  mixedProseCount: number;
  resolvableKindCounts: Readonly<Record<string, number>>;
  failingChecks: readonly string[];
}>;

/**
 * Classify every weighted criterion with the evidence classifier new Runs pin
 * (v3). Hard exclusions are retrieval gates and never scored, so they are not
 * counted. Only closed kinds and counts leave the analysis.
 */
export function analyzeStrategyCriteriaResolvability(
  criteria: unknown,
): StrategyCriteriaResolvabilityAnalysis {
  const items =
    isRecord(criteria) && Array.isArray(criteria.items)
      ? criteria.items.filter(isRecord)
      : [];
  const weighted = items
    .filter((item) => item.effect === "positive" || item.effect === "penalty")
    .map((item) =>
      Object.freeze({
        effect: item.effect,
        profile: classifyStrategyCriterionEvidence(
          {
            description:
              typeof item.description === "string" ? item.description : "",
            label: typeof item.label === "string" ? item.label : "",
          },
          strategyCriterionEvidenceClassifierVersionV3,
        ),
      }),
    );
  const resolvable = weighted.filter((item) => item.profile.resolvableOnSearch);
  const kindCounts = new Map<string, number>();
  for (const item of resolvable) {
    for (const kind of item.profile.evidenceKinds) {
      kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
    }
  }
  const unresolvable = weighted.filter(
    (item) => !item.profile.resolvableOnSearch,
  );
  const failingChecks = [
    ...(resolvable.length >= 3
      ? []
      : ["search_resolvable_criteria_below_three"]),
    ...(kindCounts.has("location")
      ? []
      : ["location_criterion_not_resolvable"]),
    ...(kindCounts.has("seniority")
      ? []
      : ["seniority_criterion_not_resolvable"]),
    ...(kindCounts.has("title") ? [] : ["title_criterion_not_resolvable"]),
  ];
  return Object.freeze({
    classifierVersion: strategyCriterionEvidenceClassifierVersionV3,
    weightedCount: weighted.length,
    resolvableCount: resolvable.length,
    positiveResolvableCount: resolvable.filter(
      (item) => item.effect === "positive",
    ).length,
    penaltyResolvableCount: resolvable.filter(
      (item) => item.effect === "penalty",
    ).length,
    proseOnlyCount: unresolvable.filter(
      (item) => item.profile.evidenceKinds.length === 1,
    ).length,
    mixedProseCount: unresolvable.filter(
      (item) => item.profile.evidenceKinds.length > 1,
    ).length,
    resolvableKindCounts: Object.freeze(
      Object.fromEntries([...kindCounts.entries()].sort()),
    ),
    failingChecks: Object.freeze(failingChecks),
  });
}

function cohortRoutes(filters: unknown): readonly JsonRecord[] | null {
  if (!isRecord(filters)) return null;
  return Array.isArray(filters.routes)
    ? filters.routes
        .filter(isRecord)
        .filter((route) => route.kind === "company_cohort")
    : [];
}

function cohortShape(route: JsonRecord) {
  return {
    companyQuery: route.companyQuery ?? null,
    employment: route.employment ?? null,
    leftWithinMonths: route.leftWithinMonths ?? null,
  };
}

function matchingCohort(
  route: JsonRecord,
  before: readonly JsonRecord[],
  after: readonly JsonRecord[],
): JsonRecord | undefined {
  return (
    after.find((candidate) => candidate.childId === route.childId) ??
    (before.length === 1 && after.length === 1 ? after[0] : undefined)
  );
}

/**
 * Whether every measured cohort route kept its employment, recency and exact
 * company query. Null when the measured Strategy had no cohort route.
 */
export function companyCohortBoundsHeld(
  previousFilters: unknown,
  nextFilters: unknown,
): boolean | null {
  const before = cohortRoutes(previousFilters);
  const after = cohortRoutes(nextFilters);
  if (before === null || after === null || before.length === 0) return null;
  if (after.length !== before.length) return false;
  return before.every((route) => {
    const match = matchingCohort(route, before, after);
    return (
      match !== undefined &&
      canonicalStrategyJson(cohortShape(route)) ===
        canonicalStrategyJson(cohortShape(match))
    );
  });
}

/** The cohort fields a regeneration changed, as closed field names only. */
export function companyCohortChangedFields(
  previousFilters: unknown,
  nextFilters: unknown,
): readonly string[] {
  const before = cohortRoutes(previousFilters) ?? [];
  const after = cohortRoutes(nextFilters) ?? [];
  const changed = new Set<string>();
  for (const route of before) {
    const match = matchingCohort(route, before, after);
    if (match === undefined) {
      changed.add("route");
      continue;
    }
    for (const field of ["employment", "leftWithinMonths"] as const) {
      if (
        canonicalStrategyJson(route[field] ?? null) !==
        canonicalStrategyJson(match[field] ?? null)
      )
        changed.add(field);
    }
    const query = isRecord(route.companyQuery) ? route.companyQuery : {};
    const next = isRecord(match.companyQuery) ? match.companyQuery : {};
    for (const key of new Set([...Object.keys(query), ...Object.keys(next)])) {
      if (
        canonicalStrategyJson(query[key] ?? null) !==
        canonicalStrategyJson(next[key] ?? null)
      )
        changed.add(`companyQuery.${key}`);
    }
  }
  return Object.freeze([...changed].sort());
}

/**
 * Pool evidence shaped as production refinement builds it: the measured hard
 * constraints, each route's kind and each cohort route's exact cohort. The
 * first non-cohort route is too broad, so a regeneration is warranted, while
 * each cohort route reads too broad too: its person-template count is only an
 * upper bound, so v13 must keep it unchanged.
 */
export function stableCohortPoolEvidence(filters: unknown): Readonly<{
  evidence: StrategyGenerationPoolEvidenceV1;
  source: "measured_routes" | "synthetic_routes";
}> {
  const routes =
    isRecord(filters) &&
    filters.schemaVersion === 3 &&
    Array.isArray(filters.routes)
      ? (filters.routes as NonNullable<StrategyFiltersV3["routes"]>)
      : [];
  if (!isRecord(filters) || routes.length < 2) {
    return Object.freeze({
      evidence: syntheticPoolEvidence(filters).evidence,
      source: "synthetic_routes" as const,
    });
  }
  let broadAssigned = false;
  const entries = routes.map((route) => {
    let totalCount = 4_200;
    if (route.kind === "company_cohort") {
      totalCount = 120_000;
    } else if (!broadAssigned) {
      broadAssigned = true;
      totalCount = 180_000;
    }
    return Object.freeze({
      band: classifyStrategyPoolSize(totalCount),
      ...(route.kind === "company_cohort"
        ? {
            companyCohort: Object.freeze({
              companyQuery: route.companyQuery,
              employment: route.employment,
              leftWithinMonths: route.leftWithinMonths,
            }),
          }
        : {}),
      intent: route.intent,
      kind: route.kind,
      routeId: route.childId,
      totalCount,
    });
  });
  return Object.freeze({
    evidence: Object.freeze({
      hardConstraints: (filters as unknown as StrategyFiltersV3)
        .hardConstraints,
      iteration: 1,
      routes: Object.freeze(entries),
      schemaVersion: 1 as const,
      targetRange: Object.freeze({
        maximum: strategyPoolProbePolicyV1.broadPoolAbove,
        minimum: strategyPoolProbePolicyV1.narrowPoolBelow,
      }),
    }),
    source: "measured_routes" as const,
  });
}

const unreachable = async (): Promise<never> => {
  throw new Error("canary_unreachable");
};

type FailedGeneration = Parameters<
  StrategyGenerationStore["failStrategyGeneration"]
>[0];

/** Mirror the production worker with an in-memory store; nothing persists. */
async function runCanaryGeneration(
  input: ExactStrategyGenerationInput,
  generator: StrategyGenerator,
) {
  const jobId = randomUUID();
  let completion: CompleteStrategyGenerationCommand | undefined;
  let failure: FailedGeneration | undefined;
  const store = Object.freeze({
    claimStrategyGeneration: async () => ({
      claim: { aiRunId: randomUUID(), executionAttemptNumber: 1, jobId },
      outcome: "claimed" as const,
    }),
    completeStrategyGeneration: async (
      command: CompleteStrategyGenerationCommand,
    ) => {
      completion = command;
      return {
        criterionCount: command.output.content.criteria.items.length,
        filterCount: command.output.content.filters.hardConstraints.length,
        outcome: "created" as const,
        sourceCount: command.output.grounding.entries.reduce(
          (count, entry) => count + entry.sources.length,
          0,
        ),
        versionId: randomUUID(),
        versionNumber: 1,
      };
    },
    deadLetterStrategyGeneration: unreachable,
    failStrategyGeneration: async (command: FailedGeneration) => {
      failure = command;
      return { jobStatus: "failed" as const, outcome: "failed" as const };
    },
    heartbeatStrategyGeneration: async () => ({
      outcome: "extended" as const,
    }),
    loadStrategyGenerationInput: async () => ({
      input,
      outcome: "loaded" as const,
    }),
    registerStrategyWorkflowRun: unreachable,
  } satisfies StrategyGenerationStore);
  const result = await runStrategyGeneration(store, generator, {
    claimToken: randomUUID(),
    companyId: input.company.id,
    correlationId: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    roleId: input.role.id,
    workflowRunId: `pro-186-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export function strategyGenerationV13CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 2,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyGenerationV13CanaryCase.promptId,
    promptVersion: strategyGenerationV13CanaryCase.promptVersion,
    model: strategyGenerationV13CanaryCase.model,
    mappingContractId: strategyGenerationV13CanaryCase.mappingContractId,
    templateHash: strategyGenerationV13CanaryCase.templateHash,
    schemaHash: strategyGenerationV13CanaryCase.schemaHash,
    criterionClassifier: strategyCriterionEvidenceClassifierVersionV3,
    cases: Object.freeze([
      "initial_generation",
      "pool_evidence_regeneration",
    ] as const),
    semanticChecks: Object.freeze([
      "every_v12_check",
      "at_least_three_search_resolvable_weighted_criteria",
      "location_seniority_and_title_criteria_resolvable",
      "hard_constraints_kept_by_pool_feedback",
      "company_cohort_route_kept_by_pool_feedback",
      "company_cohort_bounds_kept_by_pool_feedback",
    ]),
  });
}

export type StrategyGenerationV13CanaryDependencies = Readonly<{
  /** Called only after every hash pin matches. */
  createGenerator: () => Promise<StrategyGenerator>;
  now: () => number;
  outputSchema: unknown;
}>;

function caseReport(
  label: "initial_generation" | "pool_evidence_regeneration",
  run: Awaited<ReturnType<typeof runCanaryGeneration>>,
  rawOutput: unknown,
  providerCalls: number,
  companyBrainTexts: readonly string[],
  extraFailingChecks: readonly string[] = [],
) {
  const content = run.completion?.output.content;
  const filters = content?.filters;
  const analysis =
    filters === undefined
      ? null
      : analyzeStrategyGenerationCanaryFilters(3, filters);
  const routes =
    filters === undefined
      ? null
      : analyzeStrategyGenerationCanaryRoutes(filters);
  const ranked =
    filters === undefined
      ? null
      : analyzeStrategyGenerationRankedRoutes(filters);
  const cohort =
    filters === undefined
      ? null
      : analyzeStrategyGenerationCompanyCohortRoutes(
          filters,
          companyBrainTexts,
        );
  const criteria =
    content === undefined
      ? null
      : analyzeStrategyCriteriaResolvability(content.criteria);
  const failingChecks = [
    ...(analysis?.failingChecks ?? []),
    ...(routes?.failingChecks ?? []),
    ...(ranked?.failingChecks ?? []),
    ...(cohort?.failingChecks ?? []),
    ...(criteria?.failingChecks ?? []),
    ...extraFailingChecks,
  ];
  const usage = run.completion ?? run.failure;
  // A refused output has no completion; closed route facts from the raw
  // output still explain which route rule it broke.
  const rawFilters =
    content === undefined && isRecord(rawOutput) && isRecord(rawOutput.content)
      ? rawOutput.content.filters
      : undefined;
  return Object.freeze({
    case: label,
    providerCalls,
    outcome: run.result.outcome,
    rawRouteDiagnosis:
      rawFilters === undefined
        ? null
        : Object.freeze({
            routes: analyzeStrategyGenerationCanaryRoutes(rawFilters),
            rankedFailingChecks:
              analyzeStrategyGenerationRankedRoutes(rawFilters).failingChecks,
            companyCohortFailingChecks:
              analyzeStrategyGenerationCompanyCohortRoutes(
                rawFilters,
                companyBrainTexts,
              ).failingChecks,
            routeKinds: Array.isArray((rawFilters as JsonRecord).routes)
              ? ((rawFilters as JsonRecord).routes as unknown[]).map((route) =>
                  isRecord(route) && typeof route.kind === "string"
                    ? route.kind
                    : "?",
                )
              : null,
          }),
    providerErrorCode: run.failure?.errorCode ?? null,
    validationErrorCode: run.result.validationErrorCode,
    semanticAccepted: analysis === null ? null : failingChecks.length === 0,
    failingChecks: Object.freeze(failingChecks),
    warningCodes: run.result.warningCodes,
    usage:
      usage === undefined
        ? null
        : Object.freeze({
            inputTokens: usage.inputTokenCount,
            outputTokens: usage.outputTokenCount,
            status: usage.usageMeasurementStatus,
          }),
    criterionCount: run.result.criterionCount,
    sourceCount: run.result.sourceCount,
    criteria,
    filters:
      analysis === null || routes === null || ranked === null || cohort === null
        ? null
        : Object.freeze({
            routeCount: routes.routeCount,
            routeSorts: routes.routeSorts,
            routeShares: routes.routeShares,
            rankedRouteCount: ranked.rankedRouteCount,
            filteredRouteCount: ranked.filteredRouteCount,
            filteredSorts: ranked.filteredSorts,
            exclusionFamiliesComplete: ranked.exclusionFamiliesComplete,
            relocationRoute: ranked.relocationRoute,
            companyCohort: cohort,
            routesWithCurrentTitleAnchor: analysis.routesWithCurrentTitleAnchor,
            locationBounded: analysis.locationBounded,
            hardConstraintCount: analysis.hardConstraintCount,
          }),
    hardLeafPartition:
      rawOutput === undefined
        ? null
        : diagnoseStrategyGenerationHardLeafPartition(rawOutput),
    filterDiagnosis:
      rawOutput === undefined
        ? null
        : diagnoseStrategyGenerationFilters(3, rawOutput),
    passed:
      run.result.outcome === "completed" &&
      analysis !== null &&
      failingChecks.length === 0,
  });
}

/** Two provider calls; results are closed tokens, counts and usage only. */
export async function executeStrategyGenerationV13Canary(
  dependencies: StrategyGenerationV13CanaryDependencies,
) {
  const pins = verifyStrategyGenerationV13CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyGenerationV13CanaryCase.promptId,
    promptVersion: strategyGenerationV13CanaryCase.promptVersion,
    model: strategyGenerationV13CanaryCase.model,
    templateHash: strategyGenerationV13CanaryCase.templateHash,
    schemaHash: strategyGenerationV13CanaryCase.schemaHash,
    templateHashMatched: pins.templateHashMatched,
    schemaHashMatched: pins.schemaHashMatched,
  } as const;
  if (!pins.templateHashMatched || !pins.schemaHashMatched)
    return Object.freeze({
      ...base,
      outcome: "hash_pin_mismatch" as const,
      providerCalls: 0,
      cases: Object.freeze([]),
    });
  const pin = Object.freeze({
    canaryCase: strategyGenerationV13CanaryCase,
    outputSchema: pins.outputSchema,
    schemaHashMatched: true,
    template: pins.template,
    templateHashMatched: true,
  }) as unknown as StrategyGenerationCanaryPin;
  const generator = await dependencies.createGenerator();
  let rawOutput: unknown;
  let caseCalls = 0;
  const counted: StrategyGenerator = Object.freeze({
    generate: async (generationInput: ExactStrategyGenerationInput) => {
      caseCalls += 1;
      rawOutput = undefined;
      const outcome = await generator.generate(generationInput);
      // Held in memory only for closed-count diagnostics below.
      if (outcome.outcome === "succeeded") rawOutput = outcome.output;
      return outcome;
    },
  });

  // The v12 input: the NYC senior-IC Role Brain and a Company Brain naming
  // synthetic competitors and a talent source.
  const initialInput = await buildStrategyGenerationV12CanaryInput(
    pin,
    dependencies.now(),
  );
  const companyBrainTexts = initialInput.companyBrain.items.map(
    (item) => item.text,
  );
  const initial = await runCanaryGeneration(initialInput, counted);
  const initialReport = caseReport(
    "initial_generation",
    initial,
    rawOutput,
    caseCalls,
    companyBrainTexts,
  );
  const previousFilters = initial.completion?.output.content.filters;
  const measured = stableCohortPoolEvidence(previousFilters);

  caseCalls = 0;
  const regenerationInput = Object.freeze({
    ...initialInput,
    poolEvidence: measured.evidence,
  }) as ExactStrategyGenerationInput;
  const regeneration = await runCanaryGeneration(regenerationInput, counted);
  const nextFilters = regeneration.completion?.output.content.filters;
  const unchanged =
    nextFilters === undefined
      ? null
      : hardConstraintsUnchanged(previousFilters, nextFilters);
  const cohortKept =
    nextFilters === undefined
      ? null
      : companyCohortRouteKept(previousFilters, nextFilters);
  const boundsHeld =
    nextFilters === undefined
      ? null
      : companyCohortBoundsHeld(previousFilters, nextFilters);
  const regenerationReport = caseReport(
    "pool_evidence_regeneration",
    regeneration,
    rawOutput,
    caseCalls,
    companyBrainTexts,
    [
      ...(unchanged === false ? ["hard_constraints_changed"] : []),
      ...(cohortKept === false ? ["company_cohort_route_dropped"] : []),
      ...(boundsHeld === false ? ["company_cohort_bounds_changed"] : []),
      ...(boundsHeld === null && nextFilters !== undefined
        ? ["company_cohort_bounds_unmeasured"]
        : []),
    ],
  );
  const cases = [
    initialReport,
    Object.freeze({
      ...regenerationReport,
      poolEvidenceSource: measured.source,
      poolEvidenceBands: measured.evidence.routes.map((route) =>
        Object.freeze({ band: route.band, kind: route.kind ?? null }),
      ),
      hardConstraintsUnchanged: unchanged,
      hardConstraintPreservation:
        nextFilters === undefined
          ? null
          : diagnoseHardConstraintPreservation(previousFilters, nextFilters),
      companyCohortRouteKept: cohortKept,
      companyCohortBoundsHeld: boundsHeld,
      companyCohortChangedFields:
        nextFilters === undefined
          ? null
          : companyCohortChangedFields(previousFilters, nextFilters),
    }),
  ];
  return Object.freeze({
    ...base,
    outcome: cases.every((item) => item.passed)
      ? ("under_test_passed" as const)
      : ("under_test_failed" as const),
    providerCalls:
      initialReport.providerCalls + regenerationReport.providerCalls,
    cases: Object.freeze(cases),
  });
}
