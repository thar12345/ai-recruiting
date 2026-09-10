import type {
  StrategyContentV1,
  StrategyGenerationOutputV1,
  StrategyGroundingManifestV1,
} from "@provena/contracts";
import type {
  ExactStrategyAgentInput,
  ExactStrategyGenerationInput,
  StrategyAgent,
  StrategyAgentErrorCode,
  StrategyAgentInvocationOutcome,
  StrategyGenerationErrorCode,
  StrategyGenerator,
  StrategyGeneratorOutcome,
} from "@provena/application";
import { strategyAgentBusinessDataEnvelope } from "@provena/application";
import {
  checksumStrategyAgentHistoryV1,
  checksumStrategyContentV1,
  checksumStrategyGroundingV1,
  measureStrategyAgentInput,
  type StrategyAgentHistoryManifestV1,
} from "@provena/domain";

const roleSource = Object.freeze({
  contentChecksum: "a".repeat(64),
  sourceKey: "role_brain.must_have.1",
  sourceKind: "role_brain_item" as const,
});
const antiPatternSource = Object.freeze({
  contentChecksum: "b".repeat(64),
  sourceKey: "role_brain.anti_pattern.1",
  sourceKind: "role_brain_item" as const,
});
const companySource = Object.freeze({
  contentChecksum: "c".repeat(64),
  sourceKey: "company_brain.talent_sources.1",
  sourceKind: "company_brain_item" as const,
});

export const syntheticStrategyContent = Object.freeze({
  criteria: Object.freeze({
    items: Object.freeze([
      Object.freeze({
        description: "Prioritize operators who built outbound motions.",
        effect: "positive" as const,
        hardConstraintFilterIds: Object.freeze([]),
        id: "outbound_builder",
        label: "Outbound builder",
        magnitude: 3 as const,
        ordinal: 0,
        weightLabel: "high" as const,
      }),
      Object.freeze({
        description: "Prefer experience in smaller operating environments.",
        effect: "positive" as const,
        hardConstraintFilterIds: Object.freeze([]),
        id: "early_stage",
        label: "Early-stage experience",
        magnitude: 2 as const,
        ordinal: 1,
        weightLabel: "medium" as const,
      }),
      Object.freeze({
        description:
          "Exclude candidates currently working as Account Executives.",
        effect: "hard_exclude" as const,
        hardConstraintFilterIds: Object.freeze(["exclude_current_ae"]),
        id: "avoid_current_ae",
        label: "Current Account Executive",
        magnitude: null,
        ordinal: 2,
        weightLabel: null,
      }),
    ]),
    schemaVersion: 1 as const,
  }),
  filters: Object.freeze({
    hardConstraints: Object.freeze([
      Object.freeze({
        field: "current_title" as const,
        id: "exclude_current_ae",
        kind: "set" as const,
        polarity: "exclude" as const,
        values: Object.freeze(["Account Executive"]),
      }),
    ]),
    root: Object.freeze({
      children: Object.freeze([
        Object.freeze({
          id: "current_target",
          kind: "same_employment" as const,
          predicate: Object.freeze({
            children: Object.freeze([
              Object.freeze({
                field: "current_title" as const,
                id: "target_titles",
                kind: "set" as const,
                polarity: "include" as const,
                values: Object.freeze(["BDR", "SDR"]),
              }),
              Object.freeze({
                comparison: "lt" as const,
                field: "current_company_headcount" as const,
                id: "target_headcount",
                kind: "integer_bound" as const,
                value: 500,
              }),
            ]),
            id: "current_target_predicate",
            kind: "all" as const,
          }),
          scope: "current" as const,
        }),
        Object.freeze({
          field: "person_country" as const,
          id: "target_country",
          kind: "set" as const,
          polarity: "include" as const,
          values: Object.freeze(["Canada"]),
        }),
      ]),
      id: "root",
      kind: "all" as const,
    }),
    schemaVersion: 1 as const,
  }),
}) satisfies StrategyContentV1;

