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
import { strategyCrustdataMappingContractIdV3 } from "@provena/contracts";
import {
  classifyStrategyCriterionEvidence,
  strategyCriterionEvidenceClassifierVersionV4,
} from "@provena/domain";

import {
  analyzeStrategyGenerationCanaryFilters,
  diagnoseStrategyGenerationFilters,
  postgresJsonbText,
  sha256Text,
  type StrategyGenerationCanaryPin,
} from "./strategy-generation-v9-canary-core.ts";
import { analyzeStrategyGenerationCanaryRoutes } from "./strategy-generation-v10-canary-core.ts";
import {
  analyzeStrategyGenerationRankedRoutes,
  hardConstraintsUnchanged,
} from "./strategy-generation-v11-canary-core.ts";
import {
  analyzeStrategyGenerationCompanyCohortRoutes,
  companyCohortRouteKept,
} from "./strategy-generation-v12-canary-core.ts";
import {
  companyCohortBoundsHeld,
  companyCohortChangedFields,
} from "./strategy-generation-v13-canary-core.ts";
import {
  analyzeAntiPatternCoverage,
  analyzeCompanyCohortChildren,
  analyzeCoverageKept,
  buildStrategyGenerationV14CanaryInput,
  coverageCriteriaOf,
  coveragePoolEvidence,
  diagnoseCorrelationGroup,
  diagnoseGrounding,
  reviewedStrategyGenerationV14Template,
} from "./strategy-generation-v14-canary-core.ts";

/**
 * The reviewed PRO-210 generation prompt under test. Pins are the immutable
 * prompt-row constants; a canary never sends bytes that do not reproduce them.
 */
export const strategyGenerationV15CanaryCase = Object.freeze({
  caseId: "strategy-generation-v15-profile-stated-criteria",
  filtersSchemaVersion: 3,
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  promptId: "a4000000-0000-4000-8000-000000000021",
  promptVersion: 15,
  schemaHash:
    "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
  templateHash:
    "f123379f7ee42e37224a705e39dcc6a13e450ca350d07b3b5ce1fb4d31fc6159",
} as const);

const v15PromptFile = "20260913180200_seed_strategy_generation_v15_prompts.sql";

export function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v15 bytes from v14 and the PRO-210 amendment. */
export function reviewedStrategyGenerationV15Template(): string {
  return (
    reviewedStrategyGenerationV14Template() +
    migrationPiece(v15PromptFile, "strategy_generation_prompt_v15_amendment")
  );
}

export function verifyStrategyGenerationV15CanaryPins(outputSchema: unknown) {
  let template: string | null;
  try {
    template = reviewedStrategyGenerationV15Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyGenerationV15CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyGenerationV15CanaryCase.templateHash,
  });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The structural requirements the String AI re-run left unknown for most
 * enriched profiles, restated as synthetic Role Brain must-haves.
 */
export const strategyGenerationV15StructuralRequirements = Object.freeze([
  "Has shipped applied AI or LLM-powered product features to production users.",
  "Has built web data collection systems that gather data from many websites.",
  "Builds reliable asynchronous job processing and queue-based backend systems.",
  "Thrives owning a product end to end on a small team.",
] as const);

/** The v14 input plus the four structural requirements as must-haves. */
export async function buildStrategyGenerationV15CanaryInput(
  pin: StrategyGenerationCanaryPin,
  now: number,
): Promise<ExactStrategyGenerationInput> {
  const base = await buildStrategyGenerationV14CanaryInput(pin, now);
  const mustHaveOrdinal = base.roleBrain.items.filter(
    (item) => item.section === "must_have",
  ).length;
  return Object.freeze({
    ...base,
    roleBrain: Object.freeze({
      ...base.roleBrain,
      items: Object.freeze([
        ...base.roleBrain.items,
        ...strategyGenerationV15StructuralRequirements.map((text, index) =>
          Object.freeze({
            contentChecksum: sha256Text(text),
            coordinates: null,
            ordinal: mustHaveOrdinal + index,
            section: "must_have" as const,
            sourceKey: `role_source_${String(base.roleBrain.items.length + index + 1).padStart(3, "0")}`,
            text,
          }),
        ),
      ]),
    }),
  }) as ExactStrategyGenerationInput;
}

