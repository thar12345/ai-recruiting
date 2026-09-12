import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  runStrategyGeneration,
  type CompleteStrategyGenerationCommand,
  type ExactStrategyGenerationInput,
  type StrategyGenerationStore,
  type StrategyGenerator,
} from "@provena/application";
import { strategyCrustdataMappingContractIdV3 } from "@provena/contracts";
import { strategyCompanyCohortLimitMaximumV3 } from "@provena/domain";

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
  buildStrategyGenerationV11CanaryInput,
  diagnoseHardConstraintPreservation,
  hardConstraintsUnchanged,
  reviewedStrategyGenerationV11Template,
} from "./strategy-generation-v11-canary-core.ts";

/**
 * The reviewed company-first generation prompt under test. Pins are the
 * immutable prompt-row constants; a canary never sends bytes that do not
 * reproduce them.
 */
export const strategyGenerationV12CanaryCase = Object.freeze({
  caseId: "strategy-generation-v12-nyc-senior-ic-company-cohort-routes",
  filtersSchemaVersion: 3,
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  promptId: "a4000000-0000-4000-8000-000000000015",
  promptVersion: 12,
  schemaHash:
    "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
  templateHash:
    "3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a",
} as const);

const companyCohortPromptFile =
  "20260912170200_seed_strategy_company_cohort_prompts.sql";

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v12 bytes from v11 and the company-first amendment. */
export function reviewedStrategyGenerationV12Template(): string {
  return (
    reviewedStrategyGenerationV11Template() +
    migrationPiece(
      companyCohortPromptFile,
      "strategy_generation_prompt_v12_amendment",
    )
  );
}

export type StrategyGenerationV12CanaryPins = Readonly<{
  outputSchema: unknown;
  schemaHashMatched: boolean;
  template: string | null;
  templateHashMatched: boolean;
}>;

export function verifyStrategyGenerationV12CanaryPins(
  outputSchema: unknown,
): StrategyGenerationV12CanaryPins {
  let template: string | null;
  try {
    template = reviewedStrategyGenerationV12Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyGenerationV12CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyGenerationV12CanaryCase.templateHash,
  });
}

// Synthetic Company Brain facts only. The company names are fictional sample
// brands, not real companies, and no provider identifier appears anywhere.
const cohortCompanyFacts = Object.freeze([
  [
    "what_they_do",
    "Builds payment infrastructure APIs for software companies.",
  ],
  [
    "competitor",
    "Competes for payments API customers with Northwind Ledger and Tailspin Payments.",
  ],
  [
    "talent_source",
    "Backend engineers often join from Fabrikam Payments after it was acquired.",
  ],
] as const);

function cohortCompanyBrainItems() {
  const ordinals = new Map<string, number>();
  return Object.freeze(
    cohortCompanyFacts.map(([section, text], index) => {
      const ordinal = ordinals.get(section) ?? 0;
      ordinals.set(section, ordinal + 1);
      return Object.freeze({
        contentChecksum: sha256Text(text),
        coordinates: null,
        ordinal,
        section,
        sourceKey: `company_source_${String(index + 1).padStart(3, "0")}`,
        text,
      });
    }),
  );
}

