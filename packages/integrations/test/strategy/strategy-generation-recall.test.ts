import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  normalizeStrategyGenerationProviderOutput,
  runStrategyGeneration,
  type ExactStrategyGenerationInput,
  type StrategyGenerationStore,
} from "@provena/application";
import {
  strategyCrustdataGeneratedConformanceInputSchema,
  strategyCrustdataMappingManifest,
  strategyCrustdataWireFilterSchema,
  type StrategyGenerationOutputV1,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  strategyBooleanFieldsV3,
  strategyCompanyStatusVocabularyV3,
  strategyEnumSetFieldsV3,
  strategyFunctionVocabularyV3,
  strategyIntegerBoundFieldsV3,
  strategyRecencyFieldsV3,
  strategyRouteSortsV3,
  strategySeniorityVocabularyV3,
} from "@provena/domain";
import type {
  RoleBrainSection,
  StrategyBooleanGroupV1,
  StrategyCriterionV1,
  StrategyFilterLeafV1,
  StrategyFiltersV1,
  StrategyTextFieldV1,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createOpenAIStrategyGeneratorFromSender,
  strategyGenerationOpenAIJsonSchema,
} from "../../src/strategy/openai-strategy.js";
import {
  strategyAgentOpenAIJsonSchemaV3,
  strategyAgentOpenAIJsonSchemaV3CohortRoutes,
  strategyAgentOpenAIJsonSchemaV3RankedRoutes,
  strategyAgentOpenAIJsonSchemaV3Routes,
  strategyExpansionOpenAIJsonSchemaV3,
  strategyExpansionOpenAIJsonSchemaV3Routes,
  strategyFeedbackReviewOpenAIJsonSchemaV3,
  strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
  strategyGenerationOpenAIJsonSchemaV3,
  strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
  strategyGenerationOpenAIJsonSchemaV3RankedRoutes,
  strategyGenerationOpenAIJsonSchemaV3Routes,
} from "../../src/strategy/openai-strategy-schemas.js";
import {
  exactGenerationInput,
  openAIResponse,
  strategyTestIds,
} from "./openai-support.js";

const migration = readFileSync(
  new URL(
    "../../../../supabase/migrations/20260907045029_improve_strategy_filter_coverage.sql",
    import.meta.url,
  ),
  "utf8",
);
const prompt = migration.split("$strategy_prompt$")[1]!;

function textLeaf(id: string, field: StrategyTextFieldV1, value: string) {
  return {
    field,
    id,
    kind: "text" as const,
    match: "all_words" as const,
    polarity: "include" as const,
    value,
  };
}

const roleFacts: readonly (readonly [RoleBrainSection, string])[] = [
  [
    "must_have",
    "Own software product delivery from discovery through release.",
  ],
  [
    "must_have",
    "Design maintainable systems and make sound architectural tradeoffs.",
  ],
  [
    "must_have",
    "Communicate decisions clearly in writing and work independently.",
  ],
  ["nice_to_have", "React or TypeScript experience is helpful, not required."],
  ["nice_to_have", "Configurable workflow product experience is a plus."],
  [
    "target_background",
    "Software product engineering in customer-facing B2B teams.",
  ],
  [
    "target_company",
    "Smaller product teams are preferred; employer size is flexible.",
  ],
  [
    "seniority",
    "Staff scope: frame ambiguous problems and influence engineering quality.",
  ],
  [
    "location_rule",
    "Must live anywhere in Canada; city and employer HQ do not matter.",
  ],
  [
    "anti_pattern",
    "Avoid inability to deliver without fully specified tickets.",
  ],
  [
    "anti_pattern",
    "Avoid unwillingness to collaborate across technical layers.",
  ],
  [
    "anti_pattern",
    "Avoid dependence on synchronous approval for routine decisions.",
  ],
];

function richInput(): ExactStrategyGenerationInput {
  const base = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
  const sectionCounts = new Map<string, number>();
  return {
    ...base,
    prompt: { ...base.prompt, template: prompt },
    role: { ...base.role, title: "Staff Product Engineer" },
    roleBrain: {
      ...base.roleBrain,
      coverage: {
        ...base.roleBrain.coverage,
        anti_pattern: "covered",
        location_rule: "covered",
        nice_to_have: "covered",
        seniority: "covered",
        target_background: "covered",
        target_company: "covered",
      },
      items: roleFacts.map(([section, text], index) => {
        const ordinal = sectionCounts.get(section) ?? 0;
        sectionCounts.set(section, ordinal + 1);
        return {
          contentChecksum: createHash("sha256").update(text).digest("hex"),
          coordinates: null,
          ordinal,
          section,
          sourceKey: `role_source_${String(index + 1).padStart(3, "0")}`,
          text,
        };
      }),
    },
  };
}

const broadFilters: StrategyFiltersV1 = {
  schemaVersion: 1,
  root: {
    id: "occupational_routes",
    kind: "any",
    children: [
      textLeaf("software_engineer", "current_title", "software engineer"),
      textLeaf("software_developer", "current_title", "software developer"),
      textLeaf("product_engineer", "current_title", "product engineer"),
      {
        id: "builder_evidence",
        kind: "all",
        children: [
          textLeaf("software_work", "current_role_description", "software"),
          textLeaf(
            "engineering_work",
            "current_role_description",
            "engineering",
          ),
        ],
      },
    ],
  },
  hardConstraints: [
    {
      id: "canada",
      kind: "set",
      field: "person_country",
      polarity: "include",
      values: ["Canada"],
    },
  ],
};

