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
import { canonicalStrategyJson } from "@provena/domain";

import {
  analyzeStrategyGenerationCanaryFilters,
  buildStrategyGenerationCanaryInput,
  diagnoseStrategyGenerationFilters,
  diagnoseStrategyGenerationHardLeafPartition,
  postgresJsonbText,
  reviewedStrategyGenerationV9Template,
  sha256Text,
  type StrategyGenerationCanaryPin,
} from "./strategy-generation-v9-canary-core.ts";

/**
 * The reviewed route-aware generation prompt under test. Pins are the
 * immutable prompt-row constants; a canary never sends bytes that do not
 * reproduce them.
 */
export const strategyGenerationV10CanaryCase = Object.freeze({
  caseId: "strategy-generation-v10-nyc-senior-ic-routes",
  filtersSchemaVersion: 3,
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  promptId: "a4000000-0000-4000-8000-000000000011",
  promptVersion: 10,
  schemaHash:
    "32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0",
  templateHash:
    "db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c",
} as const);

const routePromptFile = "20260912120300_seed_strategy_route_prompts.sql";

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v10 bytes from v9 and the named-routes amendment. */
export function reviewedStrategyGenerationV10Template(): string {
  return (
    reviewedStrategyGenerationV9Template() +
    migrationPiece(routePromptFile, "v10_amendment")
  );
}

export type StrategyGenerationV10CanaryPins = Readonly<{
  outputSchema: unknown;
  schemaHashMatched: boolean;
  template: string | null;
  templateHashMatched: boolean;
}>;

export function verifyStrategyGenerationV10CanaryPins(
  outputSchema: unknown,
): StrategyGenerationV10CanaryPins {
  let template: string | null;
  try {
    template = reviewedStrategyGenerationV10Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyGenerationV10CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyGenerationV10CanaryCase.templateHash,
  });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type StrategyGenerationRouteAnalysis = Readonly<{
  failingChecks: readonly string[];
  routeCount: number;
  routeIds: readonly string[];
  routeSorts: readonly string[];
  routeShares: readonly number[];
  routeIntentLengths: readonly number[];
}>;

/** Closed-token route review; route ids are model-authored keys, not data. */
export function analyzeStrategyGenerationCanaryRoutes(
  filters: unknown,
): StrategyGenerationRouteAnalysis {
  const routes =
    isRecord(filters) && Array.isArray(filters.routes) ? filters.routes : [];
  const children =
    isRecord(filters) &&
    isRecord(filters.root) &&
    Array.isArray(filters.root.children)
      ? filters.root.children
      : [];
  const key = (value: unknown) =>
    typeof value === "string" && /^[a-z][a-z0-9_]{0,63}$/u.test(value)
      ? value
      : "?";
  const routeIds = routes.map((route) =>
    isRecord(route) ? key(route.childId) : "?",
  );
  const shares = routes.map((route) =>
    isRecord(route) && typeof route.share === "number" ? route.share : 0,
  );
  const partitioned =
    isRecord(filters) &&
    isRecord(filters.root) &&
    filters.root.kind === "any" &&
    children.length === routes.length &&
    children.every(
      (child, index) => isRecord(child) && child.id === routeIds[index],
    );
  const failingChecks = [
    ...(routes.length >= 2 && routes.length <= 4
      ? []
      : ["route_count_outside_two_to_four"]),
    ...(routes.length === 0 || partitioned ? [] : ["routes_do_not_partition"]),
    ...(routes.length === 0 ||
    (shares.every((share) => share >= 10) &&
      shares.reduce((total, share) => total + share, 0) === 100)
      ? []
      : ["route_shares_invalid"]),
  ];
  return Object.freeze({
    failingChecks: Object.freeze(failingChecks),
    routeCount: routes.length,
    routeIds: Object.freeze(routeIds),
    routeIntentLengths: Object.freeze(
      routes.map((route) =>
        isRecord(route) && typeof route.intent === "string"
          ? [...route.intent].length
          : 0,
      ),
    ),
    routeShares: Object.freeze(shares),
    routeSorts: Object.freeze(
      routes.map((route) => (isRecord(route) ? key(route.sort) : "?")),
    ),
  });
}