export const syntheticStrategyGrounding = Object.freeze({
  entries: Object.freeze([
    Object.freeze({
      block: "filters" as const,
      itemKey: "exclude_current_ae",
      sources: Object.freeze([antiPatternSource]),
    }),
    Object.freeze({
      block: "filters" as const,
      itemKey: "target_country",
      sources: Object.freeze([companySource]),
    }),
    Object.freeze({
      block: "filters" as const,
      itemKey: "target_headcount",
      sources: Object.freeze([companySource]),
    }),
    Object.freeze({
      block: "filters" as const,
      itemKey: "target_titles",
      sources: Object.freeze([roleSource]),
    }),
    Object.freeze({
      block: "criteria" as const,
      itemKey: "avoid_current_ae",
      sources: Object.freeze([antiPatternSource]),
    }),
    Object.freeze({
      block: "criteria" as const,
      itemKey: "early_stage",
      sources: Object.freeze([companySource]),
    }),
    Object.freeze({
      block: "criteria" as const,
      itemKey: "outbound_builder",
      sources: Object.freeze([roleSource]),
    }),
  ]),
  schemaVersion: 1 as const,
}) satisfies StrategyGroundingManifestV1;

export const syntheticStrategyGenerationOutput = Object.freeze({
  content: syntheticStrategyContent,
  grounding: syntheticStrategyGrounding,
  schemaVersion: 1 as const,
}) satisfies StrategyGenerationOutputV1;

export type StrategyGeneratorFake = StrategyGenerator &
  Readonly<{ invocationCount: () => number }>;

export type StrategyGeneratorFakeOptions = Readonly<{
  scenario?: "sourcing_acceptance";
  failure?: Readonly<{
    errorCode: StrategyGenerationErrorCode;
  }>;
  output?: unknown;
}>;

function intendedEvidence(
  input: ExactStrategyGenerationInput,
  source: StrategyGroundingManifestV1["entries"][number]["sources"][number],
) {
  if (source.sourceKey === "role_brain.must_have.1") {
    return input.roleBrain.items.find(
      (item) => item.section === "must_have" && item.ordinal === 0,
    );
  }
  if (source.sourceKey === "role_brain.anti_pattern.1") {
    return input.roleBrain.items.find(
      (item) => item.section === "anti_pattern" && item.ordinal === 0,
    );
  }
  if (source.sourceKey === "company_brain.talent_sources.1") {
    return input.companyBrain.items.find(
      (item) => item.section === "talent_source" && item.ordinal === 0,
    );
  }
  return undefined;
}

function outputGroundedTo(
  input: ExactStrategyGenerationInput,
): StrategyGenerationOutputV1 | null {
  let complete = true;
  const output = Object.freeze({
    ...syntheticStrategyGenerationOutput,
    grounding: Object.freeze({
      ...syntheticStrategyGenerationOutput.grounding,
      entries: Object.freeze(
        syntheticStrategyGenerationOutput.grounding.entries.map((entry) =>
          Object.freeze({
            ...entry,
            sources: Object.freeze(
              entry.sources.flatMap((source) => {
                const evidence = intendedEvidence(input, source);
                if (evidence === undefined) {
                  complete = false;
                  return [];
                }
                return Object.freeze({
                  contentChecksum: evidence.contentChecksum,
                  sourceKey: evidence.sourceKey,
                  sourceKind: source.sourceKind,
                });
              }),
            ),
          }),
        ),
      ),
    }),
  }) satisfies StrategyGenerationOutputV1;
  return complete ? output : null;
}

