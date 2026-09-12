import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  strategyExpansionProposalRoutesAreGrounded,
  strategyFeedbackReviewProposalRoutesAreGrounded,
  type StrategyExpansionAgent,
  type StrategyExpansionAgentInput,
  type StrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewAgentInput,
} from "@provena/application";
import {
  canonicalStrategyJson,
  normalizeStrategyContentV3,
  validateStrategyExpansionProposal,
  validateStrategyFeedbackReviewProposal,
  type StrategyContentV3,
} from "@provena/domain";

import {
  analyzeStrategyCriteriaResolvability,
  companyCohortChangedFields,
} from "./strategy-generation-v13-canary-core.ts";

/**
 * The reviewed company-first expansion and recent-feedback prompts under
 * test. Pins are the immutable prompt-row constants; a canary never sends
 * bytes that do not reproduce them.
 */
export const strategyProposalV5CanaryCases = Object.freeze({
  expansion: Object.freeze({
    capability: "strategy_expansion",
    model: "gpt-5-mini",
    promptId: "a5120000-0000-4000-8000-000000000005",
    promptVersion: 5,
    schemaHash:
      "388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637",
    templateHash:
      "06c0cc6f2702527897143837ba7ed9534e7c86bdfba9e1d0ca6b2c24c3210d8f",
  }),
  feedbackReview: Object.freeze({
    capability: "strategy_feedback_review",
    model: "gpt-5-mini",
    promptId: "a5130000-0000-4000-8000-000000000005",
    promptVersion: 5,
    schemaHash:
      "8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b",
    templateHash:
      "8f83d97ad138e597ede9204084ff37ec94e29521753c6859a7c740ea4b166d31",
  }),
});

function migrationText(file: string): string {
  return readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );
}

function migrationPiece(file: string, tag: string): string {
  const parts = migrationText(file).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** The V1 template is a single-quoted SQL literal; V2 reused its bytes. */
function version1Template(file: string, promptId: string): string {
  const source = migrationText(file);
  const start = source.indexOf(`'${promptId}'`);
  const match =
    start < 0
      ? null
      : /'gpt-5-mini',\s*'((?:[^']|'')*)'/su.exec(source.slice(start));
  if (match === null) throw new Error("canary_template_source_invalid");
  return match[1]!.replaceAll("''", "'");
}

const filtersV3PromptFile =
  "20260911160100_seed_strategy_filters_v3_prompts.sql";
const routePromptFile = "20260912120300_seed_strategy_route_prompts.sql";
const searchResolvablePromptFile =
  "20260912180000_seed_strategy_search_resolvable_prompts.sql";

/** Rebuild the reviewed expansion v5 bytes down the immutable chain. */
export function reviewedStrategyExpansionV5Template(): string {
  return (
    version1Template(
      "20260909150000_strategy_expansion.sql",
      "a5120000-0000-4000-8000-000000000001",
    ) +
    migrationPiece(filtersV3PromptFile, "expansion_v3_amendment") +
    migrationPiece(routePromptFile, "expansion_v4_amendment") +
    migrationPiece(
      searchResolvablePromptFile,
      "strategy_expansion_prompt_v5_amendment",
    )
  );
}

