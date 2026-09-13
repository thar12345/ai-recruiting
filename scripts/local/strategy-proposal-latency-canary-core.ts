import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  sourcingStrategyAiPolicyV1,
  sourcingStrategyAiPolicyV2,
  strategyExpansionProposalRoutesAreGrounded,
  strategyFeedbackReviewProposalRoutesAreGrounded,
  type StrategyExpansionAgent,
  type StrategyExpansionAgentInput,
  type StrategyExpansionAgentOutcome,
  type StrategyFeedbackReviewAgent,
  type StrategyFeedbackReviewAgentInput,
  type StrategyFeedbackReviewAgentOutcome,
} from "@provena/application";
import {
  canonicalStrategyJson,
  normalizeStrategyContentV3,
  validateStrategyExpansionProposal,
  validateStrategyFeedbackReviewProposal,
  type StrategyContentV3,
} from "@provena/domain";

import { analyzeStrategyCriteriaResolvability } from "./strategy-generation-v13-canary-core.ts";
import {
  analyzeStrategyProposalRoutes,
  reviewedStrategyExpansionV5Template,
  reviewedStrategyFeedbackReviewV5Template,
  strategyProposalV5CanaryCases,
  verifyStrategyProposalV5CanaryPin,
} from "./strategy-proposal-v5-canary-core.ts";

/**
 * PRO-195 latency canary inputs. The v5 canary's Strategy has three leaves per
 * route and four criteria; a String AI-sized Strategy has four routes, a full
 * founder, executive and management exclusion family, twelve weighted
 * criteria and a recent-feedback corpus at the fifty-event maximum. Every
 * name here is synthetic.
 */
export const strategyProposalLatencyFeedbackCount = 50 as const;

const roleBrainFacts = Object.freeze([
  [
    "must_have",
    "Senior Software Engineer who writes backend services and distributed systems for a web data platform.",
  ],
  [
    "must_have",
    "Owns production systems end to end, from investigation through deployment and on-call operations.",
  ],
  [
    "must_have",
    "Designs reliable queues, retries and failure handling for large crawling and extraction pipelines.",
  ],
  [
    "must_have",
    "At least 5 years of professional software engineering experience.",
  ],
  [
    "nice_to_have",
    "Has built web data collection, browser automation or extraction systems.",
  ],
  [
    "nice_to_have",
    "Has shipped applied AI systems and measured model errors in production.",
  ],
  [
    "nice_to_have",
    "Background at a developer tools or data platform company with 11 to 500 employees.",
  ],
  [
    "seniority",
    "Senior, Staff or Principal individual contributor scope; does not manage people.",
  ],
  [
    "location_rule",
    "Based in the New York City metro area (New York, New Jersey or Connecticut) and hybrid from the Manhattan office.",
  ],
  [
    "location_rule",
    "Relocation to New York City from Connecticut is supported for the right engineer.",
  ],
  [
    "anti_pattern",
    "Engineering managers, directors, heads of engineering and vice presidents are not a fit for this individual contributor role.",
  ],
  [
    "anti_pattern",
    "Founders, chief technology officers and other executives are not a fit.",
  ],
  [
    "anti_pattern",
    "Frontend-only engineers with no backend engineer title are not a fit.",
  ],
  [
    "anti_pattern",
    "Research-only engineers who never delivered production software are not a fit.",
  ],
  [
    "team_context",
    "Joins a platform team of eight engineers who share on-call for the web data platform.",
  ],
  [
    "interview_process",
    "Four interviews: backend systems design, coding, operations review and a hiring manager conversation.",
  ],
] as const);