/** A bounded integer filter avoids inventing account autocomplete evidence. */
function sourcingAcceptanceOutput(
  input: ExactStrategyGenerationInput,
): StrategyGenerationOutputV1 | null {
  const grounded = outputGroundedTo(input);
  if (grounded === null) return null;
  return {
    schemaVersion: 1,
    content: {
      filters: {
        schemaVersion: 1,
        hardConstraints: [],
        root: {
          id: "root",
          kind: "all",
          children: [
            {
              id: "target_headcount",
              kind: "integer_bound",
              field: "current_company_headcount",
              comparison: "lt",
              value: 500,
            },
          ],
        },
      },
      criteria: {
        ...grounded.content.criteria,
        items: grounded.content.criteria.items.map((item) =>
          item.effect === "hard_exclude"
            ? {
                ...item,
                effect: "penalty" as const,
                magnitude: 3 as const,
                weightLabel: "heavy" as const,
                hardConstraintFilterIds: [],
                description: "Penalize current Account Executive experience.",
              }
            : item,
        ),
      },
    },
    grounding: {
      ...grounded.grounding,
      entries: grounded.grounding.entries.filter(
        (entry) =>
          entry.block === "criteria" || entry.itemKey === "target_headcount",
      ),
    },
  };
}

/** Deterministic test-only fake. It retains only a call count, never private input. */
export function createStrategyGeneratorFake(
  options: StrategyGeneratorFakeOptions = {},
): StrategyGeneratorFake {
  let calls = 0;
  return Object.freeze({
    generate: async (
      input: ExactStrategyGenerationInput,
    ): Promise<StrategyGeneratorOutcome> => {
      calls += 1;
      if (options.failure !== undefined) {
        return Object.freeze({
          ...options.failure,
          inputTokenCount: 0,
          outcome: "failed" as const,
          outputTokenCount: 0,
          providerResponseId: null,
          usageMeasurementStatus: "unknown" as const,
        });
      }
      const output =
        options.output ??
        (options.scenario === "sourcing_acceptance"
          ? sourcingAcceptanceOutput(input)
          : outputGroundedTo(input));
      if (output === null) {
        return Object.freeze({
          errorCode: "strategy_sources_invalid" as const,
          inputTokenCount: 0,
          outcome: "failed" as const,
          outputTokenCount: 0,
          providerResponseId: null,
          usageMeasurementStatus: "unknown" as const,
        });
      }
      return Object.freeze({
        inputTokenCount: 31,
        outcome: "succeeded" as const,
        output,
        outputTokenCount: 47,
        providerResponseId: "response_strategy_fake",
        usageMeasurementStatus: "reported" as const,
      });
    },
    invocationCount: () => calls,
  });
}

const explanationSource = Object.freeze({
  claimKey: "outbound_claim",
  sourceKey: "role_brain.must_have.1",
  sourceKind: "role_brain_item" as const,
});

const changedCriteria = Object.freeze({
  ...syntheticStrategyContent.criteria,
  items: Object.freeze(
    syntheticStrategyContent.criteria.items.map((item) =>
      item.id === "early_stage"
        ? Object.freeze({
            ...item,
            description:
              "Strongly prefer experience in smaller operating environments.",
            magnitude: 3 as const,
            weightLabel: "high" as const,
          })
        : item,
    ),
  ),
});

const criteriaProposal = Object.freeze({
  changedBlocks: Object.freeze(["criteria" as const]),
  criteria: changedCriteria,
  filters: null,
  schemaVersion: 1 as const,
  sources: Object.freeze([explanationSource]),
});

export const syntheticStrategyAgentOutcomes = Object.freeze({
  groundedExplanation: Object.freeze({
    kind: "grounded_explanation" as const,
    message: "The current Strategy prioritizes outbound-building experience.",
    proposal: null,
    schemaVersion: 1 as const,
    sources: Object.freeze([explanationSource]),
  }),
  outOfScopeRefusal: Object.freeze({
    kind: "out_of_scope_refusal" as const,
    message:
      "Candidate rejection diagnosis is outside the Strategy agent scope.",
    proposal: null,
    schemaVersion: 1 as const,
    sources: Object.freeze([]),
    topic: "rejection_diagnosis" as const,
  }),
  proposedChange: Object.freeze({
    kind: "proposed_change" as const,
    message: "I can raise early-stage experience from medium to high.",
    proposal: criteriaProposal,
    schemaVersion: 1 as const,
    sources: Object.freeze([explanationSource]),
  }),
  pushbackWarning: Object.freeze({
    kind: "pushback_warning" as const,
    message: "This change conflicts with the current Role Brain guidance.",
    proposal: criteriaProposal,
    schemaVersion: 1 as const,
    sources: Object.freeze([explanationSource]),
    warningCode: "brain_contradiction" as const,
  }),
});

