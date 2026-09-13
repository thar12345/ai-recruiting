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
  normalizeStrategyContentV3,
  normalizeStrategyGroundingManifestV3,
  strategyCriterionEvidenceClassifierVersionV3,
  type StrategyCriterionV1,
  type StrategyFiltersV3,
} from "@provena/domain";

import {
  analyzeStrategyGenerationCanaryFilters,
  diagnoseStrategyGenerationFilters,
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
  hardConstraintsUnchanged,
} from "./strategy-generation-v11-canary-core.ts";
import {
  analyzeStrategyGenerationCompanyCohortRoutes,
  buildStrategyGenerationV12CanaryInput,
  companyCohortRouteKept,
} from "./strategy-generation-v12-canary-core.ts";
import {
  analyzeStrategyCriteriaResolvability,
  companyCohortBoundsHeld,
  companyCohortChangedFields,
  reviewedStrategyGenerationV13Template,
} from "./strategy-generation-v13-canary-core.ts";

/**
 * The reviewed PRO-203 generation prompt under test. Pins are the immutable
 * prompt-row constants; a canary never sends bytes that do not reproduce them.
 */
export const strategyGenerationV14CanaryCase = Object.freeze({
  caseId: "strategy-generation-v14-anti-pattern-coverage-and-broad-cohort",
  filtersSchemaVersion: 3,
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  promptId: "a4000000-0000-4000-8000-000000000019",
  promptVersion: 14,
  schemaHash:
    "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
  templateHash:
    "4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a",
} as const);

const v14PromptFile = "20260913150200_seed_strategy_generation_v14_prompts.sql";

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v14 bytes from v13 and the PRO-203 amendment. */
export function reviewedStrategyGenerationV14Template(): string {
  return (
    reviewedStrategyGenerationV13Template() +
    migrationPiece(v14PromptFile, "strategy_generation_prompt_v14_amendment")
  );
}

export function verifyStrategyGenerationV14CanaryPins(outputSchema: unknown) {
  let template: string | null;
  try {
    template = reviewedStrategyGenerationV14Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyGenerationV14CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyGenerationV14CanaryCase.templateHash,
  });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A fourth anti-pattern no title filter can express, as in String AI. */
export const strategyGenerationV14ExtraAntiPattern =
  "Engineers whose experience is mainly frontend, mobile or UI work without backend depth are not a fit.";
const extraCompetitors =
  "Competes for engineering talent with Contoso Crawl, Litware Data, Adatum Scraping, Proseware Signals, Woodgrove Web and Wingtip Index.";

/** The v12 input with four anti-patterns and six more fictional competitors. */
export async function buildStrategyGenerationV14CanaryInput(
  pin: StrategyGenerationCanaryPin,
  now: number,
): Promise<ExactStrategyGenerationInput> {
  const base = await buildStrategyGenerationV12CanaryInput(pin, now);
  const antiPatternOrdinal = base.roleBrain.items.filter(
    (item) => item.section === "anti_pattern",
  ).length;
  const competitorOrdinal = base.companyBrain.items.filter(
    (item) => item.section === "competitor",
  ).length;
  return Object.freeze({
    ...base,
    companyBrain: Object.freeze({
      ...base.companyBrain,
      items: Object.freeze([
        ...base.companyBrain.items,
        Object.freeze({
          contentChecksum: sha256Text(extraCompetitors),
          coordinates: null,
          ordinal: competitorOrdinal,
          section: "competitor" as const,
          sourceKey: `company_source_${String(base.companyBrain.items.length + 1).padStart(3, "0")}`,
          text: extraCompetitors,
        }),
      ]),
    }),
    roleBrain: Object.freeze({
      ...base.roleBrain,
      items: Object.freeze([
        ...base.roleBrain.items,
        Object.freeze({
          contentChecksum: sha256Text(strategyGenerationV14ExtraAntiPattern),
          coordinates: null,
          ordinal: antiPatternOrdinal,
          section: "anti_pattern" as const,
          sourceKey: `role_source_${String(base.roleBrain.items.length + 1).padStart(3, "0")}`,
          text: strategyGenerationV14ExtraAntiPattern,
        }),
      ]),
    }),
  }) as ExactStrategyGenerationInput;
}