const companyBrainFacts = Object.freeze([
  [
    "what_they_do",
    "Builds a web data platform that collects and structures public web data for AI companies.",
  ],
  [
    "stage",
    "Series B company with about 120 employees, headquartered in New York.",
  ],
  [
    "competitor",
    "Competes for web data customers with Contoso Crawl and Fabrikam Data.",
  ],
  [
    "talent_source",
    "Hires backend engineers from developer tools and data platform companies.",
  ],
  [
    "culture",
    "Small teams with broad ownership and a written design review for every system change.",
  ],
  [
    "tech_stack",
    "Python and Go backend services on Kubernetes with Postgres and a queue for crawl jobs.",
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

const backendTitles = Object.freeze([
  "Backend Engineer",
  "Data Engineer",
  "Platform Engineer",
  "Principal Software Engineer",
  "Senior Backend Engineer",
  "Senior Software Engineer",
  "Software Engineer",
  "Staff Software Engineer",
  "Systems Engineer",
]);

function criterion(
  ordinal: number,
  id: string,
  label: string,
  description: string,
  effect: "hard_exclude" | "penalty" | "positive",
  options: Readonly<{
    hardConstraintFilterIds?: readonly string[];
    magnitude?: 1 | 2 | 3;
  }> = {},
) {
  const magnitude = effect === "hard_exclude" ? null : (options.magnitude ?? 2);
  return {
    description,
    effect,
    hardConstraintFilterIds: options.hardConstraintFilterIds ?? [],
    id,
    label,
    magnitude,
    ordinal,
    weightLabel:
      magnitude === null
        ? null
        : magnitude === 3
          ? "high"
          : magnitude === 2
            ? "medium"
            : "low",
  };
}

function titleExclusion(id: string, value: string) {
  return {
    field: "current_title",
    id,
    kind: "text",
    match: "phrase",
    polarity: "exclude",
    value,
  };
}

function region(id: string, values: readonly string[]) {
  return {
    field: "person_region",
    id,
    kind: "set",
    polarity: "include",
    values,
  };
}

function titles(id: string, field: "any_title" | "current_title") {
  return { field, id, kind: "set", polarity: "include", values: backendTitles };
}

function currentJob(id: string, children: readonly unknown[]) {
  return {
    id,
    kind: "same_employment",
    predicate: { children, id: `${id}_predicate`, kind: "all" },
    scope: "current",
  };
}

/** A String AI-sized Filters V3 Strategy with every route kind. */
export function strategyProposalLatencyBaseContent(): StrategyContentV3 {
  const normalized = normalizeStrategyContentV3({
    criteria: {
      items: [
        criterion(
          0,
          "nyc_metro_location",
          "New York City metro location",
          "Currently located in the New York City metro area: New York, New Jersey or Connecticut.",
          "positive",
        ),
        criterion(
          1,
          "senior_ic_level",
          "Senior individual contributor level",
          "Current seniority level is Senior, Staff or Principal individual contributor.",
          "positive",
          { magnitude: 3 },
        ),
        criterion(
          2,
          "software_engineer_title",
          "Software engineer title",
          "Current job title is a software, backend, platform or data engineer title.",
          "positive",
          { magnitude: 3 },
        ),
        criterion(
          3,
          "engineering_job_function",
          "Engineering job function",
          "Current job function is Engineering.",
          "positive",
        ),
        criterion(
          4,
          "company_headcount_11_to_500",
          "Company headcount 11 to 500",
          "Current employer headcount is between 11 and 500 employees.",
          "positive",
          { magnitude: 1 },
        ),
        criterion(
          5,
          "professional_experience",
          "Professional experience",
          "At least 5 years of professional experience.",
          "positive",
        ),
        criterion(
          6,
          "production_end_to_end_ownership",
          "Production ownership",
          "Owns production software from investigation through deployment and on-call operations.",
          "positive",
          { magnitude: 3 },
        ),
        criterion(
          7,
          "reliable_systems_operations",
          "Reliable systems operations",
          "Designs reliable queues, retries and failure handling for large pipelines.",
          "positive",
        ),
        criterion(
          8,
          "web_data_collection",
          "Web data collection",
          "Has built web data collection, browser automation or extraction systems.",
          "positive",
        ),
        criterion(
          9,
          "applied_ai_systems",
          "Applied AI systems",
          "Has shipped applied AI systems and measured model errors in production.",
          "positive",
          { magnitude: 1 },
        ),
        criterion(
          10,
          "frontend_only_titles",
          "Frontend-only titles",
          "Every job title is a frontend or UI engineer title with no backend engineer title.",
          "penalty",
        ),
        criterion(
          11,
          "research_without_delivery",
          "Research without delivery",
          "Research-only work with no production software delivery.",
          "penalty",
          { magnitude: 1 },
        ),
        criterion(
          12,
          "outside_nyc_metro",
          "Outside New York City metro",
          "Outside the New York City metro area.",
          "hard_exclude",
          { hardConstraintFilterIds: ["nyc_metro_region"] },
        ),
        criterion(
          13,
          "people_management_title",
          "People management title",
          "Current title is Engineering Manager, Director, Head of Engineering or Vice President.",
          "hard_exclude",
          {
            hardConstraintFilterIds: [
              "exclude_director",
              "exclude_head_of",
              "exclude_manager",
              "exclude_vice_president",
              "exclude_vp",
            ],
          },
        ),
        criterion(
          14,
          "founder_or_executive_title",
          "Founder or executive title",
          "Current title is Founder, Chief or CTO.",
          "hard_exclude",
          {
            hardConstraintFilterIds: [
              "exclude_chief",
              "exclude_cto",
              "exclude_founder",
            ],
          },
        ),
      ],
      schemaVersion: 1,
    },
    filters: {
      hardConstraints: [
        region("nyc_metro_region", ["Connecticut", "New Jersey", "New York"]),
        titleExclusion("exclude_manager", "Manager"),
        titleExclusion("exclude_director", "Director"),
        titleExclusion("exclude_head_of", "Head of"),
        titleExclusion("exclude_vice_president", "Vice President"),
        titleExclusion("exclude_vp", "VP"),
        titleExclusion("exclude_founder", "Founder"),
        titleExclusion("exclude_chief", "Chief"),
        titleExclusion("exclude_cto", "CTO"),
      ],
      root: {
        children: [
          {
            children: [
              region("ny_region", ["New York"]),
              currentJob("ny_current_job", [
                titles("ny_backend_titles", "current_title"),
                {
                  field: "current_seniority",
                  id: "ny_senior_level",
                  kind: "enum_set",
                  values: ["Senior"],
                },
              ]),
            ],
            id: "ny_backend_ic",
            kind: "all",
          },
          {
            children: [
              region("nj_region", ["New Jersey"]),
              currentJob("nj_current_job", [
                titles("nj_backend_titles", "current_title"),
                {
                  field: "current_function",
                  id: "nj_engineering_function",
                  kind: "enum_set",
                  values: ["Engineering"],
                },
              ]),
            ],
            id: "nj_backend_ic",
            kind: "all",
          },
          {
            children: [
              region("ct_region", ["Connecticut"]),
              titles("ct_backend_titles", "current_title"),
              {
                comparison: "gte",
                field: "years_of_experience",
                id: "ct_experienced",
                kind: "integer_bound",
                value: 5,
              },
            ],
            id: "ct_relocation_ic",
            kind: "all",
          },
          titles("competitor_alumni", "any_title"),
        ],
        id: "root",
        kind: "any",
      },
      routes: [
        {
          childId: "ny_backend_ic",
          intent: "New York backend ICs ranked on the web data platform",
          kind: "ranked",
          query:
            "Senior Software Engineer backend services distributed systems web data platform",
          share: 40,
        },
        {
          childId: "nj_backend_ic",
          intent: "New Jersey backend engineers",
          kind: "filtered",
          share: 20,
          sort: "profile_updated",
        },
        {
          childId: "ct_relocation_ic",
          intent: "Connecticut engineers open to relocation",
          kind: "filtered",
          share: 20,
          sort: "role_started",
        },
        {
          childId: "competitor_alumni",
          companyQuery: {
            acquisitionStatus: null,
            companyDomains: [],
            companyLimit: 2,
            companyNames: ["Contoso Crawl", "Fabrikam Data"],
            headcountGrowth: null,
            headcountTotal: null,
            industries: [],
            lastFundraiseBeforeMonths: null,
          },
          employment: "recently_left",
          intent: "Recently left a web data competitor",
          kind: "company_cohort",
          leftWithinMonths: 12,
          share: 20,
          sort: "recently_changed_jobs",
        },
      ],
      schemaVersion: 3,
    },
  });
  if (!normalized.ok) {
    throw new Error(
      `canary_base_content_invalid:${normalized.error.code}:${normalized.error.path ?? ""}`,
    );
  }
  return normalized.value;
}

export function buildStrategyExpansionLatencyInput(): StrategyExpansionAgentInput {
  return Object.freeze({
    aggregates: Object.freeze({
      eligibleCount: 99,
      excludedDuplicateCount: 4,
      excludedIdentityConflictCount: 0,
      excludedRecentContactCount: 3,
      excludedSuppressedCount: 1,
      medianEvidenceCoverage: 0.55,
      qualifiedCount: 9,
      returnedCount: 107,
      tier1Count: 3,
      tier2Count: 6,
      tier3Count: 90,
    }),
    baseContent: strategyProposalLatencyBaseContent(),
    companyBrain: brainItems(companyBrainFacts, "company_source"),
    completionRevisionId: randomUUID(),
    countsChecksum: "a".repeat(64),
    proposalId: randomUUID(),
    roleBrain: brainItems(roleBrainFacts, "role_source"),
    roleId: randomUUID(),
    strategyVersionId: randomUUID(),
  });
}

// Reason vocabulary a CPL or client records; every text is synthetic.
const feedbackTemplates = Object.freeze([
  [
    "cpl_rejection",
    "seniority_mismatch",
    "Current title is Engineering Lead managing a team; this Role needs an individual contributor.",
  ],
  [
    "cpl_rejection",
    "location_mismatch",
    "Based outside the New York City metro area with no relocation interest.",
  ],
  [
    "client_pass",
    "experience_gap",
    "No backend services or distributed systems work in recent roles.",
  ],
  [
    "cpl_rejection",
    "title_mismatch",
    "Frontend engineer title only; no backend engineer title in any role.",
  ],
  [
    "client_pass",
    "experience_gap",
    "Research-only background without production software delivery.",
  ],
  [
    "cpl_rejection",
    "seniority_mismatch",
    "Fewer than 5 years of professional software engineering experience.",
  ],
  [
    "client_pass",
    "company_mismatch",
    "Only large enterprise employers; the client prefers data platform companies with 11 to 500 employees.",
  ],
  [
    "cpl_rejection",
    "title_mismatch",
    "Current title is Director of Engineering.",
  ],
  [
    "client_pass",
    "strong_fit_declined",
    "Strong backend engineer but already interviewed with the client last quarter.",
  ],
  [
    "strategy_edit",
    null,
    "Broadened the New Jersey route to include platform engineer titles.",
  ],
] as const);

export function buildStrategyFeedbackReviewLatencyInput(): StrategyFeedbackReviewAgentInput {
  const start = Date.parse("2026-09-01T09:00:00.000Z");
  return Object.freeze({
    baseContent: strategyProposalLatencyBaseContent(),
    completionRevisionId: randomUUID(),
    feedbackInputs: Object.freeze(
      Array.from(
        { length: strategyProposalLatencyFeedbackCount },
        (_, index) => {
          const [kind, reasonCode, reasonText] =
            feedbackTemplates[index % feedbackTemplates.length]!;
          return Object.freeze({
            feedbackEventId: randomUUID(),
            kind,
            occurredAt: new Date(start + index * 3_600_000).toISOString(),
            reasonCode,
            reasonText,
            structuredFeedback: null,
          });
        },
      ),
    ),
    reviewId: randomUUID(),
    roleId: randomUUID(),
    sourcingRunId: randomUUID(),
    strategyVersionId: randomUUID(),
  });
}

export type ProposalUsage = Readonly<{
  estimatedCostMilliUsd: number;
  inputTokens: number;
  outputTokens: number;
}> | null;

function usageReport(usage: ProposalUsage | undefined) {
  return usage === null || usage === undefined
    ? null
    : Object.freeze({
        estimatedCostMilliUsd: usage.estimatedCostMilliUsd,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      });
}

/** Closed-token review of one expansion outcome. */
export function reviewStrategyExpansionOutcome(
  input: StrategyExpansionAgentInput,
  outcome: StrategyExpansionAgentOutcome,
) {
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
  return Object.freeze({
    outcome: outcome.status,
    providerErrorCode: outcome.status === "failed" ? outcome.errorCode : null,
    validationKind: validation?.kind ?? null,
    firmConstraintChanged:
      accepted?.kind === "proposed_change"
        ? accepted.firmConstraintChanged
        : null,
    changedBlocks: accepted?.output.changedBlocks ?? null,
    warningCodes:
      accepted?.output.warnings.map((warning) => warning.code) ?? null,
    routesGrounded: grounded,
    afterRouteKinds: routes?.afterRouteKinds ?? null,
    criteria:
      accepted === null
        ? null
        : analyzeStrategyCriteriaResolvability(
            accepted.output.afterState.criteria,
          ),
    usage: usageReport(outcome.usage),
    failingChecks: Object.freeze(failingChecks),
    passed: failingChecks.length === 0,
  });
}

/** Closed-token review of one recent-feedback review outcome. */
export function reviewStrategyFeedbackReviewOutcome(
  input: StrategyFeedbackReviewAgentInput,
  outcome: StrategyFeedbackReviewAgentOutcome,
) {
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
  return Object.freeze({
    outcome: outcome.status,
    providerErrorCode: outcome.status === "failed" ? outcome.errorCode : null,
    validationKind: validation?.kind ?? null,
    firmConstraintChanged:
      accepted === null
        ? null
        : canonicalStrategyJson(input.baseContent.filters.hardConstraints) !==
          canonicalStrategyJson(
            accepted.output.afterState.filters.hardConstraints,
          ),
    changedBlocks: accepted?.output.changedBlocks ?? null,
    warningCodes:
      accepted?.output.warnings.map((warning) => warning.code) ?? null,
    citedFeedbackCount: accepted?.output.sourceFeedbackEventIds.length ?? null,
    routesGrounded: grounded,
    afterRouteKinds: routes?.afterRouteKinds ?? null,
    criteria:
      accepted === null
        ? null
        : analyzeStrategyCriteriaResolvability(
            accepted.output.afterState.criteria,
          ),
    usage: usageReport(outcome.usage),
    failingChecks: Object.freeze(failingChecks),
    passed: failingChecks.length === 0,
  });
}

/** Nearest-rank percentile over a non-empty sample; null for no sample. */
export function nearestRankPercentile(
  values: readonly number[],
  percentile: number,
): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil((percentile / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1]!;
}

export function distribution(values: readonly number[]) {
  return Object.freeze({
    count: values.length,
    min: values.length === 0 ? null : Math.min(...values),
    p50: nearestRankPercentile(values, 50),
    p90: nearestRankPercentile(values, 90),
    p95: nearestRankPercentile(values, 95),
    max: values.length === 0 ? null : Math.max(...values),
  });
}

/** Run at most `concurrency` tasks at once and keep input order. */
export async function runBounded<T>(
  count: number,
  concurrency: number,
  task: (index: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = new Array(count);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, count) },
    async () => {
      while (next < count) {
        const index = next;
        next += 1;
        results[index] = await task(index);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export type StrategyProposalLatencyAgents = Readonly<{
  expansion: StrategyExpansionAgent;
  feedbackReview: StrategyFeedbackReviewAgent;
}>;

export type StrategyProposalLatencyCapability = "expansion" | "feedbackReview";
export type StrategyProposalLatencyPrompt = "v5" | "v6";

const compactPromptFile =
  "20260912200000_strategy_proposal_compact_prompts_and_invocation_policy.sql";

/** The compact v6 prompt rows PRO-195 seeds, pinned by id and hash. */
export const strategyProposalV6CanaryCases = Object.freeze({
  expansion: Object.freeze({
    capability: "strategy_expansion",
    model: "gpt-5-mini",
    promptId: "a5120000-0000-4000-8000-000000000006",
    promptVersion: 6,
    schemaHash:
      "e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb",
    templateHash:
      "6689c3f51e2d651b48e117c26193bcd35ef70be1fae9caa3bd407f439a232bf2",
  }),
  feedbackReview: Object.freeze({
    capability: "strategy_feedback_review",
    model: "gpt-5-mini",
    promptId: "a5130000-0000-4000-8000-000000000006",
    promptVersion: 6,
    schemaHash:
      "5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a",
    templateHash:
      "50926aa952985c67eee4012339ee19ad0c2227bd7bcb418659e7ebc438224aaf",
  }),
});

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Rebuild the reviewed v6 bytes: the exact v5 template plus its amendment. */
export function reviewedStrategyProposalV6Template(
  capability: StrategyProposalLatencyCapability,
): string {
  return capability === "expansion"
    ? reviewedStrategyExpansionV5Template() +
        migrationPiece(
          compactPromptFile,
          "strategy_expansion_prompt_v6_amendment",
        )
    : reviewedStrategyFeedbackReviewV5Template() +
        migrationPiece(
          compactPromptFile,
          "strategy_feedback_review_prompt_v6_amendment",
        );
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The prompt rows under test, rebuilt and hash-verified before any call. */
export function verifyStrategyProposalLatencyPin(
  capability: StrategyProposalLatencyCapability,
  prompt: StrategyProposalLatencyPrompt,
  outputSchema: unknown,
) {
  if (prompt === "v5") {
    const pin = verifyStrategyProposalV5CanaryPin(capability, outputSchema);
    const expected = strategyProposalV5CanaryCases[capability];
    return Object.freeze({
      promptId: expected.promptId,
      schemaHash: expected.schemaHash,
      schemaHashMatched: pin.schemaHashMatched,
      template: pin.template,
      templateHashMatched: pin.templateHashMatched,
      templateSha256: expected.templateHash,
    });
  }
  const expected = strategyProposalV6CanaryCases[capability];
  let template: string | null;
  try {
    template = reviewedStrategyProposalV6Template(capability);
  } catch {
    template = null;
  }
  return Object.freeze({
    promptId: expected.promptId,
    schemaHash: expected.schemaHash,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(canonicalStrategyJson(outputSchema)) === expected.schemaHash,
    template,
    templateHashMatched:
      template !== null && sha256Text(template) === expected.templateHash,
    templateSha256: expected.templateHash,
  });
}

/** The limits each prompt's purpose policy pins for a production call. */
export function strategyProposalLatencyInvocation(
  capability: StrategyProposalLatencyCapability,
  prompt: StrategyProposalLatencyPrompt,
) {
  const policy =
    prompt === "v6" ? sourcingStrategyAiPolicyV2 : sourcingStrategyAiPolicyV1;
  const cases =
    prompt === "v6"
      ? strategyProposalV6CanaryCases
      : strategyProposalV5CanaryCases;
  return Object.freeze({
    maximumOutputTokens: policy.outputTokenMaximum,
    model: cases[capability].model,
    timeoutMilliseconds: policy.requestTimeoutMilliseconds,
  });
}

export function strategyProposalLatencyCanaryPlan() {
  const base = strategyProposalLatencyBaseContent();
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    automaticRetry: false,
    persistence: "none_in_memory",
    maximumSamplesPerCommand: 20,
    cases: Object.freeze(
      (["expansion", "feedbackReview"] as const).flatMap((capability) =>
        (["v5", "v6"] as const).map((prompt) =>
          Object.freeze({
            capability,
            prompt,
            promptId: (prompt === "v6"
              ? strategyProposalV6CanaryCases
              : strategyProposalV5CanaryCases)[capability].promptId,
            ...strategyProposalLatencyInvocation(capability, prompt),
          }),
        ),
      ),
    ),
    baseStrategy: Object.freeze({
      routeKinds:
        base.filters.routes?.map((route) => route.kind) ?? Object.freeze([]),
      hardConstraintCount: base.filters.hardConstraints.length,
      criteriaCount: base.criteria.items.length,
      canonicalUtf8Bytes: new TextEncoder().encode(canonicalStrategyJson(base))
        .length,
    }),
    feedbackEventCount: strategyProposalLatencyFeedbackCount,
  });
}
