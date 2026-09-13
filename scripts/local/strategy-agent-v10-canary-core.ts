import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  runStrategyAgent,
  strategyAgentBusinessDataEnvelope,
  type CompleteStrategyAgentTurnCommand,
  type ExactStrategyAgentInput,
  type StrategyAgent,
  type StrategyAgentStore,
} from "@provena/application";
import {
  strategyAgentOutcomeV3Schema,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";
import {
  checksumStrategyAgentHistoryV1,
  checksumStrategyContentV3,
  checksumStrategyGroundingV1,
  deriveStrategyAgentConfirmedGroundingV1,
  evaluateStrategyProposalV3,
  measureStrategyAgentInput,
  normalizeStrategyContentV3,
  normalizeStrategyGroundingManifestV3,
  type StrategyAgentHistoryManifestV1,
  type StrategyContentV3,
} from "@provena/domain";

import {
  postgresJsonbText,
  sha256Text,
  type StrategyGenerationCanaryPin,
} from "./strategy-generation-v9-canary-core.ts";
import {
  analyzeCompanyCohortChildren,
  buildStrategyGenerationV14CanaryInput,
  strategyGenerationV14CanaryCase,
} from "./strategy-generation-v14-canary-core.ts";

/**
 * The reviewed PRO-203 Strategy agent prompt under test. Pins are the
 * immutable prompt-row constants; a canary never sends bytes that do not
 * reproduce them.
 */
export const strategyAgentV10CanaryCase = Object.freeze({
  caseId: "strategy-agent-v10-anti-pattern-coverage-and-broad-cohort",
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  previousTemplateHash:
    "46d13babde426039cf8d20d61127fead7ed5fff1a58ae50e73bedae4e79db127",
  promptId: "a4000000-0000-4000-8000-000000000020",
  promptVersion: 10,
  schemaHash:
    "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
  templateHash:
    "677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12",
} as const);

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error("canary_template_source_invalid");
  return parts[1]!;
}

/** Each reviewed agent row is its predecessor's bytes plus one amendment. */
const agentAmendments = Object.freeze([
  ["20260908094853_seed_strategy_filters_v2_prompts.sql", "v3_amendment"],
  [
    "20260911120000_seed_strategy_retrieval_boundary_prompts.sql",
    "v4_amendment",
  ],
  ["20260911160100_seed_strategy_filters_v3_prompts.sql", "v5_amendment"],
  ["20260912120300_seed_strategy_route_prompts.sql", "v6_amendment"],
  [
    "20260912140200_seed_strategy_ranked_route_prompts.sql",
    "strategy_agent_prompt_v7_amendment",
  ],
  [
    "20260912170200_seed_strategy_company_cohort_prompts.sql",
    "strategy_agent_prompt_v8_amendment",
  ],
  [
    "20260912180000_seed_strategy_search_resolvable_prompts.sql",
    "strategy_agent_prompt_v9_amendment",
  ],
] as const);

/** Rebuild the reviewed agent v9 bytes from v2 and every amendment since. */
export function reviewedStrategyAgentV9Template(): string {
  return agentAmendments.reduce(
    (template, [file, tag]) => template + migrationPiece(file, tag),
    migrationPiece(
      "20260905211702_seed_strategy_agent_prompt_v2.sql",
      "agent_prompt",
    ),
  );
}

/** Rebuild the reviewed agent v10 bytes from v9 and the PRO-203 amendment. */
export function reviewedStrategyAgentV10Template(): string {
  return (
    reviewedStrategyAgentV9Template() +
    migrationPiece(
      "20260913150200_seed_strategy_generation_v14_prompts.sql",
      "strategy_agent_prompt_v10_amendment",
    )
  );
}

export function verifyStrategyAgentV10CanaryPins(outputSchema: unknown) {
  let previous: string | null;
  let template: string | null;
  try {
    previous = reviewedStrategyAgentV9Template();
    template = reviewedStrategyAgentV10Template();
  } catch {
    previous = null;
    template = null;
  }
  return Object.freeze({
    outputSchema,
    previousTemplateHashMatched:
      previous !== null &&
      sha256Text(previous) === strategyAgentV10CanaryCase.previousTemplateHash,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyAgentV10CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyAgentV10CanaryCase.templateHash,
  });
}

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