function tokens(text: string): string {
  return ` ${text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim()} `;
}

/**
 * Words that name a fact a Search snapshot or an enriched profile states:
 * titles, seniority, tenure, company size, stage and status, listed skills
 * and technologies, role descriptions and education. This is a canary
 * heuristic, not a scoring rule: a criterion naming none of them (ownership,
 * judgment, a small team) is one enriched profiles rarely decide.
 */
export const strategyProfileStatedEvidenceAnchors = Object.freeze([
  "acquired",
  "airflow",
  "aws",
  "azure",
  "backend",
  "bachelor",
  "company size",
  "crawler",
  "crawlers",
  "crawling",
  "degree",
  "describe",
  "described",
  "describes",
  "description",
  "descriptions",
  "distributed systems",
  "education",
  "employees",
  "fintech",
  "funded",
  "funding",
  "gcp",
  "go",
  "golang",
  "headcount",
  "industries",
  "industry",
  "java",
  "javascript",
  "kafka",
  "kubernetes",
  "listed",
  "lists",
  "llm",
  "llms",
  "machine learning",
  "payments",
  "pipeline",
  "pipelines",
  "postgres",
  "python",
  "queue",
  "queues",
  "react",
  "role description",
  "rust",
  "scraper",
  "scrapers",
  "scraping",
  "series a",
  "series b",
  "seed",
  "skill",
  "skills",
  "spark",
  "sql",
  "startup",
  "startups",
  "tenure",
  "title",
  "titles",
  "typescript",
  "university",
  "years",
] as const);

export function strategyCriterionIsProfileStated(
  criterion: Readonly<{ description: string; label: string }>,
): boolean {
  // A criterion the classifier ties to any structured kind (title, seniority,
  // tenure, company size, status or industry, education, location) names a
  // stated fact even when it also carries prose. Closed canary diagnostics
  // showed industry and payments-domain criteria were misread as qualities.
  const profile = classifyStrategyCriterionEvidence(
    criterion,
    strategyCriterionEvidenceClassifierVersionV4,
  );
  if (
    profile.resolvableOnSearch ||
    profile.evidenceKinds.some((kind) => kind !== "prose")
  )
    return true;
  const text = tokens(`${criterion.label} ${criterion.description}`);
  return strategyProfileStatedEvidenceAnchors.some((anchor) =>
    text.includes(` ${anchor} `),
  );
}

/**
 * A fixed diagnostic vocabulary for a criterion the heuristic reads as
 * quality-only: working-style words, and domain words that might name a
 * stated fact the anchors miss. Only the matched tokens from this list leave
 * the analysis, never a label or description.
 */
export const strategyQualityOnlyDiagnosticTokens = Object.freeze([
  "ai",
  "api",
  "apis",
  "async",
  "asynchronous",
  "collaboration",
  "data",
  "end to end",
  "experience",
  "infrastructure",
  "judgment",
  "ownership",
  "product",
  "production",
  "reliability",
  "reliable",
  "services",
  "small team",
  "systems",
  "team",
] as const);

/**
 * Classifier-v4 Search resolvability and the profile-stated heuristic for
 * every weighted criterion. Only counts, closed kinds and fixed diagnostic
 * tokens leave it.
 */