type Output = CompleteStrategyGenerationCommand["output"];

function criterionSourceKeys(output: Output, criterionId: string) {
  const keys = new Set<string>();
  for (const entry of output.grounding.entries) {
    if (entry.block !== "criteria" || entry.itemKey !== criterionId) continue;
    for (const source of entry.sources) keys.add(source.sourceKey);
  }
  return [...keys].sort();
}

/** Mirrors candidateCoverageCriteria in the refinement use case. */
export function coverageCriteriaOf(
  output: Output,
): NonNullable<StrategyGenerationPoolEvidenceV1["coverageCriteria"]> {
  return Object.freeze(
    output.content.criteria.items
      .filter((criterion) => criterion.effect !== "positive")
      .map((criterion) =>
        Object.freeze({
          criterion: criterion as StrategyCriterionV1,
          sourceKeys: Object.freeze(criterionSourceKeys(output, criterion.id)),
        }),
      ),
  );
}

/** Whether every Role Brain anti-pattern is cited by a non-positive criterion. */
export function analyzeAntiPatternCoverage(
  input: ExactStrategyGenerationInput,
  output: Output,
) {
  const required = input.roleBrain.items.filter(
    (item) => item.section === "anti_pattern",
  );
  const covered = required.filter((item) =>
    output.content.criteria.items.some(
      (criterion) =>
        criterion.effect !== "positive" &&
        criterionSourceKeys(output, criterion.id).includes(item.sourceKey),
    ),
  );
  return Object.freeze({
    required: required.length,
    covered: covered.length,
    criteriaByEffect: Object.freeze(
      output.content.criteria.items.reduce<Record<string, number>>(
        (counts, criterion) => ({
          ...counts,
          [criterion.effect]: (counts[criterion.effect] ?? 0) + 1,
        }),
        {},
      ),
    ),
    failingChecks: Object.freeze(
      covered.length === required.length ? [] : ["anti_pattern_uncovered"],
    ),
  });
}

/** Whether each coverage criterion came back with its effect and sources. */
export function analyzeCoverageKept(
  coverage: NonNullable<StrategyGenerationPoolEvidenceV1["coverageCriteria"]>,
  output: Output,
) {
  const failing = new Set<string>();
  let kept = 0;
  for (const item of coverage) {
    const next = output.content.criteria.items.find(
      (criterion) => criterion.id === item.criterion.id,
    );
    if (next === undefined) {
      failing.add("coverage_criterion_dropped");
      continue;
    }
    if (next.effect !== item.criterion.effect) {
      failing.add("coverage_criterion_effect_changed");
      continue;
    }
    const sources = criterionSourceKeys(output, next.id);
    if (!item.sourceKeys.every((key) => sources.includes(key))) {
      failing.add("coverage_criterion_sources_dropped");
      continue;
    }
    kept += 1;
  }
  return Object.freeze({
    required: coverage.length,
    kept,
    failingChecks: Object.freeze([...failing].sort()),
  });
}

/**
 * Closed-count structure of a refused output's grounding, canonicalized the
 * way the application does before validation. Only digits, fixed words and
 * counts leave it; item ids and source keys are compared, never emitted.
 */
