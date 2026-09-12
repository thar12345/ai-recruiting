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
import { canonicalStrategyJson } from "@provena/domain";

import {
  analyzeStrategyGenerationCanaryFilters,
  buildStrategyGenerationCanaryInput,
  diagnoseStrategyGenerationFilters,
  diagnoseStrategyGenerationHardLeafPartition,
  postgresJsonbText,
  sha256Text,
  type StrategyGenerationCanaryPin,
} from "./strategy-generation-v9-canary-core.ts";
import {
  analyzeStrategyGenerationCanaryRoutes,
  diagnoseStrategyGenerationRegeneration,
  reviewedStrategyGenerationV10Template,
  syntheticPoolEvidence,
} from "./strategy-generation-v10-canary-core.ts";

/**
 * The reviewed ranked-route generation prompt under test. Pins are the
 * immutable prompt-row constants; a canary never sends bytes that do not
 * reproduce them.
 */
export const strategyGenerationV11CanaryCase = Object.freeze({
  caseId: "strategy-generation-v11-nyc-senior-ic-ranked-routes",
  filtersSchemaVersion: 3,
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  promptId: "a4000000-0000-4000-8000-000000000013",
  promptVersion: 11,
  schemaHash:
    "46d2f6dc41851cbe2bbcff773253e9c90602a7302bac75fdfc1371fcadf1bf95",
  templateHash:
    "ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8",
} as const);

const rankedRoutePromptFile =
  "20260912140200_seed_strategy_ranked_route_prompts.sql";

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v11 bytes from v10 and the ranked-route amendment. */
export function reviewedStrategyGenerationV11Template(): string {
  return (
    reviewedStrategyGenerationV10Template() +
    migrationPiece(
      rankedRoutePromptFile,
      "strategy_generation_prompt_v11_amendment",
    )
  );
}

export type StrategyGenerationV11CanaryPins = Readonly<{
  outputSchema: unknown;
  schemaHashMatched: boolean;
  template: string | null;
  templateHashMatched: boolean;
}>;

export function verifyStrategyGenerationV11CanaryPins(
  outputSchema: unknown,
): StrategyGenerationV11CanaryPins {
  let template: string | null;
  try {
    template = reviewedStrategyGenerationV11Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyGenerationV11CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyGenerationV11CanaryCase.templateHash,
  });
}

// Synthetic Brain facts only; no real Company, Role or person is described.
// Unlike the v9 fixture, relocation with New York ties is permitted.
const rankedRoleFacts = Object.freeze([
  [
    "must_have",
    "Hands-on individual contributor software engineer who writes and ships production backend services in Go or Python every week.",
  ],
  [
    "must_have",
    "Five or more years building distributed systems and high-throughput payments APIs in production.",
  ],
  [
    "seniority",
    "Senior individual contributor scope: owns services end to end and does not manage people.",
  ],
  [
    "location_rule",
    "Based in the New York City metro area and hybrid from the Manhattan office three days a week; engineers elsewhere in the United States who previously lived or worked in New York and will relocate are welcome.",
  ],
  [
    "target_background",
    "Backend or distributed-systems engineering at software, fintech or infrastructure companies.",
  ],
  [
    "target_background",
    "Engineers who recently changed jobs and engineers with long tenure at their current company are both worth reaching.",
  ],
  [
    "nice_to_have",
    "Kubernetes and event-driven architecture experience is a plus.",
  ],
  [
    "anti_pattern",
    "Founders and co-founders are not a fit for this individual contributor role.",
  ],
  [
    "anti_pattern",
    "CTOs, VPs, directors and other engineering executives are not a fit.",
  ],
  [
    "anti_pattern",
    "People managers, including engineering managers whose current role is management, are not a fit.",
  ],
] as const);

function rankedRoleBrainItems() {
  const ordinals = new Map<string, number>();
  return Object.freeze(
    rankedRoleFacts.map(([section, text], index) => {
      const ordinal = ordinals.get(section) ?? 0;
      ordinals.set(section, ordinal + 1);
      return Object.freeze({
        contentChecksum: sha256Text(text),
        coordinates:
          section === "location_rule"
            ? Object.freeze({ latitude: 40.7128, longitude: -74.006 })
            : null,
        ordinal,
        section,
        sourceKey: `role_source_${String(index + 1).padStart(3, "0")}`,
        text,
      });
    }),
  );
}

