import type {
  ExactStrategyAgentInput,
  StrategyAgent,
} from "@provena/application";
import { strategyCrustdataMappingContractIdV3 } from "@provena/contracts";
import {
  evaluateStrategyProposalV3,
  type StrategyContentV3,
} from "@provena/domain";

import {
  analyzeAgentProposalContent,
  buildStrategyAgentV10CanaryInput,
  diagnoseAgentSources,
  reviewedStrategyAgentV10Template,
  runStrategyAgentV10CanaryTurn,
  strategyAgentV10CanaryCases,
} from "./strategy-agent-v10-canary-core.ts";
import {
  postgresJsonbText,
  sha256Text,
} from "./strategy-generation-v9-canary-core.ts";
import {
  migrationPiece,
  strategyCriterionIsProfileStated,
} from "./strategy-generation-v15-canary-core.ts";

/**
 * The reviewed PRO-210 Strategy agent prompt under test. Pins are the
 * immutable prompt-row constants; a canary never sends bytes that do not
 * reproduce them.
 */
export const strategyAgentV11CanaryCase = Object.freeze({
  caseId: "strategy-agent-v11-profile-stated-criteria",
  mappingContractId: strategyCrustdataMappingContractIdV3,
  model: "gpt-5.6-terra",
  previousTemplateHash:
    "677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12",
  promptId: "a4000000-0000-4000-8000-000000000022",
  promptVersion: 11,
  schemaHash:
    "422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9",
  templateHash:
    "fe2b1ec1f95293596713056ba1512179617f2ac84b629b3cf00aef35b30a7264",
} as const);

/** Rebuild the reviewed agent v11 bytes from v10 and the PRO-210 amendment. */
export function reviewedStrategyAgentV11Template(): string {
  return (
    reviewedStrategyAgentV10Template() +
    migrationPiece(
      "20260913180200_seed_strategy_generation_v15_prompts.sql",
      "strategy_agent_prompt_v11_amendment",
    )
  );
}

export function verifyStrategyAgentV11CanaryPins(outputSchema: unknown) {
  let previous: string | null;
  let template: string | null;
  try {
    previous = reviewedStrategyAgentV10Template();
    template = reviewedStrategyAgentV11Template();
  } catch {
    previous = null;
    template = null;
  }
  return Object.freeze({
    outputSchema,
    previousTemplateHashMatched:
      previous !== null &&
      sha256Text(previous) === strategyAgentV11CanaryCase.previousTemplateHash,
    schemaHashMatched:
      typeof outputSchema === "object" &&
      outputSchema !== null &&
      sha256Text(postgresJsonbText(outputSchema)) ===
        strategyAgentV11CanaryCase.schemaHash,
    template,
    templateHashMatched:
      template !== null &&
      sha256Text(template) === strategyAgentV11CanaryCase.templateHash,
  });
}

export const strategyAgentV11CanaryCases = Object.freeze([
  ...strategyAgentV10CanaryCases,
  Object.freeze({
    case: "small_team_quality" as const,
    memberMessage:
      "Add a criterion for people who thrive owning a product end to end on a small team.",
  }),
]);

export function strategyAgentV11CanaryPlan() {
  return Object.freeze({
    schemaVersion: 1,
    provider: "openai",
    maximumProviderCalls: strategyAgentV11CanaryCases.length,
    automaticRetry: false,
    persistence: "none_in_memory_store",
    promptId: strategyAgentV11CanaryCase.promptId,
    promptVersion: strategyAgentV11CanaryCase.promptVersion,
    model: strategyAgentV11CanaryCase.model,
    mappingContractId: strategyAgentV11CanaryCase.mappingContractId,
    templateHash: strategyAgentV11CanaryCase.templateHash,
    schemaHash: strategyAgentV11CanaryCase.schemaHash,
    cases: strategyAgentV11CanaryCases.map((item) => item.case),
    semanticChecks: Object.freeze([
      "every_v10_check",
      "no_quality_only_positive_criterion_added_or_changed",
    ]),
  });
}

/**
 * Positive criteria a proposal adds or rewrites that name no fact a profile
 * states. Only counts leave it.
 */
export function analyzeProposedQualityCriteria(
  base: StrategyContentV3,
  proposed: StrategyContentV3,
) {
  const previous = new Map(
    base.criteria.items.map((criterion) => [criterion.id, criterion]),
  );
  const changedPositive = proposed.criteria.items.filter((criterion) => {
    if (criterion.effect !== "positive") return false;
    const before = previous.get(criterion.id);
    return (
      before === undefined ||
      before.label !== criterion.label ||
      before.description !== criterion.description ||
      before.effect !== criterion.effect
    );
  });
  const qualityOnly = changedPositive.filter(
    (criterion) => !strategyCriterionIsProfileStated(criterion),
  );
  return Object.freeze({
    changedPositiveCount: changedPositive.length,
    qualityOnlyCount: qualityOnly.length,
    failingChecks: Object.freeze(
      qualityOnly.length === 0 ? [] : ["quality_only_positive_criterion"],
    ),
  });
}

type AgentRun = Awaited<ReturnType<typeof runStrategyAgentV10CanaryTurn>>;

async function caseReport(
  label: (typeof strategyAgentV11CanaryCases)[number]["case"],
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
  const quality =
    proposed === null ? null : analyzeProposedQualityCriteria(base, proposed);
  const failingChecks = [
    ...(run.result.outcome === "completed" ? [] : ["agent_turn_not_completed"]),
    ...(output?.kind === "out_of_scope_refusal"
      ? ["out_of_scope_refusal"]
      : []),
    ...(output !== undefined && output.proposal !== null && proposed === null
      ? ["proposal_not_evaluable"]
      : []),
    ...(analysis?.failingChecks ?? []),
    ...(quality?.failingChecks ?? []),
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
    proposedQualityCriteria: quality,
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

export type StrategyAgentV11CanaryDependencies = Readonly<{
  /** Called only after every hash pin matches. */
  createAgent: () => Promise<StrategyAgent>;
  now: () => number;
  outputSchema: unknown;
}>;

/** One provider call per case; results are closed tokens, counts and usage. */
export async function executeStrategyAgentV11Canary(
  dependencies: StrategyAgentV11CanaryDependencies,
) {
  const pins = verifyStrategyAgentV11CanaryPins(dependencies.outputSchema);
  const base = {
    schemaVersion: 1,
    observedAt: new Date(dependencies.now()).toISOString(),
    provider: "openai",
    automaticRetry: false,
    promptId: strategyAgentV11CanaryCase.promptId,
    promptVersion: strategyAgentV11CanaryCase.promptVersion,
    model: strategyAgentV11CanaryCase.model,
    templateHash: strategyAgentV11CanaryCase.templateHash,
    schemaHash: strategyAgentV11CanaryCase.schemaHash,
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
  for (const item of strategyAgentV11CanaryCases) {
    caseCalls = 0;
    const built = await buildStrategyAgentV10CanaryInput(
      promptPin,
      item.memberMessage,
      dependencies.now(),
    );
    // The v10 builder pins its own prompt identity; the v11 row replaces it.
    const input = Object.freeze({
      ...built,
      prompt: Object.freeze({
        ...built.prompt,
        id: strategyAgentV11CanaryCase.promptId,
      }),
    }) as ExactStrategyAgentInput;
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