function richOutput(
  input: ExactStrategyGenerationInput,
): StrategyGenerationOutputV1 {
  const entries: StrategyGenerationOutputV1["grounding"]["entries"][number][] =
    [];
  function ground(
    block: "filters" | "criteria",
    itemKey: string,
    indices: number[],
  ) {
    entries.push({
      block,
      itemKey,
      sources: indices.map((index) => {
        const source = input.roleBrain.items[index]!;
        return {
          sourceKey: source.sourceKey,
          contentChecksum: source.contentChecksum,
          sourceKind: "role_brain_item" as const,
        };
      }),
    });
  }
  for (const id of [
    "software_engineer",
    "software_developer",
    "product_engineer",
    "software_work",
    "engineering_work",
  ]) {
    ground("filters", id, [0, 5]);
  }
  ground("filters", "canada", [8]);
  const criteria: StrategyCriterionV1[] = [];
  function criterion(
    id: string,
    label: string,
    description: string,
    effect: "positive" | "penalty",
    magnitude: 1 | 2 | 3,
    sources: number[],
  ) {
    criteria.push({
      id,
      label,
      description,
      effect,
      magnitude,
      weightLabel:
        magnitude === 1
          ? "low"
          : magnitude === 2
            ? "medium"
            : effect === "positive"
              ? "high"
              : "heavy",
      hardConstraintFilterIds: [],
      ordinal: criteria.length,
    });
    ground("criteria", id, sources);
  }
  criterion(
    "ownership",
    "Product delivery",
    "Required: evidence of owning discovery, delivery and iteration; verify if absent.",
    "positive",
    3,
    [0],
  );
  criterion(
    "system_design",
    "System design",
    "Required: architectural judgment and maintainable systems; verify if absent.",
    "positive",
    3,
    [1],
  );
  criterion(
    "written_decisions",
    "Independent written decisions",
    "Required: clear written decisions and independent delivery; missing evidence needs verification.",
    "positive",
    3,
    [2],
  );
  criterion(
    "staff_scope",
    "Technical scope",
    "Look for problem framing and influence on engineering quality, regardless of title wording.",
    "positive",
    3,
    [7],
  );
  criterion(
    "product_context",
    "Relevant product environment",
    "Prefer customer-facing B2B product work in smaller teams; current company size is not a cutoff.",
    "positive",
    2,
    [5, 6],
  );
  criterion(
    "web_stack",
    "Preferred web stack",
    "React or TypeScript is a bonus, not required; missing listed skills is unknown.",
    "positive",
    1,
    [3],
  );
  criterion(
    "workflow_depth",
    "Workflow product experience",
    "Prefer experience with configurable workflows.",
    "positive",
    2,
    [4],
  );
  criterion(
    "ticket_dependence",
    "Ticket dependence",
    "Penalize demonstrated inability to work without complete tickets, not missing profile detail.",
    "penalty",
    3,
    [9],
  );
  criterion(
    "boundary_refusal",
    "Cross-layer refusal",
    "Penalize demonstrated unwillingness to cross layers, not a frontend or backend specialty alone.",
    "penalty",
    3,
    [10],
  );
  criterion(
    "approval_dependence",
    "Approval dependence",
    "Penalize evidence of requiring synchronous approval for routine decisions.",
    "penalty",
    2,
    [11],
  );
  criteria.push({
    id: "canada_eligibility",
    label: "Canada eligibility",
    description: "Exclude candidates outside Canada.",
    effect: "hard_exclude",
    magnitude: null,
    weightLabel: null,
    hardConstraintFilterIds: ["canada"],
    ordinal: criteria.length,
  });
  ground("criteria", "canada_eligibility", [8]);
  return {
    schemaVersion: 1,
    content: {
      filters: broadFilters,
      criteria: { schemaVersion: 1, items: criteria },
    },
    grounding: { schemaVersion: 1, entries },
  };
}

// This evaluator is deliberately limited to the documented text/set operations
// exercised by these synthetic cohorts. It is not an A5 query compiler or a
// substitute for provider tests of tokenization, vocabulary, or nested arrays.
type Candidate = Readonly<{
  id: string;
  country: string;
  title: string;
  description?: string;
  headline?: string;
  previousTitles?: readonly string[];
  region?: string;
}>;
function containsPhrase(actual: string, query: string): boolean {
  const tokens = actual.toLowerCase().split(/\s+/u);
  const words = query.toLowerCase().split(/\s+/u);
  return tokens.some((_, index) =>
    words.every((word, offset) => tokens[index + offset] === word),
  );
}
type WireNode = ReturnType<
  typeof strategyCrustdataWireFilterSchema.parse
>["conditions"][number];
function matches(node: WireNode, candidate: Candidate): boolean {
  if ("conditions" in node) {
    return node.op === "and"
      ? node.conditions.every((child) => matches(child, candidate))
      : node.conditions.some((child) => matches(child, candidate));
  }
  const values: Record<string, readonly string[]> = {
    "basic_profile.location.country": [candidate.country],
    [strategyCrustdataMappingManifest.set.fields.person_region]: [
      candidate.region ?? "",
    ],
    [strategyCrustdataMappingManifest.text.fields.headline]: [
      candidate.headline ?? "",
    ],
    "experience.employment_details.current.title": [candidate.title],
    "experience.employment_details.title": [
      candidate.title,
      ...(candidate.previousTitles ?? []),
    ],
    "experience.employment_details.current.description": [
      candidate.description ?? "",
    ],
  };
  const actual = values[node.field];
  if (actual === undefined)
    throw new Error(`Unsupported cohort field: ${node.field}`);
  if (node.type === "in" || node.type === "not_in") {
    return node.type === "in"
      ? actual.some((value) => node.value.includes(value))
      : actual.every((value) => !node.value.includes(value));
  }
  if (node.type === "(!)")
    return actual.every((value) => !containsPhrase(value, node.value));
  if (node.type !== "(.)" && node.type !== "[.]")
    throw new Error("Unsupported cohort operator");
  const query = node.value.toLowerCase().split(/\s+/u);
  return actual.some((value) => {
    const tokens = value.toLowerCase().split(/\s+/u);
    return node.type === "(.)"
      ? query.every((word) => tokens.includes(word))
      : tokens.some((_, index) =>
          query.every((word, offset) => tokens[index + offset] === word),
        );
  });
}

function wireLeaf(leaf: StrategyFilterLeafV1): WireNode {
  if (leaf.kind === "text")
    return {
      field: strategyCrustdataMappingManifest.text.fields[leaf.field],
      type:
        leaf.polarity === "exclude"
          ? "(!)"
          : strategyCrustdataMappingManifest.text.operators.include[leaf.match],
      value: leaf.value,
    };
  if (leaf.kind === "set")
    return {
      field: strategyCrustdataMappingManifest.set.fields[leaf.field],
      type: strategyCrustdataMappingManifest.set.operators[leaf.polarity],
      value: [...leaf.values],
    };
  throw new Error("Unsupported cohort leaf");
}
function wireGroup(group: StrategyBooleanGroupV1): WireNode {
  return {
    op: group.kind === "all" ? "and" : "or",
    conditions: group.children.map((child) => {
      if ("children" in child) return wireGroup(child);
      if (child.kind === "same_employment")
        throw new Error("Cohort does not model employment correlation");
      return wireLeaf(child);
    }),
  };
}
function wireFilters(filters: StrategyFiltersV1) {
  return strategyCrustdataWireFilterSchema.parse({
    op: "and",
    conditions: [
      wireGroup(filters.root),
      ...filters.hardConstraints.map((leaf) => {
        if (leaf.kind === "same_employment_hard")
          throw new Error("Cohort does not model employment correlation");
        return wireLeaf(leaf);
      }),
    ],
  });
}

