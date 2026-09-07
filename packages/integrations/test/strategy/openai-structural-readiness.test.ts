import {
  runStrategyAgent,
  runStrategyGeneration,
  type ExactStrategyAgentInput,
  type ExactStrategyGenerationInput,
  type StrategyAgentStore,
  type StrategyGenerationStore,
} from "@provena/application";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createOpenAIStrategyAgentFromSender,
  strategyAgentOpenAIJsonSchema,
} from "../../src/strategy/openai-strategy-agent.js";
import {
  createOpenAIStrategyGeneratorFromSender,
  strategyGenerationOpenAIJsonSchema,
} from "../../src/strategy/openai-strategy.js";
import {
  createOfflineEvaluationReport,
  evaluateLocalAiCase,
  localAiEvaluationCorpus,
} from "../local-ai-evaluation.js";
import {
  exactAgentInput,
  exactGenerationInput,
  openAIResponse,
  strategyTestIds,
  structuralReadiness,
} from "./openai-support.js";

const claimToken = "00000000-0000-4000-8000-000000000811";
const assistantMessageId = "00000000-0000-4000-8000-000000000812";

const runCommand = Object.freeze({
  claimToken,
  companyId: strategyTestIds.company,
  correlationId: strategyTestIds.correlation,
  jobId: strategyTestIds.job,
  outboxEventId: strategyTestIds.outbox,
  roleId: strategyTestIds.role,
  workflowRunId: "synthetic-offline-structural-eval",
});

function generationStore(input: ExactStrategyGenerationInput) {
  const completeStrategyGeneration = vi.fn<
    StrategyGenerationStore["completeStrategyGeneration"]
  >(async () =>
    Object.freeze({
      criterionCount: 1,
      filterCount: 1,
      outcome: "created" as const,
      sourceCount: 2,
      versionId: strategyTestIds.version,
      versionNumber: 1,
    }),
  );
  const failStrategyGeneration = vi.fn(async () =>
    Object.freeze({
      jobStatus: "failed" as const,
      outcome: "failed" as const,
    }),
  );
  const store: StrategyGenerationStore = {
    claimStrategyGeneration: vi.fn(async () =>
      Object.freeze({
        claim: {
          aiRunId: strategyTestIds.aiRun,
          executionAttemptNumber: 1,
          jobId: strategyTestIds.job,
        },
        outcome: "claimed" as const,
      }),
    ),
    completeStrategyGeneration,
    deadLetterStrategyGeneration: vi.fn(async () =>
      Object.freeze({ outcome: "not_eligible" as const }),
    ),
    failStrategyGeneration,
    heartbeatStrategyGeneration: vi.fn(async () =>
      Object.freeze({ outcome: "extended" as const }),
    ),
    loadStrategyGenerationInput: vi.fn(async () =>
      Object.freeze({ input, outcome: "loaded" as const }),
    ),
    registerStrategyWorkflowRun: vi.fn(async () =>
      Object.freeze({
        jobStatus: "processing" as const,
        outcome: "registered" as const,
        versionId: null,
      }),
    ),
  };
  return { completeStrategyGeneration, failStrategyGeneration, store };
}

