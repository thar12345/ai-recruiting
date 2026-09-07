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
  previousTitles?: readonly string[];
}>;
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