/** The v11 ranked-route worker input with a Company Brain naming competitors. */
export async function buildStrategyGenerationV12CanaryInput(
  pin: StrategyGenerationCanaryPin,
  now: number,
): Promise<ExactStrategyGenerationInput> {
  const base = await buildStrategyGenerationV11CanaryInput(pin, now);
  return Object.freeze({
    ...base,
    companyBrain: Object.freeze({
      ...base.companyBrain,
      coverage: Object.freeze({
        ...base.companyBrain.coverage,
        competitor: "supported" as const,
        talent_source: "supported" as const,
      }),
      items: cohortCompanyBrainItems(),
    }),
  }) as ExactStrategyGenerationInput;
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export type StrategyGenerationCompanyCohortAnalysis = Readonly<{
  cohortRouteCount: number;
  employments: readonly string[];
  anchorCounts: Readonly<{
    companyDomains: number;
    companyNames: number;
    industries: number;
  }> | null;
  boundsUsed: readonly string[];
  companyLimit: number | null;
  namesGrounded: boolean | null;
  domainsGrounded: boolean | null;
  providerIdentifierFree: boolean;
  failingChecks: readonly string[];
}>;

const providerIdentifierPattern =
  /company_id|crustdata|linkedin\.com\/company|\bcompany\/\d+/iu;

/**
 * Closed-token review of the v12 company-first requirements. Company names
 * are matched against the synthetic Company Brain and never emitted.
 */
export function analyzeStrategyGenerationCompanyCohortRoutes(
  filters: unknown,
  companyBrainTexts: readonly string[],
): StrategyGenerationCompanyCohortAnalysis {
  const routes =
    isRecord(filters) && Array.isArray(filters.routes)
      ? filters.routes.filter(isRecord)
      : [];
  const cohorts = routes.filter((route) => route.kind === "company_cohort");
  const cohort = cohorts[0];
  const query = isRecord(cohort?.companyQuery) ? cohort.companyQuery : null;
  const names = strings(query?.companyNames);
  const domains = strings(query?.companyDomains);
  const industries = strings(query?.industries);
  const corpus = companyBrainTexts.join("\n").toLowerCase();
  const employment = (value: unknown) =>
    value === "current" || value === "recently_left" ? value : "?";
  const variantValid =
    cohort !== undefined &&
    ((cohort.employment === "current" && cohort.leftWithinMonths === null) ||
      (cohort.employment === "recently_left" &&
        typeof cohort.leftWithinMonths === "number" &&
        Number.isInteger(cohort.leftWithinMonths) &&
        cohort.leftWithinMonths >= 1 &&
        cohort.leftWithinMonths <= 24));
  const companyLimit =
    typeof query?.companyLimit === "number" ? query.companyLimit : null;
  const namesGrounded =
    query === null
      ? null
      : names.every(
          (name) => !/^\d+$/u.test(name) && corpus.includes(name.toLowerCase()),
        );
  const domainsGrounded =
    query === null
      ? null
      : domains.every((domain) => corpus.includes(domain.toLowerCase()));
  const providerIdentifierFree =
    !providerIdentifierPattern.test(JSON.stringify(filters ?? null)) &&
    names.every((name) => !/^\d+$/u.test(name));
  const boundsUsed =
    query === null
      ? []
      : [
          "acquisitionStatus",
          "headcountGrowth",
          "headcountTotal",
          "lastFundraiseBeforeMonths",
        ].filter((key) => query[key] !== null && query[key] !== undefined);
  const failingChecks = [
    ...(cohorts.length === 1 ? [] : ["company_cohort_route_count_not_one"]),
    ...(cohort === undefined || variantValid
      ? []
      : ["company_cohort_variant_invalid"]),
    ...(query === null || names.length + domains.length + industries.length > 0
      ? []
      : ["company_cohort_anchor_missing"]),
    ...(namesGrounded === false || domainsGrounded === false
      ? ["company_cohort_companies_ungrounded"]
      : []),
    ...(providerIdentifierFree ? [] : ["company_cohort_provider_identifier"]),
    ...(query === null ||
    (companyLimit !== null &&
      Number.isInteger(companyLimit) &&
      companyLimit >= 1 &&
      companyLimit <= strategyCompanyCohortLimitMaximumV3)
      ? []
      : ["company_cohort_limit_invalid"]),
  ];
  return Object.freeze({
    cohortRouteCount: cohorts.length,
    employments: Object.freeze(
      cohorts.map((route) => employment(route.employment)),
    ),
    anchorCounts:
      query === null
        ? null
        : Object.freeze({
            companyDomains: domains.length,
            companyNames: names.length,
            industries: industries.length,
          }),
    boundsUsed: Object.freeze(boundsUsed),
    companyLimit,
    namesGrounded,
    domainsGrounded,
    providerIdentifierFree,
    failingChecks: Object.freeze(failingChecks),
  });
}

/** Whether a regeneration kept the measured company cohort route. */
export function companyCohortRouteKept(
  previousFilters: unknown,
  nextFilters: unknown,
): boolean | null {
  const cohortChildren = (filters: unknown) =>
    isRecord(filters) && Array.isArray(filters.routes)
      ? filters.routes
          .filter(isRecord)
          .filter((route) => route.kind === "company_cohort")
          .map((route) => route.childId)
      : null;
  const before = cohortChildren(previousFilters);
  const after = cohortChildren(nextFilters);
  if (before === null || after === null || before.length === 0) return null;
  return after.length === before.length;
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
    workflowRunId: `a5-24-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export function strategyGenerationV12CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 2,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyGenerationV12CanaryCase.promptId,
    promptVersion: strategyGenerationV12CanaryCase.promptVersion,
    model: strategyGenerationV12CanaryCase.model,
    mappingContractId: strategyGenerationV12CanaryCase.mappingContractId,
    templateHash: strategyGenerationV12CanaryCase.templateHash,
    schemaHash: strategyGenerationV12CanaryCase.schemaHash,
    cases: Object.freeze([
      "initial_generation",
      "pool_evidence_regeneration",
    ] as const),
    semanticChecks: Object.freeze([
      "every_v11_check",
      "one_company_cohort_route",
      "company_cohort_variant_valid",
      "company_cohort_anchor_present",
      "company_cohort_companies_grounded_in_company_brain",
      "no_provider_company_identifier",
      "company_cohort_limit_at_most_fifty",
      "company_cohort_route_kept_by_pool_feedback",
    ]),
  });
}

export type StrategyGenerationV12CanaryDependencies = Readonly<{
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
  const filters = run.completion?.output.content.filters;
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
  const failingChecks = [
    ...(analysis?.failingChecks ?? []),
    ...(routes?.failingChecks ?? []),
    ...(ranked?.failingChecks ?? []),
    ...(cohort?.failingChecks ?? []),
    ...extraFailingChecks,
  ];
  const usage = run.completion ?? run.failure;
  return Object.freeze({
    case: label,
    providerCalls,
    outcome: run.result.outcome,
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
export async function executeStrategyGenerationV12Canary(
  dependencies: StrategyGenerationV12CanaryDependencies,
) {
  const pins = verifyStrategyGenerationV12CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyGenerationV12CanaryCase.promptId,
    promptVersion: strategyGenerationV12CanaryCase.promptVersion,
    model: strategyGenerationV12CanaryCase.model,
    templateHash: strategyGenerationV12CanaryCase.templateHash,
    schemaHash: strategyGenerationV12CanaryCase.schemaHash,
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
    canaryCase: strategyGenerationV12CanaryCase,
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
  const measured = syntheticPoolEvidence(previousFilters);
  // Production pool evidence carries the measured candidate's exact hard
  // constraints and each route's kind, so the canary sends them the same way.
  const previousKinds = new Map(
    (previousFilters?.schemaVersion === 3
      ? (previousFilters.routes ?? [])
      : []
    ).map((route) => [route.childId, route.kind] as const),
  );
  const evidence =
    previousFilters === undefined
      ? measured.evidence
      : Object.freeze({
          ...measured.evidence,
          hardConstraints: previousFilters.hardConstraints,
          routes: Object.freeze(
            measured.evidence.routes.map((route) => {
              const kind =
                route.routeId === null
                  ? undefined
                  : previousKinds.get(route.routeId);
              return Object.freeze(
                kind === undefined ? route : { ...route, kind },
              );
            }),
          ),
        });

  caseCalls = 0;
  const regenerationInput = Object.freeze({
    ...initialInput,
    poolEvidence: evidence,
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
  const regenerationReport = caseReport(
    "pool_evidence_regeneration",
    regeneration,
    rawOutput,
    caseCalls,
    companyBrainTexts,
    [
      ...(unchanged === false ? ["hard_constraints_changed"] : []),
      ...(cohortKept === false ? ["company_cohort_route_dropped"] : []),
    ],
  );
  const cases = [
    initialReport,
    Object.freeze({
      ...regenerationReport,
      poolEvidenceSource: measured.source,
      poolEvidenceBands: evidence.routes.map((route) => route.band),
      hardConstraintsUnchanged: unchanged,
      hardConstraintPreservation:
        nextFilters === undefined
          ? null
          : diagnoseHardConstraintPreservation(previousFilters, nextFilters),
      companyCohortRouteKept: cohortKept,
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