export function diagnoseGrounding(
  input: ExactStrategyGenerationInput,
  rawOutput: unknown,
) {
  if (!isRecord(rawOutput) || !isRecord(rawOutput.content)) return null;
  const rawContent = rawOutput.content;
  const criteria = isRecord(rawContent.criteria) ? rawContent.criteria : null;
  const content = normalizeStrategyContentV3({
    ...rawContent,
    ...(criteria !== null && Array.isArray(criteria.items)
      ? {
          criteria: {
            ...criteria,
            items: criteria.items.map((item, ordinal) =>
              isRecord(item) ? { ...item, ordinal } : item,
            ),
          },
        }
      : {}),
  });
  if (!content.ok) return Object.freeze({ contentValid: false as const });
  const evidence = new Map<string, JsonRecord>();
  for (const item of input.roleBrain.items)
    evidence.set(item.sourceKey, {
      contentChecksum: item.contentChecksum,
      sourceKind: "role_brain_item",
    });
  for (const item of input.companyBrain.items)
    evidence.set(item.sourceKey, {
      contentChecksum: item.contentChecksum,
      sourceKind: "company_brain_item",
    });
  const rawEntries =
    isRecord(rawOutput.grounding) && Array.isArray(rawOutput.grounding.entries)
      ? rawOutput.grounding.entries.filter(isRecord)
      : [];
  const entries: ReadonlyArray<Record<string, unknown>> = rawEntries.map(
    (entry) => ({
      ...entry,
      sources: Array.isArray(entry.sources)
        ? entry.sources.map((source) =>
            isRecord(source) && typeof source.sourceKey === "string"
              ? { ...source, ...evidence.get(source.sourceKey) }
              : source,
          )
        : entry.sources,
    }),
  );
  const result = normalizeStrategyGroundingManifestV3(
    { ...(isRecord(rawOutput.grounding) ? rawOutput.grounding : {}), entries },
    content.value,
    "brain_generation",
  );
  const identity = (block: unknown, itemKey: unknown) =>
    `${String(block)} ${String(itemKey)}`;
  const expected = new Map<string, "filters" | "positive" | "non_positive">();
  const groupIds = new Set<string>();
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    const group = Array.isArray(node.children) || isRecord(node.predicate);
    if (group && typeof node.id === "string") groupIds.add(node.id);
    if (Array.isArray(node.children)) node.children.forEach(visit);
    else if (isRecord(node.predicate)) visit(node.predicate);
    else if (typeof node.id === "string")
      expected.set(identity("filters", node.id), "filters");
  };
  visit(content.value.filters.root);
  content.value.filters.hardConstraints.forEach(visit);
  for (const criterion of content.value.criteria.items)
    expected.set(
      identity("criteria", criterion.id),
      criterion.effect === "positive" ? "positive" : "non_positive",
    );
  const seen = new Map<string, number>();
  const extraEntryKinds: Record<string, number> = {};
  for (const entry of entries) {
    const key = identity(entry.block, entry.itemKey);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (expected.has(key)) continue;
    const kind =
      entry.block === "criteria"
        ? "criteria_unknown_item"
        : entry.block !== "filters"
          ? "unknown_block"
          : typeof entry.itemKey === "string" && groupIds.has(entry.itemKey)
            ? "filters_group_node"
            : "filters_unknown_item";
    extraEntryKinds[kind] = (extraEntryKinds[kind] ?? 0) + 1;
  }
  const count = (predicate: (key: string) => boolean, keys: Iterable<string>) =>
    [...keys].filter(predicate).length;
  const missingByKind: Record<string, number> = {};
  for (const [key, kind] of expected)
    if (!seen.has(key)) missingByKind[kind] = (missingByKind[kind] ?? 0) + 1;
  let duplicateSourceEntries = 0;
  let oversizedEntries = 0;
  let emptyEntries = 0;
  let unknownSourceKeys = 0;
  for (const entry of entries) {
    const sources = Array.isArray(entry.sources)
      ? entry.sources.filter(isRecord)
      : [];
    if (sources.length === 0) emptyEntries += 1;
    if (sources.length > 20) oversizedEntries += 1;
    const keys = sources.map((source) => String(source.sourceKey));
    if (new Set(keys).size !== keys.length) duplicateSourceEntries += 1;
    unknownSourceKeys += keys.filter((key) => !evidence.has(key)).length;
  }
  return Object.freeze({
    contentValid: true as const,
    groundingValid: result.ok,
    path: result.ok
      ? null
      : result.error.path
          .split(".")
          .map((segment) =>
            /^(?:\d{1,4}|grounding|entries|sources)$/u.test(segment)
              ? segment
              : "?",
          )
          .join("."),
    expectedEntryCount: expected.size,
    entryCount: entries.length,
    missingByKind: Object.freeze(missingByKind),
    extraEntryCount: count((key) => !expected.has(key), seen.keys()),
    extraEntryKinds: Object.freeze(extraEntryKinds),
    repeatedEntryCount: count((key) => (seen.get(key) ?? 0) > 1, seen.keys()),
    emptyEntries,
    oversizedEntries,
    duplicateSourceEntries,
    unknownSourceKeys,
  });
}