describe("Strategy generation candidate recall", () => {
  it("requires systematic Filter coverage without pretending raw transcripts are available", () => {
    expect(prompt).toContain("inventory every Role Brain item");
    expect(prompt).toContain(
      "Represent each material searchable item in Filters",
    );
    expect(prompt).toContain("Few filters are not inherently safer or better");
    expect(prompt).toContain(
      "raw transcript text is deliberately not supplied",
    );
    expect(prompt).toContain(
      "a generic skill by itself is not an occupational route",
    );
  });

  it("replays a complete broad strategy through the real provider and application boundaries", async () => {
    const input = richInput();
    const output = richOutput(input);
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(output)),
    };
    const complete = vi.fn().mockResolvedValue({
      outcome: "created",
      criterionCount: 11,
      filterCount: 6,
      sourceCount: 17,
      versionId: strategyTestIds.version,
      versionNumber: 1,
    });
    const store: StrategyGenerationStore = {
      claimStrategyGeneration: vi.fn().mockResolvedValue({
        outcome: "claimed",
        claim: {
          aiRunId: strategyTestIds.aiRun,
          jobId: strategyTestIds.job,
          executionAttemptNumber: 1,
        },
      }),
      loadStrategyGenerationInput: vi
        .fn()
        .mockResolvedValue({ outcome: "loaded", input }),
      completeStrategyGeneration: complete,
      heartbeatStrategyGeneration: vi
        .fn()
        .mockResolvedValue({ outcome: "extended" }),
      failStrategyGeneration: vi.fn(),
      deadLetterStrategyGeneration: vi.fn(),
      registerStrategyWorkflowRun: vi.fn(),
    };
    const result = await runStrategyGeneration(
      store,
      createOpenAIStrategyGeneratorFromSender(sender),
      {
        claimToken: "00000000-0000-4000-8000-000000000811",
        companyId: input.company.id,
        roleId: input.role.id,
        correlationId: strategyTestIds.correlation,
        jobId: strategyTestIds.job,
        outboxEventId: strategyTestIds.outbox,
        workflowRunId: "recall_fixture",
      },
    );
    expect(result.outcome).toBe("completed");
    expect(complete).toHaveBeenCalledOnce();
    expect(store.failStrategyGeneration).not.toHaveBeenCalled();
    expect(sender.create.mock.calls[0]![0].instructions).toBe(prompt);
    expect(
      strategyCrustdataGeneratedConformanceInputSchema.safeParse({
        asOfDate: input.asOfDate,
        filters: output.content.filters,
        generationContext: {
          kind: "brain_generation",
          brainCoordinateEvidence: [],
        },
      }).success,
    ).toBe(true);
    const positiveSources = new Set(
      output.grounding.entries
        .filter((entry) =>
          output.content.criteria.items.some(
            (criterion) =>
              criterion.id === entry.itemKey && criterion.effect === "positive",
          ),
        )
        .flatMap((entry) => entry.sources.map((source) => source.sourceKey)),
    );
    for (const source of input.roleBrain.items.filter((item) =>
      [
        "must_have",
        "seniority",
        "nice_to_have",
        "target_background",
        "target_company",
      ].includes(item.section),
    ))
      expect(positiveSources.has(source.sourceKey)).toBe(true);
  });

  it("keeps qualified title variants and unconventional builders without admitting unrelated professions", () => {
    const candidates: Candidate[] = [
      { id: "staff", country: "Canada", title: "Staff Software Engineer" },
      { id: "senior", country: "Canada", title: "Senior Software Developer" },
      {
        id: "principal",
        country: "Canada",
        title: "Principal Software Engineer",
      },
      { id: "product", country: "Canada", title: "Product Engineer" },
      {
        id: "builder",
        country: "Canada",
        title: "Builder",
        description: "Software delivery and product engineering",
      },
      { id: "chief_of_staff", country: "Canada", title: "Chief of Staff" },
      { id: "staff_nurse", country: "Canada", title: "Staff Nurse" },
      {
        id: "outside_canada",
        country: "United States",
        title: "Staff Software Engineer",
      },
      {
        id: "outside_builder",
        country: "United States",
        title: "Builder",
        description: "Software engineering",
      },
    ];
    const broad = wireFilters(broadFilters);
    expect(
      candidates
        .filter((candidate) => matches(broad, candidate))
        .map(({ id }) => id),
    ).toEqual(["staff", "senior", "principal", "product", "builder"]);
    const minimal = wireFilters({
      ...broadFilters,
      root: {
        id: "minimal",
        kind: "all",
        children: [textLeaf("staff", "current_title", "Staff")],
      },
    });
    expect(
      candidates
        .filter((candidate) => matches(minimal, candidate))
        .map(({ id }) => id),
    ).toEqual(["staff", "chief_of_staff", "staff_nurse"]);
  });

  it("uses explicit OR for alternative occupations rather than exact membership or piped keywords", () => {
    const sales: StrategyFiltersV1 = {
      schemaVersion: 1,
      root: {
        id: "sales",
        kind: "any",
        children: [
          textLeaf(
            "sdr_words",
            "current_title",
            "sales development representative",
          ),
          textLeaf(
            "bdr_words",
            "current_title",
            "business development representative",
          ),
          textLeaf("sdr_abbreviation", "current_title", "SDR"),
          textLeaf("bdr_abbreviation", "current_title", "BDR"),
        ],
      },
      hardConstraints: [],
    };
    const wire = wireFilters(sales);
    for (const title of [
      "Senior Sales Development Representative",
      "Business Development Representative",
      "Enterprise SDR",
      "BDR",
    ])
      expect(
        matches(wire, { id: title, country: "United States", title }),
      ).toBe(true);
    expect(
      matches(wire, {
        id: "accountant",
        country: "United States",
        title: "Accountant",
      }),
    ).toBe(false);
    expect(JSON.stringify(wire)).not.toContain("|");
  });

  it("preserves relevant previous experience when a current occupation is not required", () => {
    const candidate: Candidate = {
      id: "between_roles",
      country: "Canada",
      title: "Between roles",
      previousTitles: ["Principal Software Engineer"],
    };
    const historical = wireFilters({
      ...broadFilters,
      root: {
        id: "relevant_experience",
        kind: "any",
        children: [
          textLeaf("engineering_experience", "any_title", "software engineer"),
        ],
      },
    });
    expect(matches(wireFilters(broadFilters), candidate)).toBe(false);
    expect(matches(historical, candidate)).toBe(true);
    expect(
      matches(historical, { ...candidate, country: "United States" }),
    ).toBe(false);
    expect(
      matches(historical, {
        ...candidate,
        previousTitles: ["Software Sales", "Civil Engineer"],
      }),
    ).toBe(false);
  });

  it("keeps sparse inputs valid without introducing a new minimum filter or rubric size", () => {
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    const sparse = {
      ...richOutput(richInput()),
      content: {
        filters: {
          schemaVersion: 1,
          root: {
            id: "root",
            kind: "all",
            children: [textLeaf("typescript", "skill", "TypeScript")],
          },
          hardConstraints: [],
        },
        criteria: {
          schemaVersion: 1,
          items: [
            {
              id: "typescript_depth",
              label: "TypeScript",
              description: "Required TypeScript experience.",
              effect: "positive",
              magnitude: 3,
              weightLabel: "high",
              hardConstraintFilterIds: [],
              ordinal: 0,
            },
          ],
        },
      },
      grounding: {
        schemaVersion: 1,
        entries: ["typescript", "typescript_depth"].map((itemKey, index) => ({
          block: index === 0 ? "filters" : "criteria",
          itemKey,
          sources: [
            {
              contentChecksum: input.roleBrain.items[0]!.contentChecksum,
              sourceKey: input.roleBrain.items[0]!.sourceKey,
              sourceKind: "role_brain_item",
            },
          ],
        })),
      },
    };
    expect(normalizeStrategyGenerationProviderOutput(sparse).ok).toBe(true);
  });
});