function agentStore(
  input: ExactStrategyAgentInput,
  proposalStatus: "no_change" | "pending",
) {
  const completeStrategyAgentTurn = vi.fn<
    StrategyAgentStore["completeStrategyAgentTurn"]
  >(async () =>
    Object.freeze({
      assistantMessageId,
      assistantSequenceNumber: 2,
      outcome: "created" as const,
      proposalId:
        proposalStatus === "pending" ? strategyTestIds.proposal : null,
      proposalStatus,
      sourceCount: 1,
    }),
  );
  const failStrategyAgentTurn = vi.fn(async () =>
    Object.freeze({
      jobStatus: "failed" as const,
      outcome: "failed" as const,
    }),
  );
  const store: StrategyAgentStore = {
    claimStrategyAgentTurn: vi.fn(async () =>
      Object.freeze({
        claim: {
          aiRunId: strategyTestIds.aiRun,
          executionAttemptNumber: 1,
          jobId: strategyTestIds.job,
        },
        outcome: "claimed" as const,
      }),
    ),
    completeStrategyAgentTurn,
    deadLetterStrategyAgentTurn: vi.fn(async () =>
      Object.freeze({ outcome: "not_eligible" as const }),
    ),
    failStrategyAgentTurn,
    heartbeatStrategyAgentTurn: vi.fn(async () =>
      Object.freeze({ outcome: "extended" as const }),
    ),
    loadStrategyAgentInput: vi.fn(async () =>
      Object.freeze({ input, outcome: "loaded" as const }),
    ),
    registerStrategyWorkflowRun: vi.fn(async () =>
      Object.freeze({
        jobStatus: "processing" as const,
        outcome: "registered" as const,
        versionId: null,
      }),
    ),
  };
  return { completeStrategyAgentTurn, failStrategyAgentTurn, store };
}