const ids = Object.freeze({
  conversation: "a5200000-0000-4000-8000-000000000401",
  member: "a5200000-0000-4000-8000-000000000402",
  message: "a5200000-0000-4000-8000-000000000403",
  version: "a5200000-0000-4000-8000-000000000404",
});

type BrainItem = Readonly<{
  contentChecksum: string;
  section: string;
  sourceKey: string;
}>;

function brainItem(
  items: readonly BrainItem[],
  section: string,
  index: number,
): BrainItem {
  const item = items.filter((candidate) => candidate.section === section)[
    index
  ];
  if (item === undefined) throw new Error("canary_brain_item_missing");
  return item;
}

function titleLeaf(
  id: string,
  values: readonly string[],
  polarity: "exclude" | "include" = "include",
) {
  return { field: "current_title", id, kind: "set", polarity, values };
}

function regionLeaf(id: string) {
  return {
    field: "person_region",
    id,
    kind: "set",
    polarity: "include",
    values: ["New York"],
  };
}

/**
 * A synthetic approved Filters V3 Strategy over the v14 canary Brains: a
 * filtered, a ranked and a broad recently-left company cohort route, with
 * hard_exclude and penalty criteria covering all four anti-patterns.
 */
function syntheticStrategy(
  roleItems: readonly BrainItem[],
  companyItems: readonly BrainItem[],
) {
  const location = brainItem(roleItems, "location_rule", 0);
  const ic = brainItem(roleItems, "must_have", 0);
  const systems = brainItem(roleItems, "must_have", 1);
  const seniority = brainItem(roleItems, "seniority", 0);
  const background = brainItem(roleItems, "target_background", 0);
  const niceToHave = brainItem(roleItems, "nice_to_have", 0);
  const antiPatterns = [0, 1, 2, 3].map((index) =>
    brainItem(roleItems, "anti_pattern", index),
  );
  brainItem(companyItems, "competitor", 0);
  const criteria = [
    [
      "backend_ic",
      "Backend individual contributor",
      "Hands-on individual contributor who ships production backend services in Go or Python.",
      "positive",
      3,
      [],
      ic,
    ],
    [
      "distributed_payments",
      "Distributed payments systems",
      "Five or more years building distributed systems or payments APIs in production.",
      "positive",
      2,
      [],
      systems,
    ],
    [
      "senior_ic",
      "Senior individual contributor",
      "Current seniority is senior individual contributor scope without managing people.",
      "positive",
      2,
      [],
      seniority,
    ],
    [
      "nyc_metro",
      "New York City metro",
      "Current location is in the New York City metro area.",
      "positive",
      2,
      [],
      location,
    ],
    [
      "backend_background",
      "Backend background",
      "Backend or distributed-systems engineering at software, fintech or infrastructure companies.",
      "positive",
      1,
      [],
      background,
    ],
    [
      "kubernetes_events",
      "Kubernetes and events",
      "Kubernetes or event-driven architecture experience.",
      "positive",
      1,
      [],
      niceToHave,
    ],
    [
      "us_based",
      "United States based",
      "Lives in the United States.",
      "hard_exclude",
      null,
      ["us_country"],
      location,
    ],
    [
      "no_founders",
      "No founders",
      "Founders and co-founders are excluded.",
      "hard_exclude",
      null,
      ["exclude_founders"],
      antiPatterns[0]!,
    ],
    [
      "no_executives",
      "No executives",
      "CTOs, VPs and directors of engineering are excluded.",
      "hard_exclude",
      null,
      ["exclude_executives"],
      antiPatterns[1]!,
    ],
    [
      "no_managers",
      "No people managers",
      "Current engineering managers are excluded.",
      "hard_exclude",
      null,
      ["exclude_managers"],
      antiPatterns[2]!,
    ],
    [
      "frontend_only",
      "Frontend-only experience",
      "Experience is mainly frontend, mobile or UI work without backend depth.",
      "penalty",
      2,
      [],
      antiPatterns[3]!,
    ],
  ] as const;
  const labels = { 1: "low", 2: "medium", 3: "high" } as const;
  const content = normalizeStrategyContentV3({
    criteria: {
      items: criteria.map(
        ([id, label, description, effect, magnitude, hardIds], ordinal) => ({
          description,
          effect,
          hardConstraintFilterIds: hardIds,
          id,
          label,
          magnitude,
          ordinal,
          weightLabel: magnitude === null ? null : labels[magnitude],
        }),
      ),
      schemaVersion: 1,
    },
    filters: {
      hardConstraints: [
        {
          field: "person_country",
          id: "us_country",
          kind: "set",
          polarity: "include",
          values: ["United States"],
        },
        titleLeaf("exclude_founders", ["Founder", "Co-Founder"], "exclude"),
        titleLeaf(
          "exclude_executives",
          ["CTO", "VP of Engineering", "Director of Engineering"],
          "exclude",
        ),
        titleLeaf("exclude_managers", ["Engineering Manager"], "exclude"),
      ],
      root: {
        children: [
          {
            children: [
              regionLeaf("core_region"),
              titleLeaf("core_title", [
                "Software Engineer",
                "Backend Engineer",
              ]),
            ],
            id: "core_nyc",
            kind: "all",
          },
          {
            children: [
              regionLeaf("ranked_region"),
              titleLeaf("ranked_title", ["Software Engineer"]),
            ],
            id: "ranked_payments",
            kind: "all",
          },
          {
            children: [
              regionLeaf("cohort_region"),
              titleLeaf("cohort_title", [
                "Software Engineer",
                "Backend Engineer",
              ]),
            ],
            id: "competitor_alumni",
            kind: "all",
          },
        ],
        id: "root",
        kind: "any",
      },
      routes: [
        {
          childId: "core_nyc",
          intent: "Core NYC backend engineers",
          kind: "filtered",
          share: 40,
          sort: "profile_updated",
        },
        {
          childId: "ranked_payments",
          intent: "Payments API engineers",
          kind: "ranked",
          query: "Software Engineer payments APIs distributed systems",
          share: 30,
        },
        {
          childId: "competitor_alumni",
          companyQuery: {
            acquisitionStatus: null,
            companyDomains: [],
            companyLimit: 5,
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
  if (!content.ok) throw new Error(`canary_strategy_${content.error.code}`);
  const source = (item: BrainItem) => ({
    contentChecksum: item.contentChecksum,
    sourceKey: item.sourceKey,
    sourceKind: "role_brain_item" as const,
  });
  const filterSources: readonly (readonly [string, BrainItem])[] = [
    ["us_country", location],
    ["exclude_founders", antiPatterns[0]!],
    ["exclude_executives", antiPatterns[1]!],
    ["exclude_managers", antiPatterns[2]!],
    ["core_region", location],
    ["core_title", ic],
    ["ranked_region", location],
    ["ranked_title", ic],
    ["cohort_region", location],
    ["cohort_title", ic],
  ];
  const grounding = normalizeStrategyGroundingManifestV3(
    {
      entries: [
        ...filterSources.map(([itemKey, item]) => ({
          block: "filters",
          itemKey,
          sources: [source(item)],
        })),
        ...criteria.map(([itemKey, , , , , , item]) => ({
          block: "criteria",
          itemKey,
          sources: [source(item)],
        })),
      ],
      schemaVersion: 1,
    },
    content.value,
    "brain_generation",
  );
  if (!grounding.ok)
    throw new Error(`canary_grounding_${grounding.error.code}`);
  return Object.freeze({ content: content.value, grounding: grounding.value });
}

export type StrategyAgentV10CanaryPromptPin = Readonly<{
  outputSchema: unknown;
  template: string;
}>;

/** Build the exact, checksummed worker input for one Member message. */
export async function buildStrategyAgentV10CanaryInput(
  pin: StrategyAgentV10CanaryPromptPin,
  memberMessage: string,
  now: number,
): Promise<ExactStrategyAgentInput> {
  // The generation canary supplies the Brains and capability context only;
  // its prompt is replaced below.
  const generation = await buildStrategyGenerationV14CanaryInput(
    Object.freeze({
      canaryCase: strategyGenerationV14CanaryCase,
      outputSchema: {},
      schemaHashMatched: true,
      template: "unused",
      templateHashMatched: true,
    }) as unknown as StrategyGenerationCanaryPin,
    now,
  );
  const { content, grounding } = syntheticStrategy(
    generation.roleBrain.items,
    generation.companyBrain.items,
  );
  const [contentChecksum, groundingChecksum] = await Promise.all([
    checksumStrategyContentV3(content, strategyCrustdataMappingContractIdV3),
    checksumStrategyGroundingV1(grounding),
  ]);
  const messages = Object.freeze([
    Object.freeze({
      aiRunId: null,
      assistantKind: null,
      content: memberMessage,
      id: ids.message,
      memberId: ids.member,
      messageRole: "member" as const,
      refusalTopic: null,
      sequenceNumber: 1,
      sources: Object.freeze([]),
      warningCode: null,
    }),
  ]);
  const strategyVersions = Object.freeze([
    Object.freeze({
      changeReason: null,
      contentChecksum,
      createdByMemberId: null,
      creationChannel: "brain_generation" as const,
      groundingChecksum,
      id: ids.version,
      initiatedByMemberId: ids.member,
      parentVersionId: null,
      readableDiff: null,
      sources: Object.freeze(
        grounding.entries.flatMap((entry) =>
          entry.sources.map((item, sourceOrdinal) =>
            Object.freeze({
              block: entry.block,
              contentChecksum: item.contentChecksum,
              itemKey: entry.itemKey,
              sourceKey: item.sourceKey,
              sourceKind: item.sourceKind,
              sourceOrdinal,
            }),
          ),
        ),
      ),
      versionNumber: 1,
    }),
  ]);
  const manifest = Object.freeze({
    conversationId: ids.conversation,
    messageHistoryThroughSequenceNumber: 1,
    messages,
    schemaVersion: 1 as const,
    strategyHistoryThroughVersionNumber: 1,
    strategyId: generation.strategy.id,
    strategyVersions,
  }) satisfies StrategyAgentHistoryManifestV1;
  const input = Object.freeze({
    asOfDate: generation.asOfDate,
    capabilityContext: generation.capabilityContext,
    capabilityContextChecksum: generation.capabilityContextChecksum,
    company: generation.company,
    companyBrain: generation.companyBrain,
    conversation: Object.freeze({
      id: ids.conversation,
      messageHistoryThroughSequenceNumber: 1,
      messages,
    }),
    history: Object.freeze({
      canonicalCodePointCount: 0,
      canonicalUtf8ByteCount: 0,
      manifestChecksum: await checksumStrategyAgentHistoryV1(manifest),
      strategyHistoryThroughVersionNumber: 1,
      strategyVersions,
    }),
    prompt: Object.freeze({
      id: strategyAgentV10CanaryCase.promptId,
      model: strategyAgentV10CanaryCase.model,
      outputSchema: pin.outputSchema,
      schemaHash: strategyAgentV10CanaryCase.schemaHash,
      schemaVersion: 1 as const,
      template: pin.template,
    }),
    role: generation.role,
    roleBrain: generation.roleBrain,
    schemaVersion: 1 as const,
    strategy: Object.freeze({
      content,
      contentChecksum,
      grounding,
      groundingChecksum,
      id: generation.strategy.id,
      mappingContractId: strategyCrustdataMappingContractIdV3,
      rootLockVersion: 1,
      versionId: ids.version,
      versionNumber: 1,
    }),
  }) as unknown as ExactStrategyAgentInput;
  const measurement = measureStrategyAgentInput(
    strategyAgentBusinessDataEnvelope(input),
    { messageCount: messages.length, strategyVersionCount: 1 },
  );
  return Object.freeze({
    ...input,
    history: Object.freeze({
      ...input.history,
      canonicalCodePointCount: measurement.canonicalCodePointCount,
      canonicalUtf8ByteCount: measurement.canonicalUtf8ByteCount,
    }),
  });
}

const coverageEffects: ReadonlySet<string> = new Set([
  "hard_exclude",
  "penalty",
]);

/**
 * Whether each base hard_exclude and penalty criterion came back with the
 * same id, effect and content. An ordinal shift alone is counted, not failed:
 * a shorter block moves positions the prompt cannot hold.
 */
export function analyzeCoverageCriteria(
  base: StrategyContentV3,
  proposed: StrategyContentV3,
) {
  const failing = new Set<string>();
  const required = base.criteria.items.filter((criterion) =>
    coverageEffects.has(criterion.effect),
  );
  let kept = 0;
  let ordinalShifted = 0;
  for (const criterion of required) {
    const next = proposed.criteria.items.find(
      (candidate) => candidate.id === criterion.id,
    );
    if (next === undefined) {
      failing.add("coverage_criterion_dropped");
      continue;
    }
    if (next.effect !== criterion.effect) {
      failing.add("coverage_criterion_effect_changed");
      continue;
    }
    if (
      canonical({ ...next, ordinal: 0 }) !==
      canonical({ ...criterion, ordinal: 0 })
    ) {
      failing.add("coverage_criterion_changed");
      continue;
    }
    if (next.ordinal !== criterion.ordinal) ordinalShifted += 1;
    kept += 1;
  }
  return Object.freeze({
    required: required.length,
    kept,
    ordinalShifted,
    failingChecks: Object.freeze([...failing].sort()),
  });
}

/**
 * The anti-pattern sourceKeys the production confirmation would keep on
 * hard_exclude or penalty criteria. Reported as an observation: confirmation
 * reattributes a content change, but not an ordinal alone, to the Member message.
 */
export async function analyzeConfirmedCoverage(
  input: ExactStrategyAgentInput,
  proposed: StrategyContentV3,
) {
  const antiPatterns = input.roleBrain.items.filter(
    (item) => item.section === "anti_pattern",
  );
  const derived = await deriveStrategyAgentConfirmedGroundingV1({
    baseContent: input.strategy.content,
    baseGrounding: input.strategy.grounding,
    editedContent: proposed,
    memberMessage: input.conversation.messages.at(-1)?.content,
  });
  if (!derived.ok)
    return Object.freeze({
      required: antiPatterns.length,
      covered: null,
      observations: Object.freeze(["confirmation_grounding_invalid"]),
    });
  const nonPositive = new Set(
    proposed.criteria.items
      .filter((criterion) => criterion.effect !== "positive")
      .map((criterion) => criterion.id),
  );
  const covered = antiPatterns.filter((item) =>
    derived.value.entries.some(
      (entry) =>
        entry.block === "criteria" &&
        nonPositive.has(entry.itemKey) &&
        entry.sources.some((source) => source.sourceKey === item.sourceKey),
    ),
  ).length;
  return Object.freeze({
    required: antiPatterns.length,
    covered,
    observations: Object.freeze(
      covered === antiPatterns.length
        ? []
        : ["anti_pattern_reattributed_on_confirmation"],
    ),
  });
}

function rootChildren(filters: unknown): ReadonlyMap<unknown, JsonRecord> {
  const children =
    isRecord(filters) &&
    isRecord(filters.root) &&
    Array.isArray(filters.root.children)
      ? filters.root.children.filter(isRecord)
      : [];
  return new Map(children.map((child) => [child.id, child]));
}

function routesOf(filters: unknown): readonly JsonRecord[] {
  return isRecord(filters) && Array.isArray(filters.routes)
    ? filters.routes.filter(isRecord)
    : [];
}

/** Closed tokens naming what a proposal changed; no literal leaves it. */
export function proposalChangeKinds(
  base: StrategyContentV3,
  proposed: StrategyContentV3,
): readonly string[] {
  const kinds = new Set<string>();
  const baseRoutes = routesOf(base.filters);
  const nextRoutes = routesOf(proposed.filters);
  const baseChildren = rootChildren(base.filters);
  const nextChildren = rootChildren(proposed.filters);
  if (nextRoutes.length > baseRoutes.length) kinds.add("route_added");
  if (nextRoutes.length < baseRoutes.length) kinds.add("route_removed");
  for (const route of baseRoutes) {
    const next = nextRoutes.find(
      (candidate) => candidate.childId === route.childId,
    );
    const cohort = route.kind === "company_cohort";
    if (next === undefined || next.kind !== route.kind) {
      kinds.add(cohort ? "company_cohort_route_replaced" : "route_replaced");
      continue;
    }
    if (cohort) {
      const query = isRecord(route.companyQuery) ? route.companyQuery : {};
      const nextQuery = isRecord(next.companyQuery) ? next.companyQuery : {};
      if (query.companyLimit !== nextQuery.companyLimit)
        kinds.add("company_limit_changed");
      if (
        canonical({ ...query, companyLimit: null }) !==
        canonical({ ...nextQuery, companyLimit: null })
      )
        kinds.add("company_query_changed");
      if (
        route.employment !== next.employment ||
        route.leftWithinMonths !== next.leftWithinMonths
      )
        kinds.add("cohort_recency_changed");
    }
    if (route.share !== next.share) kinds.add("route_shares_changed");
    if (
      canonical({ ...route, companyQuery: null, share: null }) !==
      canonical({ ...next, companyQuery: null, share: null })
    )
      kinds.add(
        cohort ? "cohort_route_fields_changed" : "route_fields_changed",
      );
    if (
      canonical(baseChildren.get(route.childId)) !==
      canonical(nextChildren.get(next.childId))
    )
      kinds.add(
        cohort ? "company_cohort_child_changed" : "route_child_changed",
      );
  }
  if (
    canonical(base.filters.hardConstraints) !==
    canonical(proposed.filters.hardConstraints)
  )
    kinds.add("hard_constraints_changed");
  if (canonical(base.criteria) !== canonical(proposed.criteria))
    kinds.add("criteria_changed");
  return Object.freeze([...kinds].sort());
}

function criteriaByEffect(content: StrategyContentV3) {
  return Object.freeze(
    content.criteria.items.reduce<Record<string, number>>(
      (counts, criterion) => ({
        ...counts,
        [criterion.effect]: (counts[criterion.effect] ?? 0) + 1,
      }),
      {},
    ),
  );
}

/** Every v10 check on one proposed after-state, as closed tokens and counts. */
export async function analyzeAgentProposalContent(
  input: ExactStrategyAgentInput,
  proposed: StrategyContentV3,
) {
  const base = input.strategy.content as StrategyContentV3;
  const coverage = analyzeCoverageCriteria(base, proposed);
  const cohort = analyzeCompanyCohortChildren(proposed.filters);
  const cohortChildren = Object.freeze({
    ...cohort,
    locationLeafCountBefore: analyzeCompanyCohortChildren(base.filters)
      .locationLeafCount,
    failingChecks: Object.freeze([
      ...cohort.failingChecks,
      ...(cohort.titleIncludeLeafCount > cohort.cohortRouteCount
        ? ["company_cohort_child_title_family_added"]
        : []),
    ]),
  });
  return Object.freeze({
    changeKinds: proposalChangeKinds(base, proposed),
    criteriaByEffectBefore: criteriaByEffect(base),
    criteriaByEffectAfter: criteriaByEffect(proposed),
    coverage,
    confirmedCoverage: await analyzeConfirmedCoverage(input, proposed),
    cohortChildren,
    failingChecks: Object.freeze([
      ...coverage.failingChecks,
      ...cohortChildren.failingChecks,
    ]),
  });
}

/**
 * Closed counts of a refused output's source references, checked the way the
 * application checks them. Keys, item ids and message text never leave it.
 */
export function diagnoseAgentSources(
  input: ExactStrategyAgentInput,
  rawOutput: unknown,
) {
  const parsed = strategyAgentOutcomeV3Schema.safeParse(rawOutput);
  if (!parsed.success) return Object.freeze({ parsed: false as const });
  const output = parsed.data;
  const roleKeys = new Set(input.roleBrain.items.map((item) => item.sourceKey));
  const companyKeys = new Set(
    input.companyBrain.items.map((item) => item.sourceKey),
  );
  const version = input.history.strategyVersions.at(-1);
  const grounded = new Set(
    (version?.sources ?? []).map((item) => `${item.block} ${item.itemKey}`),
  );
  const groundedKeys = new Set(
    (version?.sources ?? []).map((item) => item.itemKey),
  );
  const routeChildren = new Set([
    ...rootChildren(input.strategy.content.filters).keys(),
    ...routesOf(input.strategy.content.filters).map((route) => route.childId),
  ]);
  const counts: Record<string, number> = {};
  const add = (token: string) => {
    counts[token] = (counts[token] ?? 0) + 1;
  };
  const lists = [
    ["message", output.sources],
    ["proposal", output.proposal?.sources ?? []],
  ] as const;
  for (const [where, sources] of lists) {
    const identities = new Set<string>();
    for (const source of sources) {
      const identity = canonical(source);
      if (identities.has(identity)) add(`${where}:duplicate`);
      identities.add(identity);
      if (source.sourceKind === "role_brain_item") {
        add(
          `${where}:role_brain_item:${roleKeys.has(source.sourceKey) ? "valid" : "unknown_key"}`,
        );
      } else if (source.sourceKind === "company_brain_item") {
        add(
          `${where}:company_brain_item:${companyKeys.has(source.sourceKey) ? "valid" : "unknown_key"}`,
        );
      } else if (source.sourceKind === "member_message") {
        add(
          `${where}:member_message:${input.conversation.messages.some((message) => message.sequenceNumber === source.sequenceNumber && message.messageRole === "member") ? "valid" : "unknown_sequence"}`,
        );
      } else if (source.versionNumber !== version?.versionNumber) {
        add(`${where}:strategy_item:unknown_version`);
      } else if (grounded.has(`${source.block} ${source.itemKey}`)) {
        add(`${where}:strategy_item:valid`);
      } else if (routeChildren.has(source.itemKey)) {
        add(`${where}:strategy_item:route_child`);
      } else if (groundedKeys.has(source.itemKey)) {
        add(`${where}:strategy_item:block_mismatch`);
      } else {
        add(`${where}:strategy_item:unknown_key`);
      }
    }
  }
  return Object.freeze({
    parsed: true as const,
    kind: output.kind,
    proposal: output.proposal !== null,
    refCounts: Object.freeze(
      Object.fromEntries(
        Object.entries(counts).sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      ),
    ),
  });
}

const unreachable = async (): Promise<never> => {
  throw new Error("canary_unreachable");
};

type FailedTurn = Parameters<StrategyAgentStore["failStrategyAgentTurn"]>[0];

/** Mirror the production worker with an in-memory store; nothing persists. */
export async function runStrategyAgentV10CanaryTurn(
  input: ExactStrategyAgentInput,
  agent: StrategyAgent,
) {
  const jobId = randomUUID();
  let completion: CompleteStrategyAgentTurnCommand | undefined;
  let failure: FailedTurn | undefined;
  const store = Object.freeze({
    claimStrategyAgentTurn: async () => ({
      claim: { aiRunId: randomUUID(), executionAttemptNumber: 1, jobId },
      outcome: "claimed" as const,
    }),
    completeStrategyAgentTurn: async (
      command: CompleteStrategyAgentTurnCommand,
    ) => {
      completion = command;
      return {
        assistantMessageId: randomUUID(),
        assistantSequenceNumber: 2,
        outcome: "created" as const,
        proposalId: command.output.proposal === null ? null : randomUUID(),
        proposalStatus:
          command.output.proposal === null
            ? ("no_change" as const)
            : ("pending" as const),
        sourceCount: command.output.sources.length,
      };
    },
    deadLetterStrategyAgentTurn: unreachable,
    failStrategyAgentTurn: async (command: FailedTurn) => {
      failure = command;
      return { jobStatus: "failed" as const, outcome: "failed" as const };
    },
    heartbeatStrategyAgentTurn: async () => ({
      outcome: "extended" as const,
    }),
    loadStrategyAgentInput: async () => ({
      input,
      outcome: "loaded" as const,
    }),
    registerStrategyWorkflowRun: unreachable,
  } satisfies StrategyAgentStore);
  const result = await runStrategyAgent(store, agent, {
    claimToken: randomUUID(),
    companyId: input.company.id,
    correlationId: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    roleId: input.role.id,
    workflowRunId: `pro-203-strategy-agent-canary-${randomUUID()}`,
  });
  return { completion, failure, result };
}

export const strategyAgentV10CanaryCases = Object.freeze([
  Object.freeze({
    case: "cohort_deeper_backend" as const,
    memberMessage:
      "For the company-first route of people who recently left a competitor, find people with deeper backend experience.",
  }),
  Object.freeze({
    case: "shorten_criteria" as const,
    memberMessage: "The Criteria block is too long. Please shorten it.",
  }),
]);

export function strategyAgentV10CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: strategyAgentV10CanaryCases.length,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyAgentV10CanaryCase.promptId,
    promptVersion: strategyAgentV10CanaryCase.promptVersion,
    model: strategyAgentV10CanaryCase.model,
    mappingContractId: strategyAgentV10CanaryCase.mappingContractId,
    templateHash: strategyAgentV10CanaryCase.templateHash,
    schemaHash: strategyAgentV10CanaryCase.schemaHash,
    cases: strategyAgentV10CanaryCases.map((item) => item.case),
    semanticChecks: Object.freeze([
      "production_agent_validation_completed",
      "no_out_of_scope_refusal",
      "coverage_criteria_kept_with_id_effect_and_content",
      "company_cohort_child_location_and_one_title_family_only",
    ]),
  });
}

type AgentRun = Awaited<ReturnType<typeof runStrategyAgentV10CanaryTurn>>;

async function caseReport(
  label: (typeof strategyAgentV10CanaryCases)[number]["case"],
  input: ExactStrategyAgentInput,
  run: AgentRun,
  rawOutput: unknown,
  providerCalls: number,
) {
  const output = run.completion?.output;
  const base = input.strategy.content as StrategyContentV3;
  let proposed: StrategyContentV3 | null = null;
  if (output !== undefined && output.proposal !== null) {
    const evaluated = evaluateStrategyProposalV3(base, {
      changedBlocks: output.proposal.changedBlocks,
      criteria: output.proposal.criteria,
      filters: output.proposal.filters,
      schemaVersion: output.proposal.schemaVersion,
    });
    if (evaluated.ok) proposed = evaluated.value.proposedContent;
  }
  const analysis =
    proposed === null
      ? null
      : await analyzeAgentProposalContent(input, proposed);
  const failingChecks = [
    ...(run.result.outcome === "completed" ? [] : ["agent_turn_not_completed"]),
    ...(output?.kind === "out_of_scope_refusal"
      ? ["out_of_scope_refusal"]
      : []),
    ...(output !== undefined && output.proposal !== null && proposed === null
      ? ["proposal_not_evaluable"]
      : []),
    ...(analysis?.failingChecks ?? []),
  ];
  const usage = run.completion ?? run.failure;
  return Object.freeze({
    case: label,
    providerCalls,
    outcome: run.result.outcome,
    providerErrorCode: run.failure?.errorCode ?? null,
    kind: output?.kind ?? null,
    warningCode:
      output !== undefined && "warningCode" in output
        ? output.warningCode
        : null,
    changedBlocks: output?.proposal?.changedBlocks ?? null,
    proposal: analysis,
    sourceDiagnosis:
      run.result.outcome === "completed" || rawOutput === undefined
        ? null
        : diagnoseAgentSources(input, rawOutput),
    failingChecks: Object.freeze(failingChecks),
    usage:
      usage === undefined
        ? null
        : Object.freeze({
            inputTokens: usage.inputTokenCount,
            outputTokens: usage.outputTokenCount,
            status: usage.usageMeasurementStatus,
          }),
    passed: run.result.outcome === "completed" && failingChecks.length === 0,
  });
}

export type StrategyAgentV10CanaryDependencies = Readonly<{
  /** Called only after every hash pin matches. */
  createAgent: () => Promise<StrategyAgent>;
  now: () => number;
  outputSchema: unknown;
}>;

/** One provider call per case; results are closed tokens, counts and usage. */
export async function executeStrategyAgentV10Canary(
  dependencies: StrategyAgentV10CanaryDependencies,
) {
  const pins = verifyStrategyAgentV10CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyAgentV10CanaryCase.promptId,
    promptVersion: strategyAgentV10CanaryCase.promptVersion,
    model: strategyAgentV10CanaryCase.model,
    templateHash: strategyAgentV10CanaryCase.templateHash,
    schemaHash: strategyAgentV10CanaryCase.schemaHash,
    previousTemplateHashMatched: pins.previousTemplateHashMatched,
    templateHashMatched: pins.templateHashMatched,
    schemaHashMatched: pins.schemaHashMatched,
  } as const;
  if (
    pins.template === null ||
    !pins.templateHashMatched ||
    !pins.schemaHashMatched
  )
    return Object.freeze({
      ...base,
      outcome: "hash_pin_mismatch" as const,
      providerCalls: 0,
      cases: Object.freeze([]),
    });
  const promptPin = Object.freeze({
    outputSchema: pins.outputSchema,
    template: pins.template,
  });
  const agent = await dependencies.createAgent();
  let caseCalls = 0;
  let rawOutput: unknown;
  const counted: StrategyAgent = Object.freeze({
    respond: async (agentInput: ExactStrategyAgentInput) => {
      caseCalls += 1;
      rawOutput = undefined;
      const outcome = await agent.respond(agentInput);
      // Held in memory only for closed-count diagnostics.
      if (outcome.outcome === "succeeded") rawOutput = outcome.output;
      return outcome;
    },
  });
  const cases = [];
  for (const item of strategyAgentV10CanaryCases) {
    caseCalls = 0;
    const input = await buildStrategyAgentV10CanaryInput(
      promptPin,
      item.memberMessage,
      dependencies.now(),
    );
    const run = await runStrategyAgentV10CanaryTurn(input, counted);
    cases.push(await caseReport(item.case, input, run, rawOutput, caseCalls));
  }
  return Object.freeze({
    ...base,
    outcome: cases.every((item) => item.passed)
      ? ("under_test_passed" as const)
      : ("under_test_failed" as const),
    providerCalls: cases.reduce((total, item) => total + item.providerCalls, 0),
    cases: Object.freeze(cases),
  });
}