/** The v9 worker input with the ranked-route Role Brain. */
export async function buildStrategyGenerationV11CanaryInput(
  pin: StrategyGenerationCanaryPin,
  now: number,
): Promise<ExactStrategyGenerationInput> {
  const base = await buildStrategyGenerationCanaryInput(pin, now);
  return Object.freeze({
    ...base,
    roleBrain: Object.freeze({
      ...base.roleBrain,
      items: rankedRoleBrainItems(),
    }),
  }) as ExactStrategyGenerationInput;
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectLeaves(node: unknown, leaves: JsonRecord[] = []): JsonRecord[] {
  if (!isRecord(node)) return leaves;
  if (node.kind === "all" || node.kind === "any") {
    for (const child of Array.isArray(node.children) ? node.children : [])
      collectLeaves(child, leaves);
    return leaves;
  }
  if (node.kind === "same_employment" || node.kind === "same_employment_hard")
    return collectLeaves(node.predicate, leaves);
  leaves.push(node);
  return leaves;
}

function excludedTitleLiterals(leaf: JsonRecord): readonly string[] {
  if (
    (leaf.field !== "current_title" && leaf.field !== "headline") ||
    leaf.polarity !== "exclude"
  )
    return [];
  if (typeof leaf.value === "string") return [leaf.value];
  return Array.isArray(leaf.values)
    ? leaf.values.filter((value): value is string => typeof value === "string")
    : [];
}

const exclusionFamilies = Object.freeze({
  executive: Object.freeze({
    chief: /\bchief\b/iu,
    ceo: /\bceo\b/iu,
    cto: /\bcto\b/iu,
    vp: /\bvp\b/iu,
    president: /\bpresident\b/iu,
    headOf: /\bhead of\b/iu,
  }),
  founder: Object.freeze({ founder: /found/iu }),
  management: Object.freeze({
    manager: /\bmanager\b/iu,
    director: /\bdirector\b/iu,
  }),
} as const);

export type StrategyGenerationRankedRouteAnalysis = Readonly<{
  exclusionFamiliesComplete: Readonly<{
    executive: boolean;
    founder: boolean;
    management: boolean;
  }>;
  failingChecks: readonly string[];
  filteredRouteCount: number;
  filteredSorts: readonly string[];
  rankedQueryWordCounts: readonly number[];
  rankedRouteCount: number;
  relocationRoute: boolean;
}>;

/**
 * Closed-token review of the v11 requirements. Route intents are only
 * matched, never emitted; query and exclusion literals never leave.
 */
export function analyzeStrategyGenerationRankedRoutes(
  filters: unknown,
): StrategyGenerationRankedRouteAnalysis {
  const routes =
    isRecord(filters) && Array.isArray(filters.routes)
      ? filters.routes.filter(isRecord)
      : [];
  const ranked = routes.filter((route) => route.kind === "ranked");
  const filtered = routes.filter((route) => route.kind === "filtered");
  const sortToken = (value: unknown) =>
    typeof value === "string" && /^[a-z_]{1,32}$/u.test(value) ? value : "?";
  const filteredSorts = filtered.map((route) => sortToken(route.sort));
  const excluded =
    isRecord(filters) && Array.isArray(filters.hardConstraints)
      ? filters.hardConstraints
          .flatMap((constraint) => collectLeaves(constraint))
          .flatMap(excludedTitleLiterals)
      : [];
  const complete = (family: Readonly<Record<string, RegExp>>) =>
    Object.values(family).every((pattern) =>
      excluded.some((value) => pattern.test(value)),
    );
  const exclusionFamiliesComplete = Object.freeze({
    executive: complete(exclusionFamilies.executive),
    founder: complete(exclusionFamilies.founder),
    management: complete(exclusionFamilies.management),
  });
  const relocationRoute = routes.some(
    (route) =>
      typeof route.intent === "string" && /relocat/iu.test(route.intent),
  );
  const failingChecks = [
    ...(ranked.length >= 1 ? [] : ["ranked_route_missing"]),
    ...(filtered.length >= 1 ? [] : ["filtered_route_missing"]),
    ...(filtered.length >= 2 && new Set(filteredSorts).size === 1
      ? ["filtered_route_sorts_identical"]
      : []),
    ...(exclusionFamiliesComplete.founder
      ? []
      : ["founder_exclusion_family_incomplete"]),
    ...(exclusionFamiliesComplete.executive
      ? []
      : ["executive_exclusion_family_incomplete"]),
    ...(exclusionFamiliesComplete.management
      ? []
      : ["management_exclusion_family_incomplete"]),
    ...(relocationRoute ? [] : ["relocation_route_missing"]),
  ];
  return Object.freeze({
    exclusionFamiliesComplete,
    failingChecks: Object.freeze(failingChecks),
    filteredRouteCount: filtered.length,
    filteredSorts: Object.freeze(filteredSorts),
    rankedQueryWordCounts: Object.freeze(
      ranked.map((route) =>
        typeof route.query === "string"
          ? route.query.trim().split(/ +/u).length
          : 0,
      ),
    ),
    rankedRouteCount: ranked.length,
    relocationRoute,
  });
}

/** Whether a regeneration kept every hard constraint byte for byte. */
export function hardConstraintsUnchanged(
  previousFilters: unknown,
  nextFilters: unknown,
): boolean | null {
  if (
    !isRecord(previousFilters) ||
    !isRecord(nextFilters) ||
    !Array.isArray(previousFilters.hardConstraints) ||
    !Array.isArray(nextFilters.hardConstraints)
  )
    return null;
  return (
    canonicalStrategyJson(previousFilters.hardConstraints) ===
    canonicalStrategyJson(nextFilters.hardConstraints)
  );
}

function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "id" && key !== "hardLeafIds")
      .map(([key, entry]) => [key, withoutIds(entry)]),
  );
}