/** Synthetic measured pools: first route too broad, last too narrow. */
export function syntheticPoolEvidence(filters: unknown): Readonly<{
  evidence: StrategyGenerationPoolEvidenceV1;
  source: "case_a_routes" | "synthetic_routes";
}> {
  const routes =
    isRecord(filters) && Array.isArray(filters.routes)
      ? filters.routes.filter(isRecord)
      : [];
  const named =
    routes.length >= 2
      ? routes.map((route) => ({
          intent: typeof route.intent === "string" ? route.intent : null,
          routeId: typeof route.childId === "string" ? route.childId : null,
        }))
      : [
          { intent: "Core NYC ICs", routeId: "core_nyc_ic" },
          { intent: "Active movers", routeId: "active_movers" },
          { intent: "Staff engineers", routeId: "staff_engineers" },
        ];
  const counts = named.map((_route, index) =>
    index === 0 ? 180_000 : index === named.length - 1 ? 12 : 4_200,
  );
  return Object.freeze({
    evidence: Object.freeze({
      iteration: 1,
      routes: Object.freeze(
        named.map((route, index) =>
          Object.freeze({
            band: classifyStrategyPoolSize(counts[index]!),
            intent: route.intent,
            routeId: route.routeId,
            totalCount: counts[index]!,
          }),
        ),
      ),
      schemaVersion: 1 as const,
      targetRange: Object.freeze({
        maximum: strategyPoolProbePolicyV1.broadPoolAbove,
        minimum: strategyPoolProbePolicyV1.narrowPoolBelow,
      }),
    }),
    source: routes.length >= 2 ? "case_a_routes" : "synthetic_routes",
  });
}

function routeSubtrees(filters: unknown): Map<string, string> {
  const subtrees = new Map<string, string>();
  if (!isRecord(filters) || !Array.isArray(filters.routes)) return subtrees;
  const children =
    isRecord(filters.root) && Array.isArray(filters.root.children)
      ? filters.root.children
      : [];
  for (const route of filters.routes) {
    if (!isRecord(route) || typeof route.childId !== "string") continue;
    const child = children.find(
      (candidate) => isRecord(candidate) && candidate.id === route.childId,
    );
    subtrees.set(
      route.childId,
      canonicalStrategyJson({ child: child ?? null, sort: route.sort }),
    );
  }
  return subtrees;
}

function leafCount(node: unknown): number {
  if (!isRecord(node)) return 0;
  if (Array.isArray(node.children))
    return node.children.reduce((total, child) => total + leafCount(child), 0);
  if (isRecord(node.predicate)) return leafCount(node.predicate);
  return 1;
}

function hardConstraintIds(filters: unknown): ReadonlySet<string> {
  return new Set(
    isRecord(filters) && Array.isArray(filters.hardConstraints)
      ? filters.hardConstraints.flatMap((constraint) =>
          isRecord(constraint) && typeof constraint.id === "string"
            ? [constraint.id]
            : [],
        )
      : [],
  );
}

export type StrategyGenerationRegenerationDiagnosis = Readonly<{
  hardConstraintCountKept: boolean | null;
  routeIdsAndIntentsKept: boolean | null;
  tooBroadRouteChanged: boolean | null;
  tooBroadRouteLeafDelta: number | null;
  tooNarrowRouteChanged: boolean | null;
  tooNarrowRouteLeafDelta: number | null;
  withinRangeRoutesUnchanged: boolean | null;
}>;

/**
 * Compare the regenerated Strategy with the Strategy the evidence measured.
 * Only closed booleans and leaf-count deltas leave; subjective, non-gating.
 */