/** Rebuild the reviewed recent-feedback review v5 bytes down the chain. */
export function reviewedStrategyFeedbackReviewV5Template(): string {
  return (
    version1Template(
      "20260909160000_strategy_feedback_review.sql",
      "a5130000-0000-4000-8000-000000000001",
    ) +
    migrationPiece(filtersV3PromptFile, "feedback_v3_amendment") +
    migrationPiece(routePromptFile, "feedback_v4_amendment") +
    migrationPiece(
      searchResolvablePromptFile,
      "strategy_feedback_review_prompt_v5_amendment",
    )
  );
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export type StrategyProposalV5CanaryPin = Readonly<{
  outputSchema: unknown;
  schemaHashMatched: boolean;
  template: string | null;
  templateHashMatched: boolean;
}>;

export function verifyStrategyProposalV5CanaryPin(
  kind: keyof typeof strategyProposalV5CanaryCases,
  outputSchema: unknown,
): StrategyProposalV5CanaryPin {
  const expected = strategyProposalV5CanaryCases[kind];
  let template: string | null;
  try {
    template =
      kind === "expansion"
        ? reviewedStrategyExpansionV5Template()
        : reviewedStrategyFeedbackReviewV5Template();
  } catch {
    template = null;
  }
  return Object.freeze({
    outputSchema,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256(canonicalStrategyJson(outputSchema)) === expected.schemaHash,
    template,
    templateHashMatched:
      template !== null && sha256(template) === expected.templateHash,
  });
}

// Synthetic facts only: the Role, Company and competitor names are fictional.
const roleBrainFacts = Object.freeze([
  [
    "must_have",
    "Senior Software Engineer who writes backend payments APIs and ledger services.",
  ],
  ["seniority", "Senior individual contributor scope; does not manage people."],
  [
    "location_rule",
    "Based in the New York City metro area and hybrid from the Manhattan office.",
  ],
  [
    "anti_pattern",
    "Engineering managers and directors are not a fit for this individual contributor role.",
  ],
] as const);

const companyBrainFacts = Object.freeze([
  [
    "what_they_do",
    "Builds payment infrastructure APIs for software companies.",
  ],
  [
    "competitor",
    "Competes for payments API customers with Northwind Ledger and Tailspin Payments.",
  ],
] as const);

function brainItems(
  facts: readonly (readonly [string, string])[],
  prefix: string,
) {
  return Object.freeze(
    facts.map(([section, text], index) =>
      Object.freeze({
        key: `${prefix}_${String(index + 1).padStart(3, "0")}`,
        section,
        text,
      }),
    ),
  );
}

/**
 * A compact, valid Filters V3 Strategy with one filtered, one ranked and one
 * company_cohort route over an any root, a location boundary and a management
 * exclusion as hard constraints, and Search-resolvable plus prose criteria.
 */
export function strategyProposalV5BaseContent(): StrategyContentV3 {
  const titleSet = (id: string, values: readonly string[]) => ({
    field: "current_title",
    id,
    kind: "set",
    polarity: "include",
    values,
  });
  const normalized = normalizeStrategyContentV3({
    criteria: {
      items: [
        {
          description:
            "Currently located in the New York City metro area: New York, New Jersey or Connecticut.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "nyc_metro_location",
          label: "New York City metro location",
          magnitude: 2,
          ordinal: 0,
          weightLabel: "medium",
        },
        {
          description:
            "Current seniority level is Senior, Staff or Principal individual contributor.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "senior_ic_level",
          label: "Senior individual contributor level",
          magnitude: 3,
          ordinal: 1,
          weightLabel: "high",
        },
        {
          description:
            "Current job title is a software, backend, platform or data engineer title.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "software_engineer_title",
          label: "Software engineer title",
          magnitude: 2,
          ordinal: 2,
          weightLabel: "medium",
        },
        {
          description:
            "Writes backend payments APIs and ledger services in recent roles.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "payments_api_work",
          label: "Payments API work",
          magnitude: 3,
          ordinal: 3,
          weightLabel: "high",
        },
        {
          description: "Outside the New York City metro area.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["nyc_region"],
          id: "outside_nyc_metro",
          label: "Outside New York City metro",
          magnitude: null,
          ordinal: 4,
          weightLabel: null,
        },
        {
          description:
            "Current title is Engineering Manager or Director of Engineering.",
          effect: "hard_exclude",
          hardConstraintFilterIds: ["exclude_director", "exclude_manager"],
          id: "people_management_title",
          label: "People management title",
          magnitude: null,
          ordinal: 5,
          weightLabel: null,
        },
      ],
      schemaVersion: 1,
    },
    filters: {
      hardConstraints: [
        {
          field: "person_region",
          id: "nyc_region",
          kind: "set",
          polarity: "include",
          values: ["New Jersey", "New York"],
        },
        {
          field: "current_title",
          id: "exclude_manager",
          kind: "text",
          match: "phrase",
          polarity: "exclude",
          value: "Manager",
        },
        {
          field: "current_title",
          id: "exclude_director",
          kind: "text",
          match: "phrase",
          polarity: "exclude",
          value: "Director",
        },
      ],
      root: {
        children: [
          titleSet("core_ic", ["Backend Engineer", "Senior Software Engineer"]),
          titleSet("payments_ic", [
            "Senior Software Engineer",
            "Software Engineer",
          ]),
          titleSet("competitor_alumni", [
            "Backend Engineer",
            "Software Engineer",
          ]),
        ],
        id: "root",
        kind: "any",
      },
      routes: [
        {
          childId: "core_ic",
          intent: "Core NYC backend ICs",
          kind: "filtered",
          share: 40,
          sort: "profile_updated",
        },
        {
          childId: "payments_ic",
          intent: "Payments API engineers",
          kind: "ranked",
          query:
            "Senior Software Engineer backend payments APIs ledger services",
          share: 30,
        },
        {
          childId: "competitor_alumni",
          companyQuery: {
            acquisitionStatus: null,
            companyDomains: [],
            companyLimit: 2,
            companyNames: ["Northwind Ledger", "Tailspin Payments"],
            headcountGrowth: null,
            headcountTotal: null,
            industries: [],
            lastFundraiseBeforeMonths: null,
          },
          employment: "recently_left",
          intent: "Recently left a competitor",
          kind: "company_cohort",
          leftWithinMonths: 12,
          share: 30,
          sort: "recently_changed_jobs",
        },
      ],
      schemaVersion: 3,
    },
  });
  if (!normalized.ok) {
    throw new Error(`canary_base_content_invalid:${normalized.error.code}`);
  }
  return normalized.value;
}

export function buildStrategyExpansionV5CanaryInput(): StrategyExpansionAgentInput {
  return Object.freeze({
    aggregates: Object.freeze({
      eligibleCount: 82,
      excludedDuplicateCount: 3,
      excludedIdentityConflictCount: 0,
      excludedRecentContactCount: 2,
      excludedSuppressedCount: 1,
      medianEvidenceCoverage: 0.55,
      qualifiedCount: 6,
      returnedCount: 88,
      tier1Count: 2,
      tier2Count: 4,
      tier3Count: 76,
    }),
    baseContent: strategyProposalV5BaseContent(),
    companyBrain: brainItems(companyBrainFacts, "company_source"),
    completionRevisionId: randomUUID(),
    countsChecksum: "a".repeat(64),
    proposalId: randomUUID(),
    roleBrain: brainItems(roleBrainFacts, "role_source"),
    roleId: randomUUID(),
    strategyVersionId: randomUUID(),
  });
}

export function buildStrategyFeedbackReviewV5CanaryInput(): StrategyFeedbackReviewAgentInput {
  const occurredAt = "2026-09-12T12:00:00.000Z";
  return Object.freeze({
    baseContent: strategyProposalV5BaseContent(),
    completionRevisionId: randomUUID(),
    feedbackInputs: Object.freeze([
      Object.freeze({
        feedbackEventId: randomUUID(),
        kind: "cpl_rejection" as const,
        occurredAt,
        reasonCode: "seniority_mismatch",
        reasonText:
          "Current title is Staff Engineering Lead managing a team; this Role needs an individual contributor.",
        structuredFeedback: null,
      }),
      Object.freeze({
        feedbackEventId: randomUUID(),
        kind: "client_pass" as const,
        occurredAt,
        reasonCode: "experience_gap",
        reasonText: "No payments or ledger services work in recent roles.",
        structuredFeedback: null,
      }),
      Object.freeze({
        feedbackEventId: randomUUID(),
        kind: "cpl_rejection" as const,
        occurredAt,
        reasonCode: "location_mismatch",
        reasonText: "Based outside the New York City metro area.",
        structuredFeedback: null,
      }),
    ]),
    reviewId: randomUUID(),
    roleId: randomUUID(),
    sourcingRunId: randomUUID(),
    strategyVersionId: randomUUID(),
  });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function routeKinds(filters: unknown): ReadonlyMap<string, string> {
  const routes =
    isRecord(filters) && Array.isArray(filters.routes)
      ? filters.routes.filter(isRecord)
      : [];
  return new Map(
    routes.flatMap((route) =>
      typeof route.childId === "string" && typeof route.kind === "string"
        ? [[route.childId, route.kind] as const]
        : [],
    ),
  );
}

export type StrategyProposalRouteAnalysis = Readonly<{
  afterRouteKinds: readonly string[];
  cohortChangedFields: readonly string[];
  failingChecks: readonly string[];
}>;

/** Closed-token review that the after-state still expresses every base route kind. */
export function analyzeStrategyProposalRoutes(
  baseFilters: unknown,
  afterFilters: unknown,
): StrategyProposalRouteAnalysis {
  const before = routeKinds(baseFilters);
  const after = routeKinds(afterFilters);
  const afterKinds = [...after.values()];
  const cohortChangedFields = companyCohortChangedFields(
    baseFilters,
    afterFilters,
  );
  const cohortQueryChanges = cohortChangedFields.filter(
    (field) => field !== "route",
  );
  const failingChecks = [
    ...([...before.values()].includes("ranked") &&
    !afterKinds.includes("ranked")
      ? ["ranked_route_dropped"]
      : []),
    ...([...before.values()].includes("company_cohort") &&
    !afterKinds.includes("company_cohort")
      ? ["company_cohort_route_dropped"]
      : []),
    ...[...before.entries()].flatMap(([childId, kind]) =>
      after.has(childId) && after.get(childId) !== kind
        ? ["route_kind_changed"]
        : [],
    ),
    ...(cohortQueryChanges.length > 1
      ? ["company_cohort_changed_by_more_than_one_named_change"]
      : []),
  ];
  return Object.freeze({
    afterRouteKinds: Object.freeze(afterKinds),
    cohortChangedFields,
    failingChecks: Object.freeze([...new Set(failingChecks)]),
  });
}

export function strategyProposalV5CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: 2,
    automaticRetry: false,
    persistence: "none_in_memory",
    cases: Object.freeze([
      Object.freeze({
        case: "strategy_expansion",
        ...strategyProposalV5CanaryCases.expansion,
      }),
      Object.freeze({
        case: "strategy_feedback_review",
        ...strategyProposalV5CanaryCases.feedbackReview,
      }),
    ]),
    baseStrategyRouteKinds: Object.freeze([
      "filtered",
      "ranked",
      "company_cohort",
    ]),
    semanticChecks: Object.freeze([
      "provider_output_matches_pinned_schema",
      "domain_proposal_validation_not_invalid",
      "firm_constraint_warning_when_hard_constraints_change",
      "ranked_query_and_cohort_companies_grounded",
      "ranked_and_company_cohort_routes_kept",
      "company_cohort_changed_by_at_most_one_named_change",
    ]),
  });
}