export type StrategyGenerationHardConstraintPreservation = Readonly<{
  bytesKept: boolean;
  countKept: boolean;
  idsKept: boolean;
  orderKept: boolean;
  /** The same constraints in any order, whatever ids they carry. */
  leavesKept: boolean;
}>;

/**
 * Closed booleans comparing hard constraints across a regeneration. Pool
 * evidence carries no filters, so identifiers are rebuilt; what must survive
 * is the set of constraints themselves.
 */
export function diagnoseHardConstraintPreservation(
  previousFilters: unknown,
  nextFilters: unknown,
): StrategyGenerationHardConstraintPreservation | null {
  if (
    !isRecord(previousFilters) ||
    !isRecord(nextFilters) ||
    !Array.isArray(previousFilters.hardConstraints) ||
    !Array.isArray(nextFilters.hardConstraints)
  )
    return null;
  const before = previousFilters.hardConstraints;
  const after = nextFilters.hardConstraints;
  const ids = (constraints: readonly unknown[]) =>
    constraints.map((constraint) =>
      isRecord(constraint) && typeof constraint.id === "string"
        ? constraint.id
        : "?",
    );
  const leaves = (constraints: readonly unknown[]) =>
    constraints
      .map((constraint) => canonicalStrategyJson(withoutIds(constraint)))
      .sort();
  return Object.freeze({
    bytesKept: canonicalStrategyJson(before) === canonicalStrategyJson(after),
    countKept: before.length === after.length,
    idsKept:
      canonicalStrategyJson([...ids(before)].sort()) ===
      canonicalStrategyJson([...ids(after)].sort()),
    orderKept:
      canonicalStrategyJson(ids(before)) === canonicalStrategyJson(ids(after)),
    leavesKept:
      canonicalStrategyJson(leaves(before)) ===
      canonicalStrategyJson(leaves(after)),
  });
}

/**
 * The A5-22 regeneration diagnosis compares each route by child and order. A
 * ranked route has no order, so it is compared under one closed token.
 */