export function diagnoseStrategyGenerationRegeneration(
  previousFilters: unknown,
  evidence: StrategyGenerationPoolEvidenceV1,
  nextFilters: unknown,
): StrategyGenerationRegenerationDiagnosis {
  const before = routeSubtrees(previousFilters);
  const after = routeSubtrees(nextFilters);
  const childLeaves = (filters: unknown, routeId: string) => {
    if (!isRecord(filters) || !isRecord(filters.root)) return null;
    const children = Array.isArray(filters.root.children)
      ? filters.root.children
      : [];
    const child = children.find(
      (candidate) => isRecord(candidate) && candidate.id === routeId,
    );
    return child === undefined ? null : leafCount(child);
  };
  const compare = (band: "too_broad" | "too_narrow") => {
    const route = evidence.routes.find((item) => item.band === band);
    if (route?.routeId == null || !before.has(route.routeId))
      return { changed: null, delta: null };
    const next = after.get(route.routeId);
    const beforeLeaves = childLeaves(previousFilters, route.routeId);
    const afterLeaves = childLeaves(nextFilters, route.routeId);
    return {
      changed: next === undefined || next !== before.get(route.routeId),
      delta:
        beforeLeaves === null || afterLeaves === null
          ? null
          : afterLeaves - beforeLeaves,
    };
  };
  const broad = compare("too_broad");
  const narrow = compare("too_narrow");
  const withinRange = evidence.routes.filter(
    (route) =>
      route.band === "within_range" &&
      route.routeId !== null &&
      before.has(route.routeId),
  );
  // The evidence carries route ids and intents but no filters, so a
  // regeneration can keep those labels and the hard-constraint count, not ids.
  const previousHard = hardConstraintIds(previousFilters);
  const nextRoutes =
    isRecord(nextFilters) && Array.isArray(nextFilters.routes)
      ? nextFilters.routes.filter(isRecord)
      : [];
  const listed = evidence.routes.filter((route) => route.routeId !== null);
  return Object.freeze({
    hardConstraintCountKept:
      previousHard.size === 0
        ? null
        : hardConstraintIds(nextFilters).size >= previousHard.size,
    routeIdsAndIntentsKept:
      listed.length === 0
        ? null
        : listed.every((route) =>
            nextRoutes.some(
              (next) =>
                next.childId === route.routeId &&
                (route.intent === null || next.intent === route.intent),
            ),
          ),
    tooBroadRouteChanged: broad.changed,
    tooBroadRouteLeafDelta: broad.delta,
    tooNarrowRouteChanged: narrow.changed,
    tooNarrowRouteLeafDelta: narrow.delta,
    withinRangeRoutesUnchanged:
      withinRange.length === 0
        ? null
        : withinRange.every(
            (route) => after.get(route.routeId!) === before.get(route.routeId!),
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
    workflowRunId: `a5-22-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export function strategyGenerationV10CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 2,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyGenerationV10CanaryCase.promptId,
    promptVersion: strategyGenerationV10CanaryCase.promptVersion,
    model: strategyGenerationV10CanaryCase.model,
    mappingContractId: strategyGenerationV10CanaryCase.mappingContractId,
    templateHash: strategyGenerationV10CanaryCase.templateHash,
    schemaHash: strategyGenerationV10CanaryCase.schemaHash,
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
    ]),
    regenerationDiagnostics: Object.freeze([
      "too_broad_route_changed",
      "too_narrow_route_changed",
      "within_range_routes_unchanged",
      "hard_constraint_ids_kept",
    ]),
  });
}

export type StrategyGenerationV10CanaryDependencies = Readonly<{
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
  const failingChecks = [
    ...(analysis?.failingChecks ?? []),
    ...(routes?.failingChecks ?? []),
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
      analysis === null || routes === null
        ? null
        : Object.freeze({
            routeCount: routes.routeCount,
            routeSorts: routes.routeSorts,
            routeShares: routes.routeShares,
            routeIntentLengths: routes.routeIntentLengths,
            routesWithCurrentTitleAnchor: analysis.routesWithCurrentTitleAnchor,
            locationBounded: analysis.locationBounded,
            hardConstraintCount: analysis.hardConstraintCount,
            exclusions: analysis.exclusions,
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
export async function executeStrategyGenerationV10Canary(
  dependencies: StrategyGenerationV10CanaryDependencies,
) {
  const pins = verifyStrategyGenerationV10CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyGenerationV10CanaryCase.promptId,
    promptVersion: strategyGenerationV10CanaryCase.promptVersion,
    model: strategyGenerationV10CanaryCase.model,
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
    canaryCase: strategyGenerationV10CanaryCase,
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

  const initialInput = await buildStrategyGenerationCanaryInput(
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
  const { evidence, source } = syntheticPoolEvidence(previousFilters);

  caseCalls = 0;
  const regenerationInput = Object.freeze({
    ...initialInput,
    poolEvidence: evidence,
  }) as ExactStrategyGenerationInput;
  const regeneration = await runCanaryGeneration(regenerationInput, counted);
  const regenerationReport = caseReport(
    "pool_evidence_regeneration",
    regeneration,
    rawOutput,
    caseCalls,
  );
  const regenerationDiagnosis =
    source === "case_a_routes" && regeneration.completion !== undefined
      ? diagnoseStrategyGenerationRegeneration(
          previousFilters,
          evidence,
          regeneration.completion.output.content.filters,
        )
      : null;
  const cases = [
    initialReport,
    Object.freeze({
      ...regenerationReport,
      poolEvidenceSource: source,
      poolEvidenceBands: evidence.routes.map((route) => route.band),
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