export const strategyAgentFakeScenarios = Object.freeze([
  "grounded_explanation",
  "out_of_scope_refusal",
  "proposed_change",
  "pushback_warning",
] as const);

export type StrategyAgentFakeScenario =
  (typeof strategyAgentFakeScenarios)[number] | "normalized_no_change";

export type StrategyAgentFake = StrategyAgent &
  Readonly<{ invocationCount: () => number }>;

export type StrategyAgentFakeOptions = Readonly<{
  failure?: Readonly<{ errorCode: StrategyAgentErrorCode }>;
  output?: unknown;
  scenario?: StrategyAgentFakeScenario;
}>;

function agentInputSource(input: ExactStrategyAgentInput):
  | Readonly<{
      claimKey: string;
      sequenceNumber: number;
      sourceKind: "member_message";
    }>
  | Readonly<{
      claimKey: string;
      sourceKey: string;
      sourceKind: "company_brain_item" | "role_brain_item";
    }>
  | null {
  const roleItem = input.roleBrain.items[0];
  if (roleItem !== undefined) {
    return Object.freeze({
      claimKey: "strategy_context",
      sourceKey: roleItem.sourceKey,
      sourceKind: "role_brain_item" as const,
    });
  }
  const companyItem = input.companyBrain.items[0];
  if (companyItem !== undefined) {
    return Object.freeze({
      claimKey: "strategy_context",
      sourceKey: companyItem.sourceKey,
      sourceKind: "company_brain_item" as const,
    });
  }
  const memberMessage = [...input.conversation.messages]
    .reverse()
    .find((message) => message.messageRole === "member");
  return memberMessage === undefined
    ? null
    : Object.freeze({
        claimKey: "strategy_context",
        sequenceNumber: memberMessage.sequenceNumber,
        sourceKind: "member_message" as const,
      });
}

function proposedCriteria(
  input: ExactStrategyAgentInput,
): StrategyContentV1["criteria"] | null {
  const index = input.strategy.content.criteria.items.findIndex(
    (criterion) => criterion.effect !== "hard_exclude",
  );
  if (index < 0) return null;
  const criterion = input.strategy.content.criteria.items[index]!;
  const magnitude = criterion.magnitude === 3 ? 2 : 3;
  const weightLabel =
    magnitude === 2
      ? "medium"
      : criterion.effect === "penalty"
        ? "heavy"
        : "high";
  return Object.freeze({
    ...input.strategy.content.criteria,
    items: Object.freeze(
      input.strategy.content.criteria.items.map((item, itemIndex) =>
        itemIndex === index
          ? Object.freeze({ ...item, magnitude, weightLabel })
          : item,
      ),
    ),
  });
}

function agentOutputFor(
  input: ExactStrategyAgentInput,
  scenario: StrategyAgentFakeScenario,
): unknown | null {
  if (scenario === "out_of_scope_refusal") {
    return Object.freeze({
      kind: "out_of_scope_refusal" as const,
      message:
        "Candidate rejection diagnosis is outside the Strategy agent scope.",
      proposal: null,
      schemaVersion: 1 as const,
      sources: Object.freeze([]),
      topic: "rejection_diagnosis" as const,
    });
  }
  const source = agentInputSource(input);
  if (source === null) return null;
  if (scenario === "grounded_explanation") {
    return Object.freeze({
      kind: "grounded_explanation" as const,
      message: "The current Strategy reflects the supplied Role context.",
      proposal: null,
      schemaVersion: 1 as const,
      sources: Object.freeze([source]),
    });
  }
  const criteria =
    scenario === "normalized_no_change"
      ? input.strategy.content.criteria
      : proposedCriteria(input);
  if (criteria === null) return null;
  const proposal = Object.freeze({
    changedBlocks: Object.freeze(["criteria" as const]),
    criteria,
    filters: null,
    schemaVersion: 1 as const,
    sources: Object.freeze([source]),
  });
  return scenario === "pushback_warning"
    ? Object.freeze({
        kind: "pushback_warning" as const,
        message:
          "This representable change conflicts with the supplied Brain context.",
        proposal,
        schemaVersion: 1 as const,
        sources: Object.freeze([source]),
        warningCode: "brain_contradiction" as const,
      })
    : Object.freeze({
        kind: "proposed_change" as const,
        message: "I prepared an exact Criteria change for review.",
        proposal,
        schemaVersion: 1 as const,
        sources: Object.freeze([source]),
      });
}