/**
 * The shape of the Filters group an employment-correlation refusal names:
 * each child's kind and the closed field names of its include leaves.
 */
export function diagnoseCorrelationGroup(rawOutput: unknown, path: string) {
  if (!isRecord(rawOutput) || !isRecord(rawOutput.content)) return null;
  let node: unknown = { filters: rawOutput.content.filters };
  for (const segment of path.split(".")) {
    if (Array.isArray(node)) node = node[Number(segment)];
    else if (isRecord(node)) node = node[segment];
    else return null;
  }
  if (!isRecord(node) || !Array.isArray(node.children)) return null;
  const token = (value: unknown) =>
    typeof value === "string" && /^[a-z_]{1,64}$/u.test(value) ? value : "?";
  const fields = (child: unknown, found = new Set<string>()): Set<string> => {
    if (!isRecord(child)) return found;
    if (Array.isArray(child.children))
      for (const nested of child.children) fields(nested, found);
    else if (isRecord(child.predicate)) fields(child.predicate, found);
    else if (child.polarity !== "exclude") found.add(token(child.field));
    return found;
  };
  return Object.freeze({
    groupKind: token(node.kind),
    children: Object.freeze(
      node.children.map((child) =>
        Object.freeze({
          kind: isRecord(child) ? token(child.kind) : "?",
          includeFields: Object.freeze([...fields(child)].sort()),
        }),
      ),
    ),
  });
}

const locationFields = new Set([
  "person_country",
  "person_region",
  "person_city",
  "person_location",
]);

function leaves(node: unknown, found: JsonRecord[] = []): JsonRecord[] {
  if (!isRecord(node)) return found;
  if (node.kind === "all" || node.kind === "any") {
    for (const child of Array.isArray(node.children) ? node.children : [])
      leaves(child, found);
    return found;
  }
  if (node.kind === "same_employment" || node.kind === "same_employment_hard") {
    leaves(node.predicate, found);
    return found;
  }
  found.push(node);
  return found;
}

/**
 * v14 keeps a company_cohort child to its location boundary and one current
 * title family. Only closed field names leave the analysis.
 */
export function analyzeCompanyCohortChildren(filters: unknown) {
  const routes =
    isRecord(filters) && Array.isArray(filters.routes)
      ? filters.routes.filter(isRecord)
      : [];
  const children =
    isRecord(filters) &&
    isRecord(filters.root) &&
    Array.isArray(filters.root.children)
      ? filters.root.children.filter(isRecord)
      : [];
  const forbiddenFields = new Set<string>();
  let locationLeafCount = 0;
  let titleIncludeLeafCount = 0;
  let titleExcludeLeafCount = 0;
  const cohortRoutes = routes.filter(
    (route) => route.kind === "company_cohort",
  );
  let missingChild = false;
  for (const route of cohortRoutes) {
    const child = children.find((node) => node.id === route.childId);
    if (child === undefined) {
      missingChild = true;
      continue;
    }
    for (const leaf of leaves(child)) {
      const field = typeof leaf.field === "string" ? leaf.field : "?";
      if (locationFields.has(field)) {
        locationLeafCount += 1;
      } else if (field === "current_title") {
        if (leaf.polarity === "exclude") titleExcludeLeafCount += 1;
        else titleIncludeLeafCount += 1;
      } else {
        forbiddenFields.add(field);
      }
    }
  }
  return Object.freeze({
    cohortRouteCount: cohortRoutes.length,
    locationLeafCount,
    titleIncludeLeafCount,
    titleExcludeLeafCount,
    forbiddenFields: Object.freeze([...forbiddenFields].sort()),
    failingChecks: Object.freeze([
      ...(missingChild ? ["company_cohort_child_missing"] : []),
      ...(forbiddenFields.size === 0 ? [] : ["company_cohort_child_not_broad"]),
      ...(cohortRoutes.length > 0 && titleIncludeLeafCount === 0
        ? ["company_cohort_child_title_family_missing"]
        : []),
      ...(titleIncludeLeafCount > 3 * Math.max(1, cohortRoutes.length)
        ? ["company_cohort_child_title_anchors_above_three"]
        : []),
    ]),
  });
}