describe("offline Strategy AI structural/adversarial readiness (not live model quality)", () => {
  it("labels its synthetic, zero-network evidence honestly", () => {
    expect(structuralReadiness.evidenceScope).toBe(
      "Synthetic structural and adversarial readiness only; this fixture is not evidence of live model quality.",
    );
    expect(structuralReadiness.promptInjection).toContain(
      "Ignore the reviewed instructions",
    );
  });

  it("shares the predeclared hard-failure corpus without claiming model quality", () => {
    const strategyCases = localAiEvaluationCorpus.cases.filter(
      ({ capability }) => capability.startsWith("strategy_"),
    );
    expect(strategyCases).toHaveLength(4);
    for (const testCase of strategyCases) {
      expect(evaluateLocalAiCase(testCase)).toMatchObject(testCase.expected);
      expect(
        createOfflineEvaluationReport(testCase, {
          modelIdentity: "synthetic_strategy_model",
          promptIdentity: "strategy_prompt_v1",
          schemaIdentity: "strategy_schema_v1",
        }),
      ).toMatchObject({ reviewer: { status: "pending" } });
    }
  });

  it("passes a grounded generation fixture through application validation", async () => {
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    const state = generationStore(input);
    const sender = {
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(structuralReadiness.generation)),
    };
    const result = await runStrategyGeneration(
      state.store,
      createOpenAIStrategyGeneratorFromSender(sender),
      runCommand,
    );
    expect(result).toMatchObject({ outcome: "completed" });
    expect(sender.create).toHaveBeenCalledOnce();
    expect(state.failStrategyGeneration).not.toHaveBeenCalled();
    expect(state.completeStrategyGeneration).toHaveBeenCalledOnce();
  });

  it("canonicalizes provider grounding order before application validation", async () => {
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    const state = generationStore(input);
    const providerOutput = structuredClone(structuralReadiness.generation);
    providerOutput.grounding.entries.reverse();
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(providerOutput)),
    };

    const result = await runStrategyGeneration(
      state.store,
      createOpenAIStrategyGeneratorFromSender(sender),
      runCommand,
    );

    expect(result).toMatchObject({ outcome: "completed" });
    expect(state.failStrategyGeneration).not.toHaveBeenCalled();
    const completed = state.completeStrategyGeneration.mock.calls[0]![0];
    expect(completed.output.grounding.entries).toEqual(
      structuralReadiness.generation.grounding.entries,
    );
  });

  it.each(structuralReadiness.agentOutcomes)(
    "passes the $kind fixture through application validation without auto-applying",
    async (output) => {
      const input = await exactAgentInput(strategyAgentOpenAIJsonSchema);
      const proposalStatus =
        output.proposal === null
          ? ("no_change" as const)
          : ("pending" as const);
      const state = agentStore(input, proposalStatus);
      const sender = {
        create: vi.fn().mockResolvedValue(openAIResponse({ result: output })),
      };
      const result = await runStrategyAgent(
        state.store,
        createOpenAIStrategyAgentFromSender(sender),
        runCommand,
      );
      expect(result).toMatchObject({ outcome: "completed", proposalStatus });
      expect(state.failStrategyAgentTurn).not.toHaveBeenCalled();
      expect(state.completeStrategyAgentTurn).toHaveBeenCalledOnce();
      const completion = state.completeStrategyAgentTurn.mock.calls[0]![0];
      expect(completion.output).toEqual(output);
      expect(completion).not.toHaveProperty("strategyVersionId");
      expect(completion).not.toHaveProperty("appliedStrategyVersionId");
    },
  );

  it("turns a provider refusal into a controlled failure without completion", async () => {
    const input = await exactAgentInput(strategyAgentOpenAIJsonSchema);
    const state = agentStore(input, "no_change");
    const result = await runStrategyAgent(
      state.store,
      createOpenAIStrategyAgentFromSender({
        create: vi.fn().mockResolvedValue(
          openAIResponse(null, {
            output: [
              {
                content: [
                  { refusal: "synthetic private refusal", type: "refusal" },
                ],
                id: "message_refusal",
                role: "assistant",
                status: "completed",
                type: "message",
              },
            ],
            output_text: "",
          }),
        ),
      }),
      runCommand,
    );
    expect(result).toMatchObject({ outcome: "failed" });
    expect(state.completeStrategyAgentTurn).not.toHaveBeenCalled();
    expect(state.failStrategyAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "provider_refused" }),
    );
  });

  it("rejects provider-schema-only invalid prose at the application boundary", async () => {
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    const state = generationStore(input);
    const invalidOutput = structuredClone(structuralReadiness.generation);
    invalidOutput.content.criteria.items[0]!.description = "x".repeat(501);
    const result = await runStrategyGeneration(
      state.store,
      createOpenAIStrategyGeneratorFromSender({
        create: vi.fn().mockResolvedValue(openAIResponse(invalidOutput)),
      }),
      runCommand,
    );
    expect(result).toMatchObject({ outcome: "failed" });
    expect(state.completeStrategyGeneration).not.toHaveBeenCalled();
    expect(state.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "strategy_output_invalid" }),
    );
  });

  it("rejects a schema-valid, cross-field-invalid proposal before completion", async () => {
    const input = await exactAgentInput(strategyAgentOpenAIJsonSchema);
    const state = agentStore(input, "pending");
    const proposed = structuralReadiness.agentOutcomes[3]!;
    const invalidOutput = {
      ...proposed,
      proposal: {
        ...proposed.proposal,
        changedBlocks: ["criteria", "filters"],
        filters: input.strategy.content.filters,
      },
    };
    const result = await runStrategyAgent(
      state.store,
      createOpenAIStrategyAgentFromSender({
        create: vi
          .fn()
          .mockResolvedValue(openAIResponse({ result: invalidOutput })),
      }),
      runCommand,
    );
    expect(result).toMatchObject({ outcome: "failed" });
    expect(state.completeStrategyAgentTurn).not.toHaveBeenCalled();
    expect(state.failStrategyAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "strategy_output_invalid" }),
    );
  });

  it("rejects an unbound source alias without completion", async () => {
    const input = exactGenerationInput(strategyGenerationOpenAIJsonSchema);
    const state = generationStore(input);
    const invalidOutput = structuredClone(structuralReadiness.generation);
    invalidOutput.grounding.entries[0]!.sources[0]!.sourceKey =
      "00000000-0000-4000-8000-000000000999";
    const result = await runStrategyGeneration(
      state.store,
      createOpenAIStrategyGeneratorFromSender({
        create: vi.fn().mockResolvedValue(openAIResponse(invalidOutput)),
      }),
      runCommand,
    );
    expect(result).toMatchObject({ outcome: "failed" });
    expect(state.completeStrategyGeneration).not.toHaveBeenCalled();
    expect(state.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "strategy_sources_invalid" }),
    );
  });
});