export function filtersForRouteDiagnosis(filters: unknown): unknown {
  if (!isRecord(filters) || !Array.isArray(filters.routes)) return filters;
  return {
    ...filters,
    routes: filters.routes.map((route) =>
      isRecord(route) && route.kind === "ranked"
        ? { ...route, sort: "ranked_by_query" }
        : route,
    ),
  };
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
    workflowRunId: `a5-23-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export function strategyGenerationV11CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 2,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyGenerationV11CanaryCase.promptId,
    promptVersion: strategyGenerationV11CanaryCase.promptVersion,
    model: strategyGenerationV11CanaryCase.model,
    mappingContractId: strategyGenerationV11CanaryCase.mappingContractId,
    templateHash: strategyGenerationV11CanaryCase.templateHash,
    schemaHash: strategyGenerationV11CanaryCase.schemaHash,
    cases: Object.freeze([
      "initial_generation",
      "pool_evidence_regeneration",
    ] as const),
    semanticChecks: Object.freeze([
      "filters_schema_version_matches_prompt_pair",
      "every_route_has_person_location_boundary",
      "every_route_has_current_title_anchor",
      "founder_executive_and_management_hard_exclusions",
      "two_to_four_routes_partitioning_an_any_root",
      "route_shares_at_least_ten_summing_to_one_hundred",
      "grounded_ranked_route_beside_a_filtered_route",
      "filtered_route_sorts_not_all_identical",
      "complete_exclusion_families",
      "relocation_route_when_relocation_permitted",
      "hard_constraints_unchanged_by_pool_feedback",
    ]),
  });
}

export type StrategyGenerationV11CanaryDependencies = Readonly<{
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
  const failingChecks = [
    ...(analysis?.failingChecks ?? []),
    ...(routes?.failingChecks ?? []),
    ...(ranked?.failingChecks ?? []),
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
      analysis === null || routes === null || ranked === null
        ? null
        : Object.freeze({
            routeCount: routes.routeCount,
            routeSorts: routes.routeSorts,
            routeShares: routes.routeShares,
            routeIntentLengths: routes.routeIntentLengths,
            rankedRouteCount: ranked.rankedRouteCount,
            filteredRouteCount: ranked.filteredRouteCount,
            filteredSorts: ranked.filteredSorts,
            rankedQueryWordCounts: ranked.rankedQueryWordCounts,
            exclusionFamiliesComplete: ranked.exclusionFamiliesComplete,
            relocationRoute: ranked.relocationRoute,
            routesWithCurrentTitleAnchor: analysis.routesWithCurrentTitleAnchor,
            locationBounded: analysis.locationBounded,
            hardConstraintCount: analysis.hardConstraintCount,
            leafFieldInventory: analysis.leafFieldInventory,
            v3LeafFieldsUsed: analysis.v3LeafFieldsUsed,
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
export async function executeStrategyGenerationV11Canary(
  dependencies: StrategyGenerationV11CanaryDependencies,
) {
  const pins = verifyStrategyGenerationV11CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyGenerationV11CanaryCase.promptId,
    promptVersion: strategyGenerationV11CanaryCase.promptVersion,
    model: strategyGenerationV11CanaryCase.model,
    templateHash: strategyGenerationV11CanaryCase.templateHash,
    schemaHash: strategyGenerationV11CanaryCase.schemaHash,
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
    canaryCase: strategyGenerationV11CanaryCase,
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

  const initialInput = await buildStrategyGenerationV11CanaryInput(
    pin,
    dependencies.now(),
  );
  const initial = await runCanaryGeneration(initialInput, counted);
  const initialReport = caseReport(
    "initial_generation",
    initial,
    rawOutput,
    caseCalls,
  );
  const previousFilters = initial.completion?.output.content.filters;
  const measured = syntheticPoolEvidence(previousFilters);
  const source = measured.source;
  // Production pool evidence carries the measured candidate's exact hard
  // constraints, so the canary sends them the same way.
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
  const unchanged =
    regeneration.completion === undefined
      ? null
      : hardConstraintsUnchanged(
          previousFilters,
          regeneration.completion.output.content.filters,
        );
  const hardConstraintPreservation =
    regeneration.completion === undefined
      ? null
      : diagnoseHardConstraintPreservation(
          previousFilters,
          regeneration.completion.output.content.filters,
        );
  const regenerationReport = caseReport(
    "pool_evidence_regeneration",
    regeneration,
    rawOutput,
    caseCalls,
    unchanged === false ? ["hard_constraints_changed"] : [],
  );
  const regenerationDiagnosis =
    source === "case_a_routes" && regeneration.completion !== undefined
      ? diagnoseStrategyGenerationRegeneration(
          filtersForRouteDiagnosis(previousFilters),
          evidence,
          filtersForRouteDiagnosis(
            regeneration.completion.output.content.filters,
          ),
        )
      : null;
  const cases = [
    initialReport,
    Object.freeze({
      ...regenerationReport,
      poolEvidenceSource: source,
      poolEvidenceBands: evidence.routes.map((route) => route.band),
      hardConstraintsUnchanged: unchanged,
      hardConstraintPreservation,
      regenerationDiagnosis,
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