/**
 * Pool evidence shaped as production refinement builds it: the ranked route
 * and every cohort route read too broad, the others within range, with the
 * measured hard constraints, route kinds, cohorts and coverage criteria.
 */
export function coveragePoolEvidence(
  filters: unknown,
  coverage: NonNullable<StrategyGenerationPoolEvidenceV1["coverageCriteria"]>,
): Readonly<{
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
  const entries = routes.map((route) => {
    const totalCount =
      route.kind === "ranked"
        ? 180_000
        : route.kind === "company_cohort"
          ? 120_000
          : 4_200;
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
      ...(coverage.length === 0 ? {} : { coverageCriteria: coverage }),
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
    workflowRunId: `pro-203-strategy-generation-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export const strategyGenerationV14CanaryCases = Object.freeze([
  "initial_generation",
  "pool_evidence_regeneration",
  "refusal_retry",
] as const);
type CaseLabel = (typeof strategyGenerationV14CanaryCases)[number];

export function strategyGenerationV14CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 3,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyGenerationV14CanaryCase.promptId,
    promptVersion: strategyGenerationV14CanaryCase.promptVersion,
    model: strategyGenerationV14CanaryCase.model,
    mappingContractId: strategyGenerationV14CanaryCase.mappingContractId,
    templateHash: strategyGenerationV14CanaryCase.templateHash,
    schemaHash: strategyGenerationV14CanaryCase.schemaHash,
    criterionClassifier: strategyCriterionEvidenceClassifierVersionV3,
    antiPatternCount: 4,
    cases: strategyGenerationV14CanaryCases,
    semanticChecks: Object.freeze([
      "every_v13_check",
      "no_validation_refusal",
      "every_anti_pattern_covered_by_a_hard_exclude_or_penalty_criterion",
      "coverage_criteria_kept_by_pool_feedback_and_retry",
      "company_cohort_child_location_and_one_title_family_only",
    ]),
  });
}

export type StrategyGenerationV14CanaryDependencies = Readonly<{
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
      : analyzeStrategyCriteriaResolvability(content.criteria);
  const antiPatterns =
    output === undefined ? null : analyzeAntiPatternCoverage(input, output);
  const coverageKept =
    output === undefined || coverage === null
      ? null
      : analyzeCoverageKept(coverage, output);
  const cohortChildren =
    filters === undefined ? null : analyzeCompanyCohortChildren(filters);
  const rawFilters =
    isRecord(rawOutput) && isRecord(rawOutput.content)
      ? rawOutput.content.filters
      : undefined;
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
    antiPatterns,
    coverageKept,
    cohortChildren,
    rawCohortChildren:
      output === undefined && rawFilters !== undefined
        ? analyzeCompanyCohortChildren(rawFilters)
        : null,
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
export async function executeStrategyGenerationV14Canary(
  dependencies: StrategyGenerationV14CanaryDependencies,
) {
  const pins = verifyStrategyGenerationV14CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyGenerationV14CanaryCase.promptId,
    promptVersion: strategyGenerationV14CanaryCase.promptVersion,
    model: strategyGenerationV14CanaryCase.model,
    templateHash: strategyGenerationV14CanaryCase.templateHash,
    schemaHash: strategyGenerationV14CanaryCase.schemaHash,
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
    canaryCase: strategyGenerationV14CanaryCase,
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

  const initialInput = await buildStrategyGenerationV14CanaryInput(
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
      poolEvidenceBands: measured.evidence.routes.map((route) =>
        Object.freeze({ band: route.band, kind: route.kind ?? null }),
      ),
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