export type StrategyProposalV5CanaryDependencies = Readonly<{
  /** Each factory is called only after its case's hash pins match. */
  createExpansionAgent: () => Promise<StrategyExpansionAgent>;
  createFeedbackReviewAgent: () => Promise<StrategyFeedbackReviewAgent>;
  expansionOutputSchema: unknown;
  feedbackReviewOutputSchema: unknown;
  now: () => number;
}>;

const metadataBase = Object.freeze({
  maximumOutputTokens: 4_000,
  model: "gpt-5-mini",
  timeoutMilliseconds: 30_000,
});

function usageReport(
  usage:
    | Readonly<{
        estimatedCostMilliUsd: number;
        inputTokens: number;
        outputTokens: number;
      }>
    | null
    | undefined,
) {
  return usage === null || usage === undefined
    ? null
    : Object.freeze({
        estimatedCostMilliUsd: usage.estimatedCostMilliUsd,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      });
}

function hashMismatch(
  label: "strategy_expansion" | "strategy_feedback_review",
  pin: StrategyProposalV5CanaryPin,
) {
  return Object.freeze({
    case: label,
    outcome: "hash_pin_mismatch" as const,
    providerCalls: 0,
    schemaHashMatched: pin.schemaHashMatched,
    templateHashMatched: pin.templateHashMatched,
    passed: false,
  });
}

