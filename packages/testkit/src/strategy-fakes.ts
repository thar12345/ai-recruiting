import type {
  StrategyContentV1,
  StrategyGenerationOutputV1,
  StrategyGroundingManifestV1,
} from "@provena/contracts";
import type {
  ExactStrategyGenerationInput,
  StrategyGenerationErrorCode,
  StrategyGenerator,
  StrategyGeneratorOutcome,
} from "@provena/application";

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
      const output = options.output ?? outputGroundedTo(input);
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