/** Deterministic test-only fake. It derives aliases/content and retains only a count. */
export function createStrategyAgentFake(
  options: StrategyAgentFakeOptions = {},
): StrategyAgentFake {
  let calls = 0;
  return Object.freeze({
    invocationCount: () => calls,
    respond: async (
      input: ExactStrategyAgentInput,
    ): Promise<StrategyAgentInvocationOutcome> => {
      calls += 1;
      if (options.failure !== undefined) {
        return Object.freeze({
          ...options.failure,
          inputTokenCount: 0,
          outcome: "failed" as const,
          outputTokenCount: 0,
          providerResponseId: null,
          usageMeasurementStatus: "unknown" as const,
        });
      }
      const output =
        options.output ??
        agentOutputFor(input, options.scenario ?? "grounded_explanation");
      if (output === null) {
        return Object.freeze({
          errorCode: "strategy_sources_invalid" as const,
          inputTokenCount: 0,
          outcome: "failed" as const,
          outputTokenCount: 0,
          providerResponseId: null,
          usageMeasurementStatus: "unknown" as const,
        });
      }
      return Object.freeze({
        inputTokenCount: 29,
        outcome: "succeeded" as const,
        output,
        outputTokenCount: 41,
        providerResponseId: "response_strategy_agent_fake",
        usageMeasurementStatus: "reported" as const,
      });
    },
  });
}

const strategyAgentInputIds = Object.freeze({
  company: "00000000-0000-4000-8000-000000000401",
  companyBrain: "00000000-0000-4000-8000-000000000501",
  companyBrainVersion: "00000000-0000-4000-8000-000000000502",
  conversation: "00000000-0000-4000-8000-000000000801",
  member: "00000000-0000-4000-8000-000000000112",
  message: "00000000-0000-4000-8000-000000000802",
  prompt: "00000000-0000-4000-8000-000000000805",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000601",
  roleBrainVersion: "00000000-0000-4000-8000-000000000602",
  strategy: "00000000-0000-4000-8000-000000000701",
  version: "00000000-0000-4000-8000-000000000702",
});