/** Two provider calls; results are closed tokens, counts and usage only. */
export async function executeStrategyProposalV5Canary(
  dependencies: StrategyProposalV5CanaryDependencies,
) {
  const expansionPin = verifyStrategyProposalV5CanaryPin(
    "expansion",
    dependencies.expansionOutputSchema,
  );
  const feedbackPin = verifyStrategyProposalV5CanaryPin(
    "feedbackReview",
    dependencies.feedbackReviewOutputSchema,
  );
  const cases = [];

  if (!expansionPin.templateHashMatched || !expansionPin.schemaHashMatched) {
    cases.push(hashMismatch("strategy_expansion", expansionPin));
  } else {
    const input = buildStrategyExpansionV5CanaryInput();
    const agent = await dependencies.createExpansionAgent();
    const outcome = await agent.generate(input, {
      ...metadataBase,
      promptSchemaHash: strategyProposalV5CanaryCases.expansion.schemaHash,
      promptTemplate: expansionPin.template!,
    });
    const validation =
      outcome.status === "succeeded"
        ? validateStrategyExpansionProposal(input, outcome.output)
        : null;
    const accepted =
      validation !== null && validation.kind !== "invalid" ? validation : null;
    const grounded =
      accepted === null
        ? null
        : strategyExpansionProposalRoutesAreGrounded(
            input,
            accepted.output.afterState,
          );
    const routes =
      accepted === null
        ? null
        : analyzeStrategyProposalRoutes(
            input.baseContent.filters,
            accepted.output.afterState.filters,
          );
    const failingChecks = [
      ...(outcome.status === "failed" ? ["provider_call_failed"] : []),
      ...(validation?.kind === "invalid"
        ? [`proposal_${validation.reason}`]
        : []),
      ...(grounded === false ? ["proposal_routes_ungrounded"] : []),
      ...(routes?.failingChecks ?? []),
    ];
    cases.push(
      Object.freeze({
        case: "strategy_expansion" as const,
        providerCalls: 1,
        outcome: outcome.status,
        providerErrorCode:
          outcome.status === "failed" ? outcome.errorCode : null,
        validationKind: validation?.kind ?? null,
        firmConstraintChanged:
          accepted?.kind === "proposed_change"
            ? accepted.firmConstraintChanged
            : null,
        changedBlocks: accepted?.output.changedBlocks ?? null,
        warningCodes:
          accepted?.output.warnings.map((warning) => warning.code) ?? null,
        sourceKinds:
          accepted === null
            ? null
            : [
                ...new Set(
                  accepted.output.sourceReferences.map(
                    (source) => source.sourceKind,
                  ),
                ),
              ].sort(),
        routesGrounded: grounded,
        routes,
        criteria:
          accepted === null
            ? null
            : analyzeStrategyCriteriaResolvability(
                accepted.output.afterState.criteria,
              ),
        usage: usageReport(outcome.usage),
        failingChecks: Object.freeze(failingChecks),
        passed: failingChecks.length === 0,
      }),
    );
  }

  if (!feedbackPin.templateHashMatched || !feedbackPin.schemaHashMatched) {
    cases.push(hashMismatch("strategy_feedback_review", feedbackPin));
  } else {
    const input = buildStrategyFeedbackReviewV5CanaryInput();
    const agent = await dependencies.createFeedbackReviewAgent();
    const outcome = await agent.generate(input, {
      ...metadataBase,
      promptSchemaHash: strategyProposalV5CanaryCases.feedbackReview.schemaHash,
      promptTemplate: feedbackPin.template!,
    });
    const validation =
      outcome.status === "succeeded"
        ? validateStrategyFeedbackReviewProposal(input, outcome.output)
        : null;
    const accepted =
      validation !== null && validation.kind !== "invalid" ? validation : null;
    const grounded =
      accepted === null
        ? null
        : strategyFeedbackReviewProposalRoutesAreGrounded(
            input,
            accepted.output.afterState,
          );
    const routes =
      accepted === null
        ? null
        : analyzeStrategyProposalRoutes(
            input.baseContent.filters,
            accepted.output.afterState.filters,
          );
    const failingChecks = [
      ...(outcome.status === "failed" ? ["provider_call_failed"] : []),
      ...(validation?.kind === "invalid"
        ? [`proposal_${validation.reason}`]
        : []),
      ...(grounded === false ? ["proposal_routes_ungrounded"] : []),
      ...(routes?.failingChecks ?? []),
    ];
    cases.push(
      Object.freeze({
        case: "strategy_feedback_review" as const,
        providerCalls: 1,
        outcome: outcome.status,
        providerErrorCode:
          outcome.status === "failed" ? outcome.errorCode : null,
        validationKind: validation?.kind ?? null,
        firmConstraintChanged:
          accepted === null
            ? null
            : canonicalStrategyJson(
                input.baseContent.filters.hardConstraints,
              ) !==
              canonicalStrategyJson(
                accepted.output.afterState.filters.hardConstraints,
              ),
        changedBlocks: accepted?.output.changedBlocks ?? null,
        warningCodes:
          accepted?.output.warnings.map((warning) => warning.code) ?? null,
        citedFeedbackCount:
          accepted?.output.sourceFeedbackEventIds.length ?? null,
        routesGrounded: grounded,
        routes,
        criteria:
          accepted === null
            ? null
            : analyzeStrategyCriteriaResolvability(
                accepted.output.afterState.criteria,
              ),
        usage: usageReport(outcome.usage),
        failingChecks: Object.freeze(failingChecks),
        passed: failingChecks.length === 0,
      }),
    );
  }

  return Object.freeze({
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    outcome: cases.every((item) => item.passed)
      ? ("under_test_passed" as const)
      : cases.some((item) => item.outcome === "hash_pin_mismatch")
        ? ("hash_pin_mismatch" as const)
        : ("under_test_failed" as const),
    providerCalls: cases.reduce((total, item) => total + item.providerCalls, 0),
    cases: Object.freeze(cases),
  });
}
