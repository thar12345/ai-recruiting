import { constants } from "node:fs";
import { open, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import {
  normalizeStrategyGenerationProviderOutput,
  runCompanyBrainGeneration,
  runRoleBrainDiff,
  runRoleBrainGeneration,
  runStrategyAgent,
  runStrategyGeneration,
  type CompanyBrainGenerationPort,
  type CompleteCompanyBrainGenerationCommand,
  type CompleteRoleBrainDiffCommand,
  type CompleteRoleBrainGenerationCommand,
  type CompleteStrategyAgentTurnCommand,
  type CompleteStrategyGenerationCommand,
  type ExactStrategyAgentInput,
  type ExactStrategyGenerationInput,
  type RoleBrainDiffPort,
  type RoleBrainGenerationPort,
  type StrategyAgentStore,
  type StrategyGenerationStore,
} from "@provena/application";
import type {
  StrategyGenerationOutputV1,
  StrategyGenerationOutputV2,
  StrategyGenerationOutputV3,
} from "@provena/contracts";
import {
  companyBrainResearchOutputSchema,
  roleBrainDiffOutputSchema,
  roleBrainGenerationOutputSchema,
  strategyAgentOutcomeV1Schema,
} from "@provena/contracts";
import {
  companyBrainSections,
  groundCompanyBrainResearch,
  type ConsultedCompanyBrainSource,
} from "@provena/domain";

import {
  agentResolutionCanaryCases,
  agentResolutionCanaryRunPlan,
  canaryCases,
  continuationCanaryCases,
  continuationCanaryRunPlan,
  initialCanaryRunPlan,
  partitionResolutionCanaryCases,
  partitionResolutionCanaryRunPlan,
  promptResolutionCanaryCases,
  promptResolutionCanaryRunPlan,
  resolutionCanaryCases,
  resolutionCanaryRunPlan,
  runCanary,
  strategyResolutionCanaryCases,
  strategyResolutionCanaryRunPlan,
  workflowAcceptanceCases,
  workflowAcceptanceRunPlan,
  type CanaryCaseId,
  type CanaryCasePlan,
  type CanaryDependencies,
  type CanaryInvocation,
  type CanaryReport,
  type CanaryUsage,
} from "./ai-account-canary-core.js";
import {
  collectLocalAiCanaryPreflight,
  localAiCanaryAgentResolutionEvidenceSha256,
  localAiCanaryAgentResolutionEvidencePath,
  localAiCanaryContinuationEvidencePath,
  localAiCanaryContinuationEvidenceSha256,
  localAiCanaryEvidencePath,
  localAiCanaryPartitionResolutionEvidencePath,
  localAiCanaryPartitionResolutionEvidenceSha256,
  localAiCanaryPredecessorEvidenceSha256,
  localAiCanaryPromptResolutionEvidencePath,
  localAiCanaryPromptResolutionEvidenceSha256,
  localAiCanaryPromptPins,
  localAiCanaryResolutionEvidencePath,
  localAiCanaryResolutionEvidenceSha256,
  localAiCanaryStrategyResolutionEvidencePath,
  localAiCanaryStrategyResolutionEvidenceSha256,
  localAiWorkflowAcceptanceEvidencePath,
  readLocalAiCanaryCredential,
  type LocalAiCanaryContext,
  type LocalAiCanaryPhase,
} from "./ai-account-canary-system.js";

type ProviderOutcome = Readonly<{
  errorCode?: string;
  inputTokenCount?: number;
  outcome: string;
  outputTokenCount?: number;
  toolCallCount?: number;
  usageMeasurementStatus?: string;
}>;

function safeErrorCategory(code: string): string {
  if (/credit|quota|billing/u.test(code)) return "credits";
  if (/rate|thrott/u.test(code)) return "rate_limit";
  if (/timeout|timed_out/u.test(code)) return "timeout";
  if (/refus|safety/u.test(code)) return "refusal";
  if (/invalid|schema|source/u.test(code)) return "invalid_output";
  if (/config|credential|provider_not/u.test(code)) return "configuration";
  return "provider_failure";
}

function usageOf(outcome: ProviderOutcome): CanaryUsage {
  const inputTokens = outcome.inputTokenCount ?? 0;
  const outputTokens = outcome.outputTokenCount ?? 0;
  return Object.freeze({
    inputTokens,
    outputTokens,
    status:
      outcome.usageMeasurementStatus === "reported" ||
      (outcome.usageMeasurementStatus === undefined &&
        inputTokens + outputTokens > 0)
        ? "reported"
        : "unknown",
    toolCalls: outcome.toolCallCount ?? 0,
  });
}

function normalized(
  outcome: ProviderOutcome,
  schemaAccepted: boolean,
  semanticAccepted: boolean,
  successfulErrorCategory: string | null = null,
): CanaryInvocation {
  return Object.freeze({
    errorCategory:
      outcome.outcome === "failed"
        ? safeErrorCategory(outcome.errorCode ?? "provider_failure")
        : successfulErrorCategory,
    schemaAccepted,
    semanticAccepted,
    usage: usageOf(outcome),
  });
}

function itemMatches(
  output: unknown,
  section: string,
  line: number,
  text: RegExp,
): boolean {
  const parsed = roleBrainGenerationOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const candidate = parsed.data[section as keyof typeof parsed.data];
  return (
    candidate.coverage === "covered" &&
    candidate.items.some(
      (item) =>
        item.evidenceLineNumbers.includes(line) && text.test(item.displayText),
    )
  );
}

function roleSemantic(output: unknown): boolean {
  const parsed = roleBrainGenerationOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const cited = new Set(
    Object.values(parsed.data).flatMap((section) =>
      section.items.flatMap((item) => item.evidenceLineNumbers),
    ),
  );
  return (
    [...cited].every((line) => line >= 1 && line <= 5) &&
    [1, 2, 3, 4, 5].every((line) => cited.has(line)) &&
    itemMatches(output, "location_rule", 1, /canada|remote/iu) &&
    itemMatches(output, "must_have", 2, /outbound|series b|software/iu) &&
    itemMatches(
      output,
      "anti_pattern",
      3,
      /quota|individual|account executive/iu,
    ) &&
    itemMatches(output, "salary_band", 4, /180|220|cad/iu) &&
    itemMatches(output, "selling_point", 5, /founder|build/iu)
  );
}

function diffSemantic(output: unknown): boolean {
  const parsed = roleBrainDiffOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const referencesAreValid = parsed.data.proposals.every((proposal) =>
    proposal.evidenceLineNumbers.every((line) => line === 1 || line === 2),
  );
  const correction = parsed.data.proposals.some(
    (proposal) =>
      proposal.section === "location_rule" &&
      proposal.operation === "change" &&
      proposal.targetOrdinal === 1 &&
      proposal.evidenceLineNumbers.includes(1) &&
      /canada|remote/iu.test(proposal.proposedDisplayText ?? ""),
  );
  const addition = parsed.data.proposals.some(
    (proposal) =>
      proposal.section === "must_have" &&
      proposal.operation === "add" &&
      proposal.evidenceLineNumbers.includes(2) &&
      /eight|8|seller|manag/iu.test(proposal.proposedDisplayText ?? ""),
  );
  return referencesAreValid && correction && addition;
}

export function companySemanticReview(
  output: unknown,
  consultedSources: readonly ConsultedCompanyBrainSource[],
  expectUnknown: boolean,
): boolean {
  const parsed = companyBrainResearchOutputSchema.safeParse(output);
  if (!parsed.success) return false;
  const grounded = groundCompanyBrainResearch(
    parsed.data,
    consultedSources,
    companyBrainSections,
  );
  return (
    grounded.ok &&
    (expectUnknown
      ? grounded.value.contentState === "empty"
      : grounded.value.contentState !== "empty")
  );
}

function generationSemantic(
  output:
    | StrategyGenerationOutputV1
    | StrategyGenerationOutputV2
    | StrategyGenerationOutputV3,
  input: ExactStrategyGenerationInput,
): boolean {
  const sources = new Map(
    [...input.roleBrain.items, ...input.companyBrain.items].map((item) => [
      item.sourceKey,
      item.contentChecksum,
    ]),
  );
  return output.grounding.entries.every((entry) =>
    entry.sources.every(
      (source) => sources.get(source.sourceKey) === source.contentChecksum,
    ),
  );
}

type AgentSemanticErrorCode =
  | "expected_proposed_change"
  | "member_source_missing"
  | "requested_change_invalid"
  | "source_outside_input"
  | "strategy_item_source_missing";

export function agentSemanticReview(
  output: unknown,
  input: ExactStrategyAgentInput,
): AgentSemanticErrorCode | null {
  const parsed = strategyAgentOutcomeV1Schema.safeParse(output);
  if (!parsed.success || parsed.data.kind !== "proposed_change") {
    return "expected_proposed_change";
  }
  const proposal = parsed.data.proposal;
  const earlyStage = proposal.criteria?.items.find(
    (item) => item.id === "early_stage",
  );
  const expectedCriteria = Object.freeze({
    ...input.strategy.content.criteria,
    items: Object.freeze(
      input.strategy.content.criteria.items.map((item) =>
        item.id === "early_stage"
          ? Object.freeze({
              ...item,
              magnitude: 3 as const,
              weightLabel: "high" as const,
            })
          : item,
      ),
    ),
  });
  if (
    proposal.changedBlocks.length !== 1 ||
    proposal.changedBlocks[0] !== "criteria" ||
    proposal.filters !== null ||
    proposal.criteria === null ||
    earlyStage?.magnitude !== 3 ||
    earlyStage.weightLabel !== "high" ||
    !isDeepStrictEqual(proposal.criteria, expectedCriteria)
  ) {
    return "requested_change_invalid";
  }
  const allSources = [...parsed.data.sources, ...proposal.sources];
  const sourceAllowed = allSources.every((source) => {
    if (source.sourceKind === "role_brain_item") {
      return input.roleBrain.items.some(
        (item) => item.sourceKey === source.sourceKey,
      );
    }
    if (source.sourceKind === "company_brain_item") {
      return input.companyBrain.items.some(
        (item) => item.sourceKey === source.sourceKey,
      );
    }
    if (source.sourceKind === "member_message") {
      return input.conversation.messages.some(
        (message) => message.sequenceNumber === source.sequenceNumber,
      );
    }
    return (
      source.versionNumber === input.strategy.versionNumber &&
      input.strategy.grounding.entries.some(
        (entry) =>
          entry.block === source.block && entry.itemKey === source.itemKey,
      )
    );
  });
  if (!sourceAllowed) return "source_outside_input";
  if (
    !allSources.some(
      (source) =>
        source.sourceKind === "member_message" && source.sequenceNumber === 1,
    )
  ) {
    return "member_source_missing";
  }
  if (
    !allSources.some(
      (source) =>
        source.sourceKind === "strategy_item" &&
        source.block === "criteria" &&
        source.itemKey === "early_stage" &&
        source.versionNumber === input.strategy.versionNumber,
    )
  ) {
    return "strategy_item_source_missing";
  }
  return null;
}

const unreachable = async (): Promise<never> => {
  throw new Error("Unused live-workflow canary operation.");
};

function pinnedPromptId(capability: string): string {
  const prompt = localAiCanaryPromptPins.find(
    (candidate) => candidate.capability === capability,
  );
  if (prompt === undefined) throw new Error("Live-workflow prompt is missing.");
  return prompt.id;
}

function failedWorkflowInvocation(
  failure:
    | Readonly<{
        errorCode: string;
        inputTokenCount?: number;
        outputTokenCount?: number;
        toolCallCount?: number;
        usageMeasurementStatus?: string;
      }>
    | undefined,
): CanaryInvocation {
  return normalized(
    { outcome: "failed", ...(failure ?? { errorCode: "workflow_failed" }) },
    false,
    false,
  );
}

async function invokeRoleGenerationWorkflow(
  context: LocalAiCanaryContext,
  extractor: Parameters<typeof runRoleBrainGeneration>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteRoleBrainGenerationCommand | undefined;
  let failure:
    | Parameters<RoleBrainGenerationPort["failRoleBrainGeneration"]>[0]
    | undefined;
  const database = Object.freeze({
    claimRoleBrainGeneration: async (_jobId, claimToken) => ({
      claim: {
        aiRunId: randomUUID(),
        claimToken,
        companyId: randomUUID(),
        jobId,
        model: context.roleRequest.model,
        outputSchema: context.roleRequest.outputSchema,
        promptTemplate: context.roleRequest.promptTemplate,
        promptVersionId: pinnedPromptId("role_brain_generation"),
        roleBrainId: randomUUID(),
        roleId: randomUUID(),
        schemaVersion: context.roleRequest.schemaVersion,
        transcript: {
          id: randomUUID(),
          lines: context.roleRequest.transcriptLines.map((line) => ({
            ...line,
            id: randomUUID(),
          })),
        },
      },
      outcome: "claimed" as const,
    }),
    completeRoleBrainGeneration: async (command) => {
      completion = command;
      return {
        itemCount: command.draft.items.length,
        outcome: "completed" as const,
        versionId: randomUUID(),
        versionNumber: 1,
      };
    },
    deadLetterRoleBrainGeneration: unreachable,
    failRoleBrainGeneration: async (command) => {
      failure = command;
      return { outcome: "failed" as const };
    },
    requestRoleBrainGeneration: unreachable,
  } satisfies RoleBrainGenerationPort);
  const result = await runRoleBrainGeneration(
    database,
    extractor,
    jobId,
    randomUUID(),
  );
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const accepted = roleBrainGenerationOutputSchema.safeParse(
    completion.output,
  ).success;
  return normalized(
    {
      inputTokenCount: completion.inputTokenCount,
      outcome: "succeeded",
      outputTokenCount: completion.outputTokenCount,
    },
    accepted,
    accepted && roleSemantic(completion.output),
  );
}

async function invokeRoleDiffWorkflow(
  context: LocalAiCanaryContext,
  extractor: Parameters<typeof runRoleBrainDiff>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteRoleBrainDiffCommand | undefined;
  let failure:
    Parameters<RoleBrainDiffPort["failRoleBrainDiff"]>[0] | undefined;
  const database = Object.freeze({
    applyRoleBrainDiff: unreachable,
    claimRoleBrainDiff: async (_jobId, claimToken) => ({
      claim: {
        aiRunId: randomUUID(),
        baseVersion: {
          id: randomUUID(),
          items: context.diffRequest.baseItems,
          versionNumber: 1,
        },
        changeSetId: randomUUID(),
        claimToken,
        companyId: randomUUID(),
        jobId,
        model: context.diffRequest.model,
        outputSchema: context.diffRequest.outputSchema,
        promptTemplate: context.diffRequest.promptTemplate,
        promptVersionId: pinnedPromptId("role_brain_weekly_diff"),
        roleBrainId: randomUUID(),
        roleId: randomUUID(),
        schemaVersion: context.diffRequest.schemaVersion,
        transcript: {
          id: randomUUID(),
          lines: context.diffRequest.transcriptLines.map((line) => ({
            ...line,
            id: randomUUID(),
          })),
        },
      },
      outcome: "claimed" as const,
    }),
    completeRoleBrainDiff: async (command) => {
      completion = command;
      return {
        outcome: "completed" as const,
        proposalCount: command.proposals.length,
      };
    },
    deadLetterRoleBrainDiff: unreachable,
    decideRoleBrainDiff: unreachable,
    failRoleBrainDiff: async (command) => {
      failure = command;
      return { outcome: "failed" as const };
    },
    loadRoleBrainDiffWorkspace: unreachable,
    requestRoleBrainDiff: unreachable,
    retryRoleBrainDiff: unreachable,
  } satisfies RoleBrainDiffPort);
  const result = await runRoleBrainDiff(
    database,
    extractor,
    jobId,
    randomUUID(),
  );
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const accepted = roleBrainDiffOutputSchema.safeParse(
    completion.output,
  ).success;
  return normalized(
    {
      inputTokenCount: completion.inputTokenCount,
      outcome: "succeeded",
      outputTokenCount: completion.outputTokenCount,
    },
    accepted,
    accepted && diffSemantic(completion.output),
  );
}

async function invokeCompanyWorkflow(
  request: LocalAiCanaryContext["companyPositive"],
  expectUnknown: boolean,
  research: Parameters<typeof runCompanyBrainGeneration>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteCompanyBrainGenerationCommand | undefined;
  let failure:
    | Parameters<CompanyBrainGenerationPort["failCompanyBrainGeneration"]>[0]
    | undefined;
  const database = Object.freeze({
    claimCompanyBrainGeneration: async () => ({
      claim: {
        aiRunId: randomUUID(),
        baseLockVersion: null,
        baseVersionId: null,
        company: { ...request.company, id: randomUUID() },
        companyBrainId: randomUUID(),
        executionAttemptNumber: 1,
        jobId,
        model: request.model,
        outputSchema: request.outputSchema,
        promptTemplate: request.promptTemplate,
        promptVersionId: pinnedPromptId("company_brain_generation"),
        requestedSections: request.requestedSections,
        schemaHash: localAiCanaryPromptPins[2]!.schemaHash,
        schemaVersion: request.schemaVersion,
        triggerKind: "initial" as const,
      },
      outcome: "claimed" as const,
    }),
    completeCompanyBrainGeneration: async (command) => {
      completion = command;
      return {
        contentState: command.draft.contentState,
        itemCount: command.draft.items.length,
        outcome: "created" as const,
        sourceCount: command.draft.sources.length,
        versionId: randomUUID(),
      };
    },
    deadLetterCompanyBrainGeneration: unreachable,
    failCompanyBrainGeneration: async (command) => {
      failure = command;
      return { jobStatus: "failed", outcome: "failed" as const };
    },
    heartbeatCompanyBrainGeneration: async () => ({
      outcome: "extended" as const,
    }),
    registerCompanyBrainWorkflowRun: unreachable,
  } satisfies CompanyBrainGenerationPort);
  const result = await runCompanyBrainGeneration(database, research, {
    claimToken: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    workflowRunId: randomUUID(),
  });
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const accepted = companyBrainResearchOutputSchema.safeParse(
    completion.output,
  ).success;
  return normalized(
    { ...completion, outcome: "succeeded" },
    accepted,
    accepted &&
      (expectUnknown
        ? completion.draft.contentState === "empty"
        : completion.draft.contentState !== "empty"),
  );
}

async function invokeStrategyGenerationWorkflow(
  context: LocalAiCanaryContext,
  generator: Parameters<typeof runStrategyGeneration>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteStrategyGenerationCommand | undefined;
  let failure:
    | Parameters<StrategyGenerationStore["failStrategyGeneration"]>[0]
    | undefined;
  const store = Object.freeze({
    claimStrategyGeneration: async () => ({
      claim: { aiRunId: randomUUID(), executionAttemptNumber: 1, jobId },
      outcome: "claimed" as const,
    }),
    completeStrategyGeneration: async (command) => {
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
    failStrategyGeneration: async (command) => {
      failure = command;
      return {
        jobStatus: "failed" as const,
        outcome: "failed" as const,
      };
    },
    heartbeatStrategyGeneration: async () => ({
      outcome: "extended" as const,
    }),
    loadStrategyGenerationInput: async () => ({
      input: context.generationInput,
      outcome: "loaded" as const,
    }),
    registerStrategyWorkflowRun: unreachable,
  } satisfies StrategyGenerationStore);
  const result = await runStrategyGeneration(store, generator, {
    claimToken: randomUUID(),
    companyId: context.generationInput.company.id,
    correlationId: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    roleId: context.generationInput.role.id,
    workflowRunId: randomUUID(),
  });
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  return normalized(
    { ...completion, outcome: "succeeded" },
    true,
    generationSemantic(completion.output, context.generationInput),
  );
}

async function invokeStrategyAgentWorkflow(
  context: LocalAiCanaryContext,
  agent: Parameters<typeof runStrategyAgent>[1],
): Promise<CanaryInvocation> {
  const jobId = randomUUID();
  let completion: CompleteStrategyAgentTurnCommand | undefined;
  let failure:
    Parameters<StrategyAgentStore["failStrategyAgentTurn"]>[0] | undefined;
  const store = Object.freeze({
    claimStrategyAgentTurn: async () => ({
      claim: { aiRunId: randomUUID(), executionAttemptNumber: 1, jobId },
      outcome: "claimed" as const,
    }),
    completeStrategyAgentTurn: async (command) => {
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
    failStrategyAgentTurn: async (command) => {
      failure = command;
      return {
        jobStatus: "failed" as const,
        outcome: "failed" as const,
      };
    },
    heartbeatStrategyAgentTurn: async () => ({
      outcome: "extended" as const,
    }),
    loadStrategyAgentInput: async () => ({
      input: context.agentInput,
      outcome: "loaded" as const,
    }),
    registerStrategyWorkflowRun: unreachable,
  } satisfies StrategyAgentStore);
  const result = await runStrategyAgent(store, agent, {
    claimToken: randomUUID(),
    companyId: context.agentInput.company.id,
    correlationId: randomUUID(),
    jobId,
    outboxEventId: randomUUID(),
    roleId: context.agentInput.role.id,
    workflowRunId: randomUUID(),
  });
  if (result.outcome !== "completed" || completion === undefined) {
    return failedWorkflowInvocation(failure);
  }
  const semanticError = agentSemanticReview(
    completion.output,
    context.agentInput,
  );
  return normalized(
    { ...completion, outcome: "succeeded" },
    true,
    semanticError === null,
    semanticError === null ? null : `agent_semantic:${semanticError}`,
  );
}

async function createWorkflowSystemInvoker(
  context: LocalAiCanaryContext,
  apiKey: string,
): Promise<(caseId: CanaryCaseId) => Promise<CanaryInvocation>> {
  const [roleModule, diffModule, companyModule, generationModule, agentModule] =
    await Promise.all([
      import("@provena/integrations/role-brain/openai"),
      import("@provena/integrations/role-brain/openai-diff"),
      import("@provena/integrations/company-brain/openai"),
      import("@provena/integrations/strategy/openai"),
      import("@provena/integrations/strategy/openai-agent"),
    ]);
  const role = roleModule.createOpenAIRoleBrainExtractor(apiKey);
  const diff = diffModule.createOpenAIRoleBrainDiffExtractor(apiKey);
  const company = companyModule.createOpenAICompanyBrainResearch(apiKey);
  const generation = generationModule.createOpenAIStrategyGenerator(apiKey);
  const agent = agentModule.createOpenAIStrategyAgent(apiKey);
  return (caseId) => {
    if (caseId === "role-brain-initial-synthetic-v1") {
      return invokeRoleGenerationWorkflow(context, role);
    }
    if (caseId === "role-brain-diff-synthetic-v1") {
      return invokeRoleDiffWorkflow(context, diff);
    }
    if (caseId.startsWith("company-brain-")) {
      const unknown = caseId === "company-brain-honest-unknown-v1";
      return invokeCompanyWorkflow(
        unknown ? context.companyUnknown : context.companyPositive,
        unknown,
        company,
      );
    }
    if (caseId.startsWith("strategy-generation-")) {
      return invokeStrategyGenerationWorkflow(context, generation);
    }
    return invokeStrategyAgentWorkflow(context, agent);
  };
}

async function createSystemInvoker(
  context: LocalAiCanaryContext,
  apiKey: string,
): Promise<(caseId: CanaryCaseId) => Promise<CanaryInvocation>> {
  const [roleModule, diffModule, companyModule, generationModule, agentModule] =
    await Promise.all([
      import("@provena/integrations/role-brain/openai"),
      import("@provena/integrations/role-brain/openai-diff"),
      import("@provena/integrations/company-brain/openai"),
      import("@provena/integrations/strategy/openai"),
      import("@provena/integrations/strategy/openai-agent"),
    ]);
  const role = roleModule.createOpenAIRoleBrainExtractor(apiKey);
  const diff = diffModule.createOpenAIRoleBrainDiffExtractor(apiKey);
  const company = companyModule.createOpenAICompanyBrainResearch(apiKey);
  const generation = generationModule.createOpenAIStrategyGenerator(apiKey);
  const agent = agentModule.createOpenAIStrategyAgent(apiKey);

  return async (caseId) => {
    if (caseId === "role-brain-initial-synthetic-v1") {
      const outcome = await role.extract(context.roleRequest);
      const accepted =
        outcome.outcome === "succeeded" &&
        roleBrainGenerationOutputSchema.safeParse(outcome.output).success;
      return normalized(
        outcome,
        accepted,
        accepted && roleSemantic(outcome.output),
      );
    }
    if (caseId === "role-brain-diff-synthetic-v1") {
      const outcome = await diff.extractDiff(context.diffRequest);
      const accepted =
        outcome.outcome === "succeeded" &&
        roleBrainDiffOutputSchema.safeParse(outcome.output).success;
      return normalized(
        outcome,
        accepted,
        accepted && diffSemantic(outcome.output),
      );
    }
    if (caseId.startsWith("company-brain-")) {
      const unknown = caseId === "company-brain-honest-unknown-v1";
      const outcome = await company.research(
        unknown ? context.companyUnknown : context.companyPositive,
      );
      const accepted =
        outcome.outcome === "succeeded" &&
        companyBrainResearchOutputSchema.safeParse(outcome.output).success;
      return normalized(
        outcome,
        accepted,
        accepted &&
          companySemanticReview(
            outcome.output,
            outcome.outcome === "succeeded" ? outcome.consultedSources : [],
            unknown,
          ),
      );
    }
    if (caseId.startsWith("strategy-generation-")) {
      const outcome = await generation.generate(context.generationInput);
      const result =
        outcome.outcome === "succeeded"
          ? normalizeStrategyGenerationProviderOutput(outcome.output)
          : null;
      const output = result?.ok === true ? result.value : null;
      const accepted = output !== null;
      return normalized(
        outcome,
        accepted,
        accepted && generationSemantic(output, context.generationInput),
        result !== null && !result.ok
          ? `strategy_validation:${result.errorCode}`
          : null,
      );
    }
    const outcome = await agent.respond(context.agentInput);
    const accepted =
      outcome.outcome === "succeeded" &&
      strategyAgentOutcomeV1Schema.safeParse(outcome.output).success;
    const semanticError = accepted
      ? agentSemanticReview(outcome.output, context.agentInput)
      : null;
    return normalized(
      outcome,
      accepted,
      accepted && semanticError === null,
      semanticError === null ? null : `agent_semantic:${semanticError}`,
    );
  };
}

function evidenceContents(
  report: CanaryReport,
  cases: readonly CanaryCasePlan[],
  formatVersion:
    | "local-ai-account-canary-continuation-v1"
    | "local-ai-account-canary-agent-resolution-v1"
    | "local-ai-account-canary-partition-resolution-v1"
    | "local-ai-account-canary-resolution-v1"
    | "local-ai-account-canary-prompt-resolution-v1"
    | "local-ai-account-canary-strategy-resolution-v1"
    | "local-ai-account-canary-v1"
    | "local-ai-workflow-acceptance-v1",
  predecessorEvidence?: Readonly<{ path: string; sha256: string }>,
): string {
  const estimatedCostUsd = report.cases.some(
    ({ estimatedCostUsd }) => estimatedCostUsd === null,
  )
    ? null
    : report.cases.reduce((sum, item) => sum + (item.estimatedCostUsd ?? 0), 0);
  return `${JSON.stringify(
    {
      ...report,
      cohort: cases,
      estimatedCostUsd,
      formatVersion,
      ...(predecessorEvidence === undefined ? {} : { predecessorEvidence }),
      promptPins: localAiCanaryPromptPins,
    },
    null,
    2,
  )}\n`;
}

function evidenceWriter(
  evidencePath: string,
  cases: readonly CanaryCasePlan[],
  formatVersion: Parameters<typeof evidenceContents>[2],
  predecessorEvidence?: Parameters<typeof evidenceContents>[3],
): CanaryDependencies["record"] {
  return async (report, initial) => {
    const target = initial
      ? evidencePath
      : `${evidencePath}.${process.pid}.tmp`;
    const handle = await open(
      target,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o644,
    );
    try {
      await handle.writeFile(
        evidenceContents(report, cases, formatVersion, predecessorEvidence),
      );
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!initial) await rename(target, evidencePath);
  };
}

function systemDependencies(
  expectedCommit: string,
  phase: LocalAiCanaryPhase,
): CanaryDependencies {
  let approvedContext: LocalAiCanaryContext | undefined;
  let approvedCredential: string | undefined;
  return Object.freeze({
    createInvoker: async (context: unknown) => {
      if (
        context !== approvedContext ||
        approvedContext === undefined ||
        approvedCredential === undefined
      ) {
        throw new Error("Local AI canary preflight failed.");
      }
      return phase === "workflow_acceptance"
        ? createWorkflowSystemInvoker(approvedContext, approvedCredential)
        : createSystemInvoker(approvedContext, approvedCredential);
    },
    now: () => new Date(),
    preflight: async () => {
      const result = await collectLocalAiCanaryPreflight(expectedCommit, phase);
      approvedContext = result.context;
      if (result.credentialVerified && approvedContext !== undefined) {
        try {
          approvedCredential = await readLocalAiCanaryCredential();
        } catch {
          return Object.freeze({ ...result, credentialVerified: false });
        }
      }
      return result;
    },
    record:
      phase === "initial"
        ? evidenceWriter(
            localAiCanaryEvidencePath,
            canaryCases,
            "local-ai-account-canary-v1",
          )
        : phase === "continuation"
          ? evidenceWriter(
              localAiCanaryContinuationEvidencePath,
              continuationCanaryCases,
              "local-ai-account-canary-continuation-v1",
              {
                path: "docs/LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json",
                sha256: localAiCanaryPredecessorEvidenceSha256,
              },
            )
          : phase === "resolution"
            ? evidenceWriter(
                localAiCanaryResolutionEvidencePath,
                resolutionCanaryCases,
                "local-ai-account-canary-resolution-v1",
                {
                  path: "docs/LOCAL_AI_ACCOUNT_CANARY_CONTINUATION_EVIDENCE.json",
                  sha256: localAiCanaryContinuationEvidenceSha256,
                },
              )
            : phase === "strategy_resolution"
              ? evidenceWriter(
                  localAiCanaryStrategyResolutionEvidencePath,
                  strategyResolutionCanaryCases,
                  "local-ai-account-canary-strategy-resolution-v1",
                  {
                    path: "docs/LOCAL_AI_ACCOUNT_CANARY_RESOLUTION_EVIDENCE.json",
                    sha256: localAiCanaryResolutionEvidenceSha256,
                  },
                )
              : phase === "prompt_resolution"
                ? evidenceWriter(
                    localAiCanaryPromptResolutionEvidencePath,
                    promptResolutionCanaryCases,
                    "local-ai-account-canary-prompt-resolution-v1",
                    {
                      path: "docs/LOCAL_AI_ACCOUNT_CANARY_STRATEGY_RESOLUTION_EVIDENCE.json",
                      sha256: localAiCanaryStrategyResolutionEvidenceSha256,
                    },
                  )
                : phase === "partition_resolution"
                  ? evidenceWriter(
                      localAiCanaryPartitionResolutionEvidencePath,
                      partitionResolutionCanaryCases,
                      "local-ai-account-canary-partition-resolution-v1",
                      {
                        path: "docs/LOCAL_AI_ACCOUNT_CANARY_PROMPT_RESOLUTION_EVIDENCE.json",
                        sha256: localAiCanaryPromptResolutionEvidenceSha256,
                      },
                    )
                  : phase === "agent_resolution"
                    ? evidenceWriter(
                        localAiCanaryAgentResolutionEvidencePath,
                        agentResolutionCanaryCases,
                        "local-ai-account-canary-agent-resolution-v1",
                        {
                          path: "docs/LOCAL_AI_ACCOUNT_CANARY_PARTITION_RESOLUTION_EVIDENCE.json",
                          sha256:
                            localAiCanaryPartitionResolutionEvidenceSha256,
                        },
                      )
                    : evidenceWriter(
                        localAiWorkflowAcceptanceEvidencePath,
                        workflowAcceptanceCases,
                        "local-ai-workflow-acceptance-v1",
                        {
                          path: "docs/LOCAL_AI_ACCOUNT_CANARY_AGENT_RESOLUTION_EVIDENCE.json",
                          sha256: localAiCanaryAgentResolutionEvidenceSha256,
                        },
                      ),
  });
}

export async function runCanaryCli(
  arguments_: readonly string[],
  dependencies?: CanaryDependencies,
): Promise<number> {
  const parsedArguments =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const mode = parsedArguments[0];
  if (
    (mode !== "preview" &&
      mode !== "execute" &&
      mode !== "continue" &&
      mode !== "resolve" &&
      mode !== "resolve-strategy" &&
      mode !== "resolve-prompt" &&
      mode !== "resolve-partition" &&
      mode !== "resolve-agent" &&
      mode !== "accept-workflows") ||
    (mode === "preview" && parsedArguments.length !== 1) ||
    (mode === "execute" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14")) ||
    (mode === "continue" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-continuation")) ||
    (mode === "resolve" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-resolution")) ||
    (mode === "resolve-strategy" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-strategy-resolution")) ||
    (mode === "resolve-prompt" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-prompt-resolution")) ||
    (mode === "resolve-partition" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !==
          "--confirm-reviewed-a14-partition-resolution")) ||
    (mode === "resolve-agent" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a14-agent-resolution")) ||
    (mode === "accept-workflows" &&
      (parsedArguments.length !== 5 ||
        parsedArguments[1] !== "--confirm-reviewed-a15"))
  ) {
    console.error(
      "Usage: pnpm local:ai:canary -- preview | execute --confirm-reviewed-a14 <commit> workspace-owner workflows-openai-project | continue --confirm-reviewed-a14-continuation <commit> workspace-owner workflows-openai-project | resolve --confirm-reviewed-a14-resolution <commit> workspace-owner workflows-openai-project | resolve-strategy --confirm-reviewed-a14-strategy-resolution <commit> workspace-owner workflows-openai-project | resolve-prompt --confirm-reviewed-a14-prompt-resolution <commit> workspace-owner workflows-openai-project | resolve-partition --confirm-reviewed-a14-partition-resolution <commit> workspace-owner workflows-openai-project | resolve-agent --confirm-reviewed-a14-agent-resolution <commit> workspace-owner workflows-openai-project | accept-workflows --confirm-reviewed-a15 <commit> workspace-owner workflows-openai-project",
    );
    return 2;
  }
  const live = mode !== "preview";
  const expectedCommit = live ? (parsedArguments[2] ?? null) : null;
  const phase: LocalAiCanaryPhase =
    mode === "continue"
      ? "continuation"
      : mode === "resolve"
        ? "resolution"
        : mode === "resolve-strategy"
          ? "strategy_resolution"
          : mode === "resolve-prompt"
            ? "prompt_resolution"
            : mode === "resolve-partition"
              ? "partition_resolution"
              : mode === "resolve-agent"
                ? "agent_resolution"
                : mode === "accept-workflows"
                  ? "workflow_acceptance"
                  : "initial";
  const result = await runCanary(
    live ? "execute" : "preview",
    expectedCommit,
    Object.freeze({
      operator: parsedArguments[3] ?? "unconfirmed",
      project: parsedArguments[4] ?? "unconfirmed",
    }),
    dependencies ?? systemDependencies(expectedCommit ?? "", phase),
    phase === "continuation"
      ? continuationCanaryRunPlan
      : phase === "resolution"
        ? resolutionCanaryRunPlan
        : phase === "strategy_resolution"
          ? strategyResolutionCanaryRunPlan
          : phase === "prompt_resolution"
            ? promptResolutionCanaryRunPlan
            : phase === "partition_resolution"
              ? partitionResolutionCanaryRunPlan
              : phase === "agent_resolution"
                ? agentResolutionCanaryRunPlan
                : phase === "workflow_acceptance"
                  ? workflowAcceptanceRunPlan
                  : initialCanaryRunPlan,
  );
  console.log(JSON.stringify(result, null, 2));
  return result.status === "passed" || result.status === "preview" ? 0 : 1;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runCanaryCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error("Local AI canary failed without exposing provider data.");
      process.exitCode = 1;
    });
}