function migrationPiece(file: string, tag: string): string {
  const parts = readFileSync(
    new URL(`../../../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  ).split(`$${tag}$`);
  if (parts.length !== 3) throw new Error(`Missing migration piece ${tag}`);
  return parts[1]!;
}

/** Rebuild the exact reviewed V8 bytes from their immutable predecessors. */
function retrievalBoundaryPrompt(): string {
  const v7 =
    prompt
      .replaceAll(
        "Return one Strategy Generation Output V1 object in the supplied schema.",
        "Return one Strategy Generation Output V2 contract object in the supplied schema.",
      )
      .replaceAll(
        "Use schemaVersion 1 throughout.",
        "Use schemaVersion 1 for the generation envelope, Criteria and grounding, and schemaVersion 2 for Filters.",
      ) +
    migrationPiece(
      "20260908094853_seed_strategy_filters_v2_prompts.sql",
      "v7_amendment",
    );
  let v8 = v7;
  for (let index = 1; index <= 7; index += 1) {
    const file = "20260911120000_seed_strategy_retrieval_boundary_prompts.sql";
    const before = migrationPiece(file, `r${index}_old`);
    expect(v8.split(before)).toHaveLength(2);
    v8 = v8.replace(before, migrationPiece(file, `r${index}_new`));
  }
  return (
    v8 +
    migrationPiece(
      "20260911120000_seed_strategy_retrieval_boundary_prompts.sql",
      "v8_amendment",
    )
  );
}

function excludeTitle(
  id: string,
  field: "current_title" | "headline",
  value: string,
) {
  return {
    field,
    id,
    kind: "text" as const,
    match: "phrase" as const,
    polarity: "exclude" as const,
    value,
  };
}

const managementTitles = [
  ["founder", "Founder"],
  ["co_founder", "Co-Founder"],
  ["ceo", "CEO"],
  ["cto", "CTO"],
  ["chief", "Chief"],
  ["vp", "VP"],
  ["director", "Director"],
  ["head_of", "Head of"],
] as const;

const nycRegion = {
  field: "person_region" as const,
  id: "nyc_area",
  kind: "set" as const,
  polarity: "include" as const,
  values: ["Connecticut", "New Jersey", "New York"],
};

const nycIndividualContributorFilters: StrategyFiltersV1 = {
  schemaVersion: 1,
  root: {
    id: "ic_title_families",
    kind: "any",
    children: [
      textLeaf("software_engineer", "current_title", "software engineer"),
      textLeaf("software_developer", "current_title", "software developer"),
      textLeaf("backend_engineer", "current_title", "backend engineer"),
    ],
  },
  hardConstraints: [
    nycRegion,
    ...managementTitles.map(([id, value]) =>
      excludeTitle(`title_excludes_${id}`, "current_title", value),
    ),
    excludeTitle("headline_excludes_founder", "headline", "Founder"),
  ],
};

describe("Strategy generation retrieval boundary (V8)", () => {
  it("rebuilds the reviewed V8 bytes and bounds retrieval instead of maximizing it", () => {
    const v8 = retrievalBoundaryPrompt();
    expect(createHash("sha256").update(v8).digest("hex")).toBe(
      "5f4c7dd800529921a01b2558709985cbd99578305923294d9c9dfa9c56cddfab",
    );
    expect(v8).toContain(
      "a pool of millions is a retrieval failure rather than recall",
    );
    expect(v8).toContain(
      "A covered Role Brain location_rule is eligibility, not a preference",
    );
    expect(v8).toContain("the occupational anchor is current_title");
    expect(v8).toContain("## Retrieval boundary amendment (v8)");
    expect(v8).not.toContain(
      "Do not optimize for the fewest output items or the most restrictive query.",
    );
    expect(v8).not.toContain("A Canada-wide staff-level");
    // V6 inventory and correlation guidance survive the replacements.
    expect(v8).toContain("inventory every Role Brain item");
    expect(v8).toContain(
      "Never allow the title from one concurrent current job",
    );
  });

  it("keeps New York individual contributors and excludes founders, executives and other regions", () => {
    const candidates: Candidate[] = [
      {
        id: "brooklyn_senior",
        country: "United States",
        region: "New York",
        title: "Senior Software Engineer",
        headline: "Senior Software Engineer building payments APIs",
      },
      {
        id: "jersey_city_developer",
        country: "United States",
        region: "New Jersey",
        title: "Software Developer",
      },
      {
        id: "stamford_backend",
        country: "United States",
        region: "Connecticut",
        title: "Staff Backend Engineer",
      },
      {
        id: "nyc_cofounder_cto",
        country: "United States",
        region: "New York",
        title: "Co-Founder & CTO",
        headline: "Co-Founder building developer tools",
      },
      {
        id: "nyc_founder_engineer",
        country: "United States",
        region: "New York",
        title: "Founding Software Engineer",
        headline: "Founder at a stealth startup",
      },
      {
        id: "nyc_vp_engineering",
        country: "United States",
        region: "New York",
        title: "VP Platform and Software Engineer",
      },
      {
        id: "nyc_director",
        country: "United States",
        region: "New York",
        title: "Director of Software Engineering",
      },
      {
        id: "bangalore_engineer",
        country: "India",
        region: "Karnataka",
        title: "Senior Software Engineer",
      },
      {
        id: "san_francisco_engineer",
        country: "United States",
        region: "California",
        title: "Software Engineer",
      },
      {
        id: "nyc_past_engineer_now_ceo",
        country: "United States",
        region: "New York",
        title: "CEO",
        previousTitles: ["Software Engineer"],
      },
    ];
    const wire = wireFilters(nycIndividualContributorFilters);
    expect(
      candidates
        .filter((candidate) => matches(wire, candidate))
        .map(({ id }) => id),
    ).toEqual(["brooklyn_senior", "jersey_city_developer", "stamford_backend"]);

    // The same families without the boundary admit every region and track.
    const unbounded = wireFilters({
      ...nycIndividualContributorFilters,
      hardConstraints: [],
    });
    const unboundedMatches = candidates
      .filter((candidate) => matches(unbounded, candidate))
      .map(({ id }) => id);
    expect(unboundedMatches).toContain("bangalore_engineer");
    expect(unboundedMatches).toContain("nyc_vp_engineering");
    expect(unboundedMatches).toContain("nyc_founder_engineer");
  });

  it("completes a bounded NYC Strategy without a warning and warns on the unbounded variant", async () => {
    const input = richInput();
    const locationIndex = input.roleBrain.items.findIndex(
      (item) => item.section === "location_rule",
    );
    const antiPatternIndexes = input.roleBrain.items.flatMap((item, index) =>
      item.section === "anti_pattern" ? [index] : [],
    );
    function output(filters: StrategyFiltersV1): StrategyGenerationOutputV1 {
      const hardIds = filters.hardConstraints.map(
        (constraint) => constraint.id,
      );
      const leafIds = [
        ...(filters.root.children as readonly StrategyFilterLeafV1[]).map(
          (leaf) => leaf.id,
        ),
        ...hardIds,
      ];
      const source = (index: number) => {
        const item = input.roleBrain.items[index]!;
        return {
          contentChecksum: item.contentChecksum,
          sourceKey: item.sourceKey,
          sourceKind: "role_brain_item" as const,
        };
      };
      const criteria: StrategyCriterionV1[] = [
        {
          id: "delivery",
          label: "Product delivery",
          description: "Evidence of owning delivery; verify if absent.",
          effect: "positive",
          magnitude: 3,
          weightLabel: "high",
          hardConstraintFilterIds: [],
          ordinal: 0,
        },
        ...antiPatternIndexes.map((_, offset): StrategyCriterionV1 => ({
          id: `anti_pattern_${offset + 1}`,
          label: `Anti-pattern ${offset + 1}`,
          description: "Penalize demonstrated evidence only.",
          effect: "penalty",
          magnitude: 2,
          weightLabel: "medium",
          hardConstraintFilterIds: [],
          ordinal: offset + 1,
        })),
        ...(hardIds.length === 0
          ? []
          : [
              {
                id: "retrieval_boundary",
                label: "Retrieval boundary",
                description:
                  "Exclude people outside the area or in founder or executive roles.",
                effect: "hard_exclude" as const,
                magnitude: null,
                weightLabel: null,
                hardConstraintFilterIds: hardIds,
                ordinal: antiPatternIndexes.length + 1,
              },
            ]),
      ];
      return {
        schemaVersion: 1,
        content: {
          filters,
          criteria: { schemaVersion: 1, items: criteria },
        },
        grounding: {
          schemaVersion: 1,
          entries: [
            ...leafIds.map((itemKey) => ({
              block: "filters" as const,
              itemKey,
              sources: [source(hardIds.includes(itemKey) ? locationIndex : 0)],
            })),
            {
              block: "criteria" as const,
              itemKey: "delivery",
              sources: [source(0)],
            },
            ...antiPatternIndexes.map((index, offset) => ({
              block: "criteria" as const,
              itemKey: `anti_pattern_${offset + 1}`,
              sources: [source(index)],
            })),
            ...(hardIds.length === 0
              ? []
              : [
                  {
                    block: "criteria" as const,
                    itemKey: "retrieval_boundary",
                    sources: [source(locationIndex)],
                  },
                ]),
          ],
        },
      };
    }
    async function run(filters: StrategyFiltersV1) {
      const store: StrategyGenerationStore = {
        claimStrategyGeneration: vi.fn().mockResolvedValue({
          outcome: "claimed",
          claim: {
            aiRunId: strategyTestIds.aiRun,
            jobId: strategyTestIds.job,
            executionAttemptNumber: 1,
          },
        }),
        loadStrategyGenerationInput: vi
          .fn()
          .mockResolvedValue({ outcome: "loaded", input }),
        completeStrategyGeneration: vi.fn().mockResolvedValue({
          outcome: "created",
          criterionCount: 5,
          filterCount: 13,
          sourceCount: 18,
          versionId: strategyTestIds.version,
          versionNumber: 1,
        }),
        heartbeatStrategyGeneration: vi
          .fn()
          .mockResolvedValue({ outcome: "extended" }),
        failStrategyGeneration: vi.fn(),
        deadLetterStrategyGeneration: vi.fn(),
        registerStrategyWorkflowRun: vi.fn(),
      };
      const result = await runStrategyGeneration(
        store,
        createOpenAIStrategyGeneratorFromSender({
          create: vi.fn().mockResolvedValue(openAIResponse(output(filters))),
        }),
        {
          claimToken: "00000000-0000-4000-8000-000000000812",
          companyId: input.company.id,
          roleId: input.role.id,
          correlationId: strategyTestIds.correlation,
          jobId: strategyTestIds.job,
          outboxEventId: strategyTestIds.outbox,
          workflowRunId: "retrieval_boundary_fixture",
        },
      );
      expect(store.failStrategyGeneration).not.toHaveBeenCalled();
      return result;
    }

    await expect(run(nycIndividualContributorFilters)).resolves.toMatchObject({
      outcome: "completed",
      warningCodes: [],
    });
    await expect(
      run({ ...nycIndividualContributorFilters, hardConstraints: [] }),
    ).resolves.toMatchObject({
      outcome: "completed",
      warningCodes: ["strategy_location_rule_uncovered"],
    });
  });
});

const retrievalBoundaryFile =
  "20260911120000_seed_strategy_retrieval_boundary_prompts.sql";
const filtersV3PromptFile =
  "20260911160100_seed_strategy_filters_v3_prompts.sql";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function compareJsonbKeys(left: string, right: string): number {
  return (
    Buffer.byteLength(left) - Buffer.byteLength(right) ||
    Buffer.compare(Buffer.from(left), Buffer.from(right))
  );
}

/** PostgreSQL's jsonb::text rendering, which the Strategy schema hash covers. */
function postgresJsonbText(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value))
    return `[${value.map(postgresJsonbText).join(", ")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort(compareJsonbKeys)
      .map((key) => `${JSON.stringify(key)}: ${postgresJsonbText(record[key])}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
}

function migrationText(file: string): string {
  return readFileSync(
    new URL(`../../../../supabase/migrations/${file}`, import.meta.url),
    "utf8",
  );
}

/** Read a single-quoted SQL prompt template seeded by an insert values row. */
function quotedPromptTemplate(file: string, id: string): string {
  const match = new RegExp(
    `'${id}'(?:\\s*,\\s*(?:'[^']*'|\\d+)){4}\\s*,\\s*'((?:[^']|'')*)'`,
    "u",
  ).exec(migrationText(file));
  if (match === null) throw new Error(`Missing prompt template ${id}`);
  return match[1]!.replaceAll("''", "'");
}

describe("Strategy Filters V3 prompts", () => {
  it("rebuilds generation V9 from the reviewed V8 bytes and names every V3 leaf", () => {
    const v9 = filtersV3GenerationPrompt();
    const amendment = migrationPiece(filtersV3PromptFile, "v9_amendment");
    expect(sha256(v9)).toBe(
      "cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c",
    );
    expect(v9).not.toContain("seniority enums");
    expect(v9).not.toContain("total-years-of-experience field");
    expect(v9).toContain("and schemaVersion 3 for Filters.");
    for (let index = 1; index <= 7; index += 1) {
      expect(v9).toContain(
        migrationPiece(retrievalBoundaryFile, `r${index}_new`),
      );
    }
    expect(v9).toContain(migrationPiece(retrievalBoundaryFile, "v8_amendment"));
    for (const name of [
      ...strategyEnumSetFieldsV3,
      ...strategyIntegerBoundFieldsV3,
      ...strategyRecencyFieldsV3,
      ...strategyBooleanFieldsV3,
      "education_field_of_study",
      ...strategySeniorityVocabularyV3,
      ...strategyFunctionVocabularyV3,
      ...strategyCompanyStatusVocabularyV3,
    ]) {
      expect(amendment).toContain(name);
    }
    expect(
      amendment.startsWith("\n\n## Filters V3 vocabulary amendment (v9)\n"),
    ).toBe(true);
    expect(amendment).toMatch(
      /\n\nBefore returning, additionally verify: Filters schemaVersion is 3;[^\n]*Return only the structured object\.$/u,
    );
  });

  it("rebuilds agent V5, expansion V3 and feedback review V3 from exact predecessors", () => {
    const agentV4 =
      migrationPiece(
        "20260905211702_seed_strategy_agent_prompt_v2.sql",
        "agent_prompt",
      ) +
      migrationPiece(
        "20260908094853_seed_strategy_filters_v2_prompts.sql",
        "v3_amendment",
      ) +
      migrationPiece(retrievalBoundaryFile, "v4_amendment");
    expect(sha256(agentV4)).toBe(
      "c0bf56949b7b675a893b39da16efbb231df12987a946c02f5eb18039b687bd66",
    );
    expect(
      sha256(agentV4 + migrationPiece(filtersV3PromptFile, "v5_amendment")),
    ).toBe("da8b34cab806eb2d1ad58a0c0be19aaf1d8c2b8e4763b9d67fc046b6cb99e60b");

    for (const [file, predecessorId, predecessorHash, tag, expected] of [
      [
        "20260909150000_strategy_expansion.sql",
        "a5120000-0000-4000-8000-000000000001",
        "0b6978ca86108acfd8b3258ba1fad99ebdc3fe51fedf56a2596f9198afc48830",
        "expansion_v3_amendment",
        "e091db0a2f5150d9d39788c07fda668fc30425bacc1ba9abf3abc75c12d16e38",
      ],
      [
        "20260909160000_strategy_feedback_review.sql",
        "a5130000-0000-4000-8000-000000000001",
        "4eb6ba4afa93b7847f2df3d11456960129bf6ffdb8f4799e71ccad54e87178d7",
        "feedback_v3_amendment",
        "cf2b7ef9d6ca687674441ba3aaa1409400a7f600c3151b04567c06242e3aeaff",
      ],
    ] as const) {
      const predecessor = quotedPromptTemplate(file, predecessorId);
      expect(sha256(predecessor)).toBe(predecessorHash);
      const amendment = migrationPiece(filtersV3PromptFile, tag);
      expect(amendment).toContain(
        "keep the base Strategy's Filters schemaVersion",
      );
      expect(sha256(predecessor + amendment)).toBe(expected);
    }
  });

  it("pins the reviewed V3 schemas, row constants and cost policy in the migration", () => {
    const pinned = [
      [
        "v9_schema",
        strategyGenerationOpenAIJsonSchemaV3,
        sha256(postgresJsonbText(strategyGenerationOpenAIJsonSchemaV3)),
        "31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e",
      ],
      [
        "v5_schema",
        strategyAgentOpenAIJsonSchemaV3,
        sha256(postgresJsonbText(strategyAgentOpenAIJsonSchemaV3)),
        "3882bac939217d9593ee169845a33976c766e0cb9090178a48aabfd3b77814ab",
      ],
      [
        "expansion_schema",
        strategyExpansionOpenAIJsonSchemaV3,
        sha256(canonicalStrategyJson(strategyExpansionOpenAIJsonSchemaV3)),
        "d93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582",
      ],
      [
        "feedback_schema",
        strategyFeedbackReviewOpenAIJsonSchemaV3,
        sha256(canonicalStrategyJson(strategyFeedbackReviewOpenAIJsonSchemaV3)),
        "666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9",
      ],
    ] as const;
    for (const [tag, schema, computed, expected] of pinned) {
      expect(migrationPiece(filtersV3PromptFile, tag)).toBe(
        canonicalStrategyJson(schema),
      );
      expect(computed).toBe(expected);
    }

    const migration = migrationText(filtersV3PromptFile);
    expect(
      Array.from(
        migration.matchAll(
          /prompt_id constant uuid := '([^']+)';\s*expected_prompt_hash constant text :=\s*'([a-f0-9]+)';\s*expected_schema_hash constant text :=\s*'([a-f0-9]+)';/gu,
        ),
        (definition) => definition.slice(1),
      ),
    ).toEqual([
      [
        "a4000000-0000-4000-8000-00000000000f",
        "cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c",
        pinned[0][3],
      ],
      [
        "a4000000-0000-4000-8000-000000000010",
        "da8b34cab806eb2d1ad58a0c0be19aaf1d8c2b8e4763b9d67fc046b6cb99e60b",
        pinned[1][3],
      ],
      [
        "a5120000-0000-4000-8000-000000000003",
        "e091db0a2f5150d9d39788c07fda668fc30425bacc1ba9abf3abc75c12d16e38",
        pinned[2][3],
      ],
      [
        "a5130000-0000-4000-8000-000000000003",
        "cf2b7ef9d6ca687674441ba3aaa1409400a7f600c3151b04567c06242e3aeaff",
        pinned[3][3],
      ],
    ]);

    expect(
      migrationText("20260909180000_sourcing_account_acceptance.sql"),
    ).toContain(migrationPiece(filtersV3PromptFile, "cost_marker"));
    const costReplacement = migrationPiece(
      filtersV3PromptFile,
      "cost_replacement",
    );
    for (const hash of [
      "0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec",
      "b63fc1624ca4374b9e9b12b136b736b0ad356aa144173981679fdc8089aceedd",
      pinned[2][3],
      pinned[3][3],
    ]) {
      expect(costReplacement).toContain(hash);
    }
    // The prompt-to-contract mapping for V9 and V5 belongs to 20260911160000.
    expect(migration).not.toContain("strategy_prompt_mapping_contract_id");
    expect(migration.trimEnd()).toMatch(
      /values \('20260911160100', '20260908022000', null\);\s*reset search_path;\s*reset role;\s*commit;$/u,
    );
  });
});

function filtersV3GenerationPrompt(): string {
  let v9 = retrievalBoundaryPrompt();
  for (const index of [1, 2, 3]) {
    const before = migrationPiece(filtersV3PromptFile, `g${index}_old`);
    expect(v9.split(before)).toHaveLength(2);
    v9 = v9.replace(
      before,
      migrationPiece(filtersV3PromptFile, `g${index}_new`),
    );
  }
  return v9 + migrationPiece(filtersV3PromptFile, "v9_amendment");
}

function filtersV3AgentPrompt(): string {
  return (
    migrationPiece(
      "20260905211702_seed_strategy_agent_prompt_v2.sql",
      "agent_prompt",
    ) +
    migrationPiece(
      "20260908094853_seed_strategy_filters_v2_prompts.sql",
      "v3_amendment",
    ) +
    migrationPiece(retrievalBoundaryFile, "v4_amendment") +
    migrationPiece(filtersV3PromptFile, "v5_amendment")
  );
}

const routePromptFile = "20260912120300_seed_strategy_route_prompts.sql";

describe("Strategy route-aware prompts", () => {
  it("rebuilds generation V10, agent V6, expansion V4 and feedback review V4 from exact predecessors", () => {
    const generation = migrationPiece(routePromptFile, "v10_amendment");
    expect(sha256(filtersV3GenerationPrompt() + generation)).toBe(
      "db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c",
    );
    expect(
      generation.startsWith("\n\n## Named retrieval routes amendment (v10)\n"),
    ).toBe(true);
    expect(generation).toContain("\n\n## Pool feedback amendment (v10)\n");
    expect(generation).toContain("poolEvidence");
    expect(generation).toMatch(
      /\n\nBefore returning, additionally verify: routes is null or lists 2 to 4 routes;[^\n]*Return only the structured object\.$/u,
    );

    const agent = migrationPiece(routePromptFile, "v6_amendment");
    expect(sha256(filtersV3AgentPrompt() + agent)).toBe(
      "5b06f7237b7c55d7e2bc7adfdd1bd01b01a1906e8b9ea365fa7e775356fedc2b",
    );
    expect(
      agent.startsWith("\n\n## Named retrieval routes amendment (v6)\n"),
    ).toBe(true);
    for (const sort of strategyRouteSortsV3) {
      expect(generation).toContain(sort);
      expect(agent).toContain(sort);
    }

    for (const [file, predecessorId, v3Tag, v4Tag, expected] of [
      [
        "20260909150000_strategy_expansion.sql",
        "a5120000-0000-4000-8000-000000000001",
        "expansion_v3_amendment",
        "expansion_v4_amendment",
        "5e6c6a1f36ee427f9cd3d33820a69a89dc6149eb29c41cceb540d800f8110994",
      ],
      [
        "20260909160000_strategy_feedback_review.sql",
        "a5130000-0000-4000-8000-000000000001",
        "feedback_v3_amendment",
        "feedback_v4_amendment",
        "54b87e0b25cd01afc1cd3c2c5412ce5e364020c4373fc9d404a04c100d69de20",
      ],
    ] as const) {
      const amendment = migrationPiece(routePromptFile, v4Tag);
      expect(amendment.startsWith("\n\nNamed routes amendment (v4):")).toBe(
        true,
      );
      expect(amendment).toContain("Every hard constraint binds every route.");
      expect(
        sha256(
          quotedPromptTemplate(file, predecessorId) +
            migrationPiece(filtersV3PromptFile, v3Tag) +
            amendment,
        ),
      ).toBe(expected);
    }
  });

  it("pins the route-aware schemas, row constants, cost policy and function patches", () => {
    const pinned = [
      [
        "v10_schema",
        strategyGenerationOpenAIJsonSchemaV3Routes,
        sha256(postgresJsonbText(strategyGenerationOpenAIJsonSchemaV3Routes)),
        "32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0",
      ],
      [
        "v6_schema",
        strategyAgentOpenAIJsonSchemaV3Routes,
        sha256(postgresJsonbText(strategyAgentOpenAIJsonSchemaV3Routes)),
        "6484c42f19c8bcd1c56cd0e8db934ae63e28bc62edc8f66f575ed333436db1ce",
      ],
      [
        "expansion_schema",
        strategyExpansionOpenAIJsonSchemaV3Routes,
        sha256(
          canonicalStrategyJson(strategyExpansionOpenAIJsonSchemaV3Routes),
        ),
        "60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5",
      ],
      [
        "feedback_schema",
        strategyFeedbackReviewOpenAIJsonSchemaV3Routes,
        sha256(
          canonicalStrategyJson(strategyFeedbackReviewOpenAIJsonSchemaV3Routes),
        ),
        "fefecd96d74a3f1ed112bb36fec08320059614267a576f7a1d022700852a53d8",
      ],
    ] as const;
    for (const [tag, schema, computed, expected] of pinned) {
      expect(migrationPiece(routePromptFile, tag)).toBe(
        canonicalStrategyJson(schema),
      );
      expect(computed).toBe(expected);
    }

    const migration = migrationText(routePromptFile);
    expect(
      Array.from(
        migration.matchAll(
          /prompt_id constant uuid := '([^']+)';\s*expected_prompt_hash constant text :=\s*'([a-f0-9]+)';\s*expected_schema_hash constant text :=\s*'([a-f0-9]+)';/gu,
        ),
        (definition) => definition.slice(1),
      ),
    ).toEqual([
      [
        "a4000000-0000-4000-8000-000000000011",
        "db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c",
        pinned[0][3],
      ],
      [
        "a4000000-0000-4000-8000-000000000012",
        "5b06f7237b7c55d7e2bc7adfdd1bd01b01a1906e8b9ea365fa7e775356fedc2b",
        pinned[1][3],
      ],
      [
        "a5120000-0000-4000-8000-000000000004",
        "5e6c6a1f36ee427f9cd3d33820a69a89dc6149eb29c41cceb540d800f8110994",
        pinned[2][3],
      ],
      [
        "a5130000-0000-4000-8000-000000000004",
        "54b87e0b25cd01afc1cd3c2c5412ce5e364020c4373fc9d404a04c100d69de20",
        pinned[3][3],
      ],
    ]);

    expect(migrationPiece(filtersV3PromptFile, "cost_replacement")).toContain(
      migrationPiece(routePromptFile, "cost_marker"),
    );
    const costReplacement = migrationPiece(routePromptFile, "cost_replacement");
    for (const hash of [
      "0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec",
      "b63fc1624ca4374b9e9b12b136b736b0ad356aa144173981679fdc8089aceedd",
      "d93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582",
      "666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9",
      pinned[2][3],
      pinned[3][3],
    ]) {
      expect(costReplacement).toContain(hash);
    }

    // Each marker must occur exactly once in the reviewed body it patches.
    for (const [file, marker] of [
      [
        "20260911160000_strategy_filters_v3_contract.sql",
        "and prompt_row.version_number = 9",
      ],
      [
        "20260911160000_strategy_filters_v3_contract.sql",
        "and prompt_row.version_number = 5",
      ],
      [
        "20260909150000_strategy_expansion.sql",
        "'promptTemplate',prompt_record.prompt_template,'maximumOutputTokens',4000",
      ],
      [
        "20260909160000_strategy_feedback_review.sql",
        "'promptTemplate',prompt_row.prompt_template,'maximumOutputTokens',4000",
      ],
    ] as const) {
      expect(migrationText(file).split(marker)).toHaveLength(2);
      expect(migration).toContain(`$old$${marker}$old$`);
    }
    expect(migration).toContain(
      "$new$and prompt_row.version_number between 9 and 10$new$",
    );
    expect(migration).toContain(
      "$new$and prompt_row.version_number between 5 and 6$new$",
    );
    expect(migration).toContain("'promptSchemaHash',prompt_record.schema_hash");
    expect(migration).toContain("'promptSchemaHash',prompt_row.schema_hash");
    expect(migration).toContain(
      "drop function private.a5_22_prompt_patch_function(",
    );
    expect(migration.trimEnd()).toMatch(
      /values \('20260912120300', '20260908022000', null\);\s*reset search_path;\s*reset role;\s*commit;$/u,
    );
  });
});

const rankedRoutePromptFile =
  "20260912140200_seed_strategy_ranked_route_prompts.sql";

describe("Strategy ranked-route prompts", () => {
  it("rebuilds generation V11 and agent V7 from the exact route-aware predecessors", () => {
    const generation = migrationPiece(
      rankedRoutePromptFile,
      "strategy_generation_prompt_v11_amendment",
    );
    expect(
      sha256(
        filtersV3GenerationPrompt() +
          migrationPiece(routePromptFile, "v10_amendment") +
          generation,
      ),
    ).toBe("ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8");
    expect(
      generation.startsWith("\n\n## Ranked retrieval routes amendment (v11)\n"),
    ).toBe(true);
    for (const heading of [
      "## Route order amendment (v11)",
      "## Exclusions, relocation and criteria amendment (v11)",
      "## Pool feedback amendment (v11)",
    ]) {
      expect(generation).toContain(`\n\n${heading}\n`);
    }
    expect(generation).toContain("poolEvidence.hardConstraints");
    expect(generation).toContain(
      "\n\nBefore returning, additionally verify: every route has kind filtered or ranked;",
    );

    const agent = migrationPiece(
      rankedRoutePromptFile,
      "strategy_agent_prompt_v7_amendment",
    );
    expect(
      sha256(
        filtersV3AgentPrompt() +
          migrationPiece(routePromptFile, "v6_amendment") +
          agent,
      ),
    ).toBe("4e73ce28a3fe032effea0049f8b2e2ba5e754f58b2520ad5aee81cc77728ef54");
    expect(
      agent.startsWith("\n\n## Ranked retrieval routes amendment (v7)\n"),
    ).toBe(true);
  });

  it("pins the ranked-route schemas, row constants and mapping patch", () => {
    const pinned = [
      [
        "strategy_generation_prompt_v11_schema",
        strategyGenerationOpenAIJsonSchemaV3RankedRoutes,
        "46d2f6dc41851cbe2bbcff773253e9c90602a7302bac75fdfc1371fcadf1bf95",
      ],
      [
        "strategy_agent_prompt_v7_schema",
        strategyAgentOpenAIJsonSchemaV3RankedRoutes,
        "68d29dd32ce3b00e8b5884058aa76bb37c593950e4bbcc0fcfe47edb7e6bee6f",
      ],
    ] as const;
    for (const [tag, schema, expected] of pinned) {
      expect(migrationPiece(rankedRoutePromptFile, tag)).toBe(
        canonicalStrategyJson(schema),
      );
      expect(sha256(postgresJsonbText(schema))).toBe(expected);
    }

    const migration = migrationText(rankedRoutePromptFile);
    expect(
      Array.from(
        migration.matchAll(
          /prompt_id constant uuid := '([^']+)';\s*expected_prompt_hash constant text :=\s*'([a-f0-9]+)';\s*expected_schema_hash constant text :=\s*'([a-f0-9]+)';/gu,
        ),
        (definition) => definition.slice(1),
      ),
    ).toEqual([
      [
        "a4000000-0000-4000-8000-000000000013",
        "ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8",
        pinned[0][2],
      ],
      [
        "a4000000-0000-4000-8000-000000000014",
        "4e73ce28a3fe032effea0049f8b2e2ba5e754f58b2520ad5aee81cc77728ef54",
        pinned[1][2],
      ],
    ]);
    expect(migration).toContain(
      "where prompt_row.id = 'a4000000-0000-4000-8000-000000000011'::uuid",
    );
    expect(migration).toContain(
      "where prompt_row.id = 'a4000000-0000-4000-8000-000000000012'::uuid",
    );

    // The A5-22 mapping replacements are the markers this migration patches.
    const routeMigration = migrationText(routePromptFile);
    for (const [marker, replacement] of [
      [
        "and prompt_row.version_number between 9 and 10",
        "and prompt_row.version_number between 9 and 11",
      ],
      [
        "and prompt_row.version_number between 5 and 6",
        "and prompt_row.version_number between 5 and 7",
      ],
    ] as const) {
      expect(routeMigration).toContain(`$new$${marker}$new$`);
      expect(migration).toContain(`'${marker}'`);
      expect(migration).toContain(`'${replacement}'`);
    }
    expect(migration.trimEnd()).toMatch(
      /values \('20260912140200', '20260908022000', null\);\s*reset search_path;\s*reset role;\s*commit;$/u,
    );
  });
});

const companyCohortPromptFile =
  "20260912150200_seed_strategy_company_cohort_prompts.sql";

describe("Strategy company-first route prompts", () => {
  it("rebuilds generation V12 and agent V8 from the exact ranked-route predecessors", () => {
    const generation = migrationPiece(
      companyCohortPromptFile,
      "strategy_generation_prompt_v12_amendment",
    );
    expect(
      sha256(
        filtersV3GenerationPrompt() +
          migrationPiece(routePromptFile, "v10_amendment") +
          migrationPiece(
            rankedRoutePromptFile,
            "strategy_generation_prompt_v11_amendment",
          ) +
          generation,
      ),
    ).toBe("3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a");
    expect(
      generation.startsWith("\n\n## Company-first routes amendment (v12)\n"),
    ).toBe(true);
    expect(generation).toContain("written in a Company Brain item");
    expect(generation).toContain(
      "\n\nBefore returning, additionally verify: every route has kind filtered, ranked or company_cohort;",
    );

    const agent = migrationPiece(
      companyCohortPromptFile,
      "strategy_agent_prompt_v8_amendment",
    );
    expect(
      sha256(
        filtersV3AgentPrompt() +
          migrationPiece(routePromptFile, "v6_amendment") +
          migrationPiece(
            rankedRoutePromptFile,
            "strategy_agent_prompt_v7_amendment",
          ) +
          agent,
      ),
    ).toBe("9b787b94d00d4542f6f912d1b54b2f51cb26232572103c70a6ed2d230e20c5f0");
    expect(
      agent.startsWith("\n\n## Company-first routes amendment (v8)\n"),
    ).toBe(true);
    expect(agent).toContain("push back and propose no route for it");
  });

  it("pins the company-first schemas, row constants and mapping patch", () => {
    const pinned = [
      [
        "strategy_generation_prompt_v12_schema",
        strategyGenerationOpenAIJsonSchemaV3CohortRoutes,
        "bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc",
      ],
      [
        "strategy_agent_prompt_v8_schema",
        strategyAgentOpenAIJsonSchemaV3CohortRoutes,
        "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
      ],
    ] as const;
    for (const [tag, schema, expected] of pinned) {
      expect(migrationPiece(companyCohortPromptFile, tag)).toBe(
        canonicalStrategyJson(schema),
      );
      expect(sha256(postgresJsonbText(schema))).toBe(expected);
      expect(JSON.stringify(schema)).not.toContain("company_id");
    }

    const migration = migrationText(companyCohortPromptFile);
    expect(
      Array.from(
        migration.matchAll(
          /prompt_id constant uuid := '([^']+)';\s*expected_prompt_hash constant text :=\s*'([a-f0-9]+)';\s*expected_schema_hash constant text :=\s*'([a-f0-9]+)';/gu,
        ),
        (definition) => definition.slice(1),
      ),
    ).toEqual([
      [
        "a4000000-0000-4000-8000-000000000015",
        "3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a",
        pinned[0][2],
      ],
      [
        "a4000000-0000-4000-8000-000000000016",
        "9b787b94d00d4542f6f912d1b54b2f51cb26232572103c70a6ed2d230e20c5f0",
        pinned[1][2],
      ],
    ]);
    expect(migration).toContain(
      "where prompt_row.id = 'a4000000-0000-4000-8000-000000000013'::uuid",
    );
    expect(migration).toContain(
      "where prompt_row.id = 'a4000000-0000-4000-8000-000000000014'::uuid",
    );

    // The A5-23 mapping replacements are the markers this migration patches.
    const rankedMigration = migrationText(rankedRoutePromptFile);
    for (const [marker, replacement] of [
      [
        "and prompt_row.version_number between 9 and 11",
        "and prompt_row.version_number between 9 and 12",
      ],
      [
        "and prompt_row.version_number between 5 and 7",
        "and prompt_row.version_number between 5 and 8",
      ],
    ] as const) {
      expect(rankedMigration).toContain(`'${marker}'`);
      expect(migration).toContain(`'${marker}'`);
      expect(migration).toContain(`'${replacement}'`);
    }
    expect(migration.trimEnd()).toMatch(
      /values \('20260912150200', '20260908022000', null\);\s*reset search_path;\s*reset role;\s*commit;$/u,
    );
  });
});