export function analyzeProfileStatedCriteria(criteria: unknown) {
  const items =
    isRecord(criteria) && Array.isArray(criteria.items)
      ? criteria.items.filter(isRecord)
      : [];
  const weighted = items
    .filter((item) => item.effect === "positive" || item.effect === "penalty")
    .map((item) => {
      const criterion = {
        description:
          typeof item.description === "string" ? item.description : "",
        label: typeof item.label === "string" ? item.label : "",
      };
      const profile = classifyStrategyCriterionEvidence(
        criterion,
        strategyCriterionEvidenceClassifierVersionV4,
      );
      const text = tokens(`${criterion.label} ${criterion.description}`);
      return Object.freeze({
        effect: item.effect,
        kinds: profile.evidenceKinds,
        resolvableOnSearch: profile.resolvableOnSearch,
        profileStated: strategyCriterionIsProfileStated(criterion),
        screeningNote: tokens(criterion.description).includes(
          " confirm at screening ",
        ),
        diagnosticTokens: Object.freeze(
          strategyQualityOnlyDiagnosticTokens.filter((token) =>
            text.includes(` ${token} `),
          ),
        ),
      });
    });
  const resolvable = weighted.filter((item) => item.resolvableOnSearch);
  const kinds = new Set(resolvable.flatMap((item) => item.kinds));
  const positive = weighted.filter((item) => item.effect === "positive");
  const enrichable = weighted.filter((item) => item.profileStated);
  const positiveQualityOnly = positive.filter((item) => !item.profileStated);
  return Object.freeze({
    classifierVersion: strategyCriterionEvidenceClassifierVersionV4,
    weightedCount: weighted.length,
    positiveCount: positive.length,
    searchResolvableCount: resolvable.length,
    enrichableCount: enrichable.length,
    positiveQualityOnlyCount: positiveQualityOnly.length,
    // Closed classifier kinds and fixed diagnostic tokens only, so a
    // quality-only criterion can be diagnosed without its label or
    // description leaving the analysis.
    positiveQualityOnlyKinds: Object.freeze(
      positiveQualityOnly.map((item) => Object.freeze([...item.kinds])),
    ),
    positiveQualityOnlyTokens: Object.freeze(
      positiveQualityOnly.map((item) => item.diagnosticTokens),
    ),
    screeningNoteCount: weighted.filter((item) => item.screeningNote).length,
    failingChecks: Object.freeze([
      ...(resolvable.length >= 3
        ? []
        : ["search_resolvable_criteria_below_three"]),
      ...(kinds.has("location") ? [] : ["location_criterion_not_resolvable"]),
      ...(kinds.has("seniority") ? [] : ["seniority_criterion_not_resolvable"]),
      ...(kinds.has("title") ? [] : ["title_criterion_not_resolvable"]),
      ...(positiveQualityOnly.length === 0
        ? []
        : ["positive_criterion_not_profile_stated"]),
    ]),
  });
}

type Output = CompleteStrategyGenerationCommand["output"];