/** Build one fully checksummed, bounded private input for workflow/application tests. */
export async function createSyntheticStrategyAgentInput(): Promise<ExactStrategyAgentInput> {
  const [contentChecksum, groundingChecksum] = await Promise.all([
    checksumStrategyContentV1(
      syntheticStrategyContent,
      "crust-person-search-2025-11-01.strategy-filters-v1",
    ),
    checksumStrategyGroundingV1(syntheticStrategyGrounding),
  ]);
  const messages = Object.freeze([
    Object.freeze({
      aiRunId: null,
      assistantKind: null,
      content: "Raise early-stage experience.",
      id: strategyAgentInputIds.message,
      memberId: strategyAgentInputIds.member,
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
      id: strategyAgentInputIds.version,
      initiatedByMemberId: strategyAgentInputIds.member,
      parentVersionId: null,
      readableDiff: null,
      sources: Object.freeze(
        syntheticStrategyGrounding.entries.flatMap((entry) =>
          entry.sources.map((source, sourceOrdinal) =>
            Object.freeze({
              block: entry.block,
              contentChecksum: source.contentChecksum,
              itemKey: entry.itemKey,
              sourceKey: source.sourceKey,
              sourceKind: source.sourceKind,
              sourceOrdinal,
            }),
          ),
        ),
      ),
      versionNumber: 1,
    }),
  ]);
  const manifest = Object.freeze({
    conversationId: strategyAgentInputIds.conversation,
    messageHistoryThroughSequenceNumber: 1,
    messages,
    schemaVersion: 1 as const,
    strategyHistoryThroughVersionNumber: 1,
    strategyId: strategyAgentInputIds.strategy,
    strategyVersions,
  }) satisfies StrategyAgentHistoryManifestV1;
  const manifestChecksum = await checksumStrategyAgentHistoryV1(manifest);
  const input = Object.freeze({
    asOfDate: "2026-09-04",
    company: Object.freeze({
      id: strategyAgentInputIds.company,
      name: "Example",
    }),
    companyBrain: Object.freeze({
      coverage: Object.freeze({
        competitor: "unknown" as const,
        selling_point: "unknown" as const,
        stage_and_funding: "unknown" as const,
        talent_source: "supported" as const,
        what_they_do: "supported" as const,
      }),
      id: strategyAgentInputIds.companyBrain,
      items: Object.freeze([
        Object.freeze({
          contentChecksum: "c".repeat(64),
          coordinates: null,
          ordinal: 0,
          section: "talent_source" as const,
          sourceKey: "company_brain.talent_sources.1",
          text: "Teams with strong outbound operating experience.",
        }),
      ]),
      versionId: strategyAgentInputIds.companyBrainVersion,
      versionNumber: 1,
    }),
    conversation: Object.freeze({
      id: strategyAgentInputIds.conversation,
      messageHistoryThroughSequenceNumber: 1,
      messages,
    }),
    history: Object.freeze({
      canonicalCodePointCount: 0,
      canonicalUtf8ByteCount: 0,
      manifestChecksum,
      strategyHistoryThroughVersionNumber: 1,
      strategyVersions,
    }),
    prompt: Object.freeze({
      id: strategyAgentInputIds.prompt,
      model: "unavailable-until-p5",
      outputSchema: {},
      schemaHash: "d".repeat(64),
      schemaVersion: 1 as const,
      template: "Use only the supplied facts.",
    }),
    role: Object.freeze({
      id: strategyAgentInputIds.role,
      title: "Sales leader",
    }),
    roleBrain: Object.freeze({
      coverage: Object.freeze({
        anti_pattern: "covered" as const,
        location_rule: "not_covered" as const,
        must_have: "covered" as const,
        nice_to_have: "not_covered" as const,
        salary_band: "not_covered" as const,
        selling_point: "not_covered" as const,
        seniority: "not_covered" as const,
        target_background: "not_covered" as const,
        target_company: "not_covered" as const,
      }),
      id: strategyAgentInputIds.roleBrain,
      items: Object.freeze([
        Object.freeze({
          contentChecksum: "a".repeat(64),
          coordinates: null,
          ordinal: 0,
          section: "must_have" as const,
          sourceKey: "role_brain.must_have.1",
          text: "Outbound-building experience is required.",
        }),
        Object.freeze({
          contentChecksum: "b".repeat(64),
          coordinates: null,
          ordinal: 0,
          section: "anti_pattern" as const,
          sourceKey: "role_brain.anti_pattern.1",
          text: "Avoid current Account Executives.",
        }),
      ]),
      versionId: strategyAgentInputIds.roleBrainVersion,
      versionNumber: 1,
    }),
    schemaVersion: 1 as const,
    strategy: Object.freeze({
      content: syntheticStrategyContent,
      contentChecksum,
      grounding: syntheticStrategyGrounding,
      groundingChecksum,
      id: strategyAgentInputIds.strategy,
      mappingContractId:
        "crust-person-search-2025-11-01.strategy-filters-v1" as const,
      rootLockVersion: 1,
      versionId: strategyAgentInputIds.version,
      versionNumber: 1,
    }),
  }) satisfies ExactStrategyAgentInput;
  const measurement = measureStrategyAgentInput(
    strategyAgentBusinessDataEnvelope(input),
    {
      messageCount: messages.length,
      strategyVersionCount: strategyVersions.length,
    },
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