/** Whether every Role Brain must-have is still cited by some grounding entry. */
export function analyzeRequirementCitations(
  input: ExactStrategyGenerationInput,
  output: Output,
) {
  const cited = new Set(
    output.grounding.entries.flatMap((entry) =>
      entry.sources.map((source) => source.sourceKey),
    ),
  );
  const required = input.roleBrain.items.filter(
    (item) => item.section === "must_have",
  );
  const uncited = required.filter((item) => !cited.has(item.sourceKey));
  return Object.freeze({
    required: required.length,
    cited: required.length - uncited.length,
    failingChecks: Object.freeze(
      uncited.length === 0 ? [] : ["role_requirement_uncited"],
    ),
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
    workflowRunId: `pro-210-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export const strategyGenerationV15CanaryCases = Object.freeze([
  "initial_generation",
  "pool_evidence_regeneration",
  "refusal_retry",
] as const);
type CaseLabel = (typeof strategyGenerationV15CanaryCases)[number];

export function strategyGenerationV15CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 3,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyGenerationV15CanaryCase.promptId,
    promptVersion: strategyGenerationV15CanaryCase.promptVersion,
    model: strategyGenerationV15CanaryCase.model,
    mappingContractId: strategyGenerationV15CanaryCase.mappingContractId,
    templateHash: strategyGenerationV15CanaryCase.templateHash,
    schemaHash: strategyGenerationV15CanaryCase.schemaHash,
    criterionClassifier: strategyCriterionEvidenceClassifierVersionV4,
    antiPatternCount: 4,
    structuralRequirementCount:
      strategyGenerationV15StructuralRequirements.length,
    cases: strategyGenerationV15CanaryCases,
    semanticChecks: Object.freeze([
      "every_v14_check",
      "no_validation_refusal",
      "search_resolvable_location_seniority_and_title_criteria_under_classifier_v4",
      "every_positive_criterion_names_a_profile_stated_fact",
      "every_must_have_still_cited",
    ]),
  });
}

export type StrategyGenerationV15CanaryDependencies = Readonly<{
  /** Called only after every hash pin matches. */
  createGenerator: () => Promise<StrategyGenerator>;
  now: () => number;
  outputSchema: unknown;
}>;

function caseReport(
  label: CaseLabel,
  input: ExactStrategyGenerationInput,
  run: Awaited<ReturnType<typeof runCanaryGeneration>>,
  rawOutput: unknown,
  providerCalls: number,
  extraFailingChecks: readonly string[] = [],
  coverage: NonNullable<
    StrategyGenerationPoolEvidenceV1["coverageCriteria"]
  > | null = null,
) {
  const companyBrainTexts = input.companyBrain.items.map((item) => item.text);
  const output = run.completion?.output;
  const content = output?.content;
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
      : analyzeProfileStatedCriteria(content.criteria);
  const citations =
    output === undefined ? null : analyzeRequirementCitations(input, output);
  const antiPatterns =
    output === undefined ? null : analyzeAntiPatternCoverage(input, output);
  const coverageKept =
    output === undefined || coverage === null
      ? null
      : analyzeCoverageKept(coverage, output);
  const cohortChildren =
    filters === undefined ? null : analyzeCompanyCohortChildren(filters);
  const filterDiagnosis =
    rawOutput === undefined || output !== undefined
      ? null
      : diagnoseStrategyGenerationFilters(3, rawOutput);
  const failingChecks = [
    ...(analysis?.failingChecks ?? []),
    ...(routes?.failingChecks ?? []),
    ...(ranked?.failingChecks ?? []),
    ...(cohort?.failingChecks ?? []),
    ...(criteria?.failingChecks ?? []),
    ...(citations?.failingChecks ?? []),
    ...(antiPatterns?.failingChecks ?? []),
    ...(coverageKept?.failingChecks ?? []),
    ...(cohortChildren?.failingChecks ?? []),
    ...(run.result.validationErrorCode === null ? [] : ["validation_refused"]),
    ...extraFailingChecks,
  ];
  const usage = run.completion ?? run.failure;
  return Object.freeze({
    case: label,
    providerCalls,
    outcome: run.result.outcome,
    providerErrorCode: run.failure?.errorCode ?? null,
    validationErrorCode: run.result.validationErrorCode,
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
    criteria,
    citations,
    antiPatterns,
    coverageKept,
    cohortChildren,
    filters:
      analysis === null || routes === null || ranked === null || cohort === null
        ? null
        : Object.freeze({
            routeCount: routes.routeCount,
            routeShares: routes.routeShares,
            rankedRouteCount: ranked.rankedRouteCount,
            filteredRouteCount: ranked.filteredRouteCount,
            exclusionFamiliesComplete: ranked.exclusionFamiliesComplete,
            relocationRoute: ranked.relocationRoute,
            companyCohortRouteCount: cohort.cohortRouteCount,
            companyCohortBoundsUsed: cohort.boundsUsed,
            locationBounded: analysis.locationBounded,
            hardConstraintCount: analysis.hardConstraintCount,
          }),
    filterDiagnosis,
    correlationDiagnosis:
      filterDiagnosis?.code === "strategy_employment_correlation_required"
        ? diagnoseCorrelationGroup(rawOutput, filterDiagnosis.path)
        : null,
    groundingDiagnosis:
      rawOutput === undefined || output !== undefined
        ? null
        : diagnoseGrounding(input, rawOutput),
    passed:
      run.result.outcome === "completed" &&
      analysis !== null &&
      failingChecks.length === 0,
  });
}

function regenerationChecks(
  previousFilters: unknown,
  nextFilters: unknown,
  measuredSource: "measured_routes" | "synthetic_routes",
) {
  if (nextFilters === undefined) return [];
  const unchanged = hardConstraintsUnchanged(previousFilters, nextFilters);
  const cohortKept = companyCohortRouteKept(previousFilters, nextFilters);
  const boundsHeld = companyCohortBoundsHeld(previousFilters, nextFilters);
  return [
    ...(measuredSource === "synthetic_routes"
      ? ["coverage_seed_unavailable"]
      : []),
    ...(unchanged === false ? ["hard_constraints_changed"] : []),
    ...(cohortKept === false ? ["company_cohort_route_dropped"] : []),
    ...(boundsHeld === false ? ["company_cohort_bounds_changed"] : []),
    ...(boundsHeld === null ? ["company_cohort_bounds_unmeasured"] : []),
  ];
}

/** Three provider calls; results are closed tokens, counts and usage only. */
export async function executeStrategyGenerationV15Canary(
  dependencies: StrategyGenerationV15CanaryDependencies,
) {
  const pins = verifyStrategyGenerationV15CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyGenerationV15CanaryCase.promptId,
    promptVersion: strategyGenerationV15CanaryCase.promptVersion,
    model: strategyGenerationV15CanaryCase.model,
    templateHash: strategyGenerationV15CanaryCase.templateHash,
    schemaHash: strategyGenerationV15CanaryCase.schemaHash,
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
    canaryCase: strategyGenerationV15CanaryCase,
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

  const initialInput = await buildStrategyGenerationV15CanaryInput(
    pin,
    dependencies.now(),
  );
  const initial = await runCanaryGeneration(initialInput, counted);
  const initialReport = caseReport(
    "initial_generation",
    initialInput,
    initial,
    rawOutput,
    caseCalls,
  );
  const seed = initial.completion?.output;
  const previousFilters = seed?.content.filters;
  const coverage = seed === undefined ? [] : coverageCriteriaOf(seed);
  const measured = coveragePoolEvidence(previousFilters, coverage);

  caseCalls = 0;
  const regenerationInput = Object.freeze({
    ...initialInput,
    poolEvidence: measured.evidence,
  }) as ExactStrategyGenerationInput;
  const regeneration = await runCanaryGeneration(regenerationInput, counted);
  const regenerationReport = caseReport(
    "pool_evidence_regeneration",
    regenerationInput,
    regeneration,
    rawOutput,
    caseCalls,
    regenerationChecks(
      previousFilters,
      regeneration.completion?.output.content.filters,
      measured.source,
    ),
    coverage,
  );

  caseCalls = 0;
  const retryInput = Object.freeze({
    ...initialInput,
    poolEvidence: Object.freeze({ ...measured.evidence, iteration: 2 }),
    previousRefusal: Object.freeze({
      iteration: 1,
      validationErrorCode: "strategy_anti_pattern_coverage_invalid" as const,
    }),
  }) as ExactStrategyGenerationInput;
  const retry = await runCanaryGeneration(retryInput, counted);
  const retryReport = caseReport(
    "refusal_retry",
    retryInput,
    retry,
    rawOutput,
    caseCalls,
    regenerationChecks(
      previousFilters,
      retry.completion?.output.content.filters,
      measured.source,
    ),
    coverage,
  );

  const cases = [
    initialReport,
    Object.freeze({
      ...regenerationReport,
      poolEvidenceSource: measured.source,
      coverageCriteriaCount: coverage.length,
      companyCohortChangedFields:
        regeneration.completion === undefined
          ? null
          : companyCohortChangedFields(
              previousFilters,
              regeneration.completion.output.content.filters,
            ),
    }),
    retryReport,
  ];
  return Object.freeze({
    ...base,
    outcome: cases.every((item) => item.passed)
      ? ("under_test_passed" as const)
      : ("under_test_failed" as const),
    providerCalls: cases.reduce((total, item) => total + item.providerCalls, 0),
    cases: Object.freeze(cases),
  });
}
